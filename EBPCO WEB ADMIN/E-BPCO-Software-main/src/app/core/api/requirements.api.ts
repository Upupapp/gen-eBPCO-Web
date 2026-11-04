import { Injectable, inject } from '@angular/core';

import { ApiClient } from './api.client';
import { ApiError } from './problem';
import { ApplicationAction } from '../domain/permit.model';
import { ApplicantKind } from '../domain/requirements-catalog';

/**
 * A permit type's required-document checklist — `requirements.controller.ts`
 * (no class-level path prefix, so each route below is exactly as written).
 *
 * `PUT` replaces the *whole list* per permit type; there is no per-document
 * add/update/delete route, so a batched save is the only way to persist an
 * edit. `.strict()` server-side: sending anything beyond
 * `{code, label, description, required, stage, applicantKind, hardCopies,
 * hardCopyNote}` per document — a
 * `reviewingDepartmentId`, an `id` — 400s the entire request. There is no
 * "reviewing department" concept anywhere server-side; keep that field
 * client-only, sourced from the static requirements catalog, never sent here.
 */

export interface RequirementDocumentDto {
  readonly code: string;
  readonly label: string;
  readonly description?: string;
  readonly required: boolean;
  /**
   * The evaluation stage that checks it (migration 060). ALWAYS sent back on a
   * save: the PUT replaces the whole list and a document without one is stored
   * as Initial, so dropping it would quietly take a permit type out of the
   * stages its documents need. Absent from an older server.
   */
  readonly stage?: 'Initial' | 'Zoning' | 'Fire Safety' | 'OBO';
  /**
   * Asked only of an application filed as this kind (migration 068); absent or
   * null: of every one. The GET sends it on the rows that have one, and it is
   * sent back on exactly those — the PUT replaces the whole list and a row
   * without it is stored as for everyone. Never sent when absent, so a save
   * still reaches an older server, whose `.strict()` shape knows no such field.
   */
  readonly applicantKind?: ApplicantKind | null;
  /**
   * Paper copies the office wants (migration 071), 0-20; 0 is online only.
   * Every row the GET sends has it; a save sends it on every row it knows, so
   * the editor's answer is what is stored. Left out, the server keeps a row's
   * own (and gives a new row 0).
   */
  readonly hardCopies?: number;
  /** Where or why the copies go, at most 200 characters; null clears it. Left out, as above. */
  readonly hardCopyNote?: string | null;
}

export type RequirementsReadResult =
  | {
      readonly kind: 'ok';
      readonly documents: readonly RequirementDocumentDto[];
      /** Who may apply for the permit type (migration 068); absent from an older server. */
      readonly applicantKinds?: readonly ApplicantKind[];
    }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

export type ApplicantKindsWriteResult =
  | { readonly kind: 'done'; readonly applicantKinds: readonly ApplicantKind[] }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

export type RequirementsWriteResult =
  | { readonly kind: 'done'; readonly documents: readonly RequirementDocumentDto[] }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

@Injectable({ providedIn: 'root' })
export class RequirementsApi {
  private readonly api = inject(ApiClient);

  /**
   * `GET staff/config/requirements/:permitType` — scope `applications:read`.
   *
   * `applicationAction`, since backend migration 047: Building Permit's
   * checklist now varies by New/Renewal/Amendment, and the server returns
   * nothing for it without one (every other permit type ignores the param
   * and answers the same either way).
   */
  async get(permitType: string, applicationAction?: ApplicationAction): Promise<RequirementsReadResult> {
    try {
      const query = applicationAction === undefined ? '' : `?applicationAction=${encodeURIComponent(applicationAction)}`;
      const result = await this.api.get<{
        documents: readonly RequirementDocumentDto[]; applicantKinds?: readonly ApplicantKind[];
      }>(
        `/staff/config/requirements/${encodeURIComponent(permitType)}${query}`,
      );
      return {
        kind: 'ok',
        documents: result.documents ?? [],
        ...(Array.isArray(result.applicantKinds) ? { applicantKinds: result.applicantKinds } : {}),
      };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404 || error.status === 501) return { kind: 'unavailable' };
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /** `PUT staff/config/requirements/:permitType` — scope `staff:administer` (Administrator/Super Admin only). Refused: unknown-permit-type (404), duplicate-code (422). `applicationAction` replaces only that action's bucket — see `get`'s own doc comment. */
  async replace(
    permitType: string,
    documents: readonly RequirementDocumentDto[],
    applicationAction?: ApplicationAction,
  ): Promise<RequirementsWriteResult> {
    try {
      const query = applicationAction === undefined ? '' : `?applicationAction=${encodeURIComponent(applicationAction)}`;
      const result = await this.api.put<{ documents: readonly RequirementDocumentDto[] }>(
        `/staff/config/requirements/${encodeURIComponent(permitType)}${query}`,
        { documents },
      );
      return { kind: 'done', documents: result.documents ?? documents };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 501) return { kind: 'unavailable' };
        if (error.status === 404 || error.status === 422) {
          return { kind: 'refused', message: error.message };
        }
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /**
   * `PUT staff/config/permit-types/:permitType/applicant-kinds` — scope
   * `staff:administer` (migration 068). Who may apply for a permit type:
   * both, or one only when a Castilla ordinance restricts it. Refused: an
   * empty list (400), an unknown permit type (404).
   */
  async setApplicantKinds(
    permitType: string, applicantKinds: readonly ApplicantKind[],
  ): Promise<ApplicantKindsWriteResult> {
    try {
      const result = await this.api.put<{ permitType: string; applicantKinds?: readonly ApplicantKind[] }>(
        `/staff/config/permit-types/${encodeURIComponent(permitType)}/applicant-kinds`,
        { applicantKinds },
      );
      return { kind: 'done', applicantKinds: result.applicantKinds ?? applicantKinds };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 501) return { kind: 'unavailable' };
        if (error.status === 400 || error.status === 404 || error.status === 422) {
          return { kind: 'refused', message: error.message };
        }
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }
}
