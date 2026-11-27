import { DOCUMENT, Injectable, Injector, Signal, computed, inject, signal } from '@angular/core';

import { ApiClient } from '../api/api.client';
import { API_BASE_URL } from '../api/api.config';
import { LguSettingsApi } from './lgu-settings.api';
import {
  LguColours,
  LguContact,
  LguNumberFormats,
  LguOffice,
  LguSettingsResponse,
  LguSignatory,
  OfficeKey,
  normalizeLguSettings,
} from './lgu-settings.model';
import {
  lguAddressTail,
  lguBarangaysFor,
  lguBarangaysNow,
  lguEmailDomain,
  lguPrintedProvince,
  lguSettingsNow,
  writeLguBarangays,
  writeLguState,
} from './lgu-state';

export type LguLoadStatus = 'loading' | 'ready' | 'unavailable';

/**
 * The LGU this portal serves, for every screen (docs/LGU-SETTINGS.md).
 *
 * Loaded once at start-up (`provideAppInitializer`, at most `START_BUDGET_MS`
 * so a slow API never holds the sign-in page), refreshed when the live-updates
 * feed reports the staff topic `settings`, and replaced by the Settings page
 * after a save. Until an answer arrives — and for good if the API cannot be
 * reached — it holds neutral defaults: the product name, no LGU, today's red.
 *
 * Applies itself to the page: `--lgu-primary`, `--lgu-deep`, `--lgu-accent`
 * (from which styles.scss derives the brand palette), `--lgu-seal` and
 * `--lgu-photo` (`url("blob:…")`, or `none`) on `<html>`, the document title
 * and the favicon. The seal and photo are fetched as bytes and shown from
 * `blob:` object URLs: the API is another origin and the CSP's `img-src` is
 * `'self' data: blob:`.
 */
@Injectable({ providedIn: 'root' })
export class LguSettings {
  static readonly START_BUDGET_MS = 2_500;

  // Resolved when first needed: a screen (or a spec) that only reads the
  // settings never needs an HTTP client.
  private readonly injector = inject(Injector);
  private readonly baseUrl = inject(API_BASE_URL);
  private readonly document = inject(DOCUMENT);

  private readonly _status = signal<LguLoadStatus>('loading');
  private readonly _sealUrl = signal<string | null>(null);
  private readonly _photoUrl = signal<string | null>(null);
  /** The API path each object URL was made from, so an unchanged file is not fetched again. */
  private sealSource: string | null = null;
  private photoSource: string | null = null;
  private barangaysLoading: Promise<void> | null = null;
  private readonly formBlobs = new Map<string, Promise<string | null>>();
  private defaultIcons: { link: HTMLLinkElement; href: string; type: string | null }[] | null = null;

