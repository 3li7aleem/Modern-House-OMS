const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SYNCED_COLLECTIONS = [
  'products',
  'customers',
  'suppliers',
  'drivers',
  'orders',
  'deliveries',
  'expenses',
  'purchase_orders',
  'repairs',
  'quotations',
  'requests',
  'notifications',
  'contracts',
  'store_config',
  'promotions',
  'coupons',
  'bundles',
  'store_pages',
  'audit_logs'
];

// Collections synced in parent->child dependency order
const PULL_ORDER = [
  'products',
  'customers',
  'suppliers',
  'drivers',
  'orders',
  'deliveries',
  'expenses',
  'purchase_orders',
  'repairs',
  'quotations',
  'requests',
  'notifications',
  'contracts',
  'store_config',
  'promotions',
  'coupons',
  'bundles',
  'store_pages',
  'audit_logs'
];

const INTEGER_FIELDS = new Set([
  'stock',
  'lowStockThreshold',
  'warrantyMonths',
  'loyaltyPoints',
  'points'
]);

let cloudSession = null;
let refreshCredential = null;
let expiresAt = 0;
let refreshInFlight = null;
let cloudSessionRevision = 0;
let cloudIdentity = null;

function loadSupabaseConfig() {
  const candidates = [
    path.join(__dirname, 'supabase-config.json'),
    path.join(__dirname, '..', '..', 'supabase-config.json'),
    ...(process.resourcesPath ? [path.join(process.resourcesPath, 'supabase-config.json')] : [])
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const config = JSON.parse(fs.readFileSync(p, 'utf8'));
        const url = new URL(config.url);
        if (url.protocol === 'https:' && url.hostname.endsWith('.supabase.co') && config.anonKey) return { url: url.origin, anonKey: config.anonKey };
      }
    } catch {}
  }
  return null;
}
const supabaseConfig = loadSupabaseConfig();
const hasCloudConfig = () => Boolean(supabaseConfig || firebaseConfig);

async function supabaseRequest(route, options = {}) {
  if (!supabaseConfig || syncDisabled) throw new Error('Supabase desktop connection is not configured.');
  if (cloudSession && refreshCredential && Date.now() >= expiresAt - 60000) {
    const credential = refreshCredential;
    refreshInFlight ||= (async () => {
      const response = await fetch(new URL('/auth/v1/token?grant_type=refresh_token', supabaseConfig.url), {
        method: 'POST', headers: { apikey: supabaseConfig.anonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: credential }), signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error('Supabase session refresh failed');
      const session = await response.json();
      if (refreshCredential === credential) {
        cloudSession = session.access_token;
        refreshCredential = session.refresh_token;
        expiresAt = Date.now() + Number(session.expires_in || 3600) * 1000;
      }
    })();
    const pending = refreshInFlight;
    try { await pending; } finally { if (refreshInFlight === pending) refreshInFlight = null; }
  }
  const headers = { ...(options.headers || {}), apikey: supabaseConfig.anonKey };
  if (cloudSession) headers.Authorization = `Bearer ${cloudSession}`;
  else headers.Authorization = `Bearer ${supabaseConfig.anonKey}`;
  if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const response = await fetch(new URL(route, supabaseConfig.url), { ...options, headers, signal: options.signal || AbortSignal.timeout(20000) });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Supabase request failed (${response.status})${body ? `: ${body.slice(0, 300)}` : ''}`);
  }
  return response.status === 204 ? null : response.json();
}

function setCloudSession(token) {
  cloudSessionRevision++;
  cloudSession = token;
  refreshCredential = null;
  expiresAt = 0;
  refreshInFlight = null;
  if (!token) cloudIdentity = null;
}

function getCloudIdentity() {
  return cloudIdentity ? { ...cloudIdentity } : null;
}

function isSupabaseConfigured() {
  return Boolean(supabaseConfig);
}

async function createSupabaseStaffAccount({ email, password, name, role }) {
  if (!supabaseConfig || !cloudSession || cloudIdentity?.role !== 'Admin') {
    throw new Error('Only a signed-in Supabase administrator can create staff accounts.');
  }
  const staffRole = role === 'Admin' ? 'Admin' : 'Seller';
  const createdResponse = await fetch(new URL('/auth/v1/signup', supabaseConfig.url), {
    method: 'POST', headers: { apikey: supabaseConfig.anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: String(email || '').trim(), password, data: { full_name: String(name || '').trim() } }),
    signal: AbortSignal.timeout(15000)
  });
  if (!createdResponse.ok) throw new Error('Supabase could not create the staff login. Check whether this email is already registered.');
  const created = await createdResponse.json();
  const user = created?.user || created;
  if (!user?.id) throw new Error('Supabase did not return the new staff account ID.');
  await supabaseRequest('/rest/v1/rpc/link_oms_staff_identity', {
    method: 'POST', body: JSON.stringify({ p_user_id: user.id, p_legacy_staff_id: user.id, p_staff_role: staffRole })
  });
  return { id: user.id, email: user.email || String(email || '').trim(), name: String(name || '').trim(), role: staffRole };
}

async function updateSupabaseStaffRole(legacyStaffId, role) {
  if (!supabaseConfig || !cloudSession || cloudIdentity?.role !== 'Admin') throw new Error('Only a signed-in Supabase administrator can change staff roles.');
  await supabaseRequest('/rest/v1/rpc/set_oms_staff_role', { method: 'POST', body: JSON.stringify({ p_legacy_staff_id: legacyStaffId, p_staff_role: role === 'Admin' ? 'Admin' : 'Seller' }) });
}

async function deactivateSupabaseStaff(legacyStaffId) {
  if (!supabaseConfig || !cloudSession || cloudIdentity?.role !== 'Admin') throw new Error('Only a signed-in Supabase administrator can deactivate staff.');
  await supabaseRequest('/rest/v1/rpc/deactivate_oms_staff_identity', { method: 'POST', body: JSON.stringify({ p_legacy_staff_id: legacyStaffId }) });
}

async function getSupabaseStaffProfile(legacyStaffId) {
  if (!supabaseConfig || !cloudSession || !legacyStaffId) return null;
  const params = new URLSearchParams({ select: 'document_id,data', collection_name: 'eq.users', document_id: `eq.${legacyStaffId}`, limit: '1' });
  const rows = await supabaseRequest(`/rest/v1/oms_records?${params}`);
  return rows?.[0]?.data ? { ...rows[0].data, id: rows[0].document_id } : null;
}

async function signInCloudSession(email, password) {
  setCloudSession(null);
  const revision = cloudSessionRevision;
  if (supabaseConfig && !syncDisabled && String(email).includes('@')) {
    const response = await fetch(new URL('/auth/v1/token?grant_type=password', supabaseConfig.url), {
      method: 'POST', headers: { apikey: supabaseConfig.anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: String(email).trim(), password }), signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) return false;
    const session = await response.json();
    if (revision !== cloudSessionRevision || !session.access_token || !session.refresh_token) return false;
    cloudSession = session.access_token;
    refreshCredential = session.refresh_token;
    expiresAt = Date.now() + Number(session.expires_in || 3600) * 1000;
    try {
      const identity = await supabaseRequest('/rest/v1/rpc/current_staff_identity', { method: 'POST', body: '{}' });
      const row = Array.isArray(identity) ? identity[0] : identity;
      if (!row?.legacy_staff_id || !['Admin', 'Seller'].includes(row.staff_role)) throw new Error('This Supabase account has no active employee role.');
      cloudIdentity = { id: row.legacy_staff_id, role: row.staff_role, email: session.user?.email || String(email).trim(), name: session.user?.user_metadata?.full_name || session.user?.user_metadata?.name || String(email).trim() };
      return true;
    } catch (error) {
      setCloudSession(null);
      throw error;
    }
  }
  if (!firebaseConfig || syncDisabled || !String(email).includes('@')) return false;
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${firebaseConfig.apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) return false;
  const session = await response.json();
  if (revision !== cloudSessionRevision) return false;
  cloudSession = session.idToken;
  refreshCredential = session.refreshToken;
  expiresAt = Date.now() + Number(session.expiresIn) * 1000;
  return Boolean(cloudSession);
}

async function firestoreFetch(url, options = {}) {
  if (supabaseConfig && refreshCredential && Date.now() >= expiresAt - 60000) {
    const credential = refreshCredential;
    refreshInFlight ||= (async () => {
      const response = await fetch(new URL('/auth/v1/token?grant_type=refresh_token', supabaseConfig.url), {
        method: 'POST', headers: { apikey: supabaseConfig.anonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: credential }), signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error('Supabase session refresh failed');
      const session = await response.json();
      if (refreshCredential === credential) {
        cloudSession = session.access_token;
        refreshCredential = session.refresh_token;
        expiresAt = Date.now() + Number(session.expires_in || 3600) * 1000;
      }
    })();
    const pending = refreshInFlight;
    try { await pending; } finally { if (refreshInFlight === pending) refreshInFlight = null; }
  }
  if (refreshCredential && Date.now() >= expiresAt - 60000) {
    const credential = refreshCredential;
    refreshInFlight ||= (async () => {
      const response = await fetch(`https://securetoken.googleapis.com/v1/token?key=${firebaseConfig.apiKey}`, {
        method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: credential }),
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) throw new Error('Firebase session refresh failed');
      const session = await response.json();
      if (refreshCredential === credential) {
        cloudSession = session.id_token;
        refreshCredential = session.refresh_token;
        expiresAt = Date.now() + Number(session.expires_in) * 1000;
      }
    })();
    const pending = refreshInFlight;
    try { await pending; }
    finally { if (refreshInFlight === pending) refreshInFlight = null; }
  }
  const headers = { ...options.headers };
  if (cloudSession) headers.Authorization = `Bearer ${cloudSession}`;
  return fetch(url, { ...options, headers });
}

