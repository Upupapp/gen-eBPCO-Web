/**
 * LOCAL ONLY. Points every API path at an API running on this machine.
 *
 *   ng serve --proxy-config proxy.conf.local.js
 *
 * `proxy.conf.json` remains the default and deliberately targets the shared
 * Linode, so every device running `ng serve` sees the same real database. This
 * file is the opt-in escape hatch for demonstrating or debugging against an
 * isolated local API.
 *
 * ── Why this is .js and not .json ───────────────────────────────────────
 *
 * `/platform` is BOTH an Angular route (the provider's console) and the API's
 * own path prefix. Proxy them blindly and a browser navigation to
 * `/platform` is forwarded to the API, which has no such page and answers 404
 * — the app never loads at all. `/municipalities` has the same shape.
 *
 * The citizen portal hit this first and solved it the same way (see its
 * `proxy.conf.js`): a top-level browser navigation always sends
 * `Accept: text/html`; Angular's HttpClient never does. So the header is what
 * tells a page request apart from an API call on the same path.
 *
 * Returning a STRING rewrites the URL and lets it fall through to Vite's SPA
 * html-fallback, which serves index.html. Returning `false` does NOT mean
 * "skip proxying" under Vite — it answers with a bare 404, which is the exact
 * failure this function exists to avoid.
 */
const API = 'http://127.0.0.1:3110';

function serveTheAppForBrowserNavigations(req) {
  const accept = req.headers.accept ?? '';
  return accept.includes('text/html') ? '/index.html' : undefined;
}

const route = {
  target: API,
  secure: false,
  changeOrigin: true,
  bypass: serveTheAppForBrowserNavigations,
};

module.exports = {
  '/auth': route,
  '/me': route,
  '/staff': route,
  '/documents': route,
  '/lgu': route,
  // The two that actually need the bypass, because the console lives at
  // /platform in the router. The others are listed with it so one rule governs
  // them all rather than two kinds of entry drifting apart.
  '/platform': route,
  '/municipalities': route,
};