  /** The whole settings document; neutral defaults until loaded. */
  readonly settings: Signal<LguSettingsResponse> = lguSettingsNow;
  /** `loading` until the first answer (or the start-up budget) — `unavailable` when the API could not be read. */
  readonly status = this._status.asReadonly();
  /** True once an administrator has chosen the LGU. */
  readonly configured = computed(() => this.settings().configured);
  /** "eBPCO" unless the LGU renamed it. */
  readonly systemName = computed(() => this.settings().systemName);
  readonly tagline = computed(() => this.settings().tagline);
  /** 2–6 capital letters, the `{LGU}` number token; empty when unset. */
  readonly shortCode = computed(() => this.settings().shortCode);
  /** "Municipality of San Jose" / "City of Naga"; empty when unconfigured. */
  readonly officialName = computed(() => this.settings().lgu?.officialName ?? '');
  /** "San Jose" / "City of Naga" — the city field of an address; empty when unconfigured. */
  readonly lguName = computed(() => this.settings().lgu?.name ?? '');
  /** The province field of an address (a Metro Manila LGU's district); empty when none. */
  readonly provinceName = computed(() => this.settings().lgu?.province?.name ?? '');
  /** The province line of a letterhead: null for Metro Manila and when there is none. */
  readonly printedProvince = computed(() => lguPrintedProvince());
  /** "Bicol Region"; empty when unconfigured. */
  readonly regionName = computed(() => this.settings().lgu?.region.name ?? '');
  /** "Region V", else the region's name. */
  readonly regionShort = computed(() => {
    const region = this.settings().lgu?.region;
    return region?.short || region?.name || '';
  });
  /** 'City' or 'Municipality'; empty when unconfigured. */
  readonly kindWord = computed(() => {
    const kind = this.settings().lgu?.kind;
    return kind === 'city' ? 'City' : kind === 'municipality' ? 'Municipality' : '';
  });
  /** "San Jose, Province" — what follows the barangay in a written address. */
  readonly addressTail = computed(() => lguAddressTail());
  readonly colours: Signal<LguColours> = computed(() => this.settings().colours);
  readonly contact: Signal<LguContact> = computed(() => this.settings().contact);
  readonly numberFormats: Signal<LguNumberFormats> = computed(() => this.settings().numberFormats);
  /** The domain for example addresses: the website's host, else `example.gov.ph`. */
  readonly emailDomain = computed(() => lguEmailDomain());
  /** The seal as a `blob:` URL, or null when none is set or it could not be fetched. */
  readonly sealUrl = this._sealUrl.asReadonly();
  /** The photo (sign-in panel, record banners) as a `blob:` URL, or null. */
  readonly photoUrl = this._photoUrl.asReadonly();
  /**
   * The barangay names, sorted. Lazy: the first read fetches them (once per
   * LGU); empty until they arrive and when unconfigured.
   */
  readonly barangays: Signal<readonly string[]> = computed(() => {
    const code = this.settings().lgu?.psgcCode ?? null;
    if (code !== null && code !== lguBarangaysFor()) queueMicrotask(() => void this.loadBarangays());
    return lguBarangaysNow();
  });

  /** An office's name and contact details; neutral names when unset. */
  office(key: OfficeKey): LguOffice {
    return this.settings().offices[key];
  }

  /** The default approving official for an office. */
  signatory(key: OfficeKey): LguSignatory {
    return this.settings().signatories[key];
  }

  /**
   * The absolute API URL of a blank form (a permit type name, or `checklist`),
   * or null when this LGU uploaded none. For a link or a new tab; an iframe
   * needs `formBlobUrl`, since the CSP frames only `'self'` and `blob:`.
   */
  formUrl(key: string): string | null {
    const ref = this.settings().forms[key];
    return ref ? this.absolute(ref.url) : null;
  }

  /** The form's bytes as a `blob:` URL (fetched once per version), or null when none or unreachable. */
  formBlobUrl(key: string): Promise<string | null> {
    const ref = this.settings().forms[key];
    if (!ref) return Promise.resolve(null);
    let pending = this.formBlobs.get(ref.url);
    if (pending === undefined) {
      pending = this.blobUrl(ref.url);
      this.formBlobs.set(ref.url, pending);
    }
    return pending;
  }