function loadFirebaseConfig() {
  const candidates = [
    path.join(__dirname, 'firebase-applet-config.json'),
    path.join(__dirname, '..', '..', 'firebase-applet-config.json'),
    ...(process.resourcesPath ? [
      path.join(process.resourcesPath, 'firebase-applet-config.json'),
      path.join(process.resourcesPath, 'app.asar', 'firebase-applet-config.json')
    ] : [])
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        return JSON.parse(fs.readFileSync(p, 'utf8'));
      }
    } catch {}
  }
  return null;
}

const firebaseConfig = loadFirebaseConfig();
let syncInProgress = false;
let syncDisabled = process.env.OMS_DISABLE_CLOUD_SYNC === '1';
let quotaCooldownUntil = 0;

function setCloudSyncDisabled(disabled) {
  syncDisabled = Boolean(disabled);
}

function getFirestoreBaseUrl() {
  if (!firebaseConfig) return null;
  return `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}`;
}

async function getStoreVisitorStats() {
  if (supabaseConfig) {
    const dayParts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bahrain', calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const dayValues = Object.fromEntries(dayParts.map(part => [part.type, part.value]));
    const day = `${dayValues.year}-${dayValues.month}-${dayValues.day}`;
    const params = new URLSearchParams({ select: 'document_id,data', collection_name: 'eq.store_visitor_stats', document_id: `in.(global,day-${day})` });
    const rows = await supabaseRequest(`/rest/v1/oms_records?${params}`, { signal: AbortSignal.timeout(12000) });
    const records = new Map((rows || []).map(row => [row.document_id, row.data]));
    return { total: Number(records.get('global')?.count || 0), today: Number(records.get(`day-${day}`)?.count || 0) };
  }
  const base = getFirestoreBaseUrl();
  if (!base || syncDisabled) throw new Error('Store visitor stats are unavailable while cloud sync is disabled.');
  const readCounter = async id => {
    const response = await firestoreFetch(`${base}/documents/store_visitor_stats/${encodeURIComponent(id)}?key=${firebaseConfig.apiKey}`, {
      signal: AbortSignal.timeout(12000)
    });
    if (response.status === 404) return 0;
    if (!response.ok) throw new Error(`Visitor count query failed (${response.status}).`);
    const data = await response.json();
    return Number(parseFirestoreFields(data.fields).count || 0);
  };
  const dayParts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bahrain', calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const dayValues = Object.fromEntries(dayParts.map(part => [part.type, part.value]));
  const day = `${dayValues.year}-${dayValues.month}-${dayValues.day}`;
  const [total, today] = await Promise.all([readCounter('global'), readCounter(`day-${day}`)]);
  return { total, today };
}

function parseFirestoreValue(val) {
  if (!val || typeof val !== 'object') return null;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) return (val.arrayValue.values || []).map(parseFirestoreValue);
  if ('mapValue' in val) return parseFirestoreFields(val.mapValue.fields || {});
  return null;
}

function parseFirestoreFields(fields) {
  const obj = {};
  if (!fields) return obj;
  for (const [k, v] of Object.entries(fields)) {
    obj[k] = parseFirestoreValue(v);
  }
  return obj;
}

