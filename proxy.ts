import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

/**
 * Next.js 16 Proxy (scoped exclusively to cms.* and admin.* subdomains via matcher `has`).
 * Standard storefront traffic (printtodayuk.com / www.printtodayuk.com) bypasses Proxy
 * completely, eliminating Function Invocations, Fluid Active CPU, and Observability Events.
 * Security headers are served at the Edge CDN via next.config.js headers().
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const cmsSession = request.cookies.get('cms_session')?.value;

  let response: NextResponse;

  // 1. Root request on CMS subdomain (e.g. https://cms.printtodayuk.com/)
  if (pathname === '/' || pathname === '') {
    const targetPath = cmsSession ? '/cms/dashboard' : '/cms/login';
    response = NextResponse.rewrite(new URL(targetPath, request.url));
  }
  // 2. Short paths without /cms prefix on subdomain (e.g. /login or /dashboard)
  else if (pathname === '/login') {
    response = NextResponse.rewrite(new URL('/cms/login', request.url));
  } else if (pathname === '/dashboard') {
    response = NextResponse.rewrite(new URL('/cms/dashboard', request.url));
  }
  // 3. Any other path not prefixed with /cms on the subdomain
  else if (!pathname.startsWith('/cms')) {
    response = NextResponse.rewrite(new URL(`/cms${pathname}`, request.url));
  }
  // 4. Already starts with /cms
  else {
    response = NextResponse.next();
  }

  response.headers.set('x-cms-subdomain', 'true');
  return response;
}

export const config = {
  matcher: [
    {
      source:
        '/((?!api|_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|llms.txt|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|webm|mp4|woff2?|css|js|json|txt|xml)$).*)',
      has: [{ type: 'host', value: '(cms|admin)\\..*' }],
    },
  ],
};
