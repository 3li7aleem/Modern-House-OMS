import { 
  collection, 
  doc, 
  addDoc, 
  setDoc, 
  updateDoc, 
  deleteDoc, 
  onSnapshot, 
  query, 
  orderBy, 
  limit,
  getDoc,
  getDocs,
  getDocsFromServer,
  increment,
  runTransaction,
  where,
  writeBatch,
  Timestamp,
  serverTimestamp
} from 'firebase/firestore';
import { 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  signOut, 
  onAuthStateChanged,
  onIdTokenChanged,
  sendPasswordResetEmail as firebaseSendPasswordResetEmail,
  User as FirebaseUser,
  getAuth,
  signInAnonymously
} from 'firebase/auth';
import { initializeApp, deleteApp } from 'firebase/app';
import { getDownloadURL, getStorage, ref as storageRef, uploadBytes } from 'firebase/storage';
import app, { db, auth, firebaseConfig } from './firebase';
import { compressAndResizeImage } from './utils/imageUtils';
import { buildOrderVerificationToken } from '../lib/invoiceCrypto';
import {
  createSupabaseStaffAccount,
  deactivateSupabaseStaff,
  setSupabaseStaffRole,
  signInSupabaseStaff,
  supabaseStaffAuth,
} from './supabaseStaffAuth';
import {
  createSupabaseRecord,
  deleteSupabaseRecord,
  getSupabaseRecord,
  getPublicInvoiceShare,
  listSupabaseRecords,
  saveSupabaseRecord,
  subscribeSupabaseCollection,
} from './supabaseRecords';
import { 
  Product, Order, Customer, Expense, Supplier, Driver, Delivery, User, PurchaseOrder, AppNotification, Request, RepairInvoice, Quotation, KitchenContract 
} from '../types';

// Operation Types for error handling
enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

const useSupabaseData = import.meta.env.VITE_OMS_DATA_BACKEND === 'supabase';

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errMessage = error instanceof Error ? error.message : String(error);
  const errorCode = (error as any)?.code;

  const errInfo: FirestoreErrorInfo = {
    error: errMessage,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
    },
    operationType,
    path
  };

  // If offline or permission-denied on optional live snapshot listener, warn gracefully instead of crashing
  if (errorCode === 'unavailable' || errorCode === 'permission-denied' || errMessage.includes('offline') || errMessage.includes('Could not reach Cloud Firestore')) {
    console.warn('Firestore listener notice:', errorCode || errMessage, path);
    if (operationType === OperationType.LIST) {
      return; // Do not throw to avoid unhandled rejection in live snapshot listener
    }
  }

  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Helper to convert Firestore data to our app types
const convertDoc = <T>(doc: any): T => {
  const data = doc.data();
  // Convert timestamps to ISO strings if needed
  const result = { ...data, id: doc.id };
  return result as T;
};

/**
 * Loading user's data with Realtime subscriptions
 */
export const subscribeToCollection = <T,>(
  collectionName: string,
  setter: (data: T[]) => void,
  orderField?: string,
  maxDocuments?: number
) => {
  if (useSupabaseData) return subscribeSupabaseCollection<T>(collectionName, setter);
  let q = query(collection(db, collectionName));
  if (orderField) {
    q = query(q, orderBy(orderField, 'desc'));
  }
  if (maxDocuments !== undefined) q = query(q, limit(maxDocuments));

  const unsubscribe = onSnapshot(q, (snapshot) => {
    const data = snapshot.docs.map(doc => convertDoc<T>(doc));
    setter(data);
  }, (error) => {
    handleFirestoreError(error, OperationType.LIST, collectionName);
  });

  return unsubscribe;
};

/**
 * Safely resolves the active user ID from Firebase Auth, passed payload, or stored PIN session.
 * Guarantees a non-undefined string to prevent Firestore "Unsupported field value: undefined" errors.
 */
export const getActiveUserId = (payloadUserId?: string): string => {
  if (auth.currentUser?.uid) {
    return auth.currentUser.uid;
  }
  if (payloadUserId && typeof payloadUserId === 'string' && payloadUserId.trim()) {
    return payloadUserId.trim();
  }
  if (typeof window !== 'undefined') {
    const storedPinUid = localStorage.getItem('oms_pin_session_uid');
    if (storedPinUid && storedPinUid.trim()) {
      return storedPinUid.trim();
    }
  }
  return 'system_admin';
};

