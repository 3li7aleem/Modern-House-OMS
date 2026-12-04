import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';
import Sidebar from './components/layout/Sidebar';
import Header from './components/layout/Header';
import MobileSidebar from './components/layout/MobileSidebar';
import BottomNav from './components/layout/BottomNav';
import { isStorefrontSurface, OMS_ORIGIN, VERCEL_FALLBACK_ORIGIN } from './lib/surfaceMode';
import { APP_VERSION, isNewerVersion } from './lib/appVersion';
import { useAppContext } from './contexts/AppContext';
import { useTranslation } from './contexts/LanguageContext';
import { useSettings } from './contexts/SettingsContext';
import { Bell, X, Download } from 'lucide-react';
import { motion } from 'motion/react';
import { DEFAULT_VOICE_CONFIG, loadVoiceConfig, playLogoutSound, playVoiceSound } from './lib/voiceGreeting';

// Lazy-loaded screens so the initial bundle stays small and fast on mobile 4G
const DashboardScreen = lazy(() => import('./screens/DashboardScreen'));
const PosScreen = lazy(() => import('./screens/PosScreen'));
const OrdersScreen = lazy(() => import('./screens/SalesScreen'));
const InventoryScreen = lazy(() => import('./screens/InventoryScreen'));
const FinanceScreen = lazy(() => import('./screens/FinanceScreen'));
const CustomersScreen = lazy(() => import('./screens/CustomersScreen'));
const SuppliersScreen = lazy(() => import('./screens/SuppliersScreen'));
const DeliveryScreen = lazy(() => import('./screens/DeliveriesScreen'));
const UsersScreen = lazy(() => import('./screens/UsersScreen'));
const PurchaseOrdersScreen = lazy(() => import('./screens/PurchaseOrdersScreen'));
const MaintenanceScreen = lazy(() => import('./screens/MaintenanceScreen'));
const AuthScreen = lazy(() => import('./screens/AuthScreen'));
const WebsiteScreen = lazy(() => import('./screens/WebsiteScreen'));
const PublicInvoiceScreen = lazy(() => import('./components/public/PublicInvoiceScreen').then(m => ({ default: m.PublicInvoiceScreen })));
const PublicTrackingScreen = lazy(() => import('./components/public/PublicTrackingScreen').then(m => ({ default: m.PublicTrackingScreen })));
const RequestsScreen = lazy(() => import('./screens/RequestsScreen'));
const SettingsScreen = lazy(() => import('./screens/SettingsScreen'));
const ReportsScreen = lazy(() => import('./screens/ReportsScreen'));
const MarketingScreen = lazy(() => import('./screens/MarketingScreen'));
const QuotationsScreen = lazy(() => import('./screens/QuotationsScreen').then(m => ({ default: m.QuotationsScreen })));
const SetupWizardModal = lazy(() => import('./components/setup/SetupWizardModal'));

const ScreenSkeleton: React.FC = () => (
  <div className="space-y-4 animate-pulse p-1" aria-busy="true">
    <div className="h-9 w-48 rounded-xl bg-slate-200 dark:bg-slate-800" />
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-24 rounded-2xl bg-slate-200/80 dark:bg-slate-800/80" />
      ))}
    </div>
    <div className="h-64 rounded-2xl bg-slate-200/70 dark:bg-slate-800/70" />
  </div>
);

const AppShellSkeleton: React.FC = () => (
  <div className="min-h-[100dvh] bg-slate-50 dark:bg-slate-950 flex flex-col">
    <div className="h-16 bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-800 px-4 flex items-center justify-between">
      <div className="h-6 w-36 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
      <div className="flex items-center gap-2">
        <div className="h-9 w-9 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
        <div className="h-9 w-9 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
      </div>
    </div>
    <div className="flex-1 p-4 max-w-6xl w-full mx-auto">
      <ScreenSkeleton />
    </div>
  </div>
);

const StorefrontSkeleton: React.FC = () => (
  <div className="min-h-[100dvh] bg-slate-50 dark:bg-slate-950">
    <div className="h-16 bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-800 px-4 flex items-center justify-between">
      <div className="h-7 w-40 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
      <div className="h-9 w-20 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
    </div>
    <div className="max-w-7xl mx-auto p-4 space-y-6 animate-pulse">
      <div className="h-44 sm:h-64 rounded-3xl bg-slate-200 dark:bg-slate-800" />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-5">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="h-64 rounded-2xl bg-slate-200/80 dark:bg-slate-800/80" />
        ))}
      </div>
    </div>
  </div>
);

interface AppToast {
  id: string;
  message: string;
  customerName: string;
  requestId: string;
}

