#!/usr/bin/env node
/**
 * Writes `public/config.js` from the build's own environment, so a deploy
 * points this portal at a real API without anyone hand-editing a checked-in
 * file per environment.
 *
 * Run BEFORE `ng build` (see netlify.toml's `command`), because Angular's
 * asset step copies `public/` verbatim — whatever this file contains at that
 * moment is what ships.
 *
 * Deliberately not the reverse: this never invents a value. An unset variable
 * writes `''`, exactly what the file already shipped with, so a deploy that has
 * not been given a real API host degrades to the same honestly-disabled
 * behaviour as before rather than guessing at one.
 *
 * ── What changed when the system became multi-tenant ────────────────────
 *
 * The API host stays a BUILD-time value, and that is not an oversight: with one
 * schema per municipality there is a single API serving all of them, so there
 * is nothing per-tenant about the host. One value, one CSP `connect-src`, one
 * Netlify site.
 *
 * What is per-tenant is WHICH municipality this page is for, and that cannot be
 * baked in, because the same `dist/` is served to every subdomain. So it is
 * derived in the browser from `location.hostname` — the one thing that differs
 * between castilla.ebpco.ph and naga.ebpco.ph.
 *
 * EBPCO_TENANT_ROOT_DOMAIN is what makes that derivation safe. Without it the
 * script would have to guess which part of a hostname is the tenant, and
 * "first label" is wrong the moment someone browses via a preview URL, an IP,
 * or localhost. With it, a hostname either sits under the configured root or it
 * names no tenant at all.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, '..', 'public', 'config.js');

const apiBaseUrl = process.env.EBPCO_API_BASE_URL ?? '';
const userPortalBaseUrl = process.env.EBPCO_USER_PORTAL_BASE_URL ?? '';
const rootDomain = (process.env.EBPCO_TENANT_ROOT_DOMAIN ?? '').trim().toLowerCase();
const consoleLabel = (process.env.EBPCO_CONSOLE_LABEL ?? 'console').trim().toLowerCase();

const contents = `/**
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
globalThis.EBPCO_API_BASE_URL = ${JSON.stringify(apiBaseUrl)};

/**
 * Where a CITIZEN browses — the applicant-facing User Portal, a different
 * application and a different repository. Used to build the verification link a
 * permit's QR code encodes; empty means no QR is rendered at all, since a QR
 * resolving to the wrong host is worse than none.
 */
globalThis.EBPCO_USER_PORTAL_BASE_URL = ${JSON.stringify(userPortalBaseUrl)};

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
  var ROOT = ${JSON.stringify(rootDomain)};
  var CONSOLE_LABEL = ${JSON.stringify(consoleLabel)};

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
`;

writeFileSync(target, contents, 'utf8');

process.stdout.write(
  'wrote public/config.js '
  + `(EBPCO_API_BASE_URL=${apiBaseUrl === '' ? '<unset, same-origin>' : JSON.stringify(apiBaseUrl)}, `
  + `EBPCO_USER_PORTAL_BASE_URL=${userPortalBaseUrl === '' ? '<unset>' : JSON.stringify(userPortalBaseUrl)}, `
  + `EBPCO_TENANT_ROOT_DOMAIN=${rootDomain === '' ? '<unset, single-tenant>' : JSON.stringify(rootDomain)})\n`,
);