/**
 * Deeply sanitizes an object before writing to Firestore by removing any undefined keys
 * or nullish invalid values while preserving Dates, Timestamps, and FieldValues.
 */
export const sanitizeFirestoreData = <T = any>(data: T): T => {
  if (data === undefined) {
    return null as any;
  }
  if (data === null) {
    return null as any;
  }
  if (Array.isArray(data)) {
    return data
      .filter(item => item !== undefined)
      .map(item => sanitizeFirestoreData(item)) as any;
  }
  if (typeof data === 'object') {
    // Check if it's a special Firestore type (Timestamp, FieldValue sentinel) or Date
    if (
      data instanceof Date ||
      data instanceof Timestamp ||
      ('_methodName' in (data as any)) ||
      (typeof (data as any).toMillis === 'function')
    ) {
      return data;
    }

    const cleanObj: Record<string, any> = {};
    for (const [key, value] of Object.entries(data as Record<string, any>)) {
      if (value !== undefined) {
        cleanObj[key] = sanitizeFirestoreData(value);
      }
    }
    return cleanObj as any;
  }
  return data;
};

/**
 * Ensures that any data URL image in the payload is compressed down to a safe size (< 90KB)
 * so that the Firestore document never approaches the 1MB document limit.
 */
export const ensureSafePayloadImages = async <T extends Record<string, any>>(obj: T): Promise<T> => {
  if (!obj || typeof obj !== 'object') return obj;
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (typeof val === 'string' && val.startsWith('data:image') && val.length > 70000) {
      try {
        const isAvatar = key === 'imageUrl' || key === 'profileImage';
        obj[key as keyof T] = await compressAndResizeImage(val, {
          maxWidth: isAvatar ? 320 : 800,
          maxHeight: isAvatar ? 320 : 800,
          quality: 0.8,
          maxBytes: isAvatar ? 80 * 1024 : 180 * 1024,
        }) as any;
      } catch (err) {
        console.warn('Image payload optimization skipped:', err);
      }
    }
  }
  return obj;
};

/**
 * CRUD Helpers
 */
export const createItem = async (collectionName: string, payload: any) => {
  try {
    const safePayload = await ensureSafePayloadImages({ ...(payload || {}) });
    if (useSupabaseData) {
      const now = new Date().toISOString();
      const data = {
        ...safePayload,
        createdAt: safePayload.createdAt || now,
        updatedAt: now,
        ...(['orders', 'requests'].includes(collectionName) ? { syncUpdatedAt: now } : {}),
      };
      return await createSupabaseRecord(collectionName, data);
    }
    const userId = getActiveUserId(safePayload.userId);
    const docData = sanitizeFirestoreData({
      ...safePayload,
      userId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      ...(['orders', 'requests'].includes(collectionName) ? { syncUpdatedAt: new Date().toISOString() } : {}),
    });
    const docRef = await addDoc(collection(db, collectionName), docData);
    return { id: docRef.id, ...safePayload, userId };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, collectionName);
  }
};

