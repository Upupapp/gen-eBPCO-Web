import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter, withComponentInputBinding } from '@angular/router';

import { routes } from './app.routes';
import { authInterceptor } from './core/api/auth.interceptor';
import { NavigationHistory } from './core/session/navigation-history';
import { LguSettings } from './core/lgu/lgu-settings';
import { IS_PLATFORM_CONSOLE } from './core/config/tenant.config';
import { StatusMapLoader } from './core/status/status-map.loader';

/**
 * The portal's first HTTP client.
 *
 * Until this, `ebpco-admin` had zero call sites — no `HttpClient`, no fetch,
 * and `@angular/common/http` was not even a dependency. Every screen ran from
 * an in-memory store hydrated from a seed file, which is why a browser refresh
 * lost an officer's work.
 *
 * `withInterceptors`, not the class-based form: the functional interceptor can
 * `inject()` directly, which is how it reaches the token store without a
 * provider dance.
 */
export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(withInterceptors([authInterceptor])),
    provideRouter(routes, withComponentInputBinding()),
    // From the first navigation on, so a Back button knows the screen before.
    provideAppInitializer(() => {
      inject(NavigationHistory);
      // The one status key -> label -> colour map (GET /public/status-map).
      // Not returned, so start-up never waits on it; a failure keeps the
      // bundled copy. Not on the provider's console, which belongs to no
      // municipality and shows no statuses.
      if (!inject(IS_PLATFORM_CONSOLE)) void inject(StatusMapLoader).load();
    }),
    // The LGU's name, colours, seal and photo before the first screen paints,
    // so the sign-in page is branded; never more than LguSettings.START_BUDGET_MS
    // (a slow or absent API leaves the neutral defaults, and a late answer
    // still applies when it lands).
    provideAppInitializer(() => {
      // Not on the provider's console. It belongs to no municipality, so
      // `GET /lgu` there has no tenant to ask about and the API answers 400 --
      // an error in the browser console on every load, and a request that could
      // never have succeeded. The console paints the system's own colours.
      if (inject(IS_PLATFORM_CONSOLE)) return;
      return inject(LguSettings).load();
    }),
  ],
};
