import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';

import { KEEP_SESSION_ON_401 } from './keep-session';
import { TokenStore } from './token-store';
import { PlatformTokenStore } from './platform-token-store';
import { SessionService } from '../session/session.service';
import { TENANT_HEADER, TENANT_SLUG } from '../config/tenant.config';

/**
 * Attaches the bearer token, and gets out of the way of everything else.
 *
 * ── What it deliberately does not do ────────────────────────────────────
 *
 * It does not silently refresh on 401. A refresh interceptor has to queue the
 * requests that arrive mid-refresh, replay them, and decide what to do when the
 * refresh itself fails — and when it gets that wrong the symptom is a request
 * replayed twice, which against `POST /staff/payments/:id/verify` means an act
 * recorded twice. The API issues fifteen-minute access tokens and a refresh
 * endpoint; wiring that belongs in a change that can be tested on its own.
 *
 * It does not swallow the error either. The token is cleared and the local
 * session dropped so every `isAuthenticated()` check agrees immediately, and
 * the failure still propagates so the caller can say what did not happen.
 *
 * ── Why it redirects here, not just in the guard ────────────────────────
 *
 * The guard only runs on navigation. An officer sitting on a page whose token
 * expired mid-session never navigates anywhere — they just click the button
 * they were already looking at — so a guard-only fix left them stranded on
 * the same screen after every action failed with the same generic toast, with
 * no visible way out short of knowing to log out and back in by hand. Only a
 * request that WAS carrying a token counts as a session expiring; a 401 from
 * an unauthenticated call (wrong password at `/auth/token`, for instance) is
 * a normal refusal on that screen, not a session to tear down or redirect
 * away from.
 *
 * Nor does a request flagged `KEEP_SESSION_ON_401` (`keep-session.ts`): the
 * live-update check the portal sends every second on its own. Its 401 goes
 * back to the check, which ignores it; the officer's own next request still
 * decides whether the session has ended.
 *
 * ── It also names the municipality ──────────────────────────────────────
 *
 * Added here rather than at each call site for the same reason the bearer is:
 * there is one place that cannot be forgotten, and ~17 API services that would
 * each have had to remember. The header is read from the address bar by
 * `public/config.js` (see `core/config/tenant.config.ts`), and is omitted
 * entirely when there is no tenant — on localhost, on a preview URL, and on a
 * single-tenant deployment — so the API behaves exactly as it did before
 * tenancy existed.
 */
export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const tokens = inject(TokenStore);
  const platformTokens = inject(PlatformTokenStore);
  const session = inject(SessionService);
  const router = inject(Router);
  const tenant = inject(TENANT_SLUG);

  // Which session this request belongs to is decided by the PATH, not by which
  // console happens to be open. `/platform/*` is the provider's own API and
  // takes the provider's token; everything else is a municipality's and takes
  // the staff token.
  //
  // They are not interchangeable: the two tokens carry different JWT audiences
  // and the API pins each, so sending the wrong one is a 401 rather than a
  // privilege escalation — but it is a 401 nobody could explain, which is why
  // the choice is made in one place.
  const isPlatformCall = request.url.includes('/platform/');
  const access = isPlatformCall ? platformTokens.access() : tokens.access();

  // One clone, both headers. Two sequential clones would be two allocations of
  // the whole request per call, on a portal that polls once a second.
  const setHeaders: Record<string, string> = {};
  if (access !== null) setHeaders['authorization'] = `Bearer ${access}`;
  // The platform API is deliberately not scoped to a municipality — its routes
  // are ABOUT municipalities — so no tenant header goes with it.
  if (tenant !== '' && !isPlatformCall) setHeaders[TENANT_HEADER] = tenant;

  const authorised = Object.keys(setHeaders).length === 0
    ? request
    : request.clone({ setHeaders });

  return next(authorised).pipe(
    catchError((error: unknown) => {
      if (
        access !== null && !isPlatformCall
        && error instanceof HttpErrorResponse && error.status === 401
        && !request.context.get(KEEP_SESSION_ON_401)
      ) {
        // The API answers 401 for expired, revoked and disabled alike, on
        // purpose. From here they are the same thing: this token no longer
        // works and holding it only produces more 401s.
        tokens.clear();
        session.forceSignOut();
        if (!router.url.startsWith('/login')) {
          router.navigate(['/login'], { queryParams: { reason: 'session-expired' } });
        }
      }
      return throwError(() => error);
    }),
  );
};
