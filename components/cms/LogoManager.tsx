'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  PaintBrush,
  UploadSimple,
  CloudArrowUp,
  CheckCircle,
  WarningCircle,
  ArrowCounterClockwise,
  Trash,
  FloppyDisk,
  Link as LinkIcon,
  Eye,
  Monitor,
  Layout,
  Sparkle,
} from '@phosphor-icons/react';
import { SiteBranding } from '@/lib/types';
import { getAdminAuthHeaders, useAuth } from '@/lib/auth-context';
import { saveLocalSiteBranding } from '@/lib/db';
import { convertAndOptimizeImage } from '@/lib/image-optimizer';

const DEFAULT_FALLBACK_LOGO = '/images/logo.png?v=2';
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

interface S3StatusInfo {
  isConfigured: boolean;
  region?: string | null;
  bucketName?: string | null;
  cloudFrontDomain?: string | null;
  folder?: string | null;
}

interface LogoManagerProps {
  initialBranding?: SiteBranding | null;
  onBrandingUpdated?: (branding: SiteBranding) => void;
}

function createFileDataUrl(file: File): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

async function fetchWithFreshAdminAuth(
  input: RequestInfo | URL,
  init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> }
): Promise<Response> {
  const initialHeaders = await getAdminAuthHeaders(false);
  const firstRes = await fetch(input, {
    ...init,
    headers: {
      ...(init.headers || {}),
      ...initialHeaders,
    },
  });

  if (firstRes.status !== 401) {
    return firstRes;
  }

  const refreshedHeaders = await getAdminAuthHeaders(true);
  if (Object.keys(refreshedHeaders).length === 0) {
    return firstRes;
  }

  return fetch(input, {
    ...init,
    headers: {
      ...(init.headers || {}),
      ...refreshedHeaders,
    },
  });
}

