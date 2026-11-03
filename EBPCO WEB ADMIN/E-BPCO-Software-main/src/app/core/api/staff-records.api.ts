import { Injectable, inject } from '@angular/core';

import { ApiClient } from './api.client';
import { ApiError } from './problem';
import { ImportKind, WireRow } from '../domain/record-import';

/**
 * Records before eBPCO (ebpco-api migration 069) -- `/staff/imports*`,
 * `/staff/records*` and `/staff/record-claims*`.
 *
 * Every staff role may read; importing, linking, unlinking and deciding a
 * claim are the keepers' (Records Officer, Administrator, Super Admin), and
 * the server answers anyone else 403. Each call answers one of the shapes
 * below rather than throwing, so a screen shows the server's own sentence.
 */

export interface ImportCounts {
  readonly imported: number;
  readonly skipped: number;
  readonly error: number;
  readonly byType: Readonly<Record<string, number>>;
  readonly byYear: Readonly<Record<string, number>>;
}

export interface ImportSummary {
  readonly id: string;
  readonly ref: string;
  readonly kind: ImportKind;
  readonly fileName: string;
  readonly fileSha256: string | null;
  readonly rowCount: number;
  readonly counts: ImportCounts;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly finishedAt: string | null;
  readonly undoneAt: string | null;
  readonly undoneBy: string | null;
  readonly undoReason: string | null;
  readonly linkedRecords: number;
  readonly canUndo: boolean;
  readonly undoBlockedBecause: string | null;
}

export interface ImportRowAnswer {
  readonly rowNumber: number;
  readonly outcome: 'ready' | 'imported' | 'skipped' | 'error';
  readonly message: string | null;
  readonly holder?: { readonly kind: 'new' | 'existing' | 'linked'; readonly name: string };
}

export interface HeldBackRow {
  readonly rowNumber: number;
  readonly outcome: 'error' | 'skipped';
  readonly message: string | null;
  readonly row: unknown;
}

/** A permit from before eBPCO, as the matching screens list it. */
export interface EarlierPermit {
  readonly id: string;
  /** PRE-<year>-<n>. */
  readonly referenceNumber: string;
  readonly permitType: string;
  /** The register's own number. */
  readonly permitNumber: string;
  readonly dateIssued: string;
  readonly validUntil: string | null;
  readonly location: string | null;
  readonly scopeOfWork: string | null;
  readonly businessName: string | null;
  readonly issuedBy: string | null;
  readonly registerRef: string | null;
  /** The person the register names, this record came with (staff views; backend 174cf81). Absent from an older server. */
  readonly holderId?: string;
}

export interface EarlierBusiness {
  readonly id: string;
  readonly name: string;
  readonly registrationNumber: string;
  readonly dateRegistered: string;
  readonly barangay: string;
  readonly status: string;
  /** As on `EarlierPermit`. */
  readonly holderId?: string;
}

/** The person a register names, as it writes them. `email` is the register's own, never an account's. */
export interface HolderView {
  readonly id: string;
  readonly name: string;
  readonly barangay: string | null;
  readonly birthDate: string | null;
  readonly mobile: string | null;
  readonly email: string | null;
  readonly importRef: string | null;
}

export type MatchStrength = 'strong' | 'possible';

export interface Suggestion {
  readonly holder: HolderView;
  readonly strength: MatchStrength;
  readonly reasons: readonly string[];
  readonly permits: readonly EarlierPermit[];
  readonly businesses: readonly EarlierBusiness[];
}

export interface ClaimView {
  readonly id: string;
  readonly permitNumber: string;
  readonly dateIssued: string | null;
  readonly orNumber: string | null;
  readonly status: 'pending' | 'confirmed' | 'rejected';
  readonly note: string | null;
  readonly createdAt: string;
  readonly decidedAt: string | null;
}

export interface CitizenRecords {
  readonly applicantId: string;
  readonly linked: { readonly permits: readonly EarlierPermit[]; readonly businesses: readonly EarlierBusiness[] };
  readonly suggestions: readonly Suggestion[];
  readonly claims: readonly ClaimView[];
}

export interface HolderCandidate {
  readonly applicantId: string;
  readonly accountId: string;
  readonly name: string;
  readonly barangay: string | null;
  readonly verification: string;
  readonly strength: MatchStrength;
  readonly reasons: readonly string[];
}

