/**
 * Runtime configuration for the eBPCO Admin Portal.
 *
 * GENERATED at build time by scripts/write-runtime-config.mjs — do not
 * hand-edit; edit the build environment and rebuild instead.
 *
 * Loaded from index.html BEFORE the application bundle, so the injection-token
 * factories in core/ see these values when they first resolve.
 */

/**
 * Where the API is. One host for every municipality: with a schema per tenant
 * there is a single API serving all of them. Empty means same-origin.
 */
globalThis.EBPCO_API_BASE_URL = "";

/**
 * Where a CITIZEN browses — the applicant-facing User Portal, a different
 * application and a different repository. Used to build the verification link a
 * permit's QR code encodes; empty means no QR is rendered at all, since a QR
 * resolving to the wrong host is worse than none.
 */
globalThis.EBPCO_USER_PORTAL_BASE_URL = "";

/**
 * Which municipality this page is for, worked out from the address bar.
 *
 * The same bundle is served to every subdomain, so this is the only place the
 * tenant can come from. It is a hint, not a credential: the API uses it to
 * decide which branding to serve and which schema to look an account up in, and
 * from sign-in onwards authority comes from the access token's own tenant
 * claim instead — a header that disagrees with the token is refused.
 *
 * Empty on localhost, on a Netlify preview URL, on an IP, and anywhere the host
 * does not sit directly under the configured root domain. Empty is a real
 * state: it means "no municipality named", and the API answers accordingly
 * rather than picking one.
 */
(function () {
  var ROOT = "";
  var CONSOLE_LABEL = "console";

  var slug = '';
  var isConsole = false;

  try {
    var host = String(globalThis.location && globalThis.location.hostname || '').toLowerCase();

    if (ROOT !== '' && host !== ROOT && host.length > ROOT.length + 1
        && host.slice(-(ROOT.length + 1)) === '.' + ROOT) {
      var label = host.slice(0, host.length - ROOT.length - 1);

      // Exactly one label. "a.b.ebpco.ph" names no tenant: allowing it would
      // let a wildcard certificate's deeper names resolve to a municipality.
      if (label.indexOf('.') === -1) {
        if (label === CONSOLE_LABEL) {
          isConsole = true;
        } else if (/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/.test(label)) {
          // The same shape the database constrains tenants.slug to, so a
          // hostname that gets past here either names a real municipality or
          // gets an honest 404 from the API.
          slug = label;
        }
      }
    }
  } catch (error) {
    // A page that cannot read its own location still loads, unbranded, and the
    // API refuses what needs a tenant. That is better than a blank screen.
    slug = '';
    isConsole = false;
  }

  globalThis.EBPCO_TENANT = slug;
  globalThis.EBPCO_IS_PLATFORM_CONSOLE = isConsole;
})();
