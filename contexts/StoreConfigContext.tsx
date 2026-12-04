import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { StoreConfigData, StoreConfigDocument, StoreConfigRevision } from '../types';
import { subscribeToCollection, StoreConfigService, AuditLogService } from '../src/firebaseService';

const CACHE_KEY = 'mh_store_config_doc_v1';

export const DEFAULT_STORE_CONFIG: StoreConfigData = {
  storeEnabled: true,
  maintenanceMode: false,
  maintenanceMessageAr: 'نقوم حالياً بتحديث المتجر الإلكتروني لنقدم لكم تجربة أفضل. سنعود قريباً، ويمكنكم التواصل معنا عبر واتساب في أي وقت.',
  maintenanceMessageEn: 'We are currently updating our online store to serve you better. We will be back shortly — feel free to reach us on WhatsApp anytime.',
  storeNameAr: 'مودرن هاوس للتجارة',
  storeNameEn: 'Modern House for Trading',
  logoUrl: '',
  phone: '+973 35965477 / 77905477',
  whatsapp: '97335965477',
  email: 'Modernhouse4trading@gmail.com',
  addressAr: 'سوق واقف - مدينة حمد - مملكة البحرين',
  addressEn: 'Souq Waqif, Hamad Town, Bahrain',
  hoursWeekdayAr: 'السبت – الخميس: 9:00 ص – 9:00 م',
  hoursWeekdayEn: 'Sat – Thu: 9:00 AM – 9:00 PM',
  hoursFridayAr: 'الجمعة: 4:00 م – 9:00 م',
  hoursFridayEn: 'Friday: 4:00 PM – 9:00 PM',
  defaultLanguage: 'ar',
  currency: 'BHD',
  socialLinks: {
    instagram: 'https://instagram.com/Modern_House_bh',
    facebook: '',
    tiktok: '',
    snapchat: '',
    youtube: '',
  },
  seo: {
    titleAr: 'مودرن هاوس للتجارة — المتجر الإلكتروني للمطابخ والأجهزة',
    titleEn: 'Modern House Store — Luxury Kitchens & Built-in Appliances',
    descriptionAr: 'تسوق أحدث أجهزة البلت إن وأحواض النانو وإكسسوارات المطابخ الفاخرة في مملكة البحرين مع توصيل مجاني وضمان معتمد.',
    descriptionEn: 'Shop premium built-in kitchen appliances, German nano sinks, and accessories in Bahrain with free delivery and certified warranty.',
    keywords: 'مودرن هاوس, أجهزة بلت إن, أحواض نانو, مطابخ البحرين, Modern House Bahrain',
  },
  design: {
    primaryColor: '#f59e0b',
    accentColor: '#0f172a',
    fontFamily: 'Cairo',
    productCardStyle: 'luxury',
    heroTitleAr: 'أرقى الأجهزة البلت إن المتطورة',
    heroTitleHighlightAr: 'وتجهيزات المطابخ العصرية',
    heroTitleEn: 'Premium Built-in Appliances &',
    heroTitleHighlightEn: 'Modern Kitchen Equipment',
    heroSubtitleAr: 'تسوق مباشرة من تشكيلة المعرض لأفران وشفاطات ومسطحات البلت إن وأحواض النانو الألمانية وإكسسوارات المطابخ، مع توصيل مجاني لجميع مناطق البحرين وضمان معتمد.',
    heroSubtitleEn: 'Shop directly from our showroom collection of built-in ovens, hoods, hobs, German nano sinks, and kitchen accessories with free Bahrain-wide delivery and certified warranty.',
    warrantyTextAr: 'سنة ضمان على الأجهزة',
    warrantyTextEn: '1-year warranty on appliances',
    deliveryTextAr: 'توصيل مجاني لجميع مناطق البحرين',
    deliveryTextEn: 'Free delivery across all of Bahrain',
    paymentTextAr: 'الدفع عند الاستلام أو عبر BenefitPay',
    paymentTextEn: 'Cash on delivery or BenefitPay',
    floatingAskLabelAr: 'اسأل',
    floatingAskLabelEn: 'Ask',
    footerAboutAr: 'مودرن هاوس للتجارة — أحدث أجهزة البلت إن وأحواض النانو وإكسسوارات المطابخ الفاخرة في مملكة البحرين.',
    footerAboutEn: 'Modern House for Trading — Premium built-in appliances, nano sinks, and kitchen accessories in Bahrain.',
    banners: [],
    homeSections: [
      { id: 'hero', labelAr: 'البانر الرئيسي', labelEn: 'Hero Banner', enabled: true, order: 1 },
      { id: 'guarantees', labelAr: 'مزايا المتجر والضمان', labelEn: 'Store Guarantees', enabled: true, order: 2 },
      { id: 'promotions', labelAr: 'العروض الترويجية', labelEn: 'Promotions', enabled: true, order: 3 },
      { id: 'bundles', labelAr: 'الباقات المميزة', labelEn: 'Bundles', enabled: true, order: 4 },
      { id: 'featured', labelAr: 'المنتجات المميزة', labelEn: 'Featured Products', enabled: true, order: 5 },
      { id: 'catalog', labelAr: 'كتالوج المنتجات', labelEn: 'Product Catalog', enabled: true, order: 6 },
    ],
    headerLinks: [
      { id: 'home', labelAr: 'الرئيسية', labelEn: 'Home', target: '#top', enabled: true },
      { id: 'catalog', labelAr: 'المتجر والمنتجات', labelEn: 'Shop', target: '#catalog', enabled: true },
      { id: 'guarantees', labelAr: 'لماذا مودرن هاوس', labelEn: 'Why Us', target: '#guarantees', enabled: true },
      { id: 'contact', labelAr: 'تواصل معنا', labelEn: 'Contact', target: '#contact', enabled: true },
    ],
  },
  payment: {
    cashOnDeliveryEnabled: true,
    benefitPayEnabled: true,
    benefitPayNumber: '35965477',
    cardOnDeliveryEnabled: false,
  },
  delivery: {
    deliveryEnabled: true,
    showroomPickupEnabled: true,
    freeDeliveryEnabled: true,
    freeDeliveryThreshold: 0,
    defaultDeliveryFee: 0,
    minOrderAmount: 0,
    defaultEstimatedTimeAr: 'خلال 24 – 48 ساعة',
    defaultEstimatedTimeEn: 'Within 24 – 48 hours',
    zones: [
      { id: 'hamad_town', nameAr: 'مدينة حمد / سوق واقف', nameEn: 'Hamad Town / Souq Waqif', fee: 0, estimatedTimeAr: 'نفس اليوم أو خلال 24 ساعة', estimatedTimeEn: 'Same day or within 24h', enabled: true },
      { id: 'riffa', nameAr: 'الرفاع والمناطق الجنوبية', nameEn: 'Riffa & Southern', fee: 0, estimatedTimeAr: 'خلال 24 ساعة', estimatedTimeEn: 'Within 24h', enabled: true },
      { id: 'manama', nameAr: 'المنامة / السيف / الجفير', nameEn: 'Manama / Seef / Juffair', fee: 0, estimatedTimeAr: 'خلال 24 – 48 ساعة', estimatedTimeEn: '24 – 48h', enabled: true },
      { id: 'muharraq', nameAr: 'المحرق / الحد / أمواج', nameEn: 'Muharraq / Hidd / Amwaj', fee: 0, estimatedTimeAr: 'خلال 24 – 48 ساعة', estimatedTimeEn: '24 – 48h', enabled: true },
      { id: 'northern', nameAr: 'المحافظة الشمالية / البديع / سار', nameEn: 'Northern / Budaiya / Saar', fee: 0, estimatedTimeAr: 'خلال 24 ساعة', estimatedTimeEn: 'Within 24h', enabled: true },
    ],
  },
  financial: {
    minProfitMarginPercent: 10,
    warnBelowCost: true,
    blockBelowCost: false,
    vatPercent: 0,
  },
  notifications: {
    adminOrderAlertEnabled: true,
    lowStockAlertEnabled: true,
    expiringPromoAlertEnabled: true,
    customerConfirmTemplateAr: 'مرحباً {customerName}، تم استلام طلبك رقم {orderNumber} من متجر مودرن هاوس بقيمة {total} د.ب بنجاح.',
    statusUpdateTemplateAr: 'مرحباً {customerName}، تم تحديث حالة طلبك رقم {orderNumber} إلى: {status}.',
  },
};

