import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { Toaster } from "@/components/ui/sonner";
import { WorkspacePreferencesProvider } from "@/lib/workspace-preferences";
import { registerOfflineWorker } from "@/lib/offline-pwa";
import { offlineCredential } from "@/lib/offline-access";
import { readSnapshot } from "@/lib/offline-sales";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "BusinessDesk — CRM, Accounts & Stock" },
      { name: "description", content: "CRM, double-entry bookkeeping, ledger and stock management for your business." },
      { name: "author", content: "BusinessDesk" },
      { property: "og:title", content: "BusinessDesk — CRM, Accounts & Stock" },
      { property: "og:description", content: "CRM, double-entry bookkeeping, ledger and stock management for your business." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "theme-color", content: "#0f3d5c" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "icon", href: "/api/public/brand-icon", sizes: "96x96" },
      { rel: "icon", href: "/api/public/brand-icon?size=192", sizes: "192x192" },
      { rel: "apple-touch-icon", href: "/api/public/brand-icon?size=180" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700&family=Sora:wght@600;700&display=swap" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  useEffect(() => { void registerOfflineWorker().catch(() => { /* Offline status reports readiness separately. */ }); }, []);
  useEffect(() => {
    const openOfflineCounter = async () => {
      if (window.location.pathname !== "/") return;
      if (offlineCredential()) { await router.navigate({ to: "/admin/sales" }); return; }
      if (navigator.onLine) return;
      try {
        const saved = JSON.parse(localStorage.getItem("businessdesk.auth") ?? "null");
        if (saved?.user?.id && saved.access_token && await readSnapshot(saved.user.id)) await router.navigate({ to: "/admin/sales" });
      } catch { /* Guests and unprepared desktops keep the public storefront. */ }
    };
    void openOfflineCounter();
    window.addEventListener("offline", openOfflineCounter);
    return () => window.removeEventListener("offline", openOfflineCounter);
  }, [router]);

  return (
    <QueryClientProvider client={queryClient}>
      <WorkspacePreferencesProvider>
        {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
        <Outlet />
        <Toaster richColors position="top-right" />
      </WorkspacePreferencesProvider>
    </QueryClientProvider>
  );
}
