import PageLoader from "@/components/PageLoader";
import { useEffect, useState, useCallback, Suspense, lazy } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  Scripts,
  useRouter,
  useRouterState,
  useHydrated,
} from "@tanstack/react-router";

import appCss from "../styles.css?url";
import { reportLovableError } from "@/lib/lovable-error-reporting";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { PlayerProvider, usePlayer } from "@/contexts/PlayerContext";
import { DownloadProvider } from "@/contexts/DownloadContext";
import { NavDirectionProvider } from "@/components/PageTransition";
import { SentryErrorBoundary } from "@/components/SentryErrorBoundary";
import SplashScreen from "@/components/SplashScreen";
import { Capacitor } from "@capacitor/core";
import { SplashActiveContext } from "@/components/splash-context";
import MobileShell from "@/components/MobileShell";
import { usePushRegistration } from "@/hooks/usePushRegistration";
import { usePlaybackSync } from "@/hooks/usePlaybackSync";
import { usePremium } from "@/hooks/usePremium";
import { useUserEQSettingsSync } from "@/lib/eqSettings";
import { useAutoEQ } from "@/hooks/useAutoEQ";
import NotFound from "@/pages/NotFound";
import PrerollAd from "@/components/ads/PrerollAd";
import LiquidGlassFilters from "@/components/LiquidGlassFilters";
import OfflineGate from "@/components/OfflineGate";
import ConfirmDialogHost from "@/components/ConfirmDialogHost";
import AccountNoticeDelivery from "@/components/AccountNoticeDelivery";


// Lazy load non-critical components
const RateUsPopup = lazy(() => import("@/components/RateUsPopup"));
const ReviewModal = lazy(() => import("@/components/ReviewModal"));
const GlobalPlayerLayer = lazy(() => import("@/components/GlobalPlayerLayer"));
const AnnouncementBanner = lazy(() => import("@/components/AnnouncementBanner"));
const NotificationNudge = lazy(() => import("@/components/NotificationNudge"));
const Toaster = lazy(() => import("@/components/ui/sonner").then(m => ({ default: m.Toaster })));
const DownloadQueuePanel = lazy(() => import("@/components/DownloadQueuePanel"));
const PWAInstallBanner = lazy(() => import("@/components/PWAInstallBanner"));

// Module-scope side effects must be idempotent: this module can be evaluated
// more than once (HMR, and the client/SSR graphs both pulling it in), and a
// second pass re-ran every boot import — that is what double-initialised Sentry
// Session Replay.
declare global {
  interface Window { __ufBooted?: boolean }
}

if (typeof window !== "undefined" && !window.__ufBooted) {
  window.__ufBooted = true;
  void import("@/lib/themeBoot");
  void import("@/lib/median");
  void import("@/lib/sentry").then((m) => m.initSentry());
  void import("@/lib/capacitorBoot").then((m) => m.initCapacitorNative());
  void import("@/lib/buildInfo").then(({ BUILD_INFO }) => {
    document.documentElement.dataset.appVersion = BUILD_INFO.version;
    document.documentElement.dataset.appRefresh = BUILD_INFO.refreshedAt;
  });
}

const GA_SNIPPET =
  "window.dataLayer = window.dataLayer || [];function gtag(){dataLayer.push(arguments);}gtag('js', new Date());gtag('config', 'G-KP0P1145TP');";

const SCHEMA_GRAPH = JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", "@id": "https://universflow.in/#website", url: "https://universflow.in/", name: "Universflow", description: "Free music streaming and download — stream, follow artists, listen offline.", publisher: { "@id": "https://universflow.in/#org" }, potentialAction: { "@type": "SearchAction", target: "https://universflow.in/search?q={search_term_string}", "query-input": "required name=search_term_string" } },
    {
      "@type": "Organization",
      "@id": "https://universflow.in/#org",
      name: "Universflow",
      legalName: "Univers Flow",
      alternateName: ["Univers Flow", "Universflow App"],
      url: "https://universflow.in/",
      description: "Universflow is a free music streaming and download app: play millions of songs, follow artists, and listen offline on Android or the web.",
      logo: { "@type": "ImageObject", url: "https://universflow.in/pwa-512x512.png", width: 512, height: 512 },
      image: "https://universflow.in/pwa-512x512.png",
      email: "universflow.in@gmail.com",
      sameAs: [
        "https://universflow.in/",
        "https://universflow.cyou/",
        "https://twitter.com/UniversFlow",
      ],
      address: { "@type": "PostalAddress", addressCountry: "IN" },
      contactPoint: [
        { "@type": "ContactPoint", contactType: "customer support", email: "universflow.in@gmail.com", url: "https://universflow.in/support", availableLanguage: ["en", "hi"] },
        { "@type": "ContactPoint", contactType: "technical support", email: "universflow.in@gmail.com", url: "https://universflow.in/support", availableLanguage: ["en", "hi"] },
      ],
    },
    {
      "@type": "SoftwareApplication",
      "@id": "https://universflow.in/#app",
      name: "Universflow",
      url: "https://universflow.in/",
      applicationCategory: "MusicApplication",
      operatingSystem: "Android, Web",
      description: "Free music streaming and offline downloads with personalized mixes, a studio equalizer, and independent artist releases.",
      installUrl: "https://universflow.in/get",
      image: "https://universflow.in/pwa-512x512.png",
      publisher: { "@id": "https://universflow.in/#org" },
      offers: { "@type": "Offer", price: "0", priceCurrency: "INR" },
    },
  ],
});



