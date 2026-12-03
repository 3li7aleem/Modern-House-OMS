export type SurfaceMode = 'storefront' | 'oms';

export const STOREFRONT_ORIGIN = 'https://www.modernhousebh.shop';
export const OMS_ORIGIN = 'https://app.modernhousebh.shop';
export const VERCEL_FALLBACK_ORIGIN = 'https://modern-house-oms.vercel.app';

/**
 * Determines whether the current runtime should present the public E-Commerce Storefront
 * or the internal OMS Dashboard / Staff Login.
 *
 * Rules:
 * - Electron Desktop (`window.omsDesktop`) ALWAYS runs in `'oms'` mode.
 * - Explicit `?surface=store` or `?surface=oms` query overrides (great for local/preview testing).
 * - Subdomains `app.*`, `oms.*`, `admin.*`, `*.vercel.app`, and `localhost` / `127.0.0.1` run in `'oms'` mode.
 * - Primary public domain (`modernhousebh.shop` and `www.modernhousebh.shop`) runs in `'storefront'` mode.
 */
export function getSurfaceMode(): SurfaceMode {
  if (typeof window === 'undefined') return 'oms';
  if ((window as any).omsDesktop) return 'oms';

  try {
    const params = new URLSearchParams(window.location.search);
    const override = (params.get('surface') || '').toLowerCase();
    if (override === 'store' || override === 'storefront') return 'storefront';
    if (override === 'oms' || override === 'app' || override === 'admin') return 'oms';
  } catch {
    // ignore malformed URLSearchParams
  }

  const host = (window.location.hostname || '').toLowerCase();
  if (
    host === 'modernhousebh.shop' ||
    host === 'www.modernhousebh.shop'
  ) {
    return 'storefront';
  }

  return 'oms';
}

export function isStorefrontSurface(): boolean {
  return getSurfaceMode() === 'storefront';
}
