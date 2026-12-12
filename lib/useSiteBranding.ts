'use client';

import { useState, useEffect } from 'react';
import { SiteBranding } from '@/lib/types';
import {
  SITE_BRANDING_STORAGE_KEY,
  SITE_BRANDING_UPDATED_EVENT,
  getLocalSiteBranding,
} from '@/lib/db';

const DEFAULT_BRANDING: SiteBranding = {
  logoUrl: '',
  footerLogoUrl: '',
  logoAlt: 'Print Today UK',
};

let clientBrandingCache: SiteBranding | null = null;
let inFlightBrandingRequest: Promise<SiteBranding | null> | null = null;

function fetchBrandingOnce(): Promise<SiteBranding | null> {
  if (clientBrandingCache) return Promise.resolve(clientBrandingCache);
  if (!inFlightBrandingRequest) {
    inFlightBrandingRequest = fetch('/api/branding')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const resolved = data?.branding ? { ...DEFAULT_BRANDING, ...data.branding } : null;
        if (resolved) clientBrandingCache = resolved;
        return resolved;
      })
      .catch(() => null)
      .finally(() => {
        inFlightBrandingRequest = null;
      });
  }
  return inFlightBrandingRequest;
}

export function useSiteBranding(initialBranding?: SiteBranding | null): SiteBranding {
  const hasServerBranding = Boolean(initialBranding);
  const [branding, setBranding] = useState<SiteBranding>(() => ({
    ...DEFAULT_BRANDING,
    ...(initialBranding || clientBrandingCache || {}),
  }));

  useEffect(() => {
    if (initialBranding) {
      const merged = { ...DEFAULT_BRANDING, ...initialBranding };
      clientBrandingCache = merged;
      setBranding(merged);
    }
  }, [initialBranding]);

  useEffect(() => {
    let active = true;

    const cached = getLocalSiteBranding();
    if (cached && (cached.updatedAt || 0) > (initialBranding?.updatedAt || 0)) {
      const merged = { ...DEFAULT_BRANDING, ...cached };
      clientBrandingCache = merged;
      setBranding(merged);
    }

    // Only call /api/branding when SSR did not supply initialBranding.
    // Eliminates 2 redundant dynamic serverless function invocations on every storefront page load.
    if (!hasServerBranding) {
      fetchBrandingOnce().then((resolved) => {
        if (active && resolved) {
          setBranding(resolved);
        }
      });
    }

    const handleStorage = (e: StorageEvent) => {
      if (e.key !== SITE_BRANDING_STORAGE_KEY) return;
      try {
        const parsed = e.newValue ? JSON.parse(e.newValue) : null;
        if (parsed && typeof parsed === 'object') {
          const merged = { ...DEFAULT_BRANDING, ...parsed };
          clientBrandingCache = merged;
          setBranding(merged);
        }
      } catch {}
    };

    const handleLocalUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<SiteBranding>;
      if (customEvent.detail) {
        const merged = { ...DEFAULT_BRANDING, ...customEvent.detail };
        clientBrandingCache = merged;
        setBranding(merged);
      }
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener(SITE_BRANDING_UPDATED_EVENT, handleLocalUpdate);
    return () => {
      active = false;
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(SITE_BRANDING_UPDATED_EVENT, handleLocalUpdate);
    };
  }, [hasServerBranding, initialBranding?.updatedAt]);

  return branding;
}