const App: React.FC = () => {
  const { 
    view, 
    activeScreen, 
    currentUser, 
    isMobileMenuOpen, 
    toggleMobileMenu, 
    setActiveScreen, 
    isLoading,
    requests
  } = useAppContext();

  const { t, language } = useTranslation();
  const { voiceGreetingEnabled, voiceConfig, reloadVoiceConfigForUser } = useSettings();
  const lastGreetedUserIdRef = useRef<string | null>(null);
  const [hasCheckedSession, setHasCheckedSession] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [toasts, setToasts] = useState<AppToast[]>([]);
  const [seenRequestIds, setSeenRequestIds] = useState<Set<string>>(new Set());
  const [isFirstRequestsLoad, setIsFirstRequestsLoad] = useState(true);
  const [availableUpdate, setAvailableUpdate] = useState<{
    version: string;
    downloadUrl: string;
    releaseNotes?: string;
  } | null>(null);

  useEffect(() => {
    // Check for latest version on custom domain, Vercel web, or Electron desktop
    const currentAppVersion = APP_VERSION;
    const isHostedWeb =
      typeof window !== 'undefined' &&
      (window.location.hostname.includes('modernhousebh.shop') ||
        window.location.hostname.includes('vercel.app'));
    const fetchManifest = (url: string) => fetch(url, { cache: 'no-store' }).then(res => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    });

    const versionPromise = isHostedWeb
      ? fetchManifest('/version.json')
      : fetchManifest(`${OMS_ORIGIN}/version.json`).catch(() =>
          fetchManifest(`${VERCEL_FALLBACK_ORIGIN}/version.json`)
        );

    versionPromise
      .then(data => {
        if (data?.version && isNewerVersion(data.version, currentAppVersion)) {
          const dismissed = localStorage.getItem(`dismissed_update_${data.version}`);
          if (!dismissed) {
            setAvailableUpdate(data);
          }
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const activeConfig = voiceConfig || DEFAULT_VOICE_CONFIG;
    const prevUserId = lastGreetedUserIdRef.current;

    if (currentUser?.id && currentUser.id !== prevUserId) {
      lastGreetedUserIdRef.current = currentUser.id;
      reloadVoiceConfigForUser(currentUser.id);
      const userScopedConfig = loadVoiceConfig(currentUser.id);
      if (voiceGreetingEnabled) {
        playVoiceSound({
          config: userScopedConfig,
          userName: currentUser.name || 'المدير العام',
          language: language === 'en' ? 'en' : 'ar'
        });
      }
      return;
    }

    if (!currentUser && prevUserId) {
      lastGreetedUserIdRef.current = null;
      if (voiceGreetingEnabled && activeConfig.playOnLogout) {
        playLogoutSound(activeConfig, language === 'en' ? 'en' : 'ar');
      }
    }
  }, [currentUser?.id, currentUser?.name, voiceGreetingEnabled, voiceConfig, reloadVoiceConfigForUser, language]);

  useEffect(() => {
    // Session check bypassed to deactivate login
    setHasCheckedSession(true);

    if (window.omsDesktop) {
      window.omsDesktop.call('setupStatus').then((status: any) => {
        if (status?.setupRequired) {
          setSetupRequired(true);
        }
      }).catch(console.error);
    }
  }, []);

  useEffect(() => {
    if (requests && requests.length > 0) {
      if (isFirstRequestsLoad) {
        setSeenRequestIds(new Set(requests.map(r => r.id)));
        setIsFirstRequestsLoad(false);
      } else {
        const newRequests = requests.filter(r => !seenRequestIds.has(r.id));
        if (newRequests.length > 0) {
          newRequests.forEach(req => {
            const toastId = Math.random().toString();
            setToasts(prev => [
              ...prev,
              {
                id: toastId,
                customerName: req.customerName,
                message: t('header.notifications.new_website_request', { customerName: req.customerName }) || `New website request from ${req.customerName}.`,
                requestId: req.id
              }
            ]);

            // Auto-dismiss after 6 seconds
            setTimeout(() => {
              setToasts(prev => prev.filter(t => t.id !== toastId));
            }, 6000);
          });

          // Play a standard tiny chime if audio context is supported:
          try {
            const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.type = 'sine';
            osc.frequency.setValueAtTime(880, audioCtx.currentTime); // A5 note
            gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
            osc.start();
            osc.stop(audioCtx.currentTime + 0.15);
          } catch (e) {
            console.log("No audio playback capability, skipping chime:", e);
          }

          setSeenRequestIds(prev => {
            const updated = new Set(prev);
            newRequests.forEach(r => updated.add(r.id));
            return updated;
          });
        }
      }
    } else if (requests && requests.length === 0 && isFirstRequestsLoad) {
      setIsFirstRequestsLoad(false);
    }
  }, [requests, isFirstRequestsLoad, seenRequestIds, t]);

  useEffect(() => {
    if (isMobileMenuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isMobileMenuOpen]);
  
  useEffect(() => {
    if (currentUser) {
      const userPermissions = currentUser.permissions || [];
      if (!userPermissions.includes(activeScreen)) {
        const firstPermittedScreen = userPermissions[0];
        const defaultScreen = firstPermittedScreen || 'dashboard';
        setActiveScreen(defaultScreen);
      }
    }
  }, [currentUser, activeScreen, setActiveScreen]);

  if (setupRequired) {
    return (
      <Suspense fallback={<AppShellSkeleton />}>
        <SetupWizardModal onComplete={() => setSetupRequired(false)} />
      </Suspense>
    );
  }

  // Public Storefront renders immediately with skeletons while products load (no blocking spinner)
  if (isStorefrontSurface()) {
    return (
      <>
        <Suspense fallback={<StorefrontSkeleton />}>
          <WebsiteScreen />
        </Suspense>
        {!window.omsDesktop && <><Analytics /><SpeedInsights /></>}
      </>
    );
  }

  if (isLoading || !hasCheckedSession) {
    return <AppShellSkeleton />;
  }

  // Public Invoice View on Vercel without requiring authentication
  const isInvoiceRoute = typeof window !== 'undefined' && (
    window.location.pathname.startsWith('/invoice/') ||
    window.location.pathname.startsWith('/verify') ||
    window.location.search.includes('invoice=') ||
    window.location.search.includes('verify=') ||
    window.location.search.includes('v=') ||
    window.location.hash.includes('invoice') ||
    window.location.hash.includes('verify')
  );
  if (isInvoiceRoute) {
    return (
      <Suspense fallback={<AppShellSkeleton />}>
        <PublicInvoiceScreen />
      </Suspense>
    );
  }

  // Public Order Tracking View on Vercel
  const isTrackingRoute = typeof window !== 'undefined' && (
    window.location.pathname.startsWith('/track/') ||
    window.location.search.includes('track=') ||
    window.location.hash.includes('track')
  );
  if (isTrackingRoute) {
    return (
      <Suspense fallback={<AppShellSkeleton />}>
        <PublicTrackingScreen />
      </Suspense>
    );
  }

  // --- Require Login to Access OMS ---
  if (!currentUser) {
    return (
      <Suspense fallback={<AppShellSkeleton />}>
        <AuthScreen />
      </Suspense>
    );
  }

  const userPermissions = currentUser.permissions || [];

  const renderScreen = () => {
    const userPermissions = currentUser?.permissions || [];
    
    // While useEffect updates the state, render the permitted fallback immediately to avoid rendering unauthorized screens for a frame.
    const screenToRender = userPermissions.includes(activeScreen) ? activeScreen : (userPermissions[0] || 'dashboard');

    return (
      <motion.div
        key={screenToRender}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -10 }}
        transition={{ duration: 0.2, ease: 'easeOut' }}
        className="w-full min-w-0 h-full"
      >
        <Suspense fallback={<ScreenSkeleton />}>
          {(() => {
            switch (screenToRender) {
              case 'dashboard': return <DashboardScreen />;
              case 'pos': return <PosScreen />;
              case 'orders': return <OrdersScreen />;
              case 'quotations': return <QuotationsScreen />;
              case 'inventory': return <InventoryScreen />;
              case 'finance': return <FinanceScreen />;
              case 'customers': return <CustomersScreen />;
              case 'suppliers': return <SuppliersScreen />;
              case 'delivery': return <DeliveryScreen />;
              case 'requests': return <RequestsScreen />;
              case 'users': return <UsersScreen />;
              case 'purchaseOrders': return <PurchaseOrdersScreen />;
              case 'maintenance': return <MaintenanceScreen />;
              case 'settings': return <SettingsScreen />;
              case 'reports': return <ReportsScreen />;
              case 'marketing': return <MarketingScreen />;
              default: return <DashboardScreen />;
            }
          })()}
        </Suspense>
      </motion.div>
    );
  };

  return (
    <>
      <MobileSidebar isMobileMenuOpen={isMobileMenuOpen} toggleMobileMenu={toggleMobileMenu} />
      <div className="flex h-[100dvh] min-h-[100dvh] text-foreground font-sans relative overflow-hidden">
        <Sidebar />
        <div className="flex-1 flex flex-col overflow-hidden relative min-w-0">
          <Header />
          {availableUpdate && (
            <div className="bg-gradient-to-r from-amber-600 via-amber-500 to-amber-600 text-slate-950 px-3 sm:px-4 py-2 sm:py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 text-xs font-bold shadow-md relative z-40 border-b border-amber-400 animate-slide-in-top">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="p-1 bg-slate-950 text-amber-400 rounded-lg shrink-0">🚀</span>
                <span className="truncate">
                  {language === 'ar'
                    ? `تنبيه: يتوفر إصدار جديد من برنامج مودرن هاوس (v${availableUpdate.version})! يرجى تحميله وتثبيته للاستفادة من أحدث التحسينات.`
                    : `Notice: A new version of Modern House OMS (v${availableUpdate.version}) is available! Please download and install the update.`}
                </span>
                {availableUpdate.releaseNotes && (
                  <span className="hidden lg:inline text-[11px] opacity-90 font-normal">
                    — {availableUpdate.releaseNotes}
                  </span>
                )}
              </div>
              <div className="flex items-center justify-end gap-2 shrink-0">
                <a
                  href={availableUpdate.downloadUrl || 'https://github.com/3li7aleem/Modern-House-OMS/releases'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1 bg-slate-950 hover:bg-slate-900 text-amber-300 rounded-xl text-xs font-black shadow transition flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{language === 'ar' ? 'تحميل التحديث' : 'Download Update'}</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    localStorage.setItem(`dismissed_update_${availableUpdate.version}`, 'true');
                    setAvailableUpdate(null);
                  }}
                  className="p-1 hover:bg-black/10 rounded-lg text-slate-950 transition cursor-pointer"
                  title={language === 'ar' ? 'تخطي التنبيه' : 'Dismiss'}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
          <main className="flex-1 overflow-x-hidden overflow-y-auto no-scrollbar scroll-smooth relative bg-slate-50/40 dark:bg-slate-950/40">
            {/* Subtle textured background pattern & soft ambient gradient overlay clipped inside bounds */}
            <div className="absolute inset-0 overflow-hidden pointer-events-none -z-10">
              <div className="absolute inset-0 opacity-40 dark:opacity-25 bg-[radial-gradient(#94a3b8_1.2px,transparent_1.2px)] [background-size:24px_24px] [mask-image:radial-gradient(ellipse_at_center,black_60%,transparent_100%)]" />
              <div className="absolute top-0 right-1/4 w-[500px] h-[500px] bg-gradient-to-br from-[#14213D]/8 via-amber-500/5 to-transparent rounded-full blur-3xl" />
              <div className="absolute bottom-10 left-10 w-[450px] h-[450px] bg-gradient-to-tr from-amber-500/6 via-[#14213D]/5 to-transparent rounded-full blur-3xl" />
            </div>

            <div className="w-full mx-auto px-3 sm:px-5 lg:px-6 pt-3 sm:pt-5 lg:pt-6 pb-24 md:pb-6 max-w-[1600px]">
              {renderScreen()}
            </div>
          </main>
          <BottomNav />
        </div>
      </div>

      {/* Floating Real-time Toast Alerts */}
      <div 
        className="fixed bottom-20 md:bottom-6 right-3 left-3 sm:left-auto sm:right-6 z-[80] flex flex-col gap-2.5 max-w-sm pointer-events-none"
      >
        {toasts.map(toast => (
          <div 
            key={toast.id}
            onClick={() => {
              setActiveScreen('requests');
              setToasts(prev => prev.filter(t => t.id !== toast.id));
            }}
            className="pointer-events-auto bg-card dark:bg-dark-card border-l-4 border-primary dark:border-primary shadow-2xl rounded-xl p-4 flex gap-3 items-start cursor-pointer hover:scale-102 transition transform duration-300 animate-slide-in-right relative"
            style={{ direction: t('general.direction') as any }}
          >
            <div className="p-2 bg-primary/10 rounded-full text-primary mt-0.5">
              <Bell className="w-5 h-5 animate-bounce text-primary" />
            </div>
            <div className="flex-1 min-w-0 pr-6 pl-1 text-left rtl:text-right">
              <h4 className="text-sm font-semibold text-text-primary dark:text-dark-text-primary">
                {t('requests.new_alert_title') || 'New Order Alert!'}
              </h4>
              <p className="text-xs text-text-secondary dark:text-dark-text-secondary mt-1">
                {toast.message}
              </p>
              <span className="text-[10px] text-primary font-medium hover:underline inline-block mt-2">
                {t('requests.view_now') || 'Click to view requests page →'}
              </span>
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                setToasts(prev => prev.filter(t => t.id !== toast.id));
              }}
              className="absolute top-3 right-3 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>

      <style>{`
        @keyframes slideInRight {
          from { transform: translateX(100%); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }
        .animate-slide-in-right {
          animation: slideInRight 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        .hover\\:scale-102:hover {
          transform: scale(1.02);
        }
      `}</style>

      <><Analytics /><SpeedInsights /></>
    </>
  );
};

export default App;