function deepMergeConfig(partial?: Partial<StoreConfigData> | null): StoreConfigData {
  if (!partial || typeof partial !== 'object') return DEFAULT_STORE_CONFIG;
  return {
    ...DEFAULT_STORE_CONFIG,
    ...partial,
    socialLinks: { ...DEFAULT_STORE_CONFIG.socialLinks, ...(partial.socialLinks || {}) },
    seo: { ...DEFAULT_STORE_CONFIG.seo, ...(partial.seo || {}) },
    design: {
      ...DEFAULT_STORE_CONFIG.design,
      ...(partial.design || {}),
      banners: Array.isArray(partial.design?.banners) ? partial.design!.banners : DEFAULT_STORE_CONFIG.design.banners,
      homeSections: Array.isArray(partial.design?.homeSections) && partial.design!.homeSections.length > 0
        ? partial.design!.homeSections
        : DEFAULT_STORE_CONFIG.design.homeSections,
      headerLinks: Array.isArray(partial.design?.headerLinks) && partial.design!.headerLinks.length > 0
        ? partial.design!.headerLinks
        : DEFAULT_STORE_CONFIG.design.headerLinks,
    },
    payment: { ...DEFAULT_STORE_CONFIG.payment, ...(partial.payment || {}) },
    delivery: {
      ...DEFAULT_STORE_CONFIG.delivery,
      ...(partial.delivery || {}),
      zones: Array.isArray(partial.delivery?.zones) && partial.delivery!.zones.length > 0
        ? partial.delivery!.zones
        : DEFAULT_STORE_CONFIG.delivery.zones,
    },
    financial: { ...DEFAULT_STORE_CONFIG.financial, ...(partial.financial || {}) },
    notifications: { ...DEFAULT_STORE_CONFIG.notifications, ...(partial.notifications || {}) },
  };
}

