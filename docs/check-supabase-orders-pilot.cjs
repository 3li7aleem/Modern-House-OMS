const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LocalDatabase } = require('../src/desktop/database.cjs');
const { syncCollectionBidirectional } = require('../src/desktop/cloudSync.cjs');

async function check() {
  const { PGlite } = require(path.join(process.env.OMS_PGLITE_MODULE, 'dist', 'index.cjs'));
  const postgres = new PGlite();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oms-supabase-pilot-'));
  const desktop = new LocalDatabase(path.join(dir, 'oms.sqlite'));
  const number = 'WEB-SUPABASE-PILOT';
  const claims = sub => ({
    iss: 'https://securetoken.google.com/demo-modernhouse',
    aud: 'demo-modernhouse',
    sub
  });
  // Simulate the verified claims that the API attaches to a DB transaction.
  // This harness does not validate JWT signatures or contact hosted services.
  const as = (role, jwt, run) => postgres.transaction(async tx => {
    await tx.exec(role === 'anon' ? 'set local role anon' : 'set local role authenticated');
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(jwt)]);
    return run(tx);
  });
  const select = tx => tx.query('select * from public.pilot_store_requests where order_number = $1', [number]);
  const remove = tx => tx.query('delete from public.pilot_store_requests where order_number = $1 returning id', [number]);

  try {
    await postgres.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create function auth.jwt() returns jsonb language sql stable as
        $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    `);
    await postgres.exec(fs.readFileSync(path.join(__dirname, 'supabase-orders-pilot.sql'), 'utf8'));
    await postgres.exec("insert into public.pilot_order_staff values ('pilot-manager', 'Admin'), ('pilot-seller', 'Seller')");
    const payload = { source: 'website', requestType: 'store_order', status: 'Pending' };
    await as('anon', {}, tx => tx.query(
      'insert into public.pilot_store_requests (order_number, payload) values ($1, $2)',
      [number, JSON.stringify(payload)]
    ));
    await assert.rejects(() => as('anon', {}, select), { code: '42501' });
    assert.equal((await as('authenticated', claims('unknown'), select)).rows.length, 0);
    assert.equal((await as('authenticated', { ...claims('pilot-manager'), aud: 'other-project' }, select)).rows.length, 0);
    const { rows } = await as('authenticated', claims('pilot-manager'), select);
    assert.equal(rows.length, 1);
    const request = rows[0];
    await syncCollectionBidirectional('requests', desktop, {
      pushLocal: false,
      reconcileRemovals: false,
      cloudDocs: [{
        ...request.payload, id: request.id, orderNumber: request.order_number,
        date: new Date(request.created_at).toISOString()
      }]
    });
    assert.equal(desktop.get('requests', request.id).orderNumber, number);
    assert.equal(desktop.get('requests', request.id).requestType, 'store_order');
    assert.equal((await as('authenticated', claims('pilot-seller'), remove)).rows.length, 0);
    assert.ok(desktop.get('requests', request.id));
    assert.equal((await as('authenticated', claims('pilot-manager'), remove)).rows.length, 1);
    desktop.delete('requests', request.id);
    assert.equal((await as('authenticated', claims('pilot-manager'), select)).rows.length, 0);
    assert.equal(desktop.get('requests', request.id), null);
    console.log('Pilot passed: guest submission, desktop inbox storage, seller denied and manager deletion confirmed.');
  } finally {
    desktop.close();
    await postgres.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

check().catch(error => { console.error(error); process.exitCode = 1; });
