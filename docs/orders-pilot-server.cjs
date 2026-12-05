const http = require('node:http');
const { randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LocalDatabase } = require('../src/desktop/database.cjs');

const project = process.env.OMS_PILOT_FIREBASE_PROJECT;
if (!project) throw Error('Set OMS_PILOT_FIREBASE_PROJECT for the isolated test project');
const pilotBase = process.env.OMS_PILOT_SUPABASE_URL;
if (!pilotBase || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(pilotBase)) {
  throw Error('Set OMS_PILOT_SUPABASE_URL for the isolated test project');
}
const supabase = pilotBase.replace(/\/$/, '') + '/rest/v1/pilot_store_requests';
const identities = {
  Admin: { uid: process.env.OMS_PILOT_ADMIN_UID, email: process.env.OMS_PILOT_ADMIN_EMAIL },
  Seller: { uid: process.env.OMS_PILOT_SELLER_UID, email: process.env.OMS_PILOT_SELLER_EMAIL },
};
if (!identities.Admin.uid || !identities.Admin.email || !identities.Seller.uid || !identities.Seller.email) {
  throw Error('Set OMS_PILOT_ADMIN_UID/EMAIL and OMS_PILOT_SELLER_UID/EMAIL environment variables');
}
const webAppId = process.env.OMS_PILOT_FIREBASE_WEB_APP_ID;
if (!webAppId) throw Error('Set OMS_PILOT_FIREBASE_WEB_APP_ID for the isolated test project');
const origin = 'http://127.0.0.1:4177';
const existingReference = process.env.OMS_PILOT_ORDER_REFERENCE;
if (existingReference && !/^WEB-PILOT-[A-F0-9]{8}$/.test(existingReference)) {
  throw Error('Expected a dedicated pilot order reference');
}
const reference = existingReference || 'WEB-PILOT-' + randomUUID().slice(0, 8).toUpperCase();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oms-pilot-ui-'));
const sqlite = new LocalDatabase(path.join(dir, 'oms.sqlite'));
let clientKey;
let fixtureId;

async function prepareAuth() {
  const auth = require(process.env.OMS_PILOT_FIREBASE_CLI_AUTH);
  const oauth = await auth.getAccessToken(auth.getGlobalDefaultAccount().tokens.refresh_token, ['https://www.googleapis.com/auth/cloud-platform']);
  const headers = { Authorization: 'Bearer ' + oauth.access_token, 'Content-Type': 'application/json' };
  const fetchGoogle = async (url, options) => {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error('Firebase test endpoint HTTP ' + response.status);
    return response.json();
  };
  const config = await fetchGoogle(
    'https://firebase.googleapis.com/v1beta1/projects/' + project + '/webApps/' + webAppId + '/config',
    { headers }
  );
  if (config.projectId !== project) throw Error('Firebase test project mismatch');
  for (const account of Object.values(identities)) {
    account.password = randomBytes(32).toString('base64url');
    await fetchGoogle('https://identitytoolkit.googleapis.com/v1/projects/' + project + '/accounts:update', {
      method: 'POST', headers, body: JSON.stringify({ localId: account.uid, password: account.password })
    });
  }
  return async role => {
    const account = identities[role];
    if (!account) throw Error('Select an isolated test account');
    if (account.token) return account.token;
    const login = await fetchGoogle('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + config.apiKey, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: account.email, password: account.password, returnSecureToken: true })
    });
    const claims = JSON.parse(Buffer.from(login.idToken.split('.')[1], 'base64url').toString());
    if (claims.aud !== project || claims.sub !== account.uid || claims.role !== 'authenticated') throw Error('Incorrect Firebase test identity');
    account.token = login.idToken;
    return account.token;
  };
}