function createDefaultDoc(): StoreConfigDocument {
  const now = new Date().toISOString();
  return {
    id: 'main',
    published: DEFAULT_STORE_CONFIG,
    draft: DEFAULT_STORE_CONFIG,
    hasUnpublishedChanges: false,
    scheduledPublishAt: null,
    lastUpdatedAt: now,
    lastUpdatedBy: 'System',
    lastPublishedAt: now,
    lastPublishedBy: 'System',
    revisions: [],
  };
}

function normalizeDoc(raw: any): StoreConfigDocument {
  if (!raw || typeof raw !== 'object') return createDefaultDoc();
  const published = deepMergeConfig(raw.published);
  const draft = raw.draft ? deepMergeConfig(raw.draft) : published;
  return {
    id: raw.id || 'main',
    published,
    draft,
    hasUnpublishedChanges: Boolean(raw.hasUnpublishedChanges),
    scheduledPublishAt: raw.scheduledPublishAt || null,
    lastUpdatedAt: raw.lastUpdatedAt || new Date().toISOString(),
    lastUpdatedBy: raw.lastUpdatedBy || 'System',
    lastPublishedAt: raw.lastPublishedAt || raw.lastUpdatedAt || new Date().toISOString(),
    lastPublishedBy: raw.lastPublishedBy || 'System',
    revisions: Array.isArray(raw.revisions) ? raw.revisions.slice(0, 15) : [],
  };
}

export interface StoreConfigContextType {
  storeDoc: StoreConfigDocument;
  /** Published config for live storefront, or draft when ?preview=draft is present */
  activeStoreConfig: StoreConfigData;
  isPreviewingDraft: boolean;
  isSaving: boolean;
  syncStatus: 'synced' | 'saving' | 'offline_cache';
  saveDraft: (nextData: StoreConfigData, actorName: string, userId?: string) => Promise<void>;
  publishDraft: (actorName: string, note?: string, userId?: string) => Promise<void>;
  schedulePublish: (isoDateTime: string | null, actorName: string, userId?: string) => Promise<void>;
  discardDraft: (actorName: string, userId?: string) => Promise<void>;
  restoreRevision: (revisionId: string, actorName: string, userId?: string) => Promise<void>;
}

const StoreConfigContext = createContext<StoreConfigContextType | undefined>(undefined);

