import { HttpClient, HttpContext, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { API_BASE_URL } from './api.config';
import { ApiError, toProblem } from './problem';

/**
 * One place that talks to the API.
 *
 * Promises rather than Observables at this boundary: every consumer here is a
 * signal-based component that awaits a value once, and handing them a stream
 * they must remember to unsubscribe from would be offering a hazard in exchange
 * for nothing.
 *
 * Every failure becomes an `ApiError` carrying the server's Problem Details, so
 * a caller catches one shape instead of inspecting `HttpErrorResponse` and
 * guessing whether `error.error` is a document or a string.
 */
@Injectable({ providedIn: 'root' })
export class ApiClient {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);

  /** `GET` for bytes rather than JSON — an applicant's photo, shown from an object URL because an `<img src>` cannot carry the bearer token. */
  async getBlob(path: string): Promise<Blob> {
    return this.send(() => firstValueFrom(this.http.get(`${this.baseUrl}${path}`, { responseType: 'blob' })));
  }

  /** `context` carries a flag for the interceptor, such as `KEEP_SESSION_ON_401` on the live-update check. */
  async get<T>(
    path: string,
    query: Record<string, string | number | undefined> = {},
    options: { context?: HttpContext } = {},
  ): Promise<T> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) params = params.set(key, String(value));
    }
    return this.send(() => firstValueFrom(
      this.http.get<T>(`${this.baseUrl}${path}`, {
        params,
        ...(options.context === undefined ? {} : { context: options.context }),
      }),
    ));
  }

  async post<T>(path: string, body: unknown = {}, idempotencyKey?: string): Promise<T> {
    return this.send(() => firstValueFrom(
      this.http.post<T>(`${this.baseUrl}${path}`, body, {
        headers: idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey },
      }),
    ));
  }

  async put<T>(path: string, body: unknown = {}): Promise<T> {
    return this.send(() => firstValueFrom(this.http.put<T>(`${this.baseUrl}${path}`, body)));
  }

  async patch<T>(path: string, body: unknown = {}): Promise<T> {
    return this.send(() => firstValueFrom(this.http.patch<T>(`${this.baseUrl}${path}`, body)));
  }

  /**
   * The one destructive verb this portal uses.
   *
   * Deliberately narrow. There is no delete on records anywhere in eBPCO —
   * applications, documents and payments are archived, and staff accounts are
   * disabled. DELETE exists for exactly one class of thing: a live session or a
   * registered device, neither of which is a record of anything that happened.
   *
   * `body`/`idempotencyKey` optional and both new (the Citizens module's own
   * "Sign out all sessions", which — unlike `StaffDirectoryApi.revokeSession`,
   * this portal's first and until-now only DELETE — needs a reason attached
   * and is a real mutation worth replay protection). Angular's `HttpClient
   * .delete` accepts a body only via the options object, which is why this
   * cannot just be a third positional argument the way `post`'s is.
   */
  async delete<T>(path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    return this.send(() => firstValueFrom(this.http.delete<T>(`${this.baseUrl}${path}`, {
      ...(body === undefined ? {} : { body }),
      headers: idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey },
    })));
  }

  private async send<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        // `error.error` is the parsed body when the server sent JSON, and a
        // string or ProgressEvent when it did not. `toProblem` decides which,
        // rather than each caller re-deciding.
        throw new ApiError(toProblem(error.status, error.error));
      }
      throw error;
    }
  }
}
