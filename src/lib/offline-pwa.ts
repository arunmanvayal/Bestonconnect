export function refuseOfflineWorker(host: string, production: boolean, framed: boolean, disabled: boolean) {
  host = host.toLowerCase();
  return !production || framed || disabled ||
    (/\.(lovable\.app|gpt-eng\.com|gptengineer\.run)$/.test(host) && (/^(?:id-preview|preview)(?:-[a-z0-9]+)?--.+$/.test(host.split(".")[0] ?? "") || /^project--.+-dev$/.test(host.split(".")[0] ?? ""))) ||
    /(^|\.)(lovableproject\.com|lovableproject-dev\.com|beta\.lovable\.dev)$/.test(host);
}

export async function registerOfflineWorker() {
  if (!("serviceWorker" in navigator)) return;
  if (refuseOfflineWorker(window.location.hostname, import.meta.env.PROD, window.self !== window.top, new URLSearchParams(window.location.search).get("sw") === "off")) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.filter(r => [r.active, r.waiting, r.installing].some(w => w && new URL(w.scriptURL).pathname === "/sw.js")).map(r => r.unregister()));
    return;
  }
  const registration = await navigator.serviceWorker.register("/sw.js");
  // TanStack has no index.html; seed the runtime navigation cache for this page.
  try {
    const cache = await caches.open(`workbox-runtime-${registration.scope}`);
    if (!await cache.match(location.pathname)) await cache.add(location.pathname);
  } catch { /* A later controlled online navigation will populate the cache. */ }
}

/** Cache the existing installed-app launch URL without changing its manifest identity. */
export async function prepareOfflineAppShell() {
  if (refuseOfflineWorker(window.location.hostname, import.meta.env.PROD, window.self !== window.top, new URLSearchParams(window.location.search).get("sw") === "off")) return;
  if (!("serviceWorker" in navigator)) throw new Error("This browser cannot prepare offline startup. Use desktop Chrome or Edge.");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Offline app files are not ready. Reconnect and prepare again.")), 30000); }),
    ]);
    const cache = await caches.open(`workbox-runtime-${registration.scope}`);
    await cache.addAll(["/", "/admin/sales", "/admin/purchase", "/admin/products", "/admin/masters", ...["category", "manufacturer", "customer", "supplier", "account_group", "ledger", "area", "employee", "cost_centre", "store_location", "agent"].map(kind => `/admin/masters?kind=${kind}`)]);
  } finally { if (timer) clearTimeout(timer); }
}