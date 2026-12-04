const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LocalDatabase } = require('./database.cjs');
const cloudSync = require('./cloudSync.cjs');
const { recordLoginLog } = require('./loginLogger.cjs');

async function withDatabase(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oms-cloudsync-test-'));
  const db = new LocalDatabase(path.join(dir, 'oms.sqlite'));
  try {
    return await run(db);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('product sync resumes after the last timestamp and ID without deleting other products', async t => {
  await withDatabase(async db => {
    const updatedAt = '2026-12-05T02:04:00.000000001Z';
    const untouched = db.create('products', { name: 'Local product', sku: 'LOCAL', stock: 4 }, 'local-product');
    const queries = [];
    const fetchMock = t.mock.method(global, 'fetch', async (url, options) => {
      assert.match(String(url), /:runQuery/);
      const query = JSON.parse(options.body).structuredQuery;
      queries.push(query);
      assert.deepEqual(query.from, [{ collectionId: 'products' }]);
      assert.deepEqual(query.orderBy.map(order => order.field.fieldPath), ['updatedAt', '__name__']);
      return Response.json(queries.length === 1 ? [{ document: {
        name: 'projects/p/databases/d/documents/products/changed-product',
        fields: {
          ...cloudSync.toFirestoreFields({ name: 'Changed product', sku: 'CHANGED', stock: 7 }),
          updatedAt: { timestampValue: updatedAt }
        },
        updateTime: updatedAt
      } }] : []);
    });
    try {
      assert.equal(await cloudSync.syncProductsBidirectional(db, null), true);
      assert.equal(db.get('products', 'changed-product').stock, 7);
      assert.equal(db.get('products', untouched.id).stock, 4);
      assert.equal(await cloudSync.syncProductsBidirectional(db, null), false);
      assert.equal(queries[1].startAt.before, false);
      assert.equal(queries[1].startAt.values[0].timestampValue, updatedAt);
      assert.match(queries[1].startAt.values[1].referenceValue, /\/products\/changed-product$/);
    } finally {
      fetchMock.mock.restore();
    }
  });
});

test('Firebase session authenticates incoming request pulls and cloud deletion', async t => {
  await withDatabase(async db => {
    const date = new Date().toISOString();
    const request = { id: 'web-request-fixture', date, syncUpdatedAt: date, status: 'Pending', source: 'website' };
    const credential = 'fixture-session';
    let allowDelete = false;
    const fetchMock = t.mock.method(global, 'fetch', async (url, options) => {
      assert.equal(options.headers.Authorization, 'Bearer ' + credential);
      if (options.method === 'DELETE') return new Response(null, { status: allowDelete ? 200 : 403 });
      assert.match(String(url), /:runQuery/);
      return Response.json([{ document: {
        name: 'projects/p/databases/d/documents/requests/' + request.id,
        fields: cloudSync.toFirestoreFields(request),
        updateTime: date,
      } }]);
    });
    cloudSync.setCloudSession(credential);
    try {
      assert.equal(await cloudSync.pullRecentRequestsFromFirestore(db, null), true);
      assert.equal(db.get('requests', request.id).status, 'Pending');
      assert.equal(await cloudSync.deleteRecordFromFirestore('requests', request.id, db), false);
      assert.ok(db.get('requests', request.id));
      allowDelete = true;
      assert.equal(await cloudSync.deleteRecordFromFirestore('requests', request.id, db), true);
    } finally {
      cloudSync.setCloudSession(null);
      fetchMock.mock.restore();
    }
  });
});

test('normalizeForFirestore enforces integer stock and required product/order fields without stripping optional properties', () => {
  const prod = cloudSync.normalizeForFirestore('products', {
    id: 'p1',
    name: 'Hob',
    stock: '7.4',
    lowStockThreshold: 2.2,
    warrantyMonths: 12,
    imageUrl: 'data:image/png;base64,abc'
  });
  assert.equal(prod.stock, 7);
  assert.equal(prod.lowStockThreshold, 2);
  assert.equal(prod.status, 'Active');
  assert.equal(prod.imageUrl, 'data:image/png;base64,abc');
  assert.equal(prod.id, undefined);

  const firestoreFields = cloudSync.toFirestoreFields(prod);
  assert.deepEqual(firestoreFields.stock, { integerValue: '7' });
  assert.deepEqual(firestoreFields.lowStockThreshold, { integerValue: '2' });

  const order = cloudSync.normalizeForFirestore('orders', {
    id: 'o1',
    orderNumber: 'ORD-1018',
    customerId: 'c1',
    customerName: 'MOHAMED HUSAIN',
    deliveryFee: 2,
    benefitPayRef: 'BP-999',
    splitDetails: { cash: 10, card: 5 },
    items: [{ productId: 'p1', quantity: 2, price: 12, vatPercent: 10, vatAmount: 2.4 }],
    subtotal: 24,
    total: 26.4
  });
  assert.equal(order.customerName, 'MOHAMED HUSAIN');
  assert.equal(order.deliveryFee, 2);
  assert.equal(order.benefitPayRef, 'BP-999');
  assert.deepEqual(order.splitDetails, { cash: 10, card: 5 });

  const parsed = cloudSync.parseFirestoreFields(cloudSync.toFirestoreFields(order));
  assert.equal(parsed.deliveryFee, 2);
  assert.equal(parsed.customerName, 'MOHAMED HUSAIN');
  assert.deepEqual(parsed.splitDetails, { cash: 10, card: 5 });
});

test('syncCollectionBidirectional pulls cloud orders/customers, resolves orderNumber collisions, and avoids redundant PATCHes', async () => {
  await withDatabase(async db => {
    const cloudOrders = new Map([
      ['cloud-1018', {
        id: 'cloud-1018',
        userId: 'web-user',
        orderNumber: 'ORD-1018',
        customerId: 'cust-1',
        customerName: 'Web Buyer',
        items: [{ productId: 'p1', quantity: 1, price: 12 }],
        subtotal: 12,
        discount: 0,
        total: 12,
        paymentMethod: 'Cash',
        employeeId: 'web-user',
        status: 'Completed',
        date: '2026-12-02T05:07:28.000Z',
        updateTime: '2026-12-02T05:07:29.000Z'
      }]
    ]);

    // Unpushed local order with colliding ORD-1018 created after Cloud order
    db.create('orders', {
      orderNumber: 'ORD-1018',
      customerId: 'Walk-in',
      items: [{ productId: 'p1', quantity: 1, price: 12 }],
      subtotal: 12,
      discount: 0,
      total: 12,
      paymentMethod: 'Cash',
      employeeId: 'local-admin',
      status: 'Completed',
      date: '2026-12-02T05:09:00.000Z'
    }, 'local-dup');

    const patchCalls = [];
    const deleteCalls = [];
    const originalFetch = global.fetch;
    global.fetch = async (url, init = {}) => {
      const sUrl = String(url);
      if (sUrl.includes(':runQuery')) {
        const docs = [...cloudOrders.values()].map(o => {
          const { updateTime, ...rest } = o;
          return {
            document: {
              name: `projects/p/databases/d/documents/orders/${o.id}`,
              fields: cloudSync.toFirestoreFields(rest),
              updateTime
            }
          };
        });
        return new Response(JSON.stringify(docs.length ? docs : [{ readTime: new Date().toISOString() }]), { status: 200 });
      }
      if (init.method === 'PATCH') {
        const docId = decodeURIComponent(sUrl.split('/documents/orders/')[1].split('?')[0]);
        const body = JSON.parse(init.body);
        const parsed = cloudSync.parseFirestoreFields(body.fields);
        parsed.id = docId;
        parsed.updateTime = new Date(Date.now() + patchCalls.length * 1000).toISOString();
        cloudOrders.set(docId, parsed);
        patchCalls.push({ docId, orderNumber: parsed.orderNumber });
        return new Response(JSON.stringify({ updateTime: parsed.updateTime }), { status: 200 });
      }
      if (init.method === 'DELETE') {
        const docId = decodeURIComponent(sUrl.split('/documents/orders/')[1].split('?')[0]);
        deleteCalls.push(docId);
        cloudOrders.delete(docId);
        return new Response('{}', { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    try {
      cloudSync.setCloudSyncDisabled(false);

      // Cycle 1: pulls cloud-1018 and bumps/pushes local-dup to ORD-1019
      await cloudSync.syncCollectionBidirectional('orders', db, { pushLocal: true, reconcileRemovals: true });
      const pulledCloud = db.get('orders', 'cloud-1018');
      assert.equal(pulledCloud.orderNumber, 'ORD-1018');
      assert.equal(pulledCloud.customerName, 'Web Buyer');

      const bumpedLocal = db.get('orders', 'local-dup');
      assert.equal(bumpedLocal.orderNumber, 'ORD-1019');
      assert.equal(patchCalls.length, 1);
      assert.deepEqual(patchCalls[0], { docId: 'local-dup', orderNumber: 'ORD-1019' });

      // Cycle 2 (no changes): ZERO redundant PATCHes!
      patchCalls.length = 0;
      const changedAgain = await cloudSync.syncCollectionBidirectional('orders', db, { pushLocal: true, reconcileRemovals: true });
      assert.equal(changedAgain, false);
      assert.equal(patchCalls.length, 0);

      // Local deletion propagates to Cloud via tombstone
      cloudSync.markLocalDeleted(db, 'orders', 'cloud-1018');
      db.delete('orders', 'cloud-1018');
      await cloudSync.syncCollectionBidirectional('orders', db, { pushLocal: true, reconcileRemovals: true });
      assert.deepEqual(deleteCalls, ['cloud-1018']);
      assert.equal(cloudOrders.has('cloud-1018'), false);
    } finally {
      global.fetch = originalFetch;
    }
  });
});

test('fast order sync pulls an approved WEB order even when its business date is behind the desktop cursor', async () => {
  await withDatabase(async db => {
    const syncUpdatedAt = new Date().toISOString();
    const oldBusinessDate = '2024-01-15T08:00:00.000Z';
    db.setPreference('settings:orders_sync_cursor', '2026-12-04T00:00:00.000Z');
    db.setPreference('settings:orders_sync_update_cursor', '2026-12-04T00:00:00.000Z');
    const order = {
      id: 'web-order-test', userId: 'web-user', orderNumber: 'WEB-TEST-1', customerId: 'online_customer',
      items: [], subtotal: 10, discount: 0, total: 10, paymentMethod: 'Cash', employeeId: 'online_store',
      status: 'Completed', source: 'Online Store', sourceRequestId: 'request-test', date: oldBusinessDate, syncUpdatedAt
    };
    const originalFetch = global.fetch;
    global.fetch = async (url, init = {}) => {
      if (!String(url).includes(':runQuery')) throw new Error(`Unexpected request: ${url}`);
      const query = JSON.parse(init.body).structuredQuery;
      const field = query.where.fieldFilter.field.fieldPath;
      const threshold = query.where.fieldFilter.value.stringValue;
      const value = field === 'syncUpdatedAt' ? order.syncUpdatedAt : order.date;
      const matches = value > threshold;
      const body = matches ? [{ document: {
        name: `projects/p/databases/d/documents/orders/${order.id}`,
        fields: cloudSync.toFirestoreFields(order),
        updateTime: syncUpdatedAt
      } }] : [{ readTime: syncUpdatedAt }];
      return new Response(JSON.stringify(body), { status: 200 });
    };
    try {
      const changed = await cloudSync.pullRecentOrdersFromFirestore(db, null);
      assert.equal(changed, true);
      assert.equal(db.get('orders', order.id).orderNumber, 'WEB-TEST-1');
      assert.equal(db.get('orders', order.id).date, oldBusinessDate);
      assert.equal(db.preferences()['settings:orders_sync_update_cursor'], syncUpdatedAt);
    } finally {
      global.fetch = originalFetch;
    }
  });
});

test('recordLoginLog persists read audit notifications safely without storing raw PINs or passwords', async () => {
  await withDatabase(async db => {
    const pushed = [];
    const broadcasted = [];
    const user = { id: 'u-admin', name: 'Master Admin', email: 'admin@modernhouse.bh', role: 'Admin' };

    const okLog = recordLoginLog({
      db,
      platform: 'Desktop',
      method: 'PIN',
      status: 'Success',
      user,
      broadcastFn: cols => broadcasted.push(cols),
      pushFn: (col, rec) => pushed.push({ col, rec })
    });
    assert.ok(okLog);
    assert.equal(okLog.messageKey, 'auth.login_log');
    assert.equal(okLog.read, true);
    assert.equal(okLog.screen, 'users');
    assert.equal(okLog.messageParams.platform, 'Desktop');
    assert.equal(okLog.messageParams.method, 'PIN');
    assert.equal(okLog.messageParams.status, 'Success');

    const failPin = recordLoginLog({
      db,
      platform: 'Tablet',
      method: 'PIN',
      status: 'Failed',
      identifier: '9876',
      reason: 'Invalid PIN'
    });
    assert.equal(failPin.messageParams.identifier, 'PIN');
    assert.equal(JSON.stringify(failPin).includes('9876'), false);

    const normalized = cloudSync.normalizeForFirestore('notifications', okLog, db);
    assert.equal(normalized.read, true);
    assert.equal(normalized.messageKey, 'auth.login_log');
    assert.equal(normalized.screen, 'users');
    assert.deepEqual(broadcasted, [['notifications']]);
    assert.equal(pushed.length, 1);
  });
});
