import { Injectable, inject } from '@angular/core';

import { ApiClient } from './api.client';
import { keepSessionOn401 } from './keep-session';

/**
 * What `GET /staff/changes` answers: `v`, a version of everything this
 * officer can see, and `t`, one per topic (applications, payments,
 * notifications, citizens, records, businesses). An equal `v` means nothing
 * changed since the last answer; the topics say what did.
 */
export interface ChangeStamp {
  readonly v: string;
  readonly t: Readonly<Record<string, string>>;
}

/** The live-update check (`ChangeWatcher`): one small request, every second while the portal is in view. */
@Injectable({ providedIn: 'root' })
export class StaffChangesApi {
  private readonly api = inject(ApiClient);

  /**
   * The current stamp, or null when it could not be read: a 401, a network
   * error, a 5xx, an API without the route yet. The caller asks again; none of
   * these is worth showing, and a 401 here never signs the officer out
   * (`KEEP_SESSION_ON_401`).
   */
  async current(): Promise<ChangeStamp | null> {
    try {
      return toChangeStamp(await this.api.get<unknown>('/staff/changes', {}, { context: keepSessionOn401() }));
    } catch {
      return null;
    }
  }
}

/** The stamp in a body, or null when the body is not one. A topic whose stamp is not text or a number is left out. */
export function toChangeStamp(body: unknown): ChangeStamp | null {
  if (typeof body !== 'object' || body === null) return null;
  const { v, t } = body as { v?: unknown; t?: unknown };
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const topics: Record<string, string> = {};
  if (typeof t === 'object' && t !== null) {
    for (const [topic, stamp] of Object.entries(t)) {
      if (typeof stamp === 'string' || typeof stamp === 'number') topics[topic] = String(stamp);
    }
  }
  return { v: String(v), t: topics };
}
