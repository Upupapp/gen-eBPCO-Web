import { Injectable, inject } from '@angular/core';

import { ApiClient } from './api.client';
import { ApiError } from './problem';

/**
 * The Citizens module — `/staff/citizens/*`. Modelled line-for-line on
 * `staff-businesses.api.ts`: same discriminated-union result shape per
 * method, same `ApiError`/Problem Details handling, same
 * `crypto.randomUUID()` Idempotency-Key on every mutation.
 *
 * `forbidden` is its own variant here (businesses' client has none — every
 * businesses.* method folds 403 into `failed`) because a citizen account's
 * detail screen is reachable, in principle, by a caller whose token has
 * since lost `staff:administer` — a role change mid-session, not merely a
 * network failure, and worth telling apart on screen.
 */

/**
 * Account verification (server migration 067, owner request 2026-10-21):
 * anyone may register and sign in, but filing needs an account an
 * Administrator or the Super Admin has verified against one valid government
 * ID. `unsubmitted` (no ID sent yet), `pending` (an ID is waiting for an
 * officer), `verified`, or `rejected` (the ID was returned with a reason and
 * the citizen uploads again).
 */
export type AccountVerificationStatus = 'unsubmitted' | 'pending' | 'verified' | 'rejected';

/** What the citizen said at sign-up they would mainly apply for. A starting point only; it never restricts anything. */
export type RegisteredAs = 'residential' | 'business' | 'both';

export interface CitizenRow {
  readonly id: string;
  readonly firstName: string;
  readonly lastName: string;
  /**
   * Standards round (6 Dec 2026, API 5): the other two name parts and the
   * server's display ("Juan S. Dela Cruz Jr.") and sorted ("Dela Cruz, Juan
   * S. Jr.") names. Absent from an older server: `personName()` /
   * `personSortName()` then build the same shapes from the parts.
   */
  readonly middleName?: string | null;
  readonly suffix?: string | null;
  readonly name?: string;
  readonly nameSort?: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly mobileVerified: boolean;
  readonly status: 'active' | 'disabled';
  readonly hasPhoto: boolean;
  /** RA 10173 s.16(e). Non-null means this account was erased — always also `status: 'disabled'`, but a stronger, permanent state the UI must tell apart from a plain disable. */
  readonly erasedAt: string | null;
  readonly registeredAt: string;
  readonly businessCount: number;
  readonly applicationCount: number;
  /** Migration 067: whether an officer has verified the account; filing needs 'verified'. Absent from an older server. */
  readonly accountVerification?: AccountVerificationStatus;
  /** When the citizen last sent an ID, or null. Absent from an older server. */
  readonly verificationSubmittedAt?: string | null;
  readonly registeredAs?: RegisteredAs | null;
}

export interface CitizenMetrics {
  readonly total: number;
  readonly active: number;
  readonly disabled: number;
  readonly emailVerified: number;
  readonly mobileVerified: number;
  readonly newLast30Days: number;
  /** Migration 067: active accounts whose ID is waiting for an officer. Absent from an older server. */
  readonly pendingVerification?: number;
}

/**
 * The ID a citizen sent and where its review stands (`GET /staff/citizens/:id`
 * → `verification`). The images themselves are never inlined here: each side
 * is its own Bearer-authenticated fetch (`verificationImage`), and only when
 * `hasFront`/`hasBack` says there is one to fetch.
 */
export interface CitizenVerification {
  readonly status: AccountVerificationStatus;
  readonly submittedAt: string | null;
  readonly decidedAt: string | null;
  /** The reason an ID was returned (shown to the citizen word for word), or an officer's note on a verification. */
  readonly note: string | null;
  readonly idType: string | null;
  readonly idNumber: string | null;
  readonly hasFront: boolean;
  readonly hasBack: boolean;
  /** The officer who decided it, by name. */
  readonly decidedBy: string | null;
}

export interface CitizenSession {
  readonly id: string;
  readonly createdAt: string;
  readonly lastSeenAt: string | null;
  readonly device: string | null;
}

export interface CitizenAuditEntry {
  readonly sequence: number;
  readonly occurredAt: string;
  readonly action: string;
  readonly outcome: string;
  readonly actorAccountId: string | null;
  readonly actorRole: string | null;
}