export const updateItem = async (collectionName: string, id: string, payload: any) => {
  try {
    if (useSupabaseData) {
      const safePayload = await ensureSafePayloadImages({ ...payload });
      const now = new Date().toISOString();
      return await saveSupabaseRecord(collectionName, id, {
        ...safePayload,
        updatedAt: now,
        ...(['orders', 'requests'].includes(collectionName) ? { syncUpdatedAt: now } : {}),
      });
    }
    const docRef = doc(db, collectionName, id);
    const safePayload = await ensureSafePayloadImages({ ...payload });
    const sanitizedPayload = sanitizeFirestoreData({
      ...safePayload,
      updatedAt: serverTimestamp(),
      ...(['orders', 'requests'].includes(collectionName) ? { syncUpdatedAt: new Date().toISOString() } : {}),
    });
    if ('id' in sanitizedPayload) {
      delete sanitizedPayload.id;
    }
    await updateDoc(docRef, sanitizedPayload);
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${collectionName}/${id}`);
  }
};

export const StoreVisitorService = {
  recordVisit: async () => {
    const dayParts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bahrain', calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const dayValues = Object.fromEntries(dayParts.map(part => [part.type, part.value]));
    const day = `${dayValues.year}-${dayValues.month}-${dayValues.day}`;
    const storageKey = `mh_store_visit_${day}`;
    try { if (localStorage.getItem(storageKey)) return false; } catch {}
    let visitorId: string | null = null;
    try { visitorId = localStorage.getItem('mh_store_visitor_id'); } catch {}
    if (!visitorId) {
      visitorId = crypto.randomUUID().replaceAll('-', '');
      try { localStorage.setItem('mh_store_visitor_id', visitorId); } catch {}
    }
    const id = `${day}_${visitorId}`;
    const batch = writeBatch(db);
    batch.set(doc(db, 'store_visitors', id), { day, visitorId, visitedAt: serverTimestamp() });
    batch.set(doc(db, 'store_visitor_stats', 'global'), { count: increment(1) }, { merge: true });
    batch.set(doc(db, 'store_visitor_stats', `day-${day}`), { day, count: increment(1) }, { merge: true });
    await batch.commit();
    try { localStorage.setItem(storageKey, '1'); } catch {}
    return true;
  },
  getStats: async () => {
    const dayParts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bahrain', calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const dayValues = Object.fromEntries(dayParts.map(part => [part.type, part.value]));
    const today = `${dayValues.year}-${dayValues.month}-${dayValues.day}`;
    const [totalSnap, todaySnap] = await Promise.all([
      getDoc(doc(db, 'store_visitor_stats', 'global')),
      getDoc(doc(db, 'store_visitor_stats', `day-${today}`))
    ]);
    return { total: totalSnap.exists() ? Number(totalSnap.data().count || 0) : 0, today: todaySnap.exists() ? Number(todaySnap.data().count || 0) : 0 };
  }
};

export const deleteItem = async (collectionName: string, id: string) => {
  try {
    if (useSupabaseData) return await deleteSupabaseRecord(collectionName, id);
    const docRef = doc(db, collectionName, id);
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${collectionName}/${id}`);
  }
};

/**
 * Storage logic (simplified - user didn't ask for storage but Supabase had it)
 * For now, we'll keep it as placeholders or use Firebase Storage if configured.
 * Since set_up_firebase only handles Firestore and Auth, we'll skip Storage for now
 * or just return the file name/dummy URL.
 */
export const uploadFile = async (file: File, featureName: string, itemId: string) => {
  // Skipping Firebase Storage for now as it's not provisioned by default
  return URL.createObjectURL(file);
};

export const uploadStoreBannerImage = async (file: File, bannerId: string): Promise<string> => {
  if (!file.type.startsWith('image/')) throw new Error('Please select an image file.');
  if (!firebaseConfig.storageBucket) throw new Error('Firebase Storage is not configured.');

  const compressedDataUrl = await compressAndResizeImage(file, {
    maxWidth: 1800,
    maxHeight: 1000,
    quality: 0.82,
    maxBytes: 350 * 1024,
  });
  const imageBlob = await fetch(compressedDataUrl).then(response => response.blob());
  const safeBannerId = bannerId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const imageRef = storageRef(getStorage(app), `store-banners/${safeBannerId}/${Date.now()}.jpg`);
  await uploadBytes(imageRef, imageBlob, {
    contentType: 'image/jpeg',
    cacheControl: 'public,max-age=31536000',
  });
  return getDownloadURL(imageRef);
};

export const deleteFile = async (path: string) => {
  console.log("Delete file from storage ignored for now", path);
};

export const getSignedUrl = async (path: string | undefined | null) => {
  return path || null;
};

const recentOrdersCache = new Map<string, Order>();

/**
 * Specific Services
 */
export const ProductService = {
  add: (product: Omit<Product, 'id'>) => createItem('products', product),
  update: (id: string, product: Partial<Product>) => updateItem('products', id, product),
  adjustStock: async (id: string, delta: number, fallbackStock = 0): Promise<number> => {
    const computed = Math.max(0, Math.round(Number(fallbackStock || 0) + Number(delta || 0)));
    try {
      if (useSupabaseData) {
        const product = await getSupabaseRecord<any>('products', id);
        const next = Math.max(0, Math.round(Number(product?.stock ?? fallbackStock) + Number(delta || 0)));
        await saveSupabaseRecord('products', id, { stock: next, updatedAt: new Date().toISOString() });
        return next;
      }
      const docRef = doc(db, 'products', id);
      await updateDoc(docRef, { stock: computed, updatedAt: serverTimestamp() });
      return computed;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const code = (error as any)?.code || '';
      if (
        code === 'resource-exhausted' ||
        /quota\s*exceeded/i.test(msg) ||
        code === 'unavailable' ||
        /offline/i.test(msg)
      ) {
        console.warn(`[ProductService.adjustStock] Deferred cloud stock sync for ${id}: ${msg}`);
        return computed;
      }
      handleFirestoreError(error, OperationType.UPDATE, `products/${id}`);
      return computed;
    }
  },
  delete: (id: string) => deleteItem('products', id),
};