function toFirestoreValue(val, keyName = '') {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { doubleValue: 0 };
    if (INTEGER_FIELDS.has(keyName) || Number.isInteger(val)) {
      return { integerValue: String(Math.round(val)) };
    }
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (val instanceof Date) return { stringValue: val.toISOString() };
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter(v => v !== undefined).map(v => toFirestoreValue(v, ''))
      }
    };
  }
  if (typeof val === 'object') {
    return { mapValue: { fields: toFirestoreFields(val) } };
  }
  return { stringValue: String(val) };
}

function toFirestoreFields(obj) {
  const fields = {};
  if (!obj || typeof obj !== 'object') return fields;
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || k.startsWith('_')) continue;
    fields[k] = toFirestoreValue(v, k);
  }
  return fields;
}

function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      if (value[k] !== undefined) out[k] = sortDeep(value[k]);
    }
    return out;
  }
  return value;
}

function computeContentHash(record, collection = null, db = null) {
  if (!record || typeof record !== 'object') return '';
  const base = collection ? normalizeForFirestore(collection, record, db) : { ...record };
  const clone = { ...base };
  delete clone.id;
  delete clone.createdAt;
  delete clone.updatedAt;
  delete clone.syncUpdatedAt;
  delete clone.updateTime;
  delete clone.createTime;
  delete clone._cloudUpdateTime;
  return crypto.createHash('sha1').update(JSON.stringify(sortDeep(clone))).digest('hex');
}

function toMs(isoOrDate) {
  if (!isoOrDate) return 0;
  const ms = Date.parse(isoOrDate);
  return Number.isFinite(ms) ? ms : 0;
}

function ensureSyncMetaTable(db) {
  if (!db || !db.db) return;
  db.db.exec(`
    CREATE TABLE IF NOT EXISTS cloud_sync_meta (
      collection TEXT NOT NULL,
      id TEXT NOT NULL,
      remote_update_time TEXT,
      local_updated_at TEXT,
      content_hash TEXT,
      tombstone INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (collection, id)
    );
  `);
}

function getSyncMeta(db, collection, id) {
  if (!db || !db.db) return null;
  ensureSyncMetaTable(db);
  return db.db.prepare(
    'SELECT collection, id, remote_update_time, local_updated_at, content_hash, tombstone FROM cloud_sync_meta WHERE collection = ? AND id = ?'
  ).get(collection, id) || null;
}