export interface CitizenDetail extends CitizenRow {
  readonly mobileNumber: string | null;
  readonly disabledAt: string | null;
  readonly disabledReason: string | null;
  readonly middleName: string | null;
  readonly street: string | null;
  readonly barangay: string | null;
  readonly city: string | null;
  readonly province: string | null;
  readonly postalCode: string | null;
  readonly dateOfBirth: string | null;
  readonly sex: string | null;
  readonly civilStatus: string | null;
  readonly nationality: string | null;
  readonly businesses: ReadonlyArray<{ readonly id: string; readonly name: string; readonly status: string }>;
  readonly applications: ReadonlyArray<{
    readonly id: string; readonly referenceNumber: string; readonly permitType: string;
    readonly lifecycleStatus: string; readonly submittedAt: string | null;
  }>;
  readonly sessions: readonly CitizenSession[];
  readonly auditEntries: readonly CitizenAuditEntry[];
  /** Migration 067. `null` when the account has no applicant record to verify; absent from an older server. */
  readonly verification?: CitizenVerification | null;
}

export interface CitizenRectifyInput {
  readonly firstName?: string;
  readonly middleName?: string | null;
  readonly lastName?: string;
  /** Jr., Sr., II, III, IV, V; "" or null clears it. Sent only when the officer corrects the suffix (API 4). */
  readonly suffix?: string | null;
  /** Any Philippine shape; the server stores 09XXXXXXXXX (API 8). */
  readonly mobileNumber?: string;
  readonly street?: string | null;
  readonly barangay?: string | null;
  readonly city?: string | null;
  readonly province?: string | null;
  readonly postalCode?: string | null;
}

export type CitizenListResult =
  | { readonly kind: 'ok'; readonly rows: readonly CitizenRow[]; readonly page: number; readonly pageSize: number; readonly total: number }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

export type CitizenMetricsResult =
  | { readonly kind: 'ok'; readonly metrics: CitizenMetrics }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

export type CitizenDetailResult =
  | { readonly kind: 'ok'; readonly detail: CitizenDetail }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

export type CitizenSessionsResult =
  | { readonly kind: 'ok'; readonly sessions: readonly CitizenSession[] }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

