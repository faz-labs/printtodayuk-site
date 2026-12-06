import React, { Suspense } from 'react';
import { TopBar } from '@/components/storefront/TopBar';
import { Navbar } from '@/components/storefront/Navbar';
import { Footer } from '@/components/storefront/Footer';
import { CallMeProvider } from '@/components/storefront/CallMeContext';
import { CallMeModal } from '@/components/storefront/CallMeModal';
import { FloatingWhatsApp } from '@/components/storefront/FloatingWhatsApp';
import { SnowfallOverlay } from '@/components/storefront/SnowfallOverlay';

import { getCategories, getProducts, getSiteBranding as getClientSiteBranding } from '@/lib/db';
import { getSiteBranding as getServerSiteBranding } from '@/lib/db.server';
import { hasAdminSdkCredentials } from '@/lib/firebaseAdmin';

export default async function StorefrontLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [categories, products, initialBranding] = await Promise.all([
    getCategories().catch(() => []),
    getProducts().catch(() => []),
    hasAdminSdkCredentials()
      ? getServerSiteBranding().catch(() => null)
      : getClientSiteBranding().catch(() => null),
  ]);

  return (
    <CallMeProvider>
      <div className="flex min-h-screen flex-col bg-slate-50 relative">
        <TopBar />
        <Navbar
          initialCategories={categories}
          initialProducts={products}
          initialBranding={initialBranding}
        />
        <main className="flex-1">{children}</main>
        <Footer initialBranding={initialBranding} />
        <CallMeModal />
        <FloatingWhatsApp />
        <Suspense fallback={null}>
          <SnowfallOverlay />
        </Suspense>
      </div>
    </CallMeProvider>
  );
}
