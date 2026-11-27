import { Injectable, inject } from '@angular/core';

import { ApiClient } from '../api/api.client';
import { ApiError, FieldError } from '../api/problem';
import {
  LguBarangay,
  LguSettingsInput,
  LguSettingsResponse,
  StaffLguSettings,
  normalizeLguSettings,
} from './lgu-settings.model';

/**
 * The LGU settings endpoints (ebpco-api docs/LGU-SETTINGS.md). `GET /lgu` and
 * `GET /lgu/barangays` are public; everything under `/staff/settings/lgu` and
 * `/staff/places` is `staff:administer`.
 */

export type Read<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

/** A PUT of the whole document: 422 carries a pointer per refused field. */
export type SettingsSave =
  | { readonly kind: 'done'; readonly settings: StaffLguSettings }
  | { readonly kind: 'invalid'; readonly message: string; readonly fieldErrors: readonly FieldError[] }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

export type FileWrite =
  | { readonly kind: 'done' }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

/** A place in the national list; `short` on a region ("Region V"), `kind` on a city or municipality. */
export interface PlaceOption {
  readonly code: string;
  readonly name: string;
  readonly short?: string;
  readonly kind?: 'city' | 'municipality';
}

export interface FileUpload {
  readonly fileName: string;
  readonly contentBase64: string;
}

export type LguFileKind = 'seal' | 'photo';

@Injectable({ providedIn: 'root' })
export class LguSettingsApi {
  private readonly api = inject(ApiClient);

  /** `GET /lgu` — no sign-in. */
  async publicSettings(): Promise<Read<LguSettingsResponse>> {
    return this.read(async () => normalizeLguSettings(await this.api.get<unknown>('/lgu')));
  }

  /** `GET /lgu/barangays` — the configured LGU's barangays, sorted by name. */
  async barangays(): Promise<Read<readonly LguBarangay[]>> {
    return this.read(async () => places(await this.api.get<unknown>('/lgu/barangays')));
  }

  /** `GET /staff/settings/lgu` — the same shape plus `updatedAt`/`updatedBy`. */
  async staffSettings(): Promise<Read<StaffLguSettings>> {
    return this.read(async () => staffSettings(await this.api.get<unknown>('/staff/settings/lgu')));
  }

  /** `PUT /staff/settings/lgu` — replaces every editable field at once. */
  async save(input: LguSettingsInput): Promise<SettingsSave> {
    try {
      return { kind: 'done', settings: staffSettings(await this.api.put<unknown>('/staff/settings/lgu', input)) };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 422 || error.status === 400) {
          return { kind: 'invalid', message: error.message, fieldErrors: error.problem.fieldErrors ?? [] };
        }
        if (error.status === 404 || error.status === 501) return { kind: 'unavailable' };
        if (error.status === 403 || error.status === 409) return { kind: 'refused', message: error.message };
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /** `PUT /staff/settings/lgu/seal|photo` — a PNG or JPEG as base64 JSON. */
  async putFile(kind: LguFileKind, file: FileUpload): Promise<FileWrite> {
    return this.write(() => this.api.put(`/staff/settings/lgu/${kind}`, file));
  }

  /** `DELETE /staff/settings/lgu/seal|photo`. */
  async deleteFile(kind: LguFileKind): Promise<FileWrite> {
    return this.write(() => this.api.delete(`/staff/settings/lgu/${kind}`));
  }

  /** `PUT /staff/settings/lgu/forms/:key` — one PDF for a permit type, or `checklist`. */
  async putForm(key: string, file: FileUpload): Promise<FileWrite> {
    return this.write(() => this.api.put(`/staff/settings/lgu/forms/${encodeURIComponent(key)}`, file));
  }

  /** `DELETE /staff/settings/lgu/forms/:key`. */
  async deleteForm(key: string): Promise<FileWrite> {
    return this.write(() => this.api.delete(`/staff/settings/lgu/forms/${encodeURIComponent(key)}`));
  }

  /** `GET /staff/places/regions`. */
  async regions(): Promise<Read<readonly PlaceOption[]>> {
    return this.read(async () => places(await this.api.get<unknown>('/staff/places/regions')));
  }

  /** `GET /staff/places/provinces?region=` (for Metro Manila, its districts). */
  async provinces(region: string): Promise<Read<readonly PlaceOption[]>> {
    return this.read(async () => places(await this.api.get<unknown>('/staff/places/provinces', { region })));
  }

  /** `GET /staff/places/lgus?province=` — the cities and municipalities. */
  async lgus(province: string): Promise<Read<readonly PlaceOption[]>> {
    return this.read(async () => places(await this.api.get<unknown>('/staff/places/lgus', { province })));
  }

  /** `GET /staff/places/barangays?lgu=` — what choosing that LGU would bring. */
  async placeBarangays(lgu: string): Promise<Read<readonly PlaceOption[]>> {
    return this.read(async () => places(await this.api.get<unknown>('/staff/places/barangays', { lgu })));
  }

  private async read<T>(run: () => Promise<T>): Promise<Read<T>> {
    try {
      return { kind: 'ok', value: await run() };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404 || error.status === 501) return { kind: 'unavailable' };
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  private async write(run: () => Promise<unknown>): Promise<FileWrite> {
    try {
      await run();
      return { kind: 'done' };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 501) return { kind: 'unavailable' };
        if ([400, 403, 404, 409, 413, 415, 422].includes(error.status)) return { kind: 'refused', message: error.message };
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }
}

function staffSettings(body: unknown): StaffLguSettings {
  const raw = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
  return {
    ...normalizeLguSettings(body),
    updatedAt: typeof raw['updatedAt'] === 'string' ? raw['updatedAt'] : null,
    updatedBy: typeof raw['updatedBy'] === 'string' ? raw['updatedBy'] : null,
  };
}

/** A list of places: a bare array, as the doc shows for barangays, or the `{ data }` envelope the other lists use. */
function places(body: unknown): PlaceOption[] {
  const list = Array.isArray(body)
    ? body
    : typeof body === 'object' && body !== null && Array.isArray((body as { data?: unknown }).data)
      ? (body as { data: unknown[] }).data
      : [];
  const out: PlaceOption[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue;
    const { code, name, short, kind } = item as Record<string, unknown>;
    if (typeof name !== 'string' || name === '') continue;
    out.push({
      code: typeof code === 'string' ? code : String(code ?? ''),
      name,
      ...(typeof short === 'string' ? { short } : {}),
      ...(kind === 'city' || kind === 'municipality' ? { kind } : {}),
    });
  }
  return out;
}

/** A file's bytes as the base64 the upload endpoints take. */
export function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
    reader.onload = () => {
      const url = String(reader.result ?? '');
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.readAsDataURL(file);
  });
}
