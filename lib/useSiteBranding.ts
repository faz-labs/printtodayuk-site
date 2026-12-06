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

export function useSiteBranding(initialBranding?: SiteBranding | null): SiteBranding {
  const [branding, setBranding] = useState<SiteBranding>(() => ({
    ...DEFAULT_BRANDING,
    ...(initialBranding || {}),
  }));

  useEffect(() => {
    if (initialBranding) {
      setBranding({ ...DEFAULT_BRANDING, ...initialBranding });
    }
  }, [initialBranding]);

  useEffect(() => {
    let active = true;

    const cached = getLocalSiteBranding();
    if (cached && (cached.updatedAt || 0) > (initialBranding?.updatedAt || 0)) {
      setBranding({ ...DEFAULT_BRANDING, ...cached });
    }

    fetch('/api/branding', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.branding) {
          setBranding({ ...DEFAULT_BRANDING, ...data.branding });
        }
      })
      .catch(() => {});

    const handleStorage = (e: StorageEvent) => {
      if (e.key !== SITE_BRANDING_STORAGE_KEY) return;
      try {
        const parsed = e.newValue ? JSON.parse(e.newValue) : null;
        if (parsed && typeof parsed === 'object') {
          setBranding({ ...DEFAULT_BRANDING, ...parsed });
        }
      } catch {}
    };

    const handleLocalUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<SiteBranding>;
      if (customEvent.detail) {
        setBranding({ ...DEFAULT_BRANDING, ...customEvent.detail });
      }
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener(SITE_BRANDING_UPDATED_EVENT, handleLocalUpdate);
    return () => {
      active = false;
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(SITE_BRANDING_UPDATED_EVENT, handleLocalUpdate);
    };
  }, [initialBranding?.updatedAt]);

  return branding;
}