function setSyncMeta(db, collection, id, { remoteUpdateTime = null, localUpdatedAt = null, contentHash = '', tombstone = 0 }) {
  if (!db || !db.db) return;
  ensureSyncMetaTable(db);
  db.db.prepare(
    `INSERT OR REPLACE INTO cloud_sync_meta (collection, id, remote_update_time, local_updated_at, content_hash, tombstone)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(collection, id, remoteUpdateTime, localUpdatedAt, contentHash, tombstone ? 1 : 0);
}

function deleteSyncMeta(db, collection, id) {
  if (!db || !db.db) return;
  ensureSyncMetaTable(db);
  db.db.prepare('DELETE FROM cloud_sync_meta WHERE collection = ? AND id = ?').run(collection, id);
}

function markLocalDeleted(db, collection, id) {
  if (!db || !db.db || !collection || !id) return;
  const existing = getSyncMeta(db, collection, id);
  if (existing && !existing.tombstone) {
    setSyncMeta(db, collection, id, {
      remoteUpdateTime: existing.remote_update_time,
      localUpdatedAt: new Date().toISOString(),
      contentHash: existing.content_hash,
      tombstone: 1
    });
  }
}

function resolveCustomerName(db, order) {
  if (!order) return 'عميل نقدي';
  if (order.customerId && order.customerId !== 'Walk-in' && order.customerId !== 'walk-in' && order.customerId !== 'cash') {
    try {
      const cust = db?.get ? db.get('customers', order.customerId) : null;
      if (cust && cust.name) return String(cust.name);
    } catch {}
  }
  return order.customerName || 'عميل نقدي';
}

function normalizeForFirestore(collection, record, db = null) {
  const clean = {};
  for (const [k, v] of Object.entries(record || {})) {
    if (v !== undefined && k !== 'id' && !k.startsWith('_')) {
      clean[k] = v;
    }
  }
  const userId = String(clean.userId || 'local-admin');

  switch (collection) {
    case 'products':
      return {
        ...clean,
        userId,
        name: String(clean.name || clean.sku || 'Product').slice(0, 200),
        sku: String(clean.sku ?? '').slice(0, 100),
        barcode: String(clean.barcode ?? '').slice(0, 100),
        category: String(clean.category || 'General').slice(0, 100),
        supplierId: String(clean.supplierId ?? ''),
        purchasePrice: Number(clean.purchasePrice || 0),
        salePrice: Number(clean.salePrice || 0),
        stock: Math.max(0, Math.round(Number(clean.stock || 0))),
        lowStockThreshold: Math.max(0, Math.round(Number(clean.lowStockThreshold ?? 5))),
        status: clean.status === 'Inactive' ? 'Inactive' : 'Active'
      };
    case 'orders':
      return {
        ...clean,
        userId,
        orderNumber: String(clean.orderNumber || record.id || '').slice(0, 100),
        customerId: String(clean.customerId || 'Walk-in'),
        customerName: resolveCustomerName(db, clean),
        items: Array.isArray(clean.items) ? clean.items.slice(0, 100) : [],
        subtotal: Number(clean.subtotal ?? clean.total ?? 0),
        discount: Number(clean.discount ?? 0),
        total: Number(clean.total ?? 0),
        paymentMethod: String(clean.paymentMethod || 'Cash'),
        employeeId: String(clean.employeeId || userId),
        status: String(clean.status || 'Completed'),
        date: String(clean.date || clean.createdAt || new Date().toISOString())
      };
    case 'customers':
      return {
        ...clean,
        userId,
        name: String(clean.name || 'Customer').slice(0, 200),
        phone: String(clean.phone ?? '').slice(0, 30)
      };
    case 'suppliers':
      return {
        ...clean,
        userId,
        name: String(clean.name || 'Supplier').slice(0, 200),
        contactPerson: String(clean.contactPerson || clean.name || '-'),
        phone: String(clean.phone ?? '').slice(0, 30)
      };
    case 'drivers':
      return {
        ...clean,
        userId,
        name: String(clean.name || 'Driver').slice(0, 200)
      };
    case 'deliveries':
      return {
        ...clean,
        userId,
        orderId: String(clean.orderId || ''),
        customerId: String(clean.customerId || 'Walk-in'),
        address: String(clean.address || 'Unknown Address'),
        status: String(clean.status || 'Pending')
      };
    case 'expenses':
      return {
        ...clean,
        userId,
        category: String(clean.category || 'General').slice(0, 100),
        description: String(clean.description || '-').slice(0, 500),
        amount: Number(clean.amount || 0)
      };
    case 'purchase_orders':
      return {
        ...clean,
        userId,
        poNumber: String(clean.poNumber || record.id || ''),
        supplierId: String(clean.supplierId || ''),
        items: Array.isArray(clean.items) ? clean.items : [],
        totalAmount: Number(clean.totalAmount || 0),
        status: String(clean.status || 'Pending')
      };
    case 'notifications':
      return {
        ...clean,
        userId,
        messageKey: String(clean.messageKey || 'notification'),
        read: Boolean(clean.read),
        date: String(clean.date || clean.createdAt || new Date().toISOString()),
        screen: String(clean.screen || 'orders')
      };
    case 'requests':
      return {
        ...clean,
        customerName: String(clean.customerName || 'Customer').slice(0, 200),
        customerPhone: String(clean.customerPhone ?? ''),
        items: Array.isArray(clean.items) ? clean.items : [],
        status: String(clean.status || 'Pending')
      };
    default:
      return { ...clean, userId };
  }
}

async function queryFirestoreCollection(collection, limit = 2000) {
  if (supabaseConfig) {
    if (!cloudSession) return null;
    const pageSize = Math.min(1000, Math.max(1, Number(limit) || 1000));
    const rows = await supabaseRequest(`/rest/v1/oms_records?select=document_id,data,updated_at&collection_name=eq.${encodeURIComponent(collection)}&order=updated_at.asc&limit=${pageSize}`);
    return Array.isArray(rows) ? rows.map(row => ({ id: row.document_id, ...(row.data || {}), _cloudUpdateTime: row.updated_at || null })) : [];
  }
  const base = getFirestoreBaseUrl();
  if (!base || syncDisabled || Date.now() < quotaCooldownUntil) return null;
  const url = `${base}/documents:runQuery?key=${firebaseConfig.apiKey}`;
  const res = await firestoreFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: collection }], limit } })
  });
  if (res.status === 429) {
    quotaCooldownUntil = Date.now() + 15 * 60 * 1000;
    console.warn(`[CloudSync] Firestore 429 Quota reached on ${collection}; pausing cloud sync for 15 minutes.`);
    return null;
  }
  if (!res.ok) return null;
  const data = await res.json();
  if (!Array.isArray(data)) return [];
  return data
    .filter(item => item.document)
    .map(item => ({
      id: item.document.name.split('/').pop(),
      ...parseFirestoreFields(item.document.fields),
      _cloudUpdateTime: item.document.updateTime || item.document.createTime || null
    }));
}

async function queryFirestoreCollectionSince(collection, dateAfter, limit = 2000, fieldPath = 'syncUpdatedAt', timestampCursor = null) {
  if (supabaseConfig) {
    if (!cloudSession) return null;
    const after = timestampCursor?.updatedAt || dateAfter;
    const params = new URLSearchParams({ select: 'document_id,data,updated_at', collection_name: `eq.${collection}`, updated_at: `gt.${after}`, order: 'updated_at.asc', limit: String(Math.min(1000, Math.max(1, Number(limit) || 1000))) });
    const rows = await supabaseRequest(`/rest/v1/oms_records?${params}`);
    return Array.isArray(rows) ? rows.map(row => ({ id: row.document_id, ...(row.data || {}), _cloudUpdateTime: row.updated_at || null })) : [];
  }
  const base = getFirestoreBaseUrl();
  if (!base || syncDisabled || Date.now() < quotaCooldownUntil) return null;
  const url = `${base}/documents:runQuery?key=${firebaseConfig.apiKey}`;
  try {
    const timestampQuery = timestampCursor ? {
      orderBy: [
        { field: { fieldPath }, direction: 'ASCENDING' },
        { field: { fieldPath: '__name__' }, direction: 'ASCENDING' }
      ],
      startAt: {
        before: false,
        values: [
          { timestampValue: dateAfter },
          ...(timestampCursor.id ? [{ referenceValue: `${base.split('/v1/')[1]}/documents/${collection}/${timestampCursor.id}` }] : [])
        ]
      }
    } : {
      where: { fieldFilter: { field: { fieldPath }, op: 'GREATER_THAN', value: { stringValue: dateAfter } } },
      orderBy: [{ field: { fieldPath }, direction: 'ASCENDING' }]
    };
    const res = await firestoreFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: collection }],
          ...timestampQuery,
          limit
        }
      })
    });
    if (res.status === 429) {
      quotaCooldownUntil = Date.now() + 15 * 60 * 1000;
      console.warn('[CloudSync] Firestore quota reached during incremental order sync; retrying after cooldown.');
      return null;
    }
    if (!res.ok) {
      console.warn(`[CloudSync] Incremental ${collection} query failed (${res.status}).`);
      return null;
    }
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data)) return [];
    return data.filter(item => item.document).map(item => ({
      id: item.document.name.split('/').pop(),
      ...parseFirestoreFields(item.document.fields),
      _cloudUpdateTime: item.document.updateTime || item.document.createTime || null
    }));
  } catch (err) {
    console.warn(`[CloudSync] Incremental ${collection} query error:`, err.message);
    return null;
  }
}

async function publishInvoiceShare(token, snapshot) {
  if (supabaseConfig) {
    if (syncDisabled || !cloudSession || !/^[a-f0-9]{48}$/.test(token)) throw new Error('A verified Supabase employee session is required to publish an invoice link.');
    await supabaseRequest('/rest/v1/oms_records?on_conflict=collection_name%2Cdocument_id', {
      method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ collection_name: 'invoice_shares', document_id: token, data: snapshot })
    });
    return;
  }
  const base = getFirestoreBaseUrl();
  if (!base || syncDisabled || !cloudSession || !/^[a-f0-9]{48}$/.test(token)) {
    throw new Error('A verified Firebase session is required to publish an invoice link.');
  }
  const response = await firestoreFetch(`${base}/documents/invoice_shares?documentId=${token}&key=${firebaseConfig.apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: toFirestoreFields(snapshot) }),
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error('Could not publish the invoice link.');
}