export const StoreConfigProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [storeDoc, setStoreDoc] = useState<StoreConfigDocument>(() => {
    try {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) return normalizeDoc(JSON.parse(cached));
    } catch {}
    return createDefaultDoc();
  });
  const [isSaving, setIsSaving] = useState(false);
  const [syncStatus, setSyncStatus] = useState<'synced' | 'saving' | 'offline_cache'>('synced');

  const isPreviewingDraft = useMemo(() => {
    if (typeof window === 'undefined') return false;
    try {
      return new URLSearchParams(window.location.search).get('preview') === 'draft';
    } catch {
      return false;
    }
  }, []);

  // Subscribe to central store_config collection (Firestore on web, SQLite+Sync on desktop)
  useEffect(() => {
    let unsub: (() => void) | undefined;
    try {
      unsub = subscribeToCollection<StoreConfigDocument>('store_config', (docs) => {
        const main = docs.find(d => d.id === 'main') || docs[0];
        if (main) {
          const normalized = normalizeDoc(main);
          setStoreDoc(normalized);
          setSyncStatus('synced');
          try { localStorage.setItem(CACHE_KEY, JSON.stringify(normalized)); } catch {}
        }
      });
    } catch {
      setSyncStatus('offline_cache');
    }
    return () => { if (unsub) unsub(); };
  }, []);

  const persistDoc = useCallback(async (nextDoc: StoreConfigDocument, audit?: { userId: string; userName: string; action: string; summary: string }) => {
    setIsSaving(true);
    setSyncStatus('saving');
    setStoreDoc(nextDoc);
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(nextDoc)); } catch {}

    try {
      await StoreConfigService.upsert('main', nextDoc);
      setSyncStatus('synced');
      if (audit) {
        try {
          await AuditLogService.add({
            timestamp: new Date().toISOString(),
            userId: audit.userId,
            userName: audit.userName,
            module: 'store_config',
            action: audit.action,
            entityId: 'main',
            summary: audit.summary,
          });
        } catch {}
      }
    } catch (err) {
      console.warn('StoreConfig cloud save fell back to local cache:', err);
      setSyncStatus('offline_cache');
    } finally {
      setIsSaving(false);
    }
  }, []);

  // Auto-publish if scheduledPublishAt has passed
  useEffect(() => {
    if (!storeDoc.scheduledPublishAt || !storeDoc.hasUnpublishedChanges) return;
    const due = new Date(storeDoc.scheduledPublishAt).getTime();
    if (!Number.isFinite(due)) return;
    const now = Date.now();
    if (due <= now) {
      const revision: StoreConfigRevision = {
        id: `rev_${Date.now()}`,
        savedAt: storeDoc.lastPublishedAt || new Date().toISOString(),
        savedBy: storeDoc.lastPublishedBy || 'System',
        note: 'Auto-backup before scheduled publish',
        data: storeDoc.published,
      };
      const nextDoc: StoreConfigDocument = {
        ...storeDoc,
        published: storeDoc.draft,
        hasUnpublishedChanges: false,
        scheduledPublishAt: null,
        lastPublishedAt: new Date().toISOString(),
        lastPublishedBy: storeDoc.lastUpdatedBy || 'Scheduled',
        revisions: [revision, ...storeDoc.revisions].slice(0, 15),
      };
      void persistDoc(nextDoc);
    }
  }, [storeDoc, persistDoc]);

  const saveDraft = useCallback(async (nextData: StoreConfigData, actorName: string, userId: string = 'system_admin') => {
    const now = new Date().toISOString();
    const nextDoc: StoreConfigDocument = {
      ...storeDoc,
      draft: deepMergeConfig(nextData),
      hasUnpublishedChanges: true,
      lastUpdatedAt: now,
      lastUpdatedBy: actorName || 'Admin',
    };
    await persistDoc(nextDoc, {
      userId,
      userName: actorName || 'Admin',
      action: 'save_draft',
      summary: 'حفظ مسودة إعدادات المتجر الإلكتروني',
    });
  }, [storeDoc, persistDoc]);

  const publishDraft = useCallback(async (actorName: string, note?: string, userId: string = 'system_admin') => {
    const now = new Date().toISOString();
    const revision: StoreConfigRevision = {
      id: `rev_${Date.now()}`,
      savedAt: storeDoc.lastPublishedAt || now,
      savedBy: storeDoc.lastPublishedBy || actorName || 'Admin',
      note: note || 'إصدار سابق قبل النشر',
      data: storeDoc.published,
    };
    const nextDoc: StoreConfigDocument = {
      ...storeDoc,
      published: storeDoc.draft,
      hasUnpublishedChanges: false,
      scheduledPublishAt: null,
      lastUpdatedAt: now,
      lastUpdatedBy: actorName || 'Admin',
      lastPublishedAt: now,
      lastPublishedBy: actorName || 'Admin',
      revisions: [revision, ...storeDoc.revisions].slice(0, 15),
    };
    await persistDoc(nextDoc, {
      userId,
      userName: actorName || 'Admin',
      action: 'publish',
      summary: note ? `نشر تحديثات المتجر: ${note}` : 'نشر تحديثات المتجر الإلكتروني مباشرة',
    });
  }, [storeDoc, persistDoc]);

  const schedulePublish = useCallback(async (isoDateTime: string | null, actorName: string, userId: string = 'system_admin') => {
    const now = new Date().toISOString();
    const nextDoc: StoreConfigDocument = {
      ...storeDoc,
      scheduledPublishAt: isoDateTime,
      lastUpdatedAt: now,
      lastUpdatedBy: actorName || 'Admin',
    };
    await persistDoc(nextDoc, {
      userId,
      userName: actorName || 'Admin',
      action: isoDateTime ? 'schedule_publish' : 'cancel_schedule',
      summary: isoDateTime ? `جدولة نشر المتجر في ${isoDateTime}` : 'إلغاء جدولة نشر المتجر',
    });
  }, [storeDoc, persistDoc]);

  const discardDraft = useCallback(async (actorName: string, userId: string = 'system_admin') => {
    const now = new Date().toISOString();
    const nextDoc: StoreConfigDocument = {
      ...storeDoc,
      draft: storeDoc.published,
      hasUnpublishedChanges: false,
      scheduledPublishAt: null,
      lastUpdatedAt: now,
      lastUpdatedBy: actorName || 'Admin',
    };
    await persistDoc(nextDoc, {
      userId,
      userName: actorName || 'Admin',
      action: 'discard_draft',
      summary: 'التراجع عن تعديلات المسودة واستعادة النسخة المنشورة',
    });
  }, [storeDoc, persistDoc]);

  const restoreRevision = useCallback(async (revisionId: string, actorName: string, userId: string = 'system_admin') => {
    const target = storeDoc.revisions.find(r => r.id === revisionId);
    if (!target) return;
    const now = new Date().toISOString();
    const nextDoc: StoreConfigDocument = {
      ...storeDoc,
      draft: deepMergeConfig(target.data),
      hasUnpublishedChanges: true,
      lastUpdatedAt: now,
      lastUpdatedBy: actorName || 'Admin',
    };
    await persistDoc(nextDoc, {
      userId,
      userName: actorName || 'Admin',
      action: 'restore_revision',
      summary: `استعادة إصدار سابق للمتجر (${new Date(target.savedAt).toLocaleString('ar-BH')}) إلى المسودة`,
    });
  }, [storeDoc, persistDoc]);

  const activeStoreConfig = isPreviewingDraft ? storeDoc.draft : storeDoc.published;

  return (
    <StoreConfigContext.Provider
      value={{
        storeDoc,
        activeStoreConfig,
        isPreviewingDraft,
        isSaving,
        syncStatus,
        saveDraft,
        publishDraft,
        schedulePublish,
        discardDraft,
        restoreRevision,
      }}
    >
      {children}
    </StoreConfigContext.Provider>
  );
};

export const useStoreConfig = (): StoreConfigContextType => {
  const ctx = useContext(StoreConfigContext);
  if (!ctx) {
    const fallbackDoc = createDefaultDoc();
    return {
      storeDoc: fallbackDoc,
      activeStoreConfig: fallbackDoc.published,
      isPreviewingDraft: false,
      isSaving: false,
      syncStatus: 'offline_cache',
      saveDraft: async () => {},
      publishDraft: async () => {},
      schedulePublish: async () => {},
      discardDraft: async () => {},
      restoreRevision: async () => {},
    };
  }
  return ctx;
};
