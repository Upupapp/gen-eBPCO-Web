import { inject } from '@angular/core';
import { IS_PLATFORM_CONSOLE } from './core/config/tenant.config';
import { Routes } from '@angular/router';
import { authGuard } from './core/session/auth.guard';

export const routes: Routes = [
  // The sign-in link opens on the sign-in page's own welcome intro
  // (shared/auth-layout), which replaced the separate splash → welcome steps.
  // Where '' lands depends on WHICH HOST is being served, because one build
  // answers both. `console.ebpco.ph` is the provider's console;
  // `<lgu>.ebpco.ph` is a municipality's admin portal. See
  // core/config/tenant.config.ts, which reads it from the address bar.
  {
    path: '',
    pathMatch: 'full',
    redirectTo: () => (inject(IS_PLATFORM_CONSOLE) ? 'platform' : 'login'),
  },

  /**
   * The provider's own console.
   *
   * Deliberately NOT a child of AdminLayout and not behind `authGuard`: it is
   * not a municipality's screen, it has no LGU sidebar, and it holds its own
   * session against a separate token family (see platform-token-store.ts). Its
   * endpoints are gated server-side on a platform token whose JWT audience
   * differs from a staff token's, so nothing here depends on this route being
   * hidden.
   *
   * Also why it is `/platform` rather than `/tenants`: `tenants` is already a
   * redirect alias to `businesses` inside the admin tree, and a second meaning
   * for one path is how a URL starts resolving differently depending on which
   * host loaded it.
   */
  {
    path: 'platform',
    loadComponent: () =>
      import('./pages/platform/platform-console/platform-console').then((m) => m.PlatformConsole),
    // Signed in, the console is the portal's shell with Tenants in its sidebar
    // (owner, Dec 2026); these are the screens inside it.
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./pages/platform/tenants/tenants').then((m) => m.PlatformTenants),
      },
      {
        path: 'tenants/new',
        loadComponent: () =>
          import('./pages/platform/tenant-new/tenant-new').then((m) => m.PlatformTenantNew),
      },
      {
        path: 'tenants/:slug',
        loadComponent: () =>
          import('./pages/platform/tenant-detail/tenant-detail').then(
            (m) => m.PlatformTenantDetail,
          ),
      },
    ],
  },
  {
    path: 'welcome',
    loadComponent: () => import('./pages/welcome/welcome').then((m) => m.Welcome),
  },
  {
    path: 'login',
    loadComponent: () => import('./pages/login/login').then((m) => m.Login),
  },
  {
    path: 'register',
    loadComponent: () => import('./pages/register/register').then((m) => m.Register),
  },
  {
    path: 'reset-password',
    loadComponent: () =>
      import('./pages/reset-password/reset-password').then((m) => m.ResetPassword),
  },

  // One authenticated shell, one sidebar, canonical resource-identifying
  // URLs — no `/tenant` prefix. Every child is guarded: no session -> back
  // to /login; a session whose role isn't authorized for that module ->
  // back to /dashboard (see core/session/auth.guard.ts and
  // core/session/permissions.ts, the single registry both this guard and
  // the sidebar read from).
  {
    path: '',
    loadComponent: () => import('./layout/admin-layout/admin-layout').then((m) => m.AdminLayout),
    canActivate: [authGuard],
    canActivateChild: [authGuard],
    children: [
      {
        path: 'dashboard',
        loadComponent: () => import('./pages/dashboard/dashboard').then((m) => m.Dashboard),
      },
      {
        path: 'applications',
        loadComponent: () =>
          import('./pages/applications/applications').then((m) => m.Applications),
      },
      {
        // Canonical Application Detail Workspace route — shared by every
        // surface that opens a specific application (this page's own
        // table, Dashboard, the Business Stages board, Evaluations,
        // Payments, Permit Release). Reusing the same component/path
        // everywhere means there's exactly one detail experience,
        // reachable by a stable, refreshable, linkable URL.
        path: 'applications/:id',
        loadComponent: () =>
          import('./pages/applications/applications').then((m) => m.Applications),
      },
      {
        // The same record, opened to WORK on it (View vs Edit, 2026-09-26):
        // decisions, document review, fees, the permit and notes. The plain
        // `:id` route above is the read-only record. `mode` reaches the
        // component as an input through withComponentInputBinding.
        path: 'applications/:id/edit',
        loadComponent: () =>
          import('./pages/applications/applications').then((m) => m.Applications),
        data: { mode: 'edit' },
      },
      {
        path: 'evaluations',
        loadComponent: () => import('./pages/evaluations/evaluations').then((m) => m.Evaluations),
      },
      {
        path: 'teams',
        loadComponent: () => import('./pages/teams/teams').then((m) => m.Teams),
      },
      {
        path: 'payments',
        loadComponent: () => import('./pages/payments/payments').then((m) => m.Payments),
      },
      {
        path: 'permit-release',
        loadComponent: () =>
          import('./pages/permit-release/permit-release').then((m) => m.PermitRelease),
      },
      {
        path: 'businesses',
        loadComponent: () => import('./pages/businesses/businesses').then((m) => m.Businesses),
      },
      {
        // One business's detail as a linkable URL, like `citizens/:id`: a
        // 409 naming the business that already holds a registration number
        // links here (API 28).
        path: 'businesses/:id',
        loadComponent: () => import('./pages/businesses/businesses').then((m) => m.Businesses),
      },
      {
        path: 'citizens',
        loadComponent: () => import('./pages/citizens/citizens').then((m) => m.Citizens),
      },
      {
        // Same shape as `applications/:id` above: one component serving
        // both the list and the detail workspace, reached by two route
        // registrations rather than an in-page view toggle, so a citizen's
        // detail screen is a stable, refreshable, linkable URL.
        path: 'citizens/:id',
        loadComponent: () => import('./pages/citizens/citizens').then((m) => m.Citizens),
      },
      {
        path: 'archive',
        loadComponent: () => import('./pages/archive/archive').then((m) => m.Archive),
      },
      {
        path: 'access-requests',
        loadComponent: () =>
          import('./pages/access-requests/access-requests').then((m) => m.AccessRequests),
      },
      {
        path: 'user-roles',
        loadComponent: () => import('./pages/user-roles/user-roles').then((m) => m.UserRoles),
      },
      {
        path: 'workflow',
        loadComponent: () => import('./pages/workflow/workflow').then((m) => m.Workflow),
      },
      {
        path: 'system-logs',
        loadComponent: () => import('./pages/system-logs/system-logs').then((m) => m.SystemLogs),
      },
      {
        // The LGU this deployment serves (docs/LGU-SETTINGS.md): staff:administer.
        path: 'settings',
        loadComponent: () => import('./pages/settings/settings').then((m) => m.Settings),
      },

      // ---- Legacy migration aliases -----------------------------------
      // Temporary redirects for one release so old bookmarks/links still
      // land somewhere real. These are the ONLY places `/tenant` may
      // appear in the route table — every one of them redirects away
      // from it immediately; nothing renders under a `/tenant` path.
      { path: 'tenant', redirectTo: 'dashboard' },
      { path: 'tenant/dashboard', redirectTo: 'dashboard' },
      { path: 'tenant/applications', redirectTo: 'applications' },
      { path: 'tenant/applications/:id', redirectTo: 'applications/:id' },
      { path: 'tenant/evaluations', redirectTo: 'evaluations' },
      { path: 'tenant/payments', redirectTo: 'payments' },
      { path: 'tenant/permit-release', redirectTo: 'permit-release' },
      { path: 'tenant/workflow', redirectTo: 'workflow' },
      { path: 'tenants', redirectTo: 'businesses' },
    ],
  },

  // Same reasoning as '' above: an unknown path on the console must not drop
  // the operator onto a municipality's sign-in screen.
  { path: '**', redirectTo: () => (inject(IS_PLATFORM_CONSOLE) ? 'platform' : 'login') },
];
