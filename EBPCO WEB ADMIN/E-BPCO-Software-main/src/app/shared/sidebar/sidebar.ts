import { Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { Icon } from '../icon/icon';
import { DilgSeal } from '../dilg-seal/dilg-seal';
import { SessionService } from '../../core/session/session.service';
import { NAV_MODULES, NavGroup, NavModule, inSidebar } from '../../core/session/permissions';
import { PlatformTokenStore } from '../../core/api/platform-token-store';
import { PlatformApi } from '../../core/api/platform.api';

type SidebarGroup = NavGroup | 'platform';

interface NavSection {
  group: SidebarGroup;
  label: string | null;
  items: Pick<NavModule, 'label' | 'icon' | 'path'>[];
}

const GROUP_ORDER: { group: NavGroup; label: string | null }[] = [
  { group: 'root', label: null },
  { group: 'operations', label: 'Operations' },
  { group: 'administration', label: 'Administration' },
];

/**
 * The system owner's section. Never in `NAV_MODULES`: those are a
 * municipality's modules, opened by staff scopes, and a staff account has no
 * way to hold a platform session. It is shown only while a platform session
 * exists in this tab — i.e. only to the provider's own accounts.
 */
const PLATFORM_SECTION: NavSection = {
  group: 'platform',
  label: 'Platform',
  items: [{ label: 'Tenants', icon: 'building', path: '/platform' }],
};

/**
 * The one sidebar for the whole authenticated app — there is no separate
 * "Super Admin" vs "Admin" nav array anymore. Its sections/items come
 * straight from `NAV_MODULES` (core/session/permissions.ts), filtered by
 * the current session's role, so the sidebar and the route guard can
 * never disagree about who's allowed to see what — they both read the
 * same registry.
 *
 * ── Tenants (owner, Dec 2026) ────────────────────────────────────────────
 *
 * The system owner sees Tenants in this same sidebar; a municipality's
 * accounts never do. Which one you are is not a setting here: it is whether
 * this tab holds a platform session, which only the provider's sign-in
 * (`/platform`) can create and which the API pins to a different audience
 * from any staff token. In `mode="platform"` (the console's own shell) the
 * sidebar shows only that section, since the provider has no municipality's
 * modules to open — the console cannot read an LGU's records (RA 10173).
 */
@Component({
  selector: 'app-sidebar',
  imports: [RouterLink, RouterLinkActive, Icon, DilgSeal],
  templateUrl: './sidebar.html',
  styleUrl: './sidebar.scss',
})
export class Sidebar {
  private readonly session = inject(SessionService);
  private readonly platform = inject(PlatformTokenStore);
  private readonly platformApi = inject(PlatformApi);

  readonly logoutPath = input<string>('/login');
  /** `lgu`: a municipality's portal. `platform`: the system owner's console. */
  readonly mode = input<'lgu' | 'platform'>('lgu');

  protected readonly sections = computed<NavSection[]>(() => {
    const owner = this.platform.hasSession() ? [PLATFORM_SECTION] : [];
    if (this.mode() === 'platform') return owner;
    // By the account's real scopes (`mayOpen`), the same test the route guard applies.
    const who = this.session.authority();
    const visible = who ? NAV_MODULES.filter((m) => inSidebar(m, who)) : NAV_MODULES;
    const lgu = GROUP_ORDER.map((g) => ({ ...g, items: visible.filter((m) => m.group === g.group) })).filter(
      (section) => section.items.length > 0,
    );
    return [...lgu, ...owner];
  });

  constructor(private readonly router: Router) {}

  logout(): void {
    if (this.mode() === 'platform') {
      this.platformApi.signOut();
      this.router.navigateByUrl('/platform');
      return;
    }
    this.session.signOut();
    this.router.navigateByUrl(this.logoutPath());
  }
}
