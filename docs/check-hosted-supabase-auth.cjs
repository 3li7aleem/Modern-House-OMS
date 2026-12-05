const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

// The hosted pilot is isolated from all production data. Supply test credentials via environment.
const origin = process.env.OMS_TEST_SUPABASE_URL;
assert.ok(origin && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(origin),
  'Set OMS_TEST_SUPABASE_URL for the isolated test project');
const pilotKey = process.env.OMS_TEST_SUPABASE_PUBLISHABLE_KEY;

function request(path, { token, body, method, prefer } = {}) {
  return fetch(`${origin}${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      apikey: pilotKey,
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body && { 'Content-Type': 'application/json' }),
      ...(prefer && { Prefer: prefer }),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
}

async function signIn(prefix, role) {
  const email = process.env[`OMS_TEST_${prefix}_EMAIL`];
  const password = process.env[`OMS_TEST_${prefix}_PASSWORD`];
  assert.ok(email && password, `Missing ${role} credentials for the isolated Supabase project`);
  const auth = await request('/auth/v1/token?grant_type=password', { body: { email, password } });
  assert.equal(auth.status, 200, `${role} sign-in failed`);
  const { access_token: token, user } = await auth.json();
  assert.ok(token && user?.id, `${role} response did not contain a session`);
  const profile = await request('/rest/v1/rpc/test_inbox_staff_role', { token, body: {} });
  assert.equal(profile.status, 200, `${role} could not read their test role`);
  assert.ok(await profile.json() === role, `${role} role assignment is incorrect`);
  return { token, id: user.id };
}

async function check() {
  assert.ok(pilotKey, 'Missing publishable key for the isolated Supabase project');
  const manager = await signIn('MANAGER', 'Admin');
  const seller = await signIn('SELLER', 'Seller');
  assert.ok(manager.id !== seller.id, 'Use two distinct test accounts');

  const number = `WEB-TEST-${randomUUID().toUpperCase()}`;
  const inbox = '/rest/v1/test_inbox_orders';
  const lookup = `${inbox}?order_number=eq.${number}`;
  const submit = await request(inbox, {
    body: { order_number: number, payload: { source: 'website', requestType: 'store_order', status: 'Pending' } },
    prefer: 'return=minimal',
  });
  assert.equal(submit.status, 201, 'Guest checkout failed');
  try {
    const publicRead = await request(lookup);
    assert.ok([401, 403].includes(publicRead.status), 'Guest inbox read should be denied');
    const sellerRead = await request(lookup, seller);
    assert.equal(sellerRead.status, 200, 'Seller inbox read failed');
    assert.ok((await sellerRead.json()).some(order => order.order_number === number), 'Seller did not see the test order');
    const sellerDelete = await request(lookup, { ...seller, method: 'DELETE', prefer: 'return=representation' });
    assert.equal(sellerDelete.status, 200, 'Seller delete permission check failed');
    assert.ok((await sellerDelete.json()).length === 0, 'Seller must not delete the test order');
  } finally {
    const managerDelete = await request(lookup, { ...manager, method: 'DELETE', prefer: 'return=representation' });
    assert.equal(managerDelete.status, 200, 'Manager delete request failed');
    assert.ok((await managerDelete.json()).some(order => order.order_number === number), 'Manager could not delete the test order');
  }
  const readAfterDelete = await request(lookup, seller);
  assert.equal(readAfterDelete.status, 200, 'Inbox read after deletion failed');
  assert.ok((await readAfterDelete.json()).length === 0, 'Deleted test order is still visible');
  console.log('Hosted Supabase Auth, separate staff roles, guest checkout and inbox permissions passed.');
}

check().catch(error => { console.error(error.message); process.exitCode = 1; });