export type CitizenActionResult =
  | { readonly kind: 'done' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

export type CitizenResetLinkResult =
  | { readonly kind: 'done'; readonly delivery: 'sent' | 'not-sent' | 'failed'; readonly detail: string }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

export type CitizenRectifyResult =
  | { readonly kind: 'done'; readonly mobileVerificationCleared: boolean }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

/** Verifying an account or returning its ID — both answer with the verification as it now stands. */
export type CitizenVerificationResult =
  | { readonly kind: 'done'; readonly verification: CitizenVerification }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

/** The only types an ID image is shown as — never whatever else a response might claim (see `verificationImage`). */
const ID_IMAGE_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg']);

export type CitizenEraseResult =
  | {
      readonly kind: 'done';
      readonly acceptedAt: string;
      readonly erasedCategories: readonly string[];
      readonly retainedCategories: ReadonlyArray<{ readonly category: string; readonly basis: string; readonly until: string | null }>;
    }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

@Injectable({ providedIn: 'root' })
export class StaffCitizensApi {
  private readonly api = inject(ApiClient);

  async list(filters: {
    search?: string; status?: 'active' | 'disabled'; verified?: boolean;
    accountVerification?: AccountVerificationStatus; page?: number; pageSize?: number;
  } = {}): Promise<CitizenListResult> {
    try {
      const query: Record<string, string> = {};
      if (filters.search) query['search'] = filters.search;
      if (filters.status) query['status'] = filters.status;
      if (filters.verified !== undefined) query['verified'] = String(filters.verified);
      if (filters.accountVerification) query['accountVerification'] = filters.accountVerification;
      if (filters.page !== undefined) query['page'] = String(filters.page);
      if (filters.pageSize !== undefined) query['pageSize'] = String(filters.pageSize);
      const result = await this.api.get<{ rows: CitizenRow[]; page: number; pageSize: number; total: number }>(
        '/staff/citizens', query,
      );
      return { kind: 'ok', ...result };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 403) return { kind: 'forbidden' };
        if (error.status === 501) return { kind: 'unavailable' };
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  async metrics(): Promise<CitizenMetricsResult> {
    try {
      const metrics = await this.api.get<CitizenMetrics>('/staff/citizens/metrics');
      return { kind: 'ok', metrics };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 403) return { kind: 'forbidden' };
        if (error.status === 501) return { kind: 'unavailable' };
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /**
   * `GET /staff/citizens/:id/photo` — the same real photo `ApplicantPhotoService`
   * fetches per-application, here keyed by the account id directly so a
   * screen with no application in context (the Businesses module's own
   * Contact Person avatar) can still show it. `null` for no photo or a
   * failed fetch — initials are the honest fallback either way.
   */
  async photo(accountId: string): Promise<Blob | null> {
    try {
      return await this.api.getBlob(`/staff/citizens/${encodeURIComponent(accountId)}/photo`);
    } catch {
      return null;
    }
  }

  async detail(citizenId: string): Promise<CitizenDetailResult> {
    try {
      const detail = await this.api.get<CitizenDetail>(`/staff/citizens/${encodeURIComponent(citizenId)}`);
      return { kind: 'ok', detail };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404) return { kind: 'not-found' };
        if (error.status === 403) return { kind: 'forbidden' };
        if (error.status === 501) return { kind: 'unavailable' };
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /**
   * One side of the valid ID the citizen sent (`GET /staff/citizens/:id/
   * verification/front|back`), for the officer comparing it with the profile.
   * Fetched with the Bearer token like `photo()` (an `<img src>` could not
   * send it), then shown from an object URL. Kept only when the response is a
   * PNG or JPEG: the server checked the bytes on upload, and an object URL of
   * any other type is one an officer could open in a tab on this origin.
   * `null` for no image, a failed fetch, or any other type.
   */
  async verificationImage(citizenId: string, side: 'front' | 'back'): Promise<Blob | null> {
    try {
      const blob = await this.api.getBlob(
        `/staff/citizens/${encodeURIComponent(citizenId)}/verification/${side}`,
      );
      return ID_IMAGE_TYPES.has(blob.type.split(';')[0].trim().toLowerCase()) ? blob : null;
    } catch {
      return null;
    }
  }

  /**
   * `POST /staff/citizens/:id/verify` — from the ID the citizen sent, or in
   * person when they show one at the counter (no upload needed). 409 when the
   * account is already verified.
   */
  async verify(citizenId: string, note: string | null): Promise<CitizenVerificationResult> {
    try {
      const result = await this.api.post<{ verification: CitizenVerification }>(
        `/staff/citizens/${encodeURIComponent(citizenId)}/verify`, { note }, crypto.randomUUID(),
      );
      return { kind: 'done', verification: result.verification };
    } catch (error) {
      return this.mapActionFailure(error);
    }
  }

  /**
   * `POST /staff/citizens/:id/verification/reject` — returns the ID with the
   * reason, which the citizen reads word for word (10–500 characters). 409
   * when the account is not waiting for verification.
   */
  async rejectVerification(citizenId: string, reason: string): Promise<CitizenVerificationResult> {
    try {
      const result = await this.api.post<{ verification: CitizenVerification }>(
        `/staff/citizens/${encodeURIComponent(citizenId)}/verification/reject`, { reason }, crypto.randomUUID(),
      );
      return { kind: 'done', verification: result.verification };
    } catch (error) {
      return this.mapActionFailure(error);
    }
  }

  async sessions(citizenId: string): Promise<CitizenSessionsResult> {
    try {
      const result = await this.api.get<{ data: CitizenSession[] }>(
        `/staff/citizens/${encodeURIComponent(citizenId)}/sessions`,
      );
      return { kind: 'ok', sessions: result.data };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404) return { kind: 'not-found' };
        if (error.status === 403) return { kind: 'forbidden' };
        if (error.status === 501) return { kind: 'unavailable' };
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /** `DELETE /staff/citizens/:id/sessions` — every family, at once ("Sign out all sessions"). */
  async revokeAllSessions(citizenId: string, reason: string): Promise<CitizenActionResult> {
    try {
      await this.api.delete<{ revoked: number }>(
        `/staff/citizens/${encodeURIComponent(citizenId)}/sessions`, { reason }, crypto.randomUUID(),
      );
      return { kind: 'done' };
    } catch (error) {
      return this.mapActionFailure(error);
    }
  }

  async disable(citizenId: string, reason: string): Promise<CitizenActionResult> {
    try {
      await this.api.post(`/staff/citizens/${encodeURIComponent(citizenId)}/disable`, { reason }, crypto.randomUUID());
      return { kind: 'done' };
    } catch (error) {
      return this.mapActionFailure(error);
    }
  }

  async enable(citizenId: string, reason: string): Promise<CitizenActionResult> {
    try {
      await this.api.post(`/staff/citizens/${encodeURIComponent(citizenId)}/enable`, { reason }, crypto.randomUUID());
      return { kind: 'done' };
    } catch (error) {
      return this.mapActionFailure(error);
    }
  }

  /**
   * Staff never see or set a password (`sendPasswordResetLink` is the whole
   * point) — this triggers the same forgot-password flow a citizen would
   * trigger themselves, and reports whether the LGU's mail provider could
   * actually send it.
   */
  async sendPasswordResetLink(citizenId: string, reason: string): Promise<CitizenResetLinkResult> {
    try {
      const result = await this.api.post<{ delivery: 'sent' | 'not-sent' | 'failed'; detail: string }>(
        `/staff/citizens/${encodeURIComponent(citizenId)}/password-reset-link`, { reason }, crypto.randomUUID(),
      );
      return { kind: 'done', ...result };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404) return { kind: 'not-found' };
        if (error.status === 403) return { kind: 'forbidden' };
        if (error.status === 501) return { kind: 'unavailable' };
        if (error.status === 409 || error.status === 422 || error.status === 400) {
          return { kind: 'refused', message: error.message };
        }
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /** One field at a time, with a reason — never a free-edit form. Never accepts `email`; the server refuses it with a 400 if sent. */
  async rectify(citizenId: string, reason: string, changes: CitizenRectifyInput): Promise<CitizenRectifyResult> {
    try {
      const result = await this.api.post<{ rectified: true; mobileVerificationCleared: boolean }>(
        `/staff/citizens/${encodeURIComponent(citizenId)}/rectification`, { reason, changes }, crypto.randomUUID(),
      );
      return { kind: 'done', mobileVerificationCleared: result.mobileVerificationCleared };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404) return { kind: 'not-found' };
        if (error.status === 403) return { kind: 'forbidden' };
        if (error.status === 501) return { kind: 'unavailable' };
        if (error.status === 409 || error.status === 422 || error.status === 400) {
          return { kind: 'refused', message: error.message };
        }
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /** RA 10173 §16(e). `requestReference` is required — the counter's own paper trail for the request that led here. */
  async erase(citizenId: string, reason: string, requestReference: string): Promise<CitizenEraseResult> {
    try {
      const result = await this.api.post<{
        acceptedAt: string;
        erasedCategories: readonly string[];
        retainedCategories: ReadonlyArray<{ category: string; basis: string; until: string | null }>;
      }>(
        `/staff/citizens/${encodeURIComponent(citizenId)}/erasure`, { reason, requestReference }, crypto.randomUUID(),
      );
      return { kind: 'done', ...result };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404) return { kind: 'not-found' };
        if (error.status === 403) return { kind: 'forbidden' };
        if (error.status === 501) return { kind: 'unavailable' };
        if (error.status === 409 || error.status === 422 || error.status === 400) {
          return { kind: 'refused', message: error.message };
        }
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  private mapActionFailure(error: unknown): Exclude<CitizenActionResult, { kind: 'done' }> {
    if (error instanceof ApiError) {
      if (error.status === 404) return { kind: 'not-found' };
      if (error.status === 403) return { kind: 'forbidden' };
      if (error.status === 501) return { kind: 'unavailable' };
      if (error.status === 409 || error.status === 422 || error.status === 400) {
        return { kind: 'refused', message: error.message };
      }
      return { kind: 'failed', message: error.message };
    }
    throw error;
  }
}