export const OrderService = {
  add: async (order: Omit<Order, 'id'>) => {
    if (useSupabaseData) {
      if (!(await supabaseStaffAuth.getSession())) {
        throw Object.assign(new Error('Sign in with your Supabase staff email and password before creating a sale.'), {
          code: 'staff-sign-in-required'
        });
      }
    } else if (!auth.currentUser || auth.currentUser.isAnonymous) {
      throw Object.assign(new Error('Sign in with your staff email and password before creating a sale.'), {
        code: 'staff-sign-in-required'
      });
    }
    const verificationToken =
      (order as Partial<Order>).verificationToken ||
      buildOrderVerificationToken(order as any);
    const created = await createItem('orders', { ...order, verificationToken });
    if (created && created.id) {
      recentOrdersCache.set(created.id, created as Order);
      try {
        if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
          const prev = JSON.parse(localStorage.getItem('oms_recent_verified_orders') || '[]');
          const next = [created, ...(Array.isArray(prev) ? prev.filter((o: any) => o?.id !== created.id) : [])].slice(0, 20);
          localStorage.setItem('oms_recent_verified_orders', JSON.stringify(next));
        }
      } catch {}
    }
    return created;
  },
  allocateNextOrderNumber: async (fallbackOrders: Order[] = []): Promise<string> => {
    let docsToScan: Array<{ orderNumber?: string }> = fallbackOrders || [];
    if (!docsToScan.length) {
      try {
        if (useSupabaseData) docsToScan = await listSupabaseRecords<{ orderNumber?: string }>('orders');
        else {
          const snap = await getDocs(collection(db, 'orders'));
          docsToScan = snap.docs.map(d => d.data() as { orderNumber?: string });
        }
      } catch {
        try {
          if (useSupabaseData) throw new Error('skip Firestore fallback');
          const snap = await getDocsFromServer(collection(db, 'orders'));
          docsToScan = snap.docs.map(d => d.data() as { orderNumber?: string });
        } catch {}
      }
    }
    let maxOrderSeq = 1000;
    for (const o of docsToScan) {
      if (o?.orderNumber) {
        const m = String(o.orderNumber).match(/(\d+)/);
        if (m) {
          const n = parseInt(m[1], 10);
          if (n >= maxOrderSeq && n < 999999) maxOrderSeq = n;
        }
      }
    }
    return `ORD-${maxOrderSeq + 1}`;
  },
  getById: async (id: string): Promise<Order | null> => {
    if (!id) return null;
    if (recentOrdersCache.has(id)) return recentOrdersCache.get(id)!;
    try {
      if (useSupabaseData) {
        const loaded = await getSupabaseRecord<Order>('orders', id);
        if (loaded) recentOrdersCache.set(id, loaded);
        return loaded;
      }
      const snap = await getDoc(doc(db, 'orders', id));
      if (snap.exists()) {
        const loaded = convertDoc<Order>(snap);
        recentOrdersCache.set(id, loaded);
        return loaded;
      }
    } catch {}
    return null;
  },
  update: (id: string, order: Partial<Order>) => updateItem('orders', id, order),
  delete: (id: string) => {
    recentOrdersCache.delete(id);
    return deleteItem('orders', id);
  },
};

export const CustomerService = {
  add: (customer: Omit<Customer, 'id'>) => createItem('customers', customer),
  update: (id: string, customer: Partial<Customer>) => updateItem('customers', id, customer),
  delete: (id: string) => deleteItem('customers', id),
};

export const ExpenseService = {
  add: (expense: Omit<Expense, 'id'>) => createItem('expenses', expense),
  update: (id: string, expense: Partial<Expense>) => updateItem('expenses', id, expense),
  delete: (id: string) => deleteItem('expenses', id),
};

export const SupplierService = {
  add: (supplier: Omit<Supplier, 'id'>) => createItem('suppliers', supplier),
  update: (id: string, supplier: Partial<Supplier>) => updateItem('suppliers', id, supplier),
  delete: (id: string) => deleteItem('suppliers', id),
};

