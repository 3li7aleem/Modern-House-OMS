const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LocalDatabase } = require('./database.cjs');
const sync = require('./cloudSync.cjs');

async function check() {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  const project = 'demo-modernhouse';
  assert.match(host || '', /^(localhost|127\.0\.0\.1):\d+$/);
  const base = `http://${host}/v1/projects/${project}/databases/(default)/documents`;
  const actualFetch = global.fetch;
  const date = new Date().toISOString();
  const id = 'storefront-emulator-request';
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = uid => {
    const now = Math.floor(Date.now() / 1000);
    return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
      sub: uid, user_id: uid, aud: project, iss: `https://securetoken.google.com/${project}`,
      iat: now, exp: now + 3600, auth_time: now, firebase: { sign_in_provider: 'password' },
    })}.`;
  };
  const write = (url, data, credential, method = 'PATCH') => actualFetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(credential ? { Authorization: `Bearer ${credential}` } : {}) },
    body: JSON.stringify({ fields: sync.toFirestoreFields(data) }),
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oms-emulator-'));
  const db = new LocalDatabase(path.join(dir, 'oms.sqlite'));
  try {
    for (const [uid, role] of [['manager', 'Admin'], ['seller', 'Seller']]) {
      assert.equal((await write(`${base}/users/${uid}`, { name: uid, role, status: 'Active' }, 'owner')).status, 200);
    }
    const requestUrl = `${base}/requests/${id}`;
    assert.equal((await write(`${base}/requests?documentId=${id}`, {
      source: 'website', requestType: 'store_order', status: 'Pending',
      orderNumber: 'WEB-EMULATOR', date, syncUpdatedAt: date,
    }, null, 'POST')).status, 200);
    assert.equal((await actualFetch(requestUrl)).status, 403);
    assert.equal((await actualFetch(`${base}/customers`)).status, 403);

    global.fetch = async (input, options) => {
      const url = new URL(input);
      assert.equal(url.hostname, 'firestore.googleapis.com');
      const suffix = url.pathname.match(/\/documents.*$/)?.[0];
      assert.ok(suffix);
      const query = options?.body && suffix.endsWith(':runQuery') ? JSON.parse(options.body) : null;
      for (const value of query?.structuredQuery?.startAt?.values || []) {
        if (value.referenceValue) {
          value.referenceValue = value.referenceValue.replace(/^projects\/[^/]+\/databases\/[^/]+/, `projects/${project}/databases/(default)`);
        }
      }
      const response = await actualFetch(base.replace(/\/documents$/, '') + suffix, query ? {
        ...options, body: JSON.stringify(query)
      } : options);
      if (query) assert.equal(response.status, 200);
      return response;
    };
    sync.setCloudSession(token('seller'));
    assert.equal((await write(`${base}/products/changed-product`, { name: 'Product fixture', stock: 3 }, 'owner')).status, 200);
    assert.equal((await actualFetch(`${base}/products/changed-product?updateMask.fieldPaths=updatedAt`, {
      method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { updatedAt: { timestampValue: date } } }),
    })).status, 200);
    assert.equal(await sync.syncProductsBidirectional(db, null), true);
    assert.equal(db.get('products', 'changed-product').stock, 3);
    assert.equal(await sync.syncProductsBidirectional(db, null), false);
    assert.equal(await sync.pullRecentRequestsFromFirestore(db, null), true);
    assert.equal(db.get('requests', id).orderNumber, 'WEB-EMULATOR');
    assert.equal(await sync.deleteRecordFromFirestore('requests', id, db), false);
    sync.setCloudSession(token('manager'));
    assert.equal(await sync.deleteRecordFromFirestore('requests', id, db), true);
    const deleted = await actualFetch(requestUrl, { headers: { Authorization: 'Bearer owner' } });
    assert.equal(deleted.status, 404);
    console.log('Firestore emulator: public checkout, desktop pull, and administrator-only deletion passed.');
  } finally {
    global.fetch = actualFetch;
    sync.setCloudSession(null);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

check().catch(error => { console.error(error.message); process.exitCode = 1; });
