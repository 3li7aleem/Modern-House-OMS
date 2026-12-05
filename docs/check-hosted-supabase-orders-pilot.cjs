const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { LocalDatabase } = require('../src/desktop/database.cjs');
const { syncCollectionBidirectional } = require('../src/desktop/cloudSync.cjs');

const productionSupabase = process.env.OMS_PRODUCTION_SUPABASE_HOST || '';
const nonPilotFirebaseProjects = new Set(['modern-house-oms-bh', 'august-hawk-zlxdt', 'darb-offers']);

function pilotIdentity(token, project) {
  assert.equal(typeof token, 'string', 'An existing test Firebase session is required');
  const pieces = token.split('.');
  assert.equal(pieces.length, 3, 'Expected a Firebase ID token');
  const claims = JSON.parse(Buffer.from(pieces[1], 'base64url').toString());
  assert.ok(claims.iss === `https://securetoken.google.com/${project}` && claims.aud === project,
    'Token must belong to the designated test Firebase project');
  assert.ok(claims.role === 'authenticated' && claims.sub && claims.exp * 1000 > Date.now(),
    'Use a fresh test token with the authenticated role claim');
  return claims.sub;
}

async function check() {
  assert.equal(process.env.OMS_CONFIRM_HOSTED_PILOT, 'isolated-test', 'Confirm the hosted project is isolated');
  const base = new URL(process.env.OMS_PILOT_SUPABASE_URL);
  assert.ok(base.protocol === 'https:' && /^[a-z0-9]+\.supabase\.co$/.test(base.hostname)
    && base.hostname !== productionSupabase && base.pathname === '/' && !base.search
    && !base.username && !base.password, 'Use a dedicated hosted Supabase test project');
  const project = process.env.OMS_PILOT_FIREBASE_PROJECT;
  assert.ok(project && !nonPilotFirebaseProjects.has(project), 'Use a dedicated Firebase test project');
  const key = process.env.OMS_PILOT_SUPABASE_PUBLISHABLE_KEY;
  assert.ok(key?.startsWith('sb_publishable_'), 'Use the test project publishable key');
  const manager = process.env.OMS_PILOT_MANAGER_ID_TOKEN;
  const seller = process.env.OMS_PILOT_SELLER_ID_TOKEN;
  // These checks avoid misrouting test sessions. The hosted gateway verifies signatures.
  assert.ok(pilotIdentity(manager, project) !== pilotIdentity(seller, project), 'Use separate test accounts');

  const number = 'WEB-PILOT-' + randomUUID();
  const table = new URL('/rest/v1/pilot_store_requests', base);
  const row = new URL(table);
  row.searchParams.set('order_number', 'eq.' + number);
  const call = (url, method, token, body, prefer) => fetch(url, {
    method,
    headers: {
      apikey: key, 'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(prefer ? { Prefer: prefer } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000)
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oms-hosted-pilot-'));
  const desktop = new LocalDatabase(path.join(dir, 'oms.sqlite'));
  let submitted = false;
  let deleted = false;
  try {
    const response = await call(table, 'POST', null, {
      order_number: number, payload: { source: 'website', requestType: 'store_order', status: 'Pending' }
    }, 'return=minimal');
    assert.equal(response.status, 201, 'Guest checkout must insert the test row');
    submitted = true;
    assert.ok([401, 403].includes((await call(row, 'GET', null)).status), 'Guest must not read orders');
    const managerRead = await call(row, 'GET', manager);
    assert.equal(managerRead.status, 200, 'Hosted gateway must accept the real manager Firebase session');
    const rows = await managerRead.json();
    assert.equal(rows.length, 1, 'Manager must see the test row');
    const order = rows[0];
    await syncCollectionBidirectional('requests', desktop, {
      pushLocal: false, reconcileRemovals: false,
      cloudDocs: [{ ...order.payload, id: order.id, orderNumber: number, date: order.created_at }]
    });
    assert.equal(desktop.get('requests', order.id).orderNumber, number);
    const sellerRead = await call(row, 'GET', seller);
    assert.equal(sellerRead.status, 200, 'Hosted gateway must accept the real seller Firebase session');
    assert.equal((await sellerRead.json()).length, 1, 'Seller must see the row before deletion is tested');
    const sellerDelete = await call(row, 'DELETE', seller, null, 'return=representation');
    const sellerDenied = sellerDelete.status === 403 ||
      (sellerDelete.status === 200 && (await sellerDelete.json()).length === 0);
    assert.ok(sellerDenied, 'Seller must not delete the test row');
    const managerDelete = await call(row, 'DELETE', manager, null, 'return=representation');
    assert.equal(managerDelete.status, 200, 'Manager deletion request must succeed');
    assert.equal((await managerDelete.json()).length, 1, 'Manager must delete exactly the test row');
    deleted = true;
    desktop.delete('requests', order.id);
    assert.equal(desktop.get('requests', order.id), null);
    const afterDelete = await call(row, 'GET', manager);
    assert.equal(afterDelete.status, 200);
    assert.equal((await afterDelete.json()).length, 0);
    console.log('Hosted test passed: Firebase sessions, Supabase policies, and desktop SQLite ingestion.');
  } finally {
    if (submitted && !deleted) console.error('Test record may need cleanup:', number);
    desktop.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

check().catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : `Hosted test stopped: ${error.name}`);
  process.exitCode = 1;
});
