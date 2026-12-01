import { Injectable, inject } from '@angular/core';

import { ApiClient } from './api.client';
import { ApiError } from './problem';
import { PlatformTokenStore } from './platform-token-store';

export type TenantStatus =
  | 'provisioning' | 'active' | 'suspended' | 'expired' | 'closed' | 'failed';

export interface Tenant {
  readonly id: string;
  readonly slug: string;
  readonly displayName: string;
  readonly psgcCode: string;
  readonly plan: string;
  readonly status: TenantStatus;
  readonly termStart: string | null;
  readonly termEnd: string | null;
}

/**
 * How a call ended, as far as this console can honestly tell.
 *
 * The same discriminated-union shape every other API service in this portal
 * uses: `unavailable` means the request never got an answer, which is a
 * different thing from the server refusing — and a console that shows "failed"
 * for a dropped connection sends an operator looking for a problem that is not
 * there.
 */
export type PlatformResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'refused'; message: string }
  | { kind: 'unavailable' };

@Injectable({ providedIn: 'root' })
export class PlatformApi {
  private readonly api = inject(ApiClient);
  private readonly tokens = inject(PlatformTokenStore);

  async signIn(email: string, password: string): Promise<PlatformResult<void>> {
    return this.call(async () => {
      const result = await this.api.post<{ token: string; expiresIn: number; role: string }>(
        '/platform/auth/token', { email, password },
      );
      this.tokens.set(result.token, result.role);
    });
  }

  signOut(): void {
    // Nothing to revoke server-side: a platform token is stateless and lasts
    // thirty minutes. Dropping it locally is the whole of signing out, and
    // pretending otherwise with a round trip would be theatre.
    this.tokens.clear();
  }

  tenants(): Promise<PlatformResult<Tenant[]>> {
    return this.call(() => this.api.get<Tenant[]>('/platform/tenants'));
  }

  reserve(input: {
    slug: string; psgcCode: string; displayName: string; plan: string;
  }): Promise<PlatformResult<Tenant>> {
    return this.call(() => this.api.post<Tenant>('/platform/tenants', input));
  }

  setStatus(
    slug: string, status: 'active' | 'suspended' | 'closed', reason: string,
  ): Promise<PlatformResult<Tenant>> {
    return this.call(() => this.api.patch<Tenant>(
      `/platform/tenants/${encodeURIComponent(slug)}/status`, { status, reason },
    ));
  }

  setTerm(
    slug: string, plan: string, termStart: string | null, termEnd: string | null,
  ): Promise<PlatformResult<Tenant>> {
    return this.call(() => this.api.patch<Tenant>(
      `/platform/tenants/${encodeURIComponent(slug)}/term`, { plan, termStart, termEnd },
    ));
  }

  private async call<T>(run: () => Promise<T>): Promise<PlatformResult<T>> {
    try {
      return { kind: 'ok', value: await run() };
    } catch (error) {
      if (error instanceof ApiError) {
        // ApiError's message is already the problem's `detail` where the
        // server wrote one for a reader, and its `title` otherwise. Showing it
        // beats inventing a message that says less.
        return { kind: 'refused', message: error.message };
      }
      return { kind: 'unavailable' };
    }
  }
}