async function pushRecordToFirestore(collection, record, db = null) {
  if (supabaseConfig) {
    if (syncDisabled || !cloudSession || !record || !record.id) return { ok: false, skipped: true };
    try {
      const normalized = normalizeForFirestore(collection, record, db);
      if (collection === 'orders' || collection === 'requests') normalized.syncUpdatedAt = new Date().toISOString();
      delete normalized._cloudUpdateTime;
      delete normalized.id;
      const params = new URLSearchParams({ on_conflict: 'collection_name,document_id' });
      await supabaseRequest(`/rest/v1/oms_records?${params}`, {
        method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({ collection_name: collection, document_id: String(record.id), data: normalized })
      });
      const remoteUpdateTime = new Date().toISOString();
      if (db?.db) setSyncMeta(db, collection, String(record.id), { remoteUpdateTime, localUpdatedAt: record.updatedAt || record.createdAt || remoteUpdateTime, contentHash: computeContentHash(normalized, collection, db), tombstone: 0 });
      return { ok: true, remoteUpdateTime };
    } catch (err) { console.warn(`[CloudSync] Supabase push failed ${collection}/${record.id}:`, err.message); return { ok: false, error: err.message }; }
  }
  const base = getFirestoreBaseUrl();
  if (!base || syncDisabled || !record || !record.id) return { ok: false, skipped: true };


  try {
    const docId = String(record.id);
    const normalized = normalizeForFirestore(collection, record, db);
    if (collection === 'orders' || collection === 'requests') normalized.syncUpdatedAt = new Date().toISOString();
    const fields = toFirestoreFields(normalized);
    if (collection === 'products') fields.updatedAt = { timestampValue: new Date().toISOString() };
    const url = `${base}/documents/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}?key=${firebaseConfig.apiKey}`;
    const res = await firestoreFetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields })
    });

    if (res.ok) {
      const savedDoc = await res.json().catch(() => null);
      const remoteUpdateTime = savedDoc?.updateTime || new Date().toISOString();
      if (db && db.db) {
        setSyncMeta(db, collection, docId, {
          remoteUpdateTime,
          localUpdatedAt: record.updatedAt || record.createdAt || new Date().toISOString(),
          contentHash: computeContentHash(normalized, collection, db),
          tombstone: 0
        });
      }
      return { ok: true, remoteUpdateTime };
    }

    const errText = await res.text().catch(() => '');
    if (res.status === 429) {
      quotaCooldownUntil = Date.now() + 15 * 60 * 1000;
      console.warn(`[CloudSync] Firestore 429 Quota reached pushing ${collection}/${docId}; pausing background sync for 15m.`);
      return { ok: false, status: 429 };
    }
    if (res.status === 403 && (collection === 'contracts' || collection === 'requests')) {

      console.warn(`[CloudSync] Firestore rules require authentication for ${collection} writes (${res.status}); skipping unauthenticated pushes for this session.`);
      return { ok: false, status: res.status, permissionDenied: true };
    }
    console.warn(`[CloudSync] Push failed ${collection}/${docId} (${res.status}):`, errText.slice(0, 200));
    return { ok: false, status: res.status };
  } catch (err) {
    console.warn(`[CloudSync] Push network error ${collection}/${record?.id}:`, err.message);
    return { ok: false, error: err.message };
  }
}