export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      // Google artwork CDNs reject image requests that carry a foreign Referer.
      { name: "referrer", content: "no-referrer" },
      { name: "viewport", content: "width=device-width, initial-scale=1.0, maximum-scale=5.0, user-scalable=yes, viewport-fit=cover" },
      { name: "google-site-verification", content: "9i6sSAmlmRyKCJS2U4vNTHoKzSLvG4qx7bViokCa7Ik" },
      { name: "keywords", content: "free music app, music streaming app, offline music app, Universflow" },
      { name: "author", content: "Universflow Team" },
      { name: "creator", content: "Universflow Team" },
      { name: "publisher", content: "Univers Flow" },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" },
      { name: "googlebot", content: "index, follow" },
      { name: "bingbot", content: "index, follow" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "format-detection", content: "telephone=no" },
      { name: "HandheldFriendly", content: "true" },
      { name: "MobileOptimized", content: "width" },
      { name: "application-name", content: "Univers Flow" },
      { name: "apple-mobile-web-app-title", content: "Univers Flow" },
      { name: "theme-color", content: "#000000" },
      { name: "msapplication-navbutton-color", content: "#000000" },
      { name: "msapplication-TileColor", content: "#000000" },
      { property: "og:site_name", content: "Universflow" },
      { property: "og:locale", content: "en_US" },
      { property: "og:locale:alternate", content: "hi_IN" },
      { name: "twitter:site", content: "@UniversFlow" },
      { name: "twitter:creator", content: "@UniversFlow" },
      { name: "twitter:domain", content: "universflow.in" },
      { name: "twitter:app:name:googleplay", content: "Universflow" },
      { name: "twitter:app:url:googleplay", content: "https://universflow.in/get" },
      { name: "pinterest-rich-pin", content: "true" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/manifest.json" },
      { rel: "apple-touch-icon", href: "/pwa-192x192.png" },
      { rel: "icon", type: "image/x-icon", href: "/favicon.ico" },
      { rel: "icon", type: "image/png", sizes: "192x192", href: "/pwa-192x192.png" },
      { rel: "icon", type: "image/png", sizes: "512x512", href: "/pwa-512x512.png" },
      { rel: "shortcut icon", href: "/favicon.ico" },
      { rel: "preconnect", href: "https://storage.googleapis.com" },
      { rel: "dns-prefetch", href: "https://storage.googleapis.com" },
      { rel: "preconnect", href: "https://kzaeahjeqlihmxrfhjqd.supabase.co" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Barlow:wght@400;500;600;700;800;900&display=swap" },
      { rel: "preload", as: "image", href: "/app-logo.webp", type: "image/webp", fetchPriority: "high" },
    ],
    scripts: [
      { src: "https://www.googletagmanager.com/gtag/js?id=G-KP0P1145TP", async: true },
      { children: GA_SNIPPET },
      { type: "application/ld+json", children: SCHEMA_GRAPH },
      // FAQPage + app-install schemas live on the routes they describe (/ and /get).
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFound,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body suppressHydrationWarning>
        <LiquidGlassFilters />
        {children}
        <Scripts />
      </body>

    </html>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);
  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-background text-foreground px-6 text-center">
      <h1 className="text-lg font-semibold mb-2">This page didn't load</h1>
      <p className="text-sm text-muted-foreground mb-6 max-w-xs">
        Something went wrong while loading this page.
      </p>
      <div className="flex gap-3">
        <button
          onClick={() => { router.invalidate(); reset(); }}
          className="bg-primary text-primary-foreground rounded-full px-6 py-2.5 text-sm font-semibold"
        >
          Try again
        </button>
        <a href="/" className="rounded-full px-6 py-2.5 text-sm font-semibold border border-border">
          Go home
        </a>
      </div>
    </div>
  );
}

const PrerollAdWrapper = () => {
  const { showPrerollAd, onPrerollAdComplete, adType } = usePlayer();
  return (
    <PrerollAd
      isOpen={showPrerollAd}
      onComplete={onPrerollAdComplete}
      onSkip={onPrerollAdComplete}
      adType={adType}
    />
  );
};

