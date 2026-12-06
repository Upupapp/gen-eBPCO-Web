import { Injectable, inject } from '@angular/core';

import { ApiClient } from '../api/api.client';
import { useStatusMap } from './status-map';

/**
 * Asks GET /public/status-map once, at start-up, without holding anything up.
 * Any failure (an older API answers 404, the network is down) keeps the
 * bundled copy, quietly: the map is how a status reads, never a reason for a
 * screen to fail.
 */
@Injectable({ providedIn: 'root' })
export class StatusMapLoader {
  private readonly api = inject(ApiClient);
  private started: Promise<boolean> | null = null;

  load(): Promise<boolean> {
    this.started ??= this.api.get<unknown>('/public/status-map')
      .then((answer) => useStatusMap(answer))
      .catch(() => false);
    return this.started;
  }
}