export interface HolderDetail {
  readonly holder: HolderView;
  /** Still with the holder, not yet linked to anyone. */
  readonly records: { readonly permits: readonly EarlierPermit[]; readonly businesses: readonly EarlierBusiness[] };
  readonly linkedTo: { readonly applicantId: string; readonly name: string } | null;
  readonly candidates: readonly HolderCandidate[];
}

export interface StaffClaimView extends ClaimView {
  readonly citizen: { readonly accountId: string; readonly applicantId: string; readonly name: string; readonly verification: string };
  readonly record: (EarlierPermit & {
    readonly holder: HolderView;
    readonly linkedToSomeoneElse: boolean;
    readonly agrees: { readonly dateIssued: boolean | null; readonly orNumber: boolean | null };
    readonly match: { readonly strength: MatchStrength; readonly reasons: readonly string[] } | null;
  }) | null;
}

export interface RecordsSummary {
  readonly permits: {
    readonly total: number;
    readonly linked: number;
    readonly byYear: readonly { readonly year: string; readonly count: number }[];
    readonly byType: readonly { readonly permitType: string; readonly count: number }[];
    /** 4 Nov 2026, for the dashboard's own figures. Absent from an older server: then nothing is added. */
    readonly byMonth?: readonly { readonly month: string; readonly count: number }[];
    readonly byStatus?: readonly { readonly status: string; readonly count: number }[];
    readonly byBusiness?: readonly { readonly business: string; readonly count: number }[];
  };
  readonly businesses: { readonly total: number; readonly linked: number };
  readonly holdersWaiting: number;
  readonly claimsPending: number;
  readonly imports: number;
}

/** Who a holder's records go to: a suggested citizen by applicant id, or one found in the Citizens list by account id. */
export type LinkTarget = { readonly applicantId: string; readonly accountId?: never } | { readonly accountId: string; readonly applicantId?: never };

/** A read. */
export type RecordsRead<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string; readonly status: number };

/** A write: done, refused with the server's sentence (403/404/409/422, a validation 400), or failed on the way. */
export type RecordsWrite<T> =
  | { readonly kind: 'done'; readonly value: T }
  | { readonly kind: 'refused'; readonly message: string; readonly status: number }
  | { readonly kind: 'failed'; readonly message: string; readonly status: number };

function readFailure<T>(error: unknown): RecordsRead<T> {
  if (error instanceof ApiError) {
    if (error.status === 404) return { kind: 'not-found' };
    if (error.status === 501) return { kind: 'unavailable' };
    return { kind: 'failed', message: error.message, status: error.status };
  }
  throw error;
}

/** The validation sentences of a 400, where the server sent them, else its detail. */
function sentenceOf(error: ApiError): string {
  const fields = error.problem.fieldErrors ?? [];
  return fields.length > 0 ? fields.map((f) => f.message).join(' ') : error.message;
}

function writeFailure<T>(error: unknown): RecordsWrite<T> {
  if (error instanceof ApiError) {
    // 0 (no answer) and 5xx are the network's or the server's trouble: worth another try.
    if (error.status === 0 || error.status >= 500) return { kind: 'failed', message: error.message, status: error.status };
    return { kind: 'refused', message: sentenceOf(error), status: error.status };
  }
  throw error;
}

@Injectable({ providedIn: 'root' })
export class StaffRecordsApi {
  private readonly api = inject(ApiClient);

  private async read<T>(call: () => Promise<T>): Promise<RecordsRead<T>> {
    try {
      return { kind: 'ok', value: await call() };
    } catch (error) {
      return readFailure<T>(error);
    }
  }

  private async write<T>(call: () => Promise<T>): Promise<RecordsWrite<T>> {
    try {
      return { kind: 'done', value: await call() };
    } catch (error) {
      return writeFailure<T>(error);
    }
  }

  // ── Imports ────────────────────────────────────────────────────────────────

  /** A dry run: what importing these rows would do, row by row. Writes nothing. */
  check(kind: ImportKind, rows: readonly WireRow[]): Promise<RecordsWrite<readonly ImportRowAnswer[]>> {
    return this.write(async () => (await this.api.post<{ rows: ImportRowAnswer[] }>('/staff/imports/check', { kind, rows })).rows);
  }

  start(input: {
    kind: ImportKind; fileName: string; fileSha256: string | null; columns: Record<string, unknown>; rowCount: number;
  }): Promise<RecordsWrite<{ id: string; ref: string }>> {
    return this.write(() => this.api.post<{ id: string; ref: string }>('/staff/imports', input));
  }