const PostAuthGate = () => {
  const { user } = useAuth();
  const [showReview, setShowReview] = useState(false);

  if (!user) return null;
  return (
    <Suspense fallback={null}>
      <RateUsPopup onOpenReview={() => setShowReview(true)} />
      <ReviewModal isOpen={showReview} onClose={() => setShowReview(false)} />
    </Suspense>
  );
};

const LazyFallback = () => <PageLoader />;

const IS_NATIVE_BUILD = import.meta.env["VITE_NATIVE_BUILD"] === "1";

// The APK's bundled first screen holds only the loader. The router can finish
// loading the page before React reaches this spot, and would then draw the page
// over HTML that holds the loader (React #418 on launch). Draw the loader for
// that first pass and the page right after, so the two always agree.
const NativeFirstOutlet = () => (useHydrated() ? <Outlet /> : <PageLoader />);

const NavigationPending = () => {
  const pending = useRouterState({ select: (state) => state.isLoading });
  // The router is already loading on the client's first render but was idle
  // when the first screen was prerendered; rendering the loader before mount
  // makes that first render differ from the HTML (React #418 on every APK launch).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted && pending ? <PageLoader /> : null;
};

const AppContent = () => {
  // The APK keeps only its native splash; the web logo cover never renders there.
  // The APK's bundled first screen is prerendered at build time, so the build
  // flag (not just the runtime check) must drop the cover: otherwise the phone's
  // first render differs from the bundled HTML and React throws #418 at launch.
  const [showSplash, setShowSplash] = useState(
    () => !IS_NATIVE_BUILD && !Capacitor.isNativePlatform(),
  );
  useEffect(() => {
    void import("@/lib/capacitorBoot").then((m) => m.hideNativeSplash());
  }, []);
  const { user } = useAuth();
  usePushRegistration();
  // After a new deploy, old page code can ask for files that no longer exist.
  // Reload once to pick up the new version instead of leaving a broken screen.
  useEffect(() => {
    const onPreloadError = (event: Event) => {
      if (sessionStorage.getItem('uf_chunk_reload') === '1') return;
      sessionStorage.setItem('uf_chunk_reload', '1');
      event.preventDefault();
      window.location.reload();
    };
    window.addEventListener('vite:preloadError', onPreloadError);
    return () => window.removeEventListener('vite:preloadError', onPreloadError);
  }, []);
  usePlaybackSync();
  useUserEQSettingsSync(user?.id);
  useAutoEQ();

  const handleSplashComplete = useCallback(() => setShowSplash(false), []);

  return (
    <SplashActiveContext.Provider value={showSplash}>
    <Suspense fallback={null}>
      <Toaster />
    </Suspense>
    <ConfirmDialogHost />
    <AccountNoticeDelivery />
    <MobileShell>
      <a
        href="#main-content"
        className="sr-only fixed left-3 top-3 z-[100] rounded-md bg-background px-4 py-2 text-foreground shadow-lg focus:not-sr-only"
      >
        Skip to content
      </a>
      <NavDirectionProvider>
        <NavigationPending />
        <Suspense fallback={null}>
          <OfflineGate />
        </Suspense>
        <Suspense fallback={<LazyFallback />}>
          <div id="main-content" tabIndex={-1} style={{ display: 'contents' }}>
            {IS_NATIVE_BUILD ? <NativeFirstOutlet /> : <Outlet />}
          </div>
        </Suspense>
      </NavDirectionProvider>
      {/* Visual cover only — never interactive, and unmounted (not just faded)
          so it can't linger over the UI and swallow taps. */}
      {showSplash && <SplashScreen key="splash" onComplete={handleSplashComplete} />}


      <div className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+10px)] z-[60] pointer-events-none">
        <div className="mx-auto max-w-md pointer-events-auto">
          <Suspense fallback={null}>
            <AnnouncementBanner />
            <NotificationNudge />
          </Suspense>
        </div>
      </div>
      <PrerollAdWrapper />
      <Suspense fallback={null}>
        <GlobalPlayerLayer />
      </Suspense>

      <PostAuthGate />
      <Suspense fallback={null}>
        <DownloadQueuePanel />
        <PWAInstallBanner />
      </Suspense>
    </MobileShell>
    </SplashActiveContext.Provider>
  );
};

const PremiumRuntimeSync = ({ children }: { children: React.ReactNode }) => {
  usePremium();
  return <>{children}</>;
};

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  return (
    <SentryErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <PremiumRuntimeSync>
            <PlayerProvider>
              <DownloadProvider>
                <TooltipProvider>
                  <AppContent />
                </TooltipProvider>
              </DownloadProvider>
            </PlayerProvider>
          </PremiumRuntimeSync>
        </AuthProvider>
      </QueryClientProvider>
    </SentryErrorBoundary>
  );
}
