const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.OMS_PGLITE_MODULE, 'dist/index.cjs'));
const { LocalDatabase } = require('../src/desktop/database.cjs');
const { syncCollectionBidirectional } = require('../src/desktop/cloudSync.cjs');

async function check() {
  const db = new PGlite();
  const desktop = new LocalDatabase(':memory:');
  const manager = '00000000-0000-4000-8000-000000000001';
  const seller = '00000000-0000-4000-8000-000000000002';
  const as = (uid, sql, params) => db.transaction(async tx => {
    await tx.exec(uid ? 'set local role authenticated' : 'set local role anon');
    if (uid) await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
    return tx.query(sql, params);
  });
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    `);
    await db.exec(fs.readFileSync(path.join(__dirname, 'supabase-auth-inbox-test.sql'), 'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname, 'supabase-visitor-stats-test.sql'), 'utf8'));
    await db.query('insert into auth.users values ($1), ($2)', [manager, seller]);
    await db.query("insert into public.test_inbox_staff values ($1, 'manager', 'Admin'), ($2, 'seller', 'Seller')", [manager, seller]);
    await db.exec("insert into public.test_inbox_stock values ('fixture', 5)");
    const submit = (number, items) => as(null,
      'insert into public.test_inbox_orders (order_number, payload) values ($1, $2)',
      [number, JSON.stringify({ source: 'website', requestType: 'store_order', status: 'Pending', items })]);
    const read = (uid, number) => as(uid,
      'select id, payload, approved_at from public.test_inbox_orders where order_number = $1', [number]);
    const approve = (uid, id) => as(uid, 'select public.test_inbox_approve($1) as number', [id]);
    const stock = async () => (await db.query('select stock from public.test_inbox_stock')).rows[0].stock;
    const number = 'WEB-SUPABASE-APPROVAL-TEST';
    await submit(number, [{ productId: 'fixture', quantity: 2 }]);
    await assert.rejects(() => read(null, number), { code: '42501' });
    const [pending] = (await read(manager, number)).rows;
    assert.equal(pending.payload.status, 'Pending');
    await assert.rejects(() => approve(seller, pending.id), { code: '42501' });
    assert.equal((await approve(manager, pending.id)).rows[0].number, number);
    assert.equal((await approve(manager, pending.id)).rows[0].number, number);
    const [approved] = (await read(seller, number)).rows;
    assert.equal(approved.payload.status, 'Completed');
    assert.ok(approved.approved_at);
    assert.deepEqual((await as(seller, 'select order_number from public.test_inbox_sales')).rows, [{ order_number: number }]);
    assert.equal(await stock(), 3);

    const { rows: sales } = await as(seller, 'select * from public.test_inbox_sales');
    await syncCollectionBidirectional('orders', desktop, {
      pushLocal: false,
      reconcileRemovals: false,
      cloudDocs: sales.map(sale => ({
        id: sale.request_id,
        sourceRequestId: sale.request_id,
        orderNumber: sale.order_number,
        date: new Date(sale.approved_at).toISOString(),
        source: 'Online Store',
        status: 'Completed',
      })),
    });
    const desktopSale = desktop.get('orders', pending.id);
    assert.equal(desktopSale.orderNumber, number);
    assert.equal(desktopSale.status, 'Completed');

    const unavailable = 'WEB-SUPABASE-UNAVAILABLE';
    await submit(unavailable, [{ productId: 'fixture', quantity: 1 }, { productId: 'missing', quantity: 1 }]);
    const [second] = (await read(manager, unavailable)).rows;
    await assert.rejects(() => approve(manager, second.id), /Insufficient stock/);
    assert.equal((await read(manager, unavailable)).rows[0].payload.status, 'Pending');
    assert.equal(await stock(), 3);
    console.log('Passed: guest submission, private inbox, manager approval, desktop SQLite receipt, single sale and deduction, and rollback.');

    const stats = uid => as(uid, 'select * from public.test_get_store_visit_stats()');
    await db.exec(`insert into public.test_store_visit_totals values
      ((statement_timestamp() at time zone 'Asia/Bahrain')::date - 1, 200),
      ((statement_timestamp() at time zone 'Asia/Bahrain')::date, 5)`);
    const visit = id => as(null, 'select public.test_record_store_visit($1)', [id]);
    await visit(manager);
    await visit(manager);
    await visit(seller);
    await assert.rejects(() => stats(null), { code: '42501' });
    await assert.rejects(() => stats('00000000-0000-4000-8000-000000000003'), { code: '42501' });
    await assert.rejects(() => as(manager, 'select * from public.test_store_visits'), { code: '42501' });
    assert.deepEqual((await stats(manager)).rows, [{ total: 207, today: 7 }]);
    assert.deepEqual((await stats(seller)).rows, [{ total: 207, today: 7 }]);
    console.log('Passed: Bahrain-day totals, historical counts, same-browser deduplication, and staff-only aggregates.');
  } finally {
    desktop.close();
    await db.close();
  }
}

check().catch(error => { console.error(error); process.exitCode = 1; });