  /** One batch. A row already answered in this import answers the same again, so a batch may be sent twice. */
  importRows(importId: string, rows: readonly WireRow[]): Promise<RecordsWrite<readonly ImportRowAnswer[]>> {
    return this.write(async () => (await this.api.post<{ rows: ImportRowAnswer[] }>(
      `/staff/imports/${encodeURIComponent(importId)}/rows`, { rows },
    )).rows);
  }

  finish(importId: string): Promise<RecordsWrite<ImportSummary>> {
    return this.write(async () => (await this.api.post<{ import: ImportSummary }>(
      `/staff/imports/${encodeURIComponent(importId)}/finish`,
    )).import);
  }

  list(kind?: ImportKind): Promise<RecordsRead<readonly ImportSummary[]>> {
    return this.read(async () => (await this.api.get<{ items: ImportSummary[] }>('/staff/imports', { kind })).items);
  }

  detail(importId: string): Promise<RecordsRead<{ import: ImportSummary; heldBack: readonly HeldBackRow[] }>> {
    return this.read(() => this.api.get<{ import: ImportSummary; heldBack: HeldBackRow[] }>(
      `/staff/imports/${encodeURIComponent(importId)}`,
    ));
  }

  undo(importId: string, reason: string): Promise<RecordsWrite<ImportSummary>> {
    return this.write(async () => (await this.api.post<{ import: ImportSummary }>(
      `/staff/imports/${encodeURIComponent(importId)}/undo`, { reason },
    )).import);
  }

  // ── Matching ──────────────────────────────────────────────────────────────

  summary(): Promise<RecordsRead<RecordsSummary>> {
    return this.read(() => this.api.get<RecordsSummary>('/staff/records/summary'));
  }

  /** By the citizen's ACCOUNT id, as the Citizens module addresses them. */
  forCitizen(accountId: string): Promise<RecordsRead<CitizenRecords>> {
    return this.read(() => this.api.get<CitizenRecords>(`/staff/records/citizens/${encodeURIComponent(accountId)}`));
  }

  holder(holderId: string): Promise<RecordsRead<HolderDetail>> {
    return this.read(() => this.api.get<HolderDetail>(`/staff/records/holders/${encodeURIComponent(holderId)}`));
  }

  /**
   * Moves the holder's records to a citizen: all of them (both lists omitted),
   * or the ones named. The citizen by `applicantId` (a suggestion) or by
   * `accountId` (found in the Citizens list) -- exactly one (backend 174cf81).
   */
  link(holderId: string, body: LinkTarget & { applicationIds?: readonly string[]; businessIds?: readonly string[] }):
    Promise<RecordsWrite<{ permits: number; businesses: number }>> {
    return this.write(() => this.api.post<{ permits: number; businesses: number }>(
      `/staff/records/holders/${encodeURIComponent(holderId)}/link`, body,
    ));
  }

  unlink(holderId: string, body: { reason: string; applicationIds?: readonly string[]; businessIds?: readonly string[] }):
    Promise<RecordsWrite<{ permits: number; businesses: number }>> {
    return this.write(() => this.api.post<{ permits: number; businesses: number }>(
      `/staff/records/holders/${encodeURIComponent(holderId)}/unlink`, body,
    ));
  }

  /** "Not the same person": the suggestion is not made again. */
  dismiss(holderId: string, applicantId: string): Promise<RecordsWrite<null>> {
    return this.write(async () => {
      await this.api.post<unknown>(`/staff/records/holders/${encodeURIComponent(holderId)}/dismiss`, { applicantId });
      return null;
    });
  }

  // ── Claims ────────────────────────────────────────────────────────────────

  claims(status: 'pending' | 'confirmed' | 'rejected' | 'all' = 'pending'): Promise<RecordsRead<readonly StaffClaimView[]>> {
    return this.read(async () => (await this.api.get<{ items: StaffClaimView[] }>('/staff/record-claims', { status })).items);
  }

  confirmClaim(claimId: string, note: string | null): Promise<RecordsWrite<StaffClaimView>> {
    return this.write(async () => (await this.api.post<{ claim: StaffClaimView }>(
      `/staff/record-claims/${encodeURIComponent(claimId)}/confirm`, note ? { note } : {},
    )).claim);
  }

  declineClaim(claimId: string, note: string): Promise<RecordsWrite<StaffClaimView>> {
    return this.write(async () => (await this.api.post<{ claim: StaffClaimView }>(
      `/staff/record-claims/${encodeURIComponent(claimId)}/decline`, { note },
    )).claim);
  }
}