export const DriverService = {
  add: (driver: Omit<Driver, 'id'>) => createItem('drivers', driver),
  update: (id: string, driver: Partial<Driver>) => updateItem('drivers', id, driver),
  delete: (id: string) => deleteItem('drivers', id),
};

export const DeliveryService = {
  add: (delivery: Omit<Delivery, 'id'>) => createItem('deliveries', delivery),
  update: (id: string, delivery: Partial<Delivery>) => updateItem('deliveries', id, delivery),
  delete: (id: string) => deleteItem('deliveries', id),
};

export const PurchaseOrderService = {
  add: (po: Omit<PurchaseOrder, 'id'>) => createItem('purchase_orders', po),
  update: (id: string, po: Partial<PurchaseOrder>) => updateItem('purchase_orders', id, po),
  delete: (id: string) => deleteItem('purchase_orders', id),
};

export const publishInvoiceShare = (token: string, snapshot: object): Promise<void> =>
  useSupabaseData
    ? saveSupabaseRecord('invoice_shares', token, { snapshot }).then(() => undefined)
    : setDoc(doc(db, 'invoice_shares', token), sanitizeFirestoreData(snapshot));

export const getSupabaseInvoiceShare = (token: string) =>
  useSupabaseData ? getPublicInvoiceShare(token) : Promise.resolve(null);

export const RequestService = {
  add: (req: Omit<Request, 'id'>) => createItem('requests', req),
  update: (id: string, req: Partial<Request>) => updateItem('requests', id, req),
  delete: (id: string) => deleteItem('requests', id),
};

export const RepairService = {
  add: (repair: Omit<RepairInvoice, 'id'>) => createItem('repairs', repair),
  update: (id: string, repair: Partial<RepairInvoice>) => updateItem('repairs', id, repair),
  delete: (id: string) => deleteItem('repairs', id),
};

export const QuotationService = {
  add: (quotation: Omit<Quotation, 'id'>) => createItem('quotations', quotation),
  update: (id: string, quotation: Partial<Quotation>) => updateItem('quotations', id, quotation),
  delete: (id: string) => deleteItem('quotations', id),
};

export const KitchenContractService = {
  add: (contract: Omit<KitchenContract, 'id'>) => createItem('contracts', contract),
  update: (id: string, contract: Partial<KitchenContract>) => updateItem('contracts', id, contract),
  delete: (id: string) => deleteItem('contracts', id),
};

export const NotificationService = {
  add: (notification: Omit<AppNotification, 'id'>) => createItem('notifications', notification),
  update: (id: string, notification: Partial<AppNotification>) => updateItem('notifications', id, notification),
  delete: (id: string) => deleteItem('notifications', id),
};

export const StoreConfigService = {
  get: async (id: string = 'main') => {
    try {
      if (useSupabaseData) return await getSupabaseRecord<any>('store_config', id);
      const snap = await getDoc(doc(db, 'store_config', id));
      return snap.exists() ? convertDoc<any>(snap) : null;
    } catch (error) {
      console.warn('StoreConfigService.get failed:', error);
      return null;
    }
  },
  upsert: async (id: string, data: any) => {
    try {
      if (useSupabaseData) {
        return await saveSupabaseRecord('store_config', id, { ...data, updatedAt: new Date().toISOString() });
      }
      const safe = sanitizeFirestoreData({ ...data, userId: getActiveUserId(data?.userId), updatedAt: serverTimestamp() });
      await setDoc(doc(db, 'store_config', id), safe, { merge: true });
      return { id, ...data };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `store_config/${id}`);
    }
  },
};

export const PromotionService = {
  add: (promo: any) => createItem('promotions', promo),
  update: (id: string, promo: any) => updateItem('promotions', id, promo),
  delete: (id: string) => deleteItem('promotions', id),
};

export const CouponService = {
  add: (coupon: any) => createItem('coupons', coupon),
  update: (id: string, coupon: any) => updateItem('coupons', id, coupon),
  delete: (id: string) => deleteItem('coupons', id),
};

export const BundleService = {
  add: (bundle: any) => createItem('bundles', bundle),
  update: (id: string, bundle: any) => updateItem('bundles', id, bundle),
  delete: (id: string) => deleteItem('bundles', id),
};

export const StorePageService = {
  add: (page: any) => createItem('store_pages', page),
  update: (id: string, page: any) => updateItem('store_pages', id, page),
  delete: (id: string) => deleteItem('store_pages', id),
};

