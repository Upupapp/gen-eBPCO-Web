import { InjectionToken } from '@angular/core';

/** The header the API reads to decide which municipality a request is for. */
export const TENANT_HEADER = 'x-ebpco-tenant';

/**
 * Which municipality this page is for.
 *
 * Set by `public/config.js` from the address bar before the bundle loads, which
 * is the only place it can come from: one Netlify deploy serves the same
 * `dist/` to castilla.ebpco.ph, naga.ebpco.ph and every municipality after
 * them, so nothing about the tenant can be compiled in.
 *
 * ── It is a hint, not a credential ──────────────────────────────────────
 *
 * This value travels to the API as a header, and a header is whatever the
 * caller says it is. The API treats it as a hint for exactly two things, both
 * of which are safe to get wrong: which branding to paint on the sign-in
 * screen, and which schema to look an account up in. From sign-in onwards the
 * access token carries its own tenant claim and the API refuses any request
 * whose header disagrees with it — so pointing this at another municipality
 * does not read that municipality's data, it just fails to find the account.
 *
 * ── Empty is a real state ───────────────────────────────────────────────
 *
 * Empty on localhost, on a Netlify preview URL, and on any single-tenant
 * deployment that has not been split up. The portal then sends no header and
 * the API behaves exactly as it did before tenancy existed. Empty never means
 * "pick one".
 */
export const TENANT_SLUG = new InjectionToken<string>('EBPCO_TENANT', {
  providedIn: 'root',
  factory: () => {
    const configured = (globalThis as { EBPCO_TENANT?: unknown }).EBPCO_TENANT;
    return typeof configured === 'string' ? configured : '';
  },
});

/**
 * Whether this page is the platform console rather than a municipality's portal.
 *
 * `console.ebpco.ph` mounts the provider's own screens — the tenant list, plans,
 * health — and `castilla.ebpco.ph` mounts the LGU admin portal. One deploy,
 * one bundle, two navigation trees chosen by hostname.
 *
 * The console is deliberately NOT a section inside an LGU's sidebar. If it
 * were, every municipality's staff would see that other municipalities exist,
 * and an LGU administrator would be one permission bug away from another LGU's
 * records. Separating them by host keeps the two planes apart without a second
 * deployment.
 *
 * This is presentation only. It decides which screens are offered, never what
 * the API will allow: the console's own endpoints are gated server-side on a
 * platform account, and a staff token cannot reach them whatever this says.
 */
export const IS_PLATFORM_CONSOLE = new InjectionToken<boolean>('EBPCO_IS_PLATFORM_CONSOLE', {
  providedIn: 'root',
  factory: () =>
    (globalThis as { EBPCO_IS_PLATFORM_CONSOLE?: unknown }).EBPCO_IS_PLATFORM_CONSOLE === true,
});