  /** Start-up: the settings, seal and photo, waiting at most `budgetMs`; whatever arrives later still applies. */
  async load(budgetMs: number = LguSettings.START_BUDGET_MS): Promise<void> {
    this.applyToPage();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const budget = new Promise<void>((resolve) => { timer = setTimeout(resolve, budgetMs); });
    try {
      await Promise.race([this.refresh(), budget]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Reads `GET /lgu` again and applies it. Failures keep what is shown. */
  async refresh(): Promise<void> {
    let result;
    try {
      result = await this.api().publicSettings();
    } catch {
      result = { kind: 'failed' as const, message: '' };
    }
    if (result.kind === 'ok') {
      await this.install(result.value);
      this._status.set('ready');
    } else if (this._status() === 'loading') {
      this._status.set('unavailable');
    }
  }

  /**
   * Shows a settings document without asking the API for it — after the
   * Settings page saves, and in specs. The seal and photo are fetched only
   * when their URL changed; `barangays`, when given, are taken as the list.
   */
  async install(settings: LguSettingsResponse, barangays?: readonly string[]): Promise<void> {
    const next = normalizeLguSettings(settings);
    writeLguState(next, barangays);
    this._status.set('ready');
    this.applyToPage();
    await Promise.all([this.syncImage('seal'), this.syncImage('photo')]);
  }

  /** Fetches the barangays for the configured LGU, once. */
  loadBarangays(): Promise<void> {
    const code = this.settings().lgu?.psgcCode ?? null;
    if (code === null || code === lguBarangaysFor()) return Promise.resolve();
    if (this.barangaysLoading !== null) return this.barangaysLoading;
    this.barangaysLoading = (async () => {
      try {
        const result = await this.api().barangays();
        if (result.kind === 'ok' && (this.settings().lgu?.psgcCode ?? null) === code) {
          writeLguBarangays(code, result.value.map((b) => b.name));
        }
      } catch {
        // Left empty; the next read asks again.
      } finally {
        this.barangaysLoading = null;
      }
    })();
    return this.barangaysLoading;
  }

  private async syncImage(which: 'seal' | 'photo'): Promise<void> {
    const ref = this.settings()[which];
    const source = ref?.url ?? null;
    const current = which === 'seal' ? this.sealSource : this.photoSource;
    if (source === current) return;
    if (which === 'seal') this.sealSource = source;
    else this.photoSource = source;
    const url = source === null ? null : await this.blobUrl(source);
    // A newer settings document may have arrived while this one was fetched.
    if ((which === 'seal' ? this.sealSource : this.photoSource) !== source) {
      if (url !== null) URL.revokeObjectURL(url);
      return;
    }
    const target = which === 'seal' ? this._sealUrl : this._photoUrl;
    const old = target();
    target.set(url);
    if (old !== null && old !== url) URL.revokeObjectURL(old);
    this.applyToPage();
  }

  private async blobUrl(path: string): Promise<string | null> {
    try {
      const blob = await this.injector.get(ApiClient).getBlob(this.relative(path));
      return URL.createObjectURL(blob);
    } catch {
      return null;
    }
  }

  private api(): LguSettingsApi {
    return this.injector.get(LguSettingsApi);
  }

  /** The settings' file paths are API paths; one sent absolute is made relative to the API again. */
  private relative(path: string): string {
    return this.baseUrl !== '' && path.startsWith(this.baseUrl) ? path.slice(this.baseUrl.length) : path;
  }

  private absolute(path: string): string {
    return /^https?:\/\//i.test(path) ? path : `${this.baseUrl}${path}`;
  }

  /** CSS variables, title and favicon. */
  private applyToPage(): void {
    const root = this.document.documentElement;
    if (root?.style === undefined) return;
    const { primary, deep, accent } = this.colours();
    root.style.setProperty('--lgu-primary', primary);
    root.style.setProperty('--lgu-deep', deep);
    root.style.setProperty('--lgu-accent', accent);
    const seal = this._sealUrl();
    const photo = this._photoUrl();
    root.style.setProperty('--lgu-seal', seal === null ? 'none' : `url("${seal}")`);
    root.style.setProperty('--lgu-photo', photo === null ? 'none' : `url("${photo}")`);
    root.classList.toggle('lgu-has-photo', photo !== null);

    const official = this.officialName();
    this.document.title = official === '' ? `${this.systemName()} Admin Portal` : `${this.systemName()} Admin Portal — ${official}`;
    this.applyFavicon(seal);
  }

  /** The seal as the tab's icon when there is one; the product icon otherwise. */
  private applyFavicon(seal: string | null): void {
    const head = this.document.head;
    if (head === null || head === undefined) return;
    if (this.defaultIcons === null) {
      this.defaultIcons = [...head.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')]
        .map((link) => ({ link, href: link.getAttribute('href') ?? '', type: link.getAttribute('type') }));
    }
    for (const { link, href, type } of this.defaultIcons) {
      if (seal === null) {
        link.setAttribute('href', href);
        if (type === null) link.removeAttribute('type');
        else link.setAttribute('type', type);
      } else {
        link.setAttribute('href', seal);
        link.removeAttribute('type');
      }
    }
  }
}