export const AuditLogService = {
  add: (entry: any) => createItem('audit_logs', entry),
};

export const authService = {
  login: (email: string, password: string) => signInSupabaseStaff(email, password),
  register: async (_email: string, _password: string): Promise<any> => {
    throw new Error('Employee accounts must be created and assigned a role in Supabase by an Admin.');
  },
  logout: () => supabaseStaffAuth.logout(),
  signInAnonymously: async () => null,
  sendPasswordResetEmail: (email: string) => supabaseStaffAuth.sendPasswordResetEmail(email),
  onIdTokenChanged: (callback: (user: FirebaseUser | null) => void) =>
    supabaseStaffAuth.onIdTokenChanged(callback as any),
  onAuthStateChanged: (callback: (user: FirebaseUser | null) => void) =>
    supabaseStaffAuth.onAuthStateChanged(callback as any),
  ensureAuth: async () => (await supabaseStaffAuth.getSession()) ? supabaseStaffAuth.getSession() : null
};

export const UserService = {
  add: async (user: Omit<User, 'id'> & { password?: string; uid?: string }) => {
    try {
      const { password, uid, ...userProfile } = user;
      if (useSupabaseData) {
        if (!password) throw new Error('A password is required to create a Supabase staff login.');
        const staffRole = userProfile.role === 'Admin' ? 'Admin' : 'Seller';
        const created = await createSupabaseStaffAccount(userProfile.email, password, userProfile.name, staffRole);
        const safeProfile = await ensureSafePayloadImages({ ...userProfile });
        const now = new Date().toISOString();
        const userData = sanitizeFirestoreData({ ...safeProfile, userId: created.id, createdAt: now, updatedAt: now });
        await saveSupabaseRecord('users', created.id, userData, false);
        return { id: created.id, ...safeProfile };
      }
      let targetUid: string | undefined = uid;

      if (!targetUid && password) {
        // Create Firebase Auth Account using a secondary app to avoid logging out the current admin
        const secondaryApp = initializeApp(firebaseConfig, `SecondaryApp_${Date.now()}`);
        const secondaryAuth = getAuth(secondaryApp);
        try {
          const userCredential = await createUserWithEmailAndPassword(secondaryAuth, userProfile.email, password);
          targetUid = userCredential.user.uid;
        } finally {
          await deleteApp(secondaryApp);
        }
      } else if (!targetUid) {
        // If no UID and no password, check if current user is the one being added
        if (auth.currentUser && auth.currentUser.email === userProfile.email) {
          targetUid = auth.currentUser.uid;
        } else {
          // Generate a deterministic or unique ID for PIN/offline created staff
          targetUid = `user_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        }
      }
      
      const safeUserProfile = await ensureSafePayloadImages({ ...userProfile });
      const docRef = doc(db, 'users', targetUid!);
      const userData = sanitizeFirestoreData({
        ...safeUserProfile,
        userId: targetUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(docRef, userData, { merge: true });
      return { id: targetUid!, ...safeUserProfile };
    } catch (error) {
      if (useSupabaseData) throw error;
      handleFirestoreError(error, OperationType.CREATE, 'users');
    }
  },
  update: async (id: string, user: Partial<User>) => {
    if (useSupabaseData && user.role) {
      await setSupabaseStaffRole(id, user.role === 'Admin' ? 'Admin' : 'Seller');
    }
    return updateItem('users', id, user);
  },
  delete: async (id: string) => {
    if (useSupabaseData) await deactivateSupabaseStaff(id);
    return deleteItem('users', id);
  },
  getProfile: async (id: string) => {
    if (useSupabaseData) return getSupabaseRecord<User>('users', id);
    try {
      const docRef = doc(db, 'users', id);
      const snapshot = await getDoc(docRef);
      if (snapshot.exists()) {
        return convertDoc<User>(snapshot);
      }
      return null;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `users/${id}`);
    }
  },
  findByPin: async (pin: string): Promise<User | null> => {
    try {
      const cleanPin = String(pin ?? '').trim();
      if (!cleanPin) return null;
      const snap = await getDocs(collection(db, 'users'));
      for (const docSnap of snap.docs) {
        const u = convertDoc<User>(docSnap);
        const storedPin = String((u as any).pin ?? '').trim();
        if (storedPin === cleanPin && u.status === 'Active') {
          return u;
        }
      }
      return null;
    } catch (error) {
      console.warn('UserService.findByPin failed:', error);
      return null;
    }
  }
};