async function deleteRecordFromFirestore(collection, docId, db = null) {
  if (supabaseConfig) {
    if (syncDisabled || !cloudSession || !collection || !docId) return false;
    try {
      const params = new URLSearchParams({ collection_name: `eq.${collection}`, document_id: `eq.${docId}` });
      await supabaseRequest(`/rest/v1/oms_records?${params}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      if (db?.db) deleteSyncMeta(db, collection, docId);
      return true;
    } catch (err) { console.warn(`[CloudSync] Supabase delete failed ${collection}/${docId}:`, err.message); return false; }
  }
  const base = getFirestoreBaseUrl();
  if (!base || syncDisabled || !collection || !docId) return false;
  try {
    const url = `${base}/documents/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}?key=${firebaseConfig.apiKey}`;
    const res = await firestoreFetch(url, { method: 'DELETE' });
    if (res.ok || res.status === 404) {
      if (db && db.db) deleteSyncMeta(db, collection, docId);
      return true;
    }
    if (res.status === 403 && (collection === 'contracts' || collection === 'requests')) {
      return false;
    }
    console.warn(`[CloudSync] Delete failed ${collection}/${docId} (${res.status})`);
    return false;
  } catch (err) {
    console.warn(`[CloudSync] Delete network error ${collection}/${docId}:`, err.message);
    return false;
  }
}

async function syncOrderToFirestore(order, db = null) {
  const result = await pushRecordToFirestore('orders', order, db);
  return Boolean(result && result.ok);
}

async function syncProductStockToFirestore(productId, newStock, db = null) {
  if (supabaseConfig) {
    if (!productId || !cloudSession) return false;
    try {
      const params = new URLSearchParams({ select: 'data', collection_name: 'eq.products', document_id: `eq.${productId}`, limit: '1' });
      const rows = await supabaseRequest(`/rest/v1/oms_records?${params}`);
      if (!rows?.[0]) return false;
      const product = { ...rows[0].data, stock: Math.max(0, Math.round(Number(newStock || 0))), updatedAt: new Date().toISOString() };
      await supabaseRequest(`/rest/v1/oms_records?collection_name=eq.products&document_id=eq.${encodeURIComponent(productId)}`, { method: 'PATCH', body: JSON.stringify({ data: product }) });
      const localProd = db?.get ? db.get('products', productId) : null;
      if (localProd && db?.db) setSyncMeta(db, 'products', productId, { remoteUpdateTime: new Date().toISOString(), localUpdatedAt: localProd.updatedAt || localProd.createdAt || null, contentHash: computeContentHash(localProd, 'products', db), tombstone: 0 });
      return true;
    } catch (err) { console.warn(`[CloudSync] Supabase stock sync failed for ${productId}:`, err.message); return false; }
  }
  const base = getFirestoreBaseUrl();
  if (!base || syncDisabled || !productId) return false;
  try {
    const patchUrl = `${base}/documents/products/${encodeURIComponent(productId)}?updateMask.fieldPaths=stock&updateMask.fieldPaths=updatedAt&key=${firebaseConfig.apiKey}`;
    const safeStock = Math.max(0, Math.round(Number(newStock || 0)));
    const res = await firestoreFetch(patchUrl, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          stock: { integerValue: String(safeStock) },
          updatedAt: { timestampValue: new Date().toISOString() }
        }
      })
    });
    if (res.ok) {
      const savedDoc = await res.json().catch(() => null);
      if (db && db.db) {
        const localProd = db.get ? db.get('products', productId) : null;
        if (localProd) {
          setSyncMeta(db, 'products', productId, {
            remoteUpdateTime: savedDoc?.updateTime || new Date().toISOString(),
            localUpdatedAt: localProd.updatedAt || localProd.createdAt || null,
            contentHash: computeContentHash(localProd, 'products', db),
            tombstone: 0
          });
        }
      }
      return true;
    }
  } catch (err) {
    console.warn(`[CloudSync] Stock sync error for ${productId}:`, err.message);
  }
  return false;
}

function getNextOrderNumber(cloudOrders, localOrders) {
  let maxSeq = 1000;
  for (const list of [cloudOrders, localOrders]) {
    for (const o of list || []) {
      const m = String(o?.orderNumber || '').match(/(\d+)/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n >= maxSeq && n < 999999) maxSeq = n;
      }
    }
  }
  return `ORD-${maxSeq + 1}`;
}

async function syncCollectionBidirectional(collection, db, { pushLocal = true, reconcileRemovals = true, cloudDocs: suppliedCloudDocs = null } = {}) {
  if (!hasCloudConfig() || syncDisabled || !db || !db.db) return false;
  ensureSyncMetaTable(db);

  const cloudDocs = suppliedCloudDocs || await queryFirestoreCollection(collection, 2000);
  if (!cloudDocs || !db || !db.db) return false;

  const cloudMap = new Map(cloudDocs.map(d => [d.id, d]));
  const localRows = db.db.prepare('SELECT id, data FROM records WHERE collection = ?').all(collection);
  const localMap = new Map();
  for (const r of localRows) {
    try {
      const parsed = JSON.parse(r.data);
      if (parsed && parsed.id) localMap.set(parsed.id, parsed);
    } catch {}
  }

  const upsertStmt = db.db.prepare('INSERT OR REPLACE INTO records (collection, id, data) VALUES (?, ?, ?)');
  const deleteStmt = db.db.prepare('DELETE FROM records WHERE collection = ? AND id = ?');

  let localChangedCount = 0;

  // 1. Handle records present in Cloud
  for (const cloudDoc of cloudDocs) {
    if (!db || !db.db) return false;
    const id = cloudDoc.id;
    const remoteUpdateTime = cloudDoc._cloudUpdateTime || null;
    const cleanCloud = { ...cloudDoc };
    delete cleanCloud._cloudUpdateTime;

    const meta = getSyncMeta(db, collection, id);
    const localDoc = localMap.get(id);

    // If locally deleted tombstone exists, propagate deletion to Cloud
    if (!localDoc && meta && meta.tombstone === 1) {
      if (collection !== "requests") {
        await deleteRecordFromFirestore(collection, id, db);
        continue;
      }
      deleteSyncMeta(db, collection, id);
    }

    const cloudHash = computeContentHash(cleanCloud, collection, db);

    if (!localDoc) {
      // Newly created in Cloud -> Pull to SQLite
      upsertStmt.run(collection, id, JSON.stringify(cleanCloud));
      setSyncMeta(db, collection, id, {
        remoteUpdateTime,
        localUpdatedAt: cleanCloud.updatedAt || cleanCloud.createdAt || null,
        contentHash: cloudHash,
        tombstone: 0
      });
      localMap.set(id, cleanCloud);
      localChangedCount++;
      continue;
    }

    const localHash = computeContentHash(localDoc, collection, db);
    const localUpdatedAt = localDoc.updatedAt || localDoc.createdAt || localDoc.date || null;

    if (localHash === cloudHash) {
      if (!meta || meta.remote_update_time !== remoteUpdateTime || meta.content_hash !== cloudHash) {
        setSyncMeta(db, collection, id, {
          remoteUpdateTime,
          localUpdatedAt,
          contentHash: cloudHash,
          tombstone: 0
        });
      }
      continue;
    }

    const cloudTs = toMs(cleanCloud.updatedAt || remoteUpdateTime || cleanCloud.createdAt || cleanCloud.date);
    const localTs = toMs(localDoc.updatedAt || localDoc.createdAt || localDoc.date);

    const cloudChangedSinceSync = !meta || (remoteUpdateTime && remoteUpdateTime !== meta.remote_update_time && cloudHash !== meta.content_hash);
    const localChangedSinceSync = Boolean(meta && (localHash !== meta.content_hash || (localUpdatedAt && localUpdatedAt !== meta.local_updated_at)));

    let winner = 'cloud';
    if (!meta) {
      // First-time link: prefer whichever timestamp is strictly newer (except keep cloud customerName intact unless local newer)
      winner = localTs > cloudTs ? 'local' : 'cloud';
    } else if (localChangedSinceSync && !cloudChangedSinceSync) {
      winner = 'local';
    } else if (cloudChangedSinceSync && !localChangedSinceSync) {
      winner = 'cloud';
    } else if (localChangedSinceSync && cloudChangedSinceSync) {
      winner = localTs > cloudTs ? 'local' : 'cloud';
    }

    if (winner === 'cloud') {
      // Merge cleanly: keep any enriched fields on Cloud, ensure id matches
      const merged = { ...cleanCloud, id };
      upsertStmt.run(collection, id, JSON.stringify(merged));
      setSyncMeta(db, collection, id, {
        remoteUpdateTime,
        localUpdatedAt: merged.updatedAt || merged.createdAt || null,
        contentHash: cloudHash,
        tombstone: 0
      });
      localMap.set(id, merged);
      localChangedCount++;
    } else if (pushLocal) {
      await pushRecordToFirestore(collection, localDoc, db);
    }
  }

  // 2. Handle records present ONLY in Local SQLite
  const allCloudOrders = collection === 'orders' ? cloudDocs : null;
  for (const [id, localDoc] of localMap.entries()) {
    if (!db || !db.db) return false;
    if (cloudMap.has(id)) continue;

    const meta = getSyncMeta(db, collection, id);
    if (meta && meta.tombstone === 0) {
      // Was previously synced from/to Cloud, and is now gone from Cloud -> Deleted remotely
      if (reconcileRemovals) {
        deleteStmt.run(collection, id);
        deleteSyncMeta(db, collection, id);
        localChangedCount++;
      }
      continue;
    }

    if (meta && meta.tombstone === 1 && reconcileRemovals) {
      deleteSyncMeta(db, collection, id);
      continue;
    }

    if (!pushLocal) continue;

    // Never synced to Cloud yet -> push new local record!
    let recordToPush = localDoc;
    if (collection === 'orders') {
      const duplicateNumInCloud = allCloudOrders.some(co => co.id !== id && co.orderNumber && co.orderNumber === localDoc.orderNumber);
      if (duplicateNumInCloud) {
        const nextNum = getNextOrderNumber(allCloudOrders, [...localMap.values()]);
        recordToPush = { ...localDoc, orderNumber: nextNum, updatedAt: new Date().toISOString() };
        upsertStmt.run('orders', id, JSON.stringify(recordToPush));
        allCloudOrders.push(recordToPush);
        localMap.set(id, recordToPush);
        localChangedCount++;
      }
    }

    // Never push an obvious legacy duplicate product whose SKU is already in Cloud under a different ID
    if (collection === 'products' && localDoc.sku && cloudDocs.some(cd => cd.sku === localDoc.sku)) {
      continue;
    }

    await pushRecordToFirestore(collection, recordToPush, db);
  }

  return localChangedCount > 0;
}

async function pullOrdersFromFirestore(db, win, broadcastFn = null) {
  const changed = await syncCollectionBidirectional('orders', db, { pushLocal: false, reconcileRemovals: true });
  if (changed) {
    if (win && !win.isDestroyed()) win.webContents.send('oms:changed', 'orders');
    if (typeof broadcastFn === 'function') broadcastFn(['orders']);
  }
  return changed;
}

async function pullRecentOrdersFromFirestore(db, win, broadcastFn = null) {
  if (!hasCloudConfig() || syncDisabled || !db || !db.db) return false;
  const updateCursorKey = 'settings:orders_sync_update_cursor';
  const legacyCursorKey = 'settings:orders_sync_cursor';
  const updateCursor = db.preferences?.()[updateCursorKey] || '1970-01-01T00:00:00.000Z';
  const legacyCursor = db.preferences?.()[legacyCursorKey] || '1970-01-01T00:00:00.000Z';
  const updateCursorMs = Date.parse(updateCursor) || 0;
  const legacyCursorMs = Date.parse(legacyCursor) || 0;
  const [recentOrdersByUpdate, legacyOrders] = await Promise.all([
    queryFirestoreCollectionSince('orders', new Date(Math.max(0, updateCursorMs - 5000)).toISOString(), 2000),
    queryFirestoreCollectionSince('orders', new Date(Math.max(0, legacyCursorMs - 5000)).toISOString(), 2000, 'date')
  ]);
  const recentOrders = recentOrdersByUpdate && legacyOrders
    ? [...new Map([...legacyOrders, ...recentOrdersByUpdate].map(order => [order.id, order])).values()]
    : (recentOrdersByUpdate || legacyOrders);
  if (!recentOrders) return false;

  const changed = await syncCollectionBidirectional('orders', db, {
    pushLocal: false,
    reconcileRemovals: false,
    cloudDocs: recentOrders
  });
  const latestOrderUpdate = recentOrdersByUpdate?.reduce((latest, order) => {
    const orderDate = Date.parse(order.syncUpdatedAt || '');
    return Number.isFinite(orderDate) ? Math.max(latest, orderDate) : latest;
  }, 0);
  if (latestOrderUpdate) db.setPreference(updateCursorKey, new Date(latestOrderUpdate).toISOString());
  const latestLegacyOrderDate = legacyOrders?.reduce((latest, order) => {
    const orderDate = Date.parse(order.date || '');
    return Number.isFinite(orderDate) ? Math.max(latest, orderDate) : latest;
  }, 0);
  if (latestLegacyOrderDate) db.setPreference(legacyCursorKey, new Date(latestLegacyOrderDate).toISOString());
  if (changed) {
    if (win && !win.isDestroyed()) win.webContents.send('oms:changed', 'orders');
    if (typeof broadcastFn === 'function') broadcastFn(['orders']);
  }
  return changed;
}

async function pullRecentRequestsFromFirestore(db, win, broadcastFn = null) {
  if (!hasCloudConfig() || syncDisabled || !db || !db.db) return false;
  const updateCursorKey = 'settings:requests_sync_update_cursor';
  const legacyCursorKey = 'settings:requests_sync_cursor';
  const updateCursor = db.preferences?.()[updateCursorKey] || '1970-01-01T00:00:00.000Z';
  const legacyCursor = db.preferences?.()[legacyCursorKey] || '1970-01-01T00:00:00.000Z';
  const updateCursorMs = Date.parse(updateCursor) || 0;
  const legacyCursorMs = Date.parse(legacyCursor) || 0;
  const [recentRequestsByUpdate, legacyRequests] = await Promise.all([
    queryFirestoreCollectionSince('requests', new Date(Math.max(0, updateCursorMs - 5000)).toISOString(), 2000),
    queryFirestoreCollectionSince('requests', new Date(Math.max(0, legacyCursorMs - 5000)).toISOString(), 2000, 'date')
  ]);
  const recentRequests = recentRequestsByUpdate && legacyRequests
    ? [...new Map([...legacyRequests, ...recentRequestsByUpdate].map(request => [request.id, request])).values()]
    : (recentRequestsByUpdate || legacyRequests);
  if (!recentRequests) return false;

  const changed = await syncCollectionBidirectional('requests', db, {
    pushLocal: false,
    reconcileRemovals: false,
    cloudDocs: recentRequests
  });
  const latestRequestUpdate = recentRequestsByUpdate?.reduce((latest, request) => {
    const requestDate = Date.parse(request.syncUpdatedAt || '');
    return Number.isFinite(requestDate) ? Math.max(latest, requestDate) : latest;
  }, 0);
  if (latestRequestUpdate) db.setPreference(updateCursorKey, new Date(latestRequestUpdate).toISOString());
  const latestLegacyRequestDate = legacyRequests?.reduce((latest, request) => {
    const requestDate = Date.parse(request.date || '');
    return Number.isFinite(requestDate) ? Math.max(latest, requestDate) : latest;
  }, 0);
  if (latestLegacyRequestDate) db.setPreference(legacyCursorKey, new Date(latestLegacyRequestDate).toISOString());
  if (changed) {
    if (win && !win.isDestroyed()) win.webContents.send('oms:changed', 'requests');
    if (typeof broadcastFn === 'function') broadcastFn(['requests']);
  }
  return changed;
}

let productPullInFlight = null;

function syncProductsBidirectional(db, win, broadcastFn = null) {
  if (productPullInFlight) return productPullInFlight;
  productPullInFlight = pullChangedProducts(db, win, broadcastFn).finally(() => { productPullInFlight = null; });
  return productPullInFlight;
}

async function pullChangedProducts(db, win, broadcastFn) {
  if (!db?.db) return false;
  const key = 'settings:products_sync_cursor';
  let cursor = { updatedAt: '1970-01-01T00:00:00Z', id: null };
  try {
    const saved = JSON.parse(db.preferences()[key] || 'null');
    if (saved?.id && Number.isFinite(Date.parse(saved.updatedAt))) cursor = saved;
  } catch { /* Start from the first timestamped product if the saved cursor is invalid. */ }
  const products = await queryFirestoreCollectionSince('products', cursor.updatedAt, 500, 'updatedAt', cursor);
  if (!products?.length) return false;
  // A delta page cannot establish that other products were deleted.
  const changed = await syncCollectionBidirectional('products', db, {
    pushLocal: false, reconcileRemovals: false, cloudDocs: products
  });
  const last = products.at(-1);
  db.setPreference(key, JSON.stringify({ updatedAt: last.updatedAt, id: last.id }));
  if (changed) {
    if (win && !win.isDestroyed()) win.webContents.send('oms:changed', 'products');
    if (typeof broadcastFn === 'function') broadcastFn(['products']);
  }
  return changed;
}

async function syncAllLocalOrders(db) {
  // Push only unsynced or locally modified orders instead of blindly overwriting every Cloud order
  await syncCollectionBidirectional('orders', db, { pushLocal: true, reconcileRemovals: false });
}

async function syncMutationToFirestore({ method, collection, args = [], result, db, previousOrder = null }) {
  if (!hasCloudConfig() || syncDisabled) return;
  try {
    switch (method) {
      case 'create':
      case 'update':
        if (result && result.id && SYNCED_COLLECTIONS.includes(collection)) {
          await pushRecordToFirestore(collection, result, db);
        }
        break;
      case 'delete':
        if (collection && args[1] && SYNCED_COLLECTIONS.includes(collection)) {
          await deleteRecordFromFirestore(collection, args[1], db);
        }
        break;
      case 'saveOrder':
        if (result && result.id) {
          await pushRecordToFirestore('orders', result, db);
          const touchedPids = new Set();
          for (const it of (result.items || [])) {
            if (it?.productId && !it.productId.startsWith('custom_')) touchedPids.add(it.productId);
          }
          for (const it of (previousOrder?.items || [])) {
            if (it?.productId && !it.productId.startsWith('custom_')) touchedPids.add(it.productId);
          }
          for (const pid of touchedPids) {
            const prod = db.get('products', pid);
            if (prod) await syncProductStockToFirestore(prod.id, prod.stock, db);
          }
          // Push linked deliveries created/updated during saveOrder
          const deliveries = (db.list('deliveries') || []).filter(d => d.orderId === result.id);
          for (const d of deliveries) {
            await pushRecordToFirestore('deliveries', d, db);
          }
          // Push linked quotation / request updates if passed in options
          const opts = args[1] || {};
          if (opts.quotationId) {
            const q = db.get('quotations', opts.quotationId);
            if (q) await pushRecordToFirestore('quotations', q, db);
          }
          if (opts.requestId) {
            const r = db.get('requests', opts.requestId);
            if (r) await pushRecordToFirestore('requests', r, db);
          }
          // Push newly created notifications from the last few seconds
          const recentCut = Date.now() - 10000;
          const notifs = (db.list('notifications') || []).filter(n => toMs(n.date || n.createdAt) >= recentCut);
          for (const n of notifs) {
            await pushRecordToFirestore('notifications', n, db);
          }
        }
        break;
      case 'deleteOrder':
        if (result && result.id) {
          await deleteRecordFromFirestore('orders', result.id, db);
          if (Array.isArray(result.items)) {
            const seenPids = new Set();
            for (const it of result.items) {
              if (it?.productId && !it.productId.startsWith('custom_') && !seenPids.has(it.productId)) {
                seenPids.add(it.productId);
                const prod = db.get('products', it.productId);
                if (prod) await syncProductStockToFirestore(prod.id, prod.stock, db);
              }
            }
          }
          if (previousOrder && Array.isArray(previousOrder.deliveries)) {
            for (const delId of previousOrder.deliveries) {
              await deleteRecordFromFirestore('deliveries', delId, db);
            }
          }
        }
        break;
      case 'receivePurchaseOrder':
        if (result && result.id) {
          await pushRecordToFirestore('purchase_orders', result, db);
          if (Array.isArray(result.items)) {
            const seenPids = new Set();
            for (const it of result.items) {
              if (it?.productId && !seenPids.has(it.productId)) {
                seenPids.add(it.productId);
                const prod = db.get('products', it.productId);
                if (prod) await syncProductStockToFirestore(prod.id, prod.stock, db);
              }
            }
          }
        }
        break;
    }
  } catch (err) {
    console.warn(`[CloudSync] syncMutationToFirestore (${method}) error:`, err.message);
  }
}

async function syncBidirectional(db, win, broadcastFn = null, { reconcileProducts = true } = {}) {
  if (Date.now() < quotaCooldownUntil) {
    return { ok: false, skipped: true, reason: 'firestore-quota', retryAt: new Date(quotaCooldownUntil).toISOString(), changedCollections: [] };
  }
  if (!cloudSession) return { ok: false, skipped: true, reason: 'employee-sign-in-required', changedCollections: [] };
  if (syncInProgress || syncDisabled || !hasCloudConfig() || !db || !db.db) {
    return { skipped: true, changedCollections: [] };
  }
  syncInProgress = true;
  const changedCollections = [];
  try {
    for (const col of PULL_ORDER) {
      if (Date.now() < quotaCooldownUntil) break;
      if (col === 'products' && !reconcileProducts) continue;
      const changed = await syncCollectionBidirectional(col, db, { pushLocal: true, reconcileRemovals: true });
      if (changed) {
        changedCollections.push(col);
        if (win && !win.isDestroyed()) {
          win.webContents.send('oms:changed', col);
        }
      }
    }
    if (changedCollections.length > 0 && typeof broadcastFn === 'function') {
      broadcastFn(changedCollections);
    }
    if (Date.now() < quotaCooldownUntil) {
      return { ok: false, reason: 'firestore-quota', retryAt: new Date(quotaCooldownUntil).toISOString(), changedCollections };
    }
    return { ok: true, changedCollections };
  } catch (e) {
    console.warn('[CloudSync] Bidirectional sync cycle error:', e.message);
    return { ok: false, error: e.message, changedCollections };
  } finally {
    syncInProgress = false;
  }
}

module.exports = {
  publishInvoiceShare,
  setCloudSession,
  signInCloudSession,
  getCloudIdentity,
  isSupabaseConfigured,
  createSupabaseStaffAccount,
  updateSupabaseStaffRole,
  deactivateSupabaseStaff,
  getSupabaseStaffProfile,
  SYNCED_COLLECTIONS,
  syncOrderToFirestore,
  syncProductStockToFirestore,
  syncAllLocalOrders,
  pullOrdersFromFirestore,
  pullRecentOrdersFromFirestore,
  pullRecentRequestsFromFirestore,
  getStoreVisitorStats,
  syncProductsBidirectional,
  syncCollectionBidirectional,
  pushRecordToFirestore,
  deleteRecordFromFirestore,
  markLocalDeleted,
  syncMutationToFirestore,
  syncBidirectional,
  setCloudSyncDisabled,
  parseFirestoreFields,
  toFirestoreFields,
  normalizeForFirestore,
  computeContentHash,
  ensureSyncMetaTable
};