export function LogoManager({
  initialBranding,
  onBrandingUpdated,
}: LogoManagerProps) {
  const { user } = useAuth();
  const onBrandingUpdatedRef = useRef(onBrandingUpdated);
  onBrandingUpdatedRef.current = onBrandingUpdated;

  const mainInputRef = useRef<HTMLInputElement | null>(null);
  const footerInputRef = useRef<HTMLInputElement | null>(null);

  const [logoUrl, setLogoUrl] = useState(initialBranding?.logoUrl || '');
  const [footerLogoUrl, setFooterLogoUrl] = useState(initialBranding?.footerLogoUrl || '');
  const [logoAlt, setLogoAlt] = useState(initialBranding?.logoAlt || 'Print Today UK');
  const [updatedAt, setUpdatedAt] = useState<number | undefined>(initialBranding?.updatedAt);
  const [updatedBy, setUpdatedBy] = useState<string | undefined>(initialBranding?.updatedBy);

  // Instant client-side data URL previews so freshly selected files render immediately and survive CDN hiccups
  const [localPreviews, setLocalPreviews] = useState<{ main: string; footer: string }>({
    main: '',
    footer: '',
  });
  const [cardNotices, setCardNotices] = useState<{
    main: { type: 'success' | 'error'; text: string } | null;
    footer: { type: 'success' | 'error'; text: string } | null;
  }>({ main: null, footer: null });

  const [s3Status, setS3Status] = useState<S3StatusInfo | null>(null);
  const [authDiagnostic, setAuthDiagnostic] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [uploadingTarget, setUploadingTarget] = useState<'main' | 'footer' | null>(null);
  const [dragTarget, setDragTarget] = useState<'main' | 'footer' | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [previewSurface, setPreviewSurface] = useState<'brand' | 'checker' | 'dark'>('checker');
  const [remotePreviewErrors, setRemotePreviewErrors] = useState<{
    main: boolean;
    footer: boolean;
  }>({ main: false, footer: false });

  const applyBrandingState = useCallback((branding: SiteBranding, notifyParent = false) => {
    setLogoUrl(branding.logoUrl || '');
    setFooterLogoUrl(branding.footerLogoUrl || '');
    setLogoAlt(branding.logoAlt || 'Print Today UK');
    setUpdatedAt(branding.updatedAt);
    setUpdatedBy(branding.updatedBy);
    saveLocalSiteBranding(branding);
    if (notifyParent && onBrandingUpdatedRef.current) {
      onBrandingUpdatedRef.current(branding);
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function loadInitialBranding() {
      setIsLoading(true);
      try {
        const brandingRes = await fetch('/api/branding', { cache: 'no-store' });
        if (active && brandingRes.ok) {
          const data = await brandingRes.json();
          if (data?.branding) {
            applyBrandingState(data.branding, true);
          }
        }
      } catch (err) {
        console.error('Failed to load site branding:', err);
      } finally {
        if (active) setIsLoading(false);
      }
    }

    loadInitialBranding();
    return () => {
      active = false;
    };
  }, [applyBrandingState]);

  useEffect(() => {
    if (!user) return;
    let active = true;

    async function checkS3Status() {
      try {
        const s3Res = await fetchWithFreshAdminAuth('/api/upload', {
          method: 'GET',
          cache: 'no-store',
        });

        if (!active) return;

        if (s3Res.ok) {
          const s3Data = await s3Res.json();
          setS3Status(s3Data);
          setAuthDiagnostic(null);
        } else if (s3Res.status === 401) {
          setAuthDiagnostic(
            'Server admin verification returned 401 Unauthorized. Ensure FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL, and FIREBASE_ADMIN_PRIVATE_KEY are set cleanly in your server environment (restart dev server after editing .env.local).'
          );
        }
      } catch (err) {
        console.warn('Could not check S3 upload status:', err);
      }
    }

    checkS3Status();
    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    setRemotePreviewErrors((prev) => ({ ...prev, main: false }));
  }, [logoUrl]);

  useEffect(() => {
    setRemotePreviewErrors((prev) => ({ ...prev, footer: false }));
  }, [footerLogoUrl, logoUrl]);

  const persistBranding = async (
    next: {
      logoUrl: string;
      footerLogoUrl: string;
      logoAlt: string;
    },
    successMessage: string
  ): Promise<{ ok: boolean; error?: string }> => {
    setIsSaving(true);
    setNotice(null);
    try {
      const res = await fetchWithFreshAdminAuth('/api/branding', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(next),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.branding) {
        throw new Error(data?.error || `Failed to save branding settings (HTTP ${res.status}).`);
      }

      applyBrandingState(data.branding, true);
      setNotice({ type: 'success', text: successMessage });
      return { ok: true };
    } catch (err: any) {
      const msg = err?.message || 'Could not save website logo settings.';
      setNotice({ type: 'error', text: msg });
      return { ok: false, error: msg };
    } finally {
      setIsSaving(false);
    }
  };

  const handleLogoUpload = async (target: 'main' | 'footer', file?: File | null) => {
    if (!file) return;
    setNotice(null);
    setCardNotices((prev) => ({ ...prev, [target]: null }));

    if (file.size > MAX_UPLOAD_BYTES) {
      const sizeMsg =
        'Logo file is larger than 15 MB. Please upload a smaller PNG, SVG, WebP, or JPG.';
      setNotice({ type: 'error', text: sizeMsg });
      setCardNotices((prev) => ({ ...prev, [target]: { type: 'error', text: sizeMsg } }));
      return;
    }

    setUploadingTarget(target);
    try {
      // Show immediate local preview right inside CMS even before cloud upload finishes
      const immediatePreview = await createFileDataUrl(file);
      if (immediatePreview) {
        setLocalPreviews((prev) => ({ ...prev, [target]: immediatePreview }));
        setRemotePreviewErrors((prev) => ({ ...prev, [target]: false }));
      }

      const optimizedFile = await convertAndOptimizeImage(file, 2560, 0.94);
      const formData = new FormData();
      formData.append('files', optimizedFile);
      formData.append('file', optimizedFile);

      const uploadRes = await fetchWithFreshAdminAuth('/api/upload', {
        method: 'POST',
        body: formData,
      });

      const uploadData = await uploadRes.json().catch(() => ({}));
      if (!uploadRes.ok) {
        throw new Error(
          uploadData?.error || `Upload failed (HTTP ${uploadRes.status}). Check server logs & credentials.`
        );
      }

      const uploadedUrl: string =
        uploadData?.urls?.[0] || uploadData?.files?.[0]?.url || uploadData?.url || '';
      if (!uploadedUrl) {
        throw new Error('Upload succeeded but no asset URL was returned.');
      }

      const nextPayload = {
        logoUrl: target === 'main' ? uploadedUrl : logoUrl.trim(),
        footerLogoUrl: target === 'footer' ? uploadedUrl : footerLogoUrl.trim(),
        logoAlt: logoAlt.trim() || 'Print Today UK',
      };

      setLogoUrl(nextPayload.logoUrl);
      setFooterLogoUrl(nextPayload.footerLogoUrl);
      setRemotePreviewErrors((prev) => ({ ...prev, [target]: false }));

      const successMsg =
        target === 'main'
          ? 'Main logo uploaded to AWS S3 (Print Today/) and published live!'
          : 'Footer logo uploaded to AWS S3 (Print Today/) and published live!';

      const saveResult = await persistBranding(nextPayload, successMsg);
      if (saveResult.ok) {
        setCardNotices((prev) => ({
          ...prev,
          [target]: { type: 'success', text: successMsg },
        }));
      } else {
        setCardNotices((prev) => ({
          ...prev,
          [target]: {
            type: 'error',
            text: `Uploaded to S3, but saving live setting failed: ${saveResult.error}`,
          },
        }));
      }
    } catch (err: any) {
      console.error('Logo upload failed:', err);
      const errMsg = err?.message || 'Failed to upload logo to AWS S3.';
      setNotice({ type: 'error', text: errMsg });
      setCardNotices((prev) => ({
        ...prev,
        [target]: { type: 'error', text: errMsg },
      }));
    } finally {
      setUploadingTarget(null);
      setDragTarget(null);
      if (target === 'main' && mainInputRef.current) {
        mainInputRef.current.value = '';
      }
      if (target === 'footer' && footerInputRef.current) {
        footerInputRef.current.value = '';
      }
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistBranding(
      {
        logoUrl: logoUrl.trim(),
        footerLogoUrl: footerLogoUrl.trim(),
        logoAlt: logoAlt.trim() || 'Print Today UK',
      },
      'Website logo & branding settings saved live.'
    );
  };

  const handleClearFooterOverride = async () => {
    setLocalPreviews((prev) => ({ ...prev, footer: '' }));
    setCardNotices((prev) => ({ ...prev, footer: null }));
    await persistBranding(
      {
        logoUrl: logoUrl.trim(),
        footerLogoUrl: '',
        logoAlt: logoAlt.trim() || 'Print Today UK',
      },
      'Footer override cleared. Storefront footer now shares the main header logo.'
    );
  };

  const handleResetToDefault = async () => {
    if (!confirm('Reset the website logo back to the built-in default Print Today UK logo?')) {
      return;
    }

    setIsResetting(true);
    setNotice(null);
    setCardNotices({ main: null, footer: null });
    try {
      const res = await fetchWithFreshAdminAuth('/api/branding', {
        method: 'DELETE',
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.branding) {
        throw new Error(data?.error || 'Failed to reset logo.');
      }

      setLocalPreviews({ main: '', footer: '' });
      setRemotePreviewErrors({ main: false, footer: false });
      applyBrandingState(data.branding, true);
      setNotice({
        type: 'success',
        text: 'Website logo reset to default (/images/logo.png).',
      });
    } catch (err: any) {
      setNotice({
        type: 'error',
        text: err?.message || 'Failed to reset website logo.',
      });
    } finally {
      setIsResetting(false);
    }
  };

  const mainRemoteUrl = logoUrl.trim();
  const footerRemoteUrl = footerLogoUrl.trim() || mainRemoteUrl;
  const activeMainLogo =
    (!remotePreviewErrors.main && mainRemoteUrl) ||
    localPreviews.main ||
    DEFAULT_FALLBACK_LOGO;
  const activeFooterLogo =
    (!remotePreviewErrors.footer && footerRemoteUrl) ||
    localPreviews.footer ||
    (!footerLogoUrl.trim() ? localPreviews.main : '') ||
    DEFAULT_FALLBACK_LOGO;

  const previewSurfaceClass =
    previewSurface === 'dark'
      ? 'bg-slate-900 border-slate-800'
      : previewSurface === 'checker'
      ? 'bg-[linear-gradient(45deg,#e2e8f0_25%,transparent_25%),linear-gradient(-45deg,#e2e8f0_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#e2e8f0_75%),linear-gradient(-45deg,transparent_75%,#e2e8f0_75%)] bg-[length:16px_16px] bg-[position:0_0,0_8px,8px_-8px,-8px_0] bg-white border-slate-200'
      : 'bg-white border-slate-200';

  if (isLoading) {
    return (
      <div className="bg-white rounded-3xl border border-slate-200 p-10 text-center shadow-sm">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#012169]/5 text-[#012169] mb-4">
          <PaintBrush size={24} className="animate-pulse" />
        </div>
        <p className="text-sm font-bold text-slate-800">Loading brand logo settings...</p>
        <p className="text-xs text-slate-500 mt-1">Checking Firestore branding config and AWS S3 storage.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-[#012169] text-white flex items-center justify-center shrink-0 shadow-md shadow-[#012169]/20">
              <PaintBrush size={24} weight="duotone" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-xl font-black text-slate-900">Site Logo &amp; Branding</h2>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-0.5 text-[11px] font-bold text-emerald-700">
                  <CloudArrowUp size={14} weight="bold" />
                  AWS S3: {s3Status?.bucketName ? `${s3Status.bucketName}/Print Today/` : 'Print Today/'}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-2xl">
                Upload a PNG, SVG, or WebP logo directly to your AWS S3 directory (<code className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[11px]">Print Today/</code>). Uploaded logos update both the storefront header navbar and footer immediately.
              </p>
              {updatedAt && (
                <p className="text-[11px] font-semibold text-slate-400 mt-2">
                  Last published {new Date(updatedAt).toLocaleString()}
                  {updatedBy ? ` by ${updatedBy}` : ''}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResetToDefault}
              disabled={isResetting || isSaving || (!logoUrl && !footerLogoUrl && !localPreviews.main && !localPreviews.footer)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <ArrowCounterClockwise size={15} />
              {isResetting ? 'Resetting...' : 'Reset to Default'}
            </button>
          </div>
        </div>

        <AnimatePresence mode="wait">
          {notice && (
            <motion.div
              key={notice.text}
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className={`mt-5 flex items-center gap-3 rounded-2xl border px-4 py-3 text-xs font-bold ${
                notice.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {notice.type === 'success' ? (
                <CheckCircle size={18} weight="fill" className="text-emerald-600 shrink-0" />
              ) : (
                <WarningCircle size={18} weight="fill" className="text-rose-600 shrink-0" />
              )}
              <span>{notice.text}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {authDiagnostic && (
          <div className="mt-4 flex items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800">
            <WarningCircle size={18} weight="fill" className="text-rose-600 shrink-0" />
            <span>{authDiagnostic}</span>
          </div>
        )}

        {s3Status && !s3Status.isConfigured && (
          <div className="mt-4 flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-800">
            <WarningCircle size={18} weight="fill" className="text-amber-600 shrink-0" />
            <span>
              AWS S3 credentials are not configured in this environment. You can still enter an external HTTPS or local logo path below, or add S3 environment variables to enable direct S3 uploads.
            </span>
          </div>
        )}
      </div>

      {/* Live Storefront Previews */}
      <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Eye size={18} className="text-[#012169]" weight="bold" />
            <h3 className="text-sm font-black text-slate-900">Live Storefront Preview</h3>
          </div>
          <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-1">
            {(
              [
                { id: 'checker', label: 'Transparent Grid' },
                { id: 'brand', label: 'White' },
                { id: 'dark', label: 'Dark Contrast' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPreviewSurface(opt.id)}
                className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  previewSurface === opt.id
                    ? 'bg-white text-[#012169] shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Header Navbar Preview */}
          <div className="rounded-2xl border border-slate-200 overflow-hidden bg-slate-50">
            <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between bg-slate-100/70">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-slate-600">
                <Monitor size={14} weight="bold" />
                Header Navbar Preview
              </span>
              <span className="text-[10px] font-bold text-slate-500">
                {mainRemoteUrl
                  ? 'Custom S3 / URL'
                  : localPreviews.main
                  ? 'Local Preview (Unsaved)'
                  : 'Default (/images/logo.png)'}
              </span>
            </div>
            <div className={`px-5 py-6 flex items-center justify-between gap-4 border-b transition-colors ${previewSurfaceClass}`}>
              <img
                key={activeMainLogo}
                src={activeMainLogo}
                alt={logoAlt || 'Print Today UK'}
                className="h-10 min-h-[36px] w-auto max-w-[190px] shrink-0 object-contain block"
                onError={() => {
                  if (mainRemoteUrl && !remotePreviewErrors.main) {
                    setRemotePreviewErrors((prev) => ({ ...prev, main: true }));
                  }
                }}
              />
              <div className="hidden sm:flex items-center gap-2 opacity-40">
                <span className="h-2.5 w-16 rounded-full bg-slate-300" />
                <span className="h-2.5 w-20 rounded-full bg-slate-300" />
                <span className="h-7 w-20 rounded-lg bg-[#D81B60]" />
              </div>
            </div>
            {remotePreviewErrors.main && mainRemoteUrl && (
              <div className="px-4 py-2 bg-amber-50 border-t border-amber-200 text-[11px] font-semibold text-amber-800 flex items-center gap-2">
                <WarningCircle size={14} weight="fill" className="text-amber-600 shrink-0" />
                <span className="truncate">
                  Remote CDN URL could not be loaded ({mainRemoteUrl}). Showing local fallback preview.
                </span>
              </div>
            )}
          </div>

          {/* Footer Preview */}
          <div className="rounded-2xl border border-slate-200 overflow-hidden bg-slate-50">
            <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between bg-slate-100/70">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-slate-600">
                <Layout size={14} weight="bold" />
                Footer Logo Preview
              </span>
              <span className="text-[10px] font-bold text-slate-500">
                {footerLogoUrl.trim()
                  ? 'Custom Footer Override'
                  : localPreviews.footer
                  ? 'Local Footer Preview'
                  : logoUrl.trim() || localPreviews.main
                  ? 'Using Main Logo'
                  : 'Default (/images/logo.png)'}
              </span>
            </div>
            <div className={`px-5 py-6 flex items-center justify-between gap-4 border-b transition-colors ${previewSurfaceClass}`}>
              <img
                key={activeFooterLogo}
                src={activeFooterLogo}
                alt={logoAlt || 'Print Today UK'}
                className="h-9.5 min-h-[34px] w-auto max-w-[175px] shrink-0 object-contain block"
                onError={() => {
                  if (footerRemoteUrl && !remotePreviewErrors.footer) {
                    setRemotePreviewErrors((prev) => ({ ...prev, footer: true }));
                  }
                }}
              />
              <div className="hidden sm:flex items-center gap-2 opacity-40">
                <span className="h-6 w-6 rounded-lg bg-slate-300" />
                <span className="h-6 w-6 rounded-lg bg-slate-300" />
                <span className="h-6 w-6 rounded-lg bg-slate-300" />
              </div>
            </div>
            {remotePreviewErrors.footer && footerRemoteUrl && (
              <div className="px-4 py-2 bg-amber-50 border-t border-amber-200 text-[11px] font-semibold text-amber-800 flex items-center gap-2">
                <WarningCircle size={14} weight="fill" className="text-amber-600 shrink-0" />
                <span className="truncate">
                  Remote CDN URL could not be loaded ({footerRemoteUrl}). Showing local fallback preview.
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Upload Dropzones */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {(
          [
            {
              key: 'main' as const,
              title: 'Main Website Logo (Header & Default)',
              subtitle:
                'Transparent PNG or crisp SVG recommended (e.g. 380x96px). Automatically optimized while preserving transparency and vector crispness.',
              currentUrl: logoUrl,
              activePreview: activeMainLogo,
              localPreview: localPreviews.main,
              inputRef: mainInputRef,
              badge: 'Primary Logo',
            },
            {
              key: 'footer' as const,
              title: 'Optional Footer Logo Override',
              subtitle:
                'Only needed if your footer should use a different logo variation. Leave blank to automatically mirror the Main Logo.',
              currentUrl: footerLogoUrl,
              activePreview: activeFooterLogo,
              localPreview: localPreviews.footer,
              inputRef: footerInputRef,
              badge: 'Optional',
            },
          ]
        ).map((zone) => {
          const isUploading = uploadingTarget === zone.key;
          const isDragging = dragTarget === zone.key;
          const cardNotice = cardNotices[zone.key];
          const hasZoneCustom = Boolean(zone.currentUrl.trim() || zone.localPreview);

          return (
            <div
              key={zone.key}
              className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <h3 className="text-sm font-black text-slate-900">{zone.title}</h3>
                  <span
                    className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full ${
                      zone.key === 'main'
                        ? 'bg-[#012169]/10 text-[#012169]'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {zone.badge}
                  </span>
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">{zone.subtitle}</p>
              </div>

              {/* Inline thumbnail inside the card so upload feedback is immediately visible */}
              <div className="flex items-center gap-3 rounded-2xl border border-slate-200 p-3 bg-slate-50/80">
                <div className={`h-14 w-32 rounded-xl border border-slate-200 px-2 flex items-center justify-center shrink-0 overflow-hidden ${previewSurfaceClass}`}>
                  <img
                    key={`card-${zone.key}-${zone.activePreview}`}
                    src={zone.activePreview}
                    alt={logoAlt || 'Print Today UK'}
                    className="max-h-10 max-w-full w-auto object-contain block"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-black text-slate-800">
                    {isUploading
                      ? 'Uploading to AWS S3...'
                      : zone.currentUrl.trim()
                      ? 'Uploaded & Active'
                      : zone.localPreview
                      ? 'Selected Preview (Upload Incomplete)'
                      : zone.key === 'footer' && (logoUrl.trim() || localPreviews.main)
                      ? 'Mirroring Main Logo'
                      : 'Using Default Brand Logo'}
                  </div>
                  <p className="text-[10px] font-mono text-slate-500 truncate mt-0.5">
                    {zone.currentUrl.trim() || (hasZoneCustom ? 'Local preview active' : DEFAULT_FALLBACK_LOGO)}
                  </p>
                </div>
              </div>

              {cardNotice && (
                <div
                  className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-[11px] font-bold ${
                    cardNotice.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {cardNotice.type === 'success' ? (
                    <CheckCircle size={15} weight="fill" className="text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <WarningCircle size={15} weight="fill" className="text-rose-600 shrink-0 mt-0.5" />
                  )}
                  <span>{cardNotice.text}</span>
                </div>
              )}

              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragTarget(zone.key);
                }}
                onDragLeave={() => setDragTarget((prev) => (prev === zone.key ? null : prev))}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragTarget(null);
                  const dropped = e.dataTransfer.files?.[0];
                  handleLogoUpload(zone.key, dropped);
                }}
                className={`relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition-all cursor-pointer ${
                  isDragging
                    ? 'border-[#D81B60] bg-pink-50/60 scale-[1.01]'
                    : 'border-slate-300 bg-slate-50/70 hover:border-[#012169] hover:bg-slate-50'
                }`}
              >
                <input
                  ref={zone.inputRef}
                  type="file"
                  accept="image/png,image/svg+xml,image/jpeg,image/webp,image/avif"
                  disabled={isUploading || isSaving}
                  className="hidden"
                  onChange={(e) => {
                    const picked = e.target.files?.[0];
                    handleLogoUpload(zone.key, picked);
                  }}
                />
                <div className="w-11 h-11 rounded-2xl bg-white border border-slate-200 shadow-sm flex items-center justify-center text-[#012169] mb-3">
                  {isUploading ? (
                    <Sparkle size={20} className="animate-spin text-[#D81B60]" />
                  ) : (
                    <UploadSimple size={20} weight="bold" />
                  )}
                </div>
                <p className="text-xs font-black text-slate-900">
                  {isUploading
                    ? 'Uploading to AWS S3 (Print Today/)...'
                    : zone.currentUrl.trim()
                    ? 'Click or drop a new file to replace logo'
                    : 'Click to choose logo file or drag & drop'}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  SVG, PNG (transparent), WebP, or JPG up to 15 MB
                </p>
              </label>

              {zone.key === 'footer' && (zone.currentUrl.trim() || localPreviews.footer) && (
                <button
                  type="button"
                  onClick={handleClearFooterOverride}
                  disabled={isSaving || isUploading}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 transition-colors cursor-pointer"
                >
                  <Trash size={14} />
                  Clear Footer Override (Use Main Logo)
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* URL & Alt Text Fine-Tuning Form */}
      <form
        onSubmit={handleSaveManual}
        className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-5"
      >
        <div>
          <h3 className="text-sm font-black text-slate-900">Logo URLs &amp; Accessibility Alt Text</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Uploading automatically fills and saves these fields. You can also edit URLs or alt text directly and save.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700">Main Logo URL</label>
            <div className="relative">
              <LinkIcon
                size={15}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={logoUrl}
                onChange={(e) => {
                  const val = e.target.value;
                  setLogoUrl(val);
                  if (!val.trim()) {
                    setLocalPreviews((prev) => ({ ...prev, main: '' }));
                  }
                }}
                placeholder="/images/logo.png?v=2 or https://..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 py-2.5 text-xs font-mono text-slate-800 focus:border-[#012169] focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700">
              Footer Logo Override URL <span className="text-slate-400 font-normal">(optional)</span>
            </label>
            <div className="relative">
              <LinkIcon
                size={15}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={footerLogoUrl}
                onChange={(e) => {
                  const val = e.target.value;
                  setFooterLogoUrl(val);
                  if (!val.trim()) {
                    setLocalPreviews((prev) => ({ ...prev, footer: '' }));
                  }
                }}
                placeholder="Leave blank to mirror Main Logo"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 py-2.5 text-xs font-mono text-slate-800 focus:border-[#012169] focus:bg-white focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex-1 space-y-1.5">
            <label className="block text-xs font-bold text-slate-700">Logo Alt Text</label>
            <input
              type="text"
              value={logoAlt}
              maxLength={160}
              onChange={(e) => setLogoAlt(e.target.value)}
              placeholder="Print Today UK"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-semibold text-slate-800 focus:border-[#012169] focus:bg-white focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={isSaving || uploadingTarget !== null}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#012169] px-5 py-2.5 text-xs font-black text-white shadow-sm hover:bg-[#022d8a] disabled:opacity-60 transition-colors cursor-pointer shrink-0"
          >
            <FloppyDisk size={16} weight="bold" />
            {isSaving ? 'Saving Branding...' : 'Save Branding Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
