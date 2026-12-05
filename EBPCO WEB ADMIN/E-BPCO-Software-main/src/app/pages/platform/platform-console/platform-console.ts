import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterOutlet } from '@angular/router';

import { Sidebar } from '../../../shared/sidebar/sidebar';
import { PlatformStore } from '../platform-store';

/**
 * The provider's own console: who is renting the system, and on what terms.
 *
 * ── The shell ───────────────────────────────────────────────────────────
 *
 * Signed out, it is one sign-in panel. Signed in, it is the portal's own
 * shell — the same sidebar, with Tenants in it — around the tenant screens
 * (list, detail, reserve), so the system owner works in the same portal as
 * everyone else rather than a separate-looking console (owner, Dec 2026). The
 * sidebar shows Tenants only because this tab holds a platform session; a
 * municipality's staff can never hold one (see Sidebar).
 *
 * ── What this console deliberately cannot do ────────────────────────────
 *
 * It cannot open a municipality's records. There is no endpoint behind it that
 * would allow that: under RA 10173 each LGU is the personal information
 * controller for its citizens' data and the provider is only a processor.
 * Support access, when an LGU wants it, is granted by that LGU from its own
 * Settings page, time-boxed, and recorded in its own audit chain.
 *
 * Creating a tenant here only RESERVES it — the row lands as `provisioning`,
 * which the API refuses to serve. Building the schema runs 79 migrations and
 * takes longer than a sensible request timeout, so it is a script an operator
 * runs, not something a browser waits on.
 */
@Component({
  selector: 'app-platform-console',
  standalone: true,
  imports: [FormsModule, RouterOutlet, Sidebar],
  templateUrl: './platform-console.html',
  styleUrl: './platform-console.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformConsole {
  protected readonly store = inject(PlatformStore);

  readonly signedIn = this.store.signedIn;
  readonly busy = this.store.busy;
  readonly error = this.store.error;

  readonly email = signal('');
  readonly password = signal('');

  constructor() {
    // Signing out from the sidebar drops the token; drop what it fetched with it.
    effect(() => {
      if (!this.signedIn()) this.store.signOut();
    });
  }

  async signIn(): Promise<void> {
    if (await this.store.signIn(this.email(), this.password())) this.password.set('');
  }
}