function callSupabase(method, token, body, query = '', preference) {
  if (!clientKey) throw Error('Configure the isolated Supabase publishable key first');
  return fetch(supabase + query, {
    method,
    headers: {
      apikey: clientKey, 'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(preference ? { Prefer: preference } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000)
  });
}

async function main() {
  const getToken = await prepareAuth();
  const filter = '?order_number=eq.' + encodeURIComponent(reference);
  const read = async (token, desktop) => {
    const res = await callSupabase('GET', token, null, filter);
    if (!res.ok) throw Error('Supabase test inbox HTTP ' + res.status);
    const rows = (await res.json()).map(row => ({
      ...row.payload, id: row.id, orderNumber: row.order_number, date: row.created_at
    }));
    if (!desktop) return rows;
    for (const row of rows) {
      if (sqlite.get('requests', row.id)) sqlite.update('requests', row.id, row);
      else sqlite.create('requests', row, row.id);
    }
    if (!rows.length && fixtureId && sqlite.get('requests', fixtureId)) sqlite.delete('requests', fixtureId);
    return sqlite.list('requests').filter(row => row.orderNumber === reference);
  };
  const server = http.createServer(async (request, response) => {
    if (request.headers.origin !== origin) { response.writeHead(403).end(); return; }
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    if (request.method === 'OPTIONS') { response.writeHead(204).end(); return; }
    if (request.method !== 'POST' || request.url !== '/') { response.writeHead(404).end(); return; }
    response.setHeader('Content-Type', 'application/json');
    try {
      let raw = '';
      for await (const chunk of request) {
        raw += chunk;
        if (raw.length > 4096) throw Error('Invalid test input');
      }
      const { action, role, desktop, id, publishableKey } = JSON.parse(raw);
      let result;
      if (action === 'configure') {
        if (!/^sb_publishable_[\w-]+$/.test(publishableKey || '')) throw Error('Expected the isolated project publishable key');
        clientKey = publishableKey;
        result = { message: 'تم تجهيز Supabase الاختباري' };
      } else if (action === 'submit') {
        if (existingReference) throw Error('Recovery mode uses the existing pilot order only');
        const r = await callSupabase('POST', null, { order_number: reference, payload: {
          source: 'website', requestType: 'store_order', status: 'Pending',
          customerName: 'اختبار Supabase', items: [{ name: 'صنف اختبار', quantity: 1, estimatedPrice: 1 }], total: 1
        } }, '', 'return=minimal');
        if (r.status !== 201) throw Error('Supabase test checkout HTTP ' + r.status);
        result = { message: reference };
      } else {
        const jwt = await getToken(role);
        if (action === 'read') {
          const requests = await read(jwt, desktop);
          fixtureId ||= requests[0]?.id;
          result = { requests, message: 'Firebase: ' + role + ' | ' + reference };
        } else if (['delete', 'seller-check'].includes(action) && fixtureId && id === fixtureId) {
          const r = await callSupabase('DELETE', jwt, null, filter, 'return=representation');
          const removed = r.ok ? (await r.json()).length : 0;
          if (action === 'seller-check') {
            if (role !== 'Seller' || ![200, 403].includes(r.status) || removed !== 0) throw Error('Seller deletion was not correctly blocked');
            const requests = await read(jwt, desktop);
            if (requests.length !== 1) throw Error('Test row missing after denial');
            result = { requests, message: 'Supabase رفض حذف البائع؛ الطلب ما زال ظاهرًا' };
          } else {
            if (!r.ok || removed !== 1) throw Error('Supabase did not delete the test order as this account');
            result = { requests: await read(jwt, desktop), message: 'Supabase أكد حذف المدير للطلب الاختباري' };
          }
        } else throw Error('Unsupported test operation');
      }
      response.end(JSON.stringify(result));
    } catch (error) {
      response.writeHead(400).end(JSON.stringify({ error: error.message }));
    }
  });
  server.listen(4178, '127.0.0.1', () => console.log('Isolated orders-only pilot ready.'));
  process.once('SIGINT', () => server.close(() => {
    sqlite.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
