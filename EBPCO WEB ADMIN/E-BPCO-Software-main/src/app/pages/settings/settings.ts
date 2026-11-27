import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';

import { Topbar } from '../../shared/topbar/topbar';
import { Icon } from '../../shared/icon/icon';
import { ConfirmDialog } from '../../shared/confirm-dialog/confirm-dialog';
import { ToastService } from '../../shared/toast/toast.service';
import { FieldErrorLink } from '../../shared/utils/field-error.directive';
import { formatDateTime } from '../../core/format/date';
import { ALL_PERMIT_TYPES } from '../../core/domain/permit.model';
import { API_BASE_URL } from '../../core/api/api.config';
import { LguSettings } from '../../core/lgu/lgu-settings';
import {
  LguFileKind,
  LguSettingsApi,
  PlaceOption,
  fileToBase64,
} from '../../core/lgu/lgu-settings.api';
import {
  LguSettingsInput,
  OFFICE_KEYS,
  OfficeKey,
  StaffLguSettings,
  contrastRatio,
  isHexColour,
  toSettingsInput,
} from '../../core/lgu/lgu-settings.model';
import { NumberFormatKind, expandFormat, formatProblem } from '../../core/lgu/number-format';

/**
 * The LGU this deployment serves (ebpco-api docs/LGU-SETTINGS.md): which city
 * or municipality, what the system is called, its seal and photo, colours,
 * contact details, offices, signatories, number formats and blank forms.
 *
 * The text fields are one document, saved together with one Save
 * (`PUT /staff/settings/lgu`). Files are saved the moment they are chosen.
 * Every check the server makes on the text is made here first, so a refusal
 * is a surprise; when one comes anyway (422), each pointer it names is shown
 * on its field.
 */

type Mutable<T> = { -readonly [K in keyof T]: T[K] extends object ? Mutable<T[K]> : T[K] };
type Draft = Mutable<LguSettingsInput>;

type PageState = 'loading' | 'ready' | 'failed' | 'unavailable';
type PlacesState = 'idle' | 'loading' | 'ready' | 'unavailable' | 'failed';

/** What a removal is being confirmed for. */
interface RemoveTarget {
  readonly kind: LguFileKind | 'form';
  readonly key: string;
  readonly label: string;
}

const MB = 1024 * 1024;
export const SEAL_MAX_BYTES = 1 * MB;
export const PHOTO_MAX_BYTES = 4 * MB;
export const FORM_MAX_BYTES = 10 * MB;
export const MIN_PRIMARY_CONTRAST = 4.5;

const OFFICE_LABELS: Readonly<Record<OfficeKey, string>> = {
  obo: 'Office of the Building Official',
  zoning: 'Planning and Development / Zoning',
  fire: 'Fire station (BFP)',
  health: 'Health office',
  treasury: 'Treasury',
  mayor: "Mayor's office",
};

const FORMAT_LABELS: Readonly<Record<NumberFormatKind, string>> = {
  permit: 'Permit number',
  application: 'Application number',
  orderOfPayment: 'Order of payment number',
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CHECKLIST_KEY = 'checklist';
const BARANGAY_PREVIEW = 12;

@Component({
  selector: 'app-settings',
  imports: [Topbar, Icon, ConfirmDialog, FormsModule, FieldErrorLink],
  templateUrl: './settings.html',
  styleUrl: './settings.scss',
})
export class Settings {
  private readonly api = inject(LguSettingsApi);
  private readonly lgu = inject(LguSettings);
  private readonly toast = inject(ToastService);
  private readonly baseUrl = inject(API_BASE_URL);

  protected readonly officeKeys = OFFICE_KEYS;
  protected readonly officeLabels = OFFICE_LABELS;
  protected readonly formatKinds: readonly NumberFormatKind[] = ['permit', 'application', 'orderOfPayment'];
  protected readonly formatLabels = FORMAT_LABELS;
  protected readonly formKeys: readonly string[] = [...ALL_PERMIT_TYPES, CHECKLIST_KEY];
  protected readonly minContrast = MIN_PRIMARY_CONTRAST;
  protected readonly isHexColour = isHexColour;

  /** Arrived here from the dashboard because the LGU is not set up (`?setup=1`). */
  protected readonly sentToSetUp = inject(ActivatedRoute).snapshot.queryParamMap.get('setup') === '1';

  protected readonly state = signal<PageState>('loading');
  protected readonly failure = signal('');
  /** The settings as last saved. */
  protected readonly saved = signal<StaffLguSettings | null>(null);
  /** The text fields being edited; bound with ngModel, so read through methods, not signals. */
  protected draft: Draft = emptyDraft();
  /** Field errors by JSON pointer (`/offices/obo/email`): this page's own checks, then the server's. */
  protected readonly errors = signal<Readonly<Record<string, string>>>({});
  /** Refusals naming no field on this page. */
  protected readonly otherErrors = signal<readonly string[]>([]);
  protected readonly saving = signal(false);

  // ── LGU pickers ──────────────────────────────────────────────────────────
  protected readonly placesState = signal<PlacesState>('idle');
  protected readonly regions = signal<readonly PlaceOption[]>([]);
  protected readonly provinces = signal<readonly PlaceOption[]>([]);
  protected readonly lgus = signal<readonly PlaceOption[]>([]);
  protected readonly regionCode = signal('');
  protected readonly provinceCode = signal('');
  protected readonly barangayState = signal<PlacesState>('idle');
  protected readonly barangays = signal<readonly string[]>([]);
  protected readonly barangayPreview = computed(() => this.barangays().slice(0, BARANGAY_PREVIEW));

  // ── Files ────────────────────────────────────────────────────────────────
  /** `seal`, `photo` or `form:<key>` while that file is being sent. */
  protected readonly busyFile = signal<string | null>(null);
  protected readonly removeTarget = signal<RemoveTarget | null>(null);
  protected readonly sealUrl = this.lgu.sealUrl;
  protected readonly photoUrl = this.lgu.photoUrl;

  protected readonly updatedLine = computed(() => {
    const s = this.saved();
    if (s?.updatedAt == null) return '';
    const when = formatDateTime(new Date(s.updatedAt));
    return s.updatedBy ? `Last changed ${when} by ${s.updatedBy}` : `Last changed ${when}`;
  });

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.state.set('loading');
    const result = await this.api.staffSettings();
    if (result.kind === 'ok') {
      this.adopt(result.value);
      this.state.set('ready');
      void this.loadPlaces(result.value);
    } else if (result.kind === 'unavailable') {
      this.state.set('unavailable');
    } else {
      this.failure.set(result.message);
      this.state.set('failed');
    }
  }

  /** Takes a saved document as the starting point of the form. */
  private adopt(settings: StaffLguSettings): void {
    this.saved.set(settings);
    this.draft = toDraft(toSettingsInput(settings));
  }

  // ── LGU ──────────────────────────────────────────────────────────────────

  private async loadPlaces(settings: StaffLguSettings): Promise<void> {
    this.placesState.set('loading');
    const regions = await this.api.regions();
    if (regions.kind !== 'ok') {
      this.placesState.set(regions.kind === 'unavailable' ? 'unavailable' : 'failed');
      return;
    }
    this.regions.set(regions.value);
    this.placesState.set('ready');
    const current = settings.lgu;
    if (current === null) return;
    this.regionCode.set(current.region.code);
    await this.loadProvinces(current.region.code);
    if (current.province !== null) {
      this.provinceCode.set(current.province.code);
      await this.loadLgus(current.province.code);
    }
    await this.loadBarangays(current.psgcCode);
  }

  private async loadProvinces(region: string): Promise<void> {
    this.provinces.set([]);
    if (region === '') return;
    const result = await this.api.provinces(region);
    if (result.kind === 'ok') this.provinces.set(result.value);
  }

  private async loadLgus(province: string): Promise<void> {
    this.lgus.set([]);
    if (province === '') return;
    const result = await this.api.lgus(province);
    if (result.kind === 'ok') this.lgus.set(result.value);
  }

  private async loadBarangays(lgu: string): Promise<void> {
    this.barangays.set([]);
    if (lgu === '') {
      this.barangayState.set('idle');
      return;
    }
    this.barangayState.set('loading');
    const result = await this.api.placeBarangays(lgu);
    if (result.kind === 'ok') {
      this.barangays.set(result.value.map((b) => b.name));
      this.barangayState.set('ready');
    } else {
      this.barangayState.set(result.kind === 'unavailable' ? 'unavailable' : 'failed');
    }
  }

  protected async chooseRegion(code: string): Promise<void> {
    this.regionCode.set(code);
    this.provinceCode.set('');
    this.lgus.set([]);
    this.draft.psgcCode = '';
    await this.loadBarangays('');
    await this.loadProvinces(code);
  }

  protected async chooseProvince(code: string): Promise<void> {
    this.provinceCode.set(code);
    this.draft.psgcCode = '';
    await this.loadBarangays('');
    await this.loadLgus(code);
  }

  protected async chooseLgu(code: string): Promise<void> {
    this.draft.psgcCode = code;
    this.clearError('/psgcCode');
    await this.loadBarangays(code);
  }

  /** The LGU being changed from one already saved: records keep the addresses they were filed with. */
  protected lguChanging(): boolean {
    const before = this.saved()?.lgu?.psgcCode ?? '';
    return before !== '' && this.draft.psgcCode !== '' && this.draft.psgcCode !== before;
  }

  protected chosenLguName(): string {
    const code = this.draft.psgcCode;
    return this.lgus().find((l) => l.code === code)?.name
      ?? (this.saved()?.lgu?.psgcCode === code ? this.saved()?.lgu?.officialName ?? '' : '');
  }

  // ── Colours ──────────────────────────────────────────────────────────────

  /** Primary against white; null while the primary is not a colour yet. */
  protected primaryContrast(): number | null {
    const primary = this.draft.colours.primary;
    return isHexColour(primary) ? contrastRatio(primary, '#ffffff') : null;
  }

  protected setColour(key: 'primary' | 'deep' | 'accent', value: string): void {
    this.draft.colours[key] = value.trim().toLowerCase();
    this.clearError(`/colours/${key}`);
  }

  // ── Number formats ───────────────────────────────────────────────────────

  protected formatExample(kind: NumberFormatKind): string | null {
    const format = this.draft.numberFormats[kind];
    if (formatProblem(format, kind, this.draft.shortCode) !== null) return null;
    return expandFormat(format.trim(), { prefix: 'BP', shortCode: this.draft.shortCode.trim() });
  }

  // ── Errors ───────────────────────────────────────────────────────────────

  protected error(pointer: string): string | null {
    return this.errors()[pointer] ?? null;
  }

  protected clearError(pointer: string): void {
    if (!(pointer in this.errors())) return;
    const next = { ...this.errors() };
    delete next[pointer];
    this.errors.set(next);
  }

  /** Every check the server makes on the text fields, by pointer. */
  protected validate(): Record<string, string> {
    const d = this.draft;
    const out: Record<string, string> = {};
    if (d.psgcCode.trim() === '') out['/psgcCode'] = 'Choose the city or municipality this portal serves.';
    if (d.systemName.trim() === '') out['/systemName'] = 'Enter the system name.';
    if (!/^[A-Z]{2,6}$/.test(d.shortCode.trim())) out['/shortCode'] = 'Use 2 to 6 capital letters, e.g. SJB.';
    for (const key of ['primary', 'deep', 'accent'] as const) {
      if (!isHexColour(d.colours[key])) out[`/colours/${key}`] = 'Enter a colour as #rrggbb.';
    }
    const contrast = this.primaryContrast();
    if (contrast !== null && contrast < MIN_PRIMARY_CONTRAST) {
      out['/colours/primary'] = `White text on this colour is ${contrast.toFixed(2)}:1; buttons and links need at least ${MIN_PRIMARY_CONTRAST}:1. Choose a darker colour.`;
    }
    if (d.contact.zipCode.trim() !== '' && !/^\d{4}$/.test(d.contact.zipCode.trim())) {
      out['/contact/zipCode'] = 'A ZIP code is 4 digits.';
    }
    if (d.contact.email.trim() !== '' && !EMAIL.test(d.contact.email.trim())) out['/contact/email'] = 'Enter a valid e-mail address.';
    if (d.contact.website.trim() !== '' && !/^https?:\/\/\S+\.\S+$/i.test(d.contact.website.trim())) {
      out['/contact/website'] = 'Enter the full address, starting with https://.';
    }
    for (const key of OFFICE_KEYS) {
      if (d.offices[key].name.trim() === '') out[`/offices/${key}/name`] = 'Enter the office name.';
      const email = d.offices[key].email.trim();
      if (email !== '' && !EMAIL.test(email)) out[`/offices/${key}/email`] = 'Enter a valid e-mail address.';
      if (d.signatories[key].title.trim() === '') out[`/signatories/${key}/title`] = 'Enter the title printed under the name.';
    }
    for (const kind of this.formatKinds) {
      const problem = formatProblem(d.numberFormats[kind], kind, d.shortCode.trim());
      if (problem !== null) out[`/numberFormats/${kind}`] = problem;
    }
    return out;
  }

  /** Server pointers, sorted onto this page's fields; the rest are listed above the Save button. */
  private showServerErrors(fieldErrors: readonly { pointer: string; message: string }[], message: string): void {
    const known = knownPointers();
    const errors: Record<string, string> = {};
    const other: string[] = [];
    for (const { pointer, message: text } of fieldErrors) {
      const field = fieldFor(pointer, known);
      if (field === null) other.push(text);
      else if (errors[field] === undefined) errors[field] = text;
    }
    if (fieldErrors.length === 0) other.push(message);
    this.errors.set(errors);
    this.otherErrors.set(other);
  }

  // ── Save ─────────────────────────────────────────────────────────────────

  protected dirty(): boolean {
    const saved = this.saved();
    return saved !== null && JSON.stringify(trimmed(this.draft)) !== JSON.stringify(trimmed(toDraft(toSettingsInput(saved))));
  }

  protected async save(): Promise<void> {
    if (this.saving()) return;
    const problems = this.validate();
    this.errors.set(problems);
    this.otherErrors.set([]);
    if (Object.keys(problems).length > 0) {
      this.toast.error('Some settings need attention; they are marked below.');
      return;
    }
    this.saving.set(true);
    try {
      const result = await this.api.save(trimmed(this.draft));
      switch (result.kind) {
        case 'done':
          this.adopt(result.settings);
          await this.lgu.install(result.settings);
          this.toast.success('Settings saved. Every open portal picks them up within a minute.');
          break;
        case 'invalid':
          this.showServerErrors(result.fieldErrors, result.message);
          this.toast.error('The server refused some settings; they are marked below.');
          break;
        case 'unavailable':
          this.toast.error('This server cannot save LGU settings yet.');
          break;
        default:
          this.toast.error(result.message);
      }
    } finally {
      this.saving.set(false);
    }
  }

  // ── Files ────────────────────────────────────────────────────────────────

  protected formLabel(key: string): string {
    return key === CHECKLIST_KEY ? 'Documentary requirements checklist' : key;
  }

  protected formUploaded(key: string): boolean {
    return !!this.saved()?.forms[key];
  }

  /** The uploaded form on the API, to open in a new tab (navigation, which the CSP does not limit). */
  protected formLink(key: string): string | null {
    const url = this.saved()?.forms[key]?.url;
    if (!url) return null;
    return /^https?:\/\//i.test(url) ? url : `${this.baseUrl}${url}`;
  }

  protected hasFile(kind: LguFileKind): boolean {
    return !!this.saved()?.[kind];
  }

  /** The chosen file from a file input, which is cleared so choosing the same file again still fires. */
  private takeFile(event: Event): File | null {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0] ?? null;
    if (input) input.value = '';
    return file;
  }

  protected async uploadImage(kind: LguFileKind, event: Event): Promise<void> {
    const file = this.takeFile(event);
    if (file === null) return;
    const problem = imageProblem(file, kind === 'seal' ? SEAL_MAX_BYTES : PHOTO_MAX_BYTES);
    if (problem !== null) {
      this.toast.error(problem);
      return;
    }
    await this.sendFile(kind, kind === 'seal' ? 'Seal saved.' : 'Photo saved.', async () =>
      this.api.putFile(kind, { fileName: file.name, contentBase64: await fileToBase64(file) }));
  }

  protected async uploadForm(key: string, event: Event): Promise<void> {
    const file = this.takeFile(event);
    if (file === null) return;
    const problem = pdfProblem(file);
    if (problem !== null) {
      this.toast.error(problem);
      return;
    }
    await this.sendFile(`form:${key}`, `${this.formLabel(key)} form saved.`, async () =>
      this.api.putForm(key, { fileName: file.name, contentBase64: await fileToBase64(file) }));
  }

  protected requestRemove(target: RemoveTarget): void {
    this.removeTarget.set(target);
  }

  protected removeMessage(target: RemoveTarget): string {
    switch (target.kind) {
      case 'seal': return 'Sign-in, documents and the browser tab show a plain emblem until another seal is uploaded.';
      case 'photo': return 'The sign-in panel and record banners show plain colour until another photo is uploaded.';
      default: return `Applicants and officers are told no form is uploaded for ${target.label} until another is.`;
    }
  }

  protected async confirmRemove(): Promise<void> {
    const target = this.removeTarget();
    if (target === null) return;
    this.removeTarget.set(null);
    if (target.kind === 'form') {
      await this.sendFile(`form:${target.key}`, `${target.label} form removed.`, () => this.api.deleteForm(target.key));
    } else {
      await this.sendFile(target.kind, `${target.label} removed.`, () => this.api.deleteFile(target.kind as LguFileKind));
    }
  }

  private async sendFile(busy: string, done: string, send: () => Promise<{ kind: string; message?: string }>): Promise<void> {
    this.busyFile.set(busy);
    try {
      const result = await send();
      if (result.kind === 'done') {
        this.toast.success(done);
        await this.afterFileChange();
      } else if (result.kind === 'unavailable') {
        this.toast.error('This server cannot store LGU files yet.');
      } else {
        this.toast.error(result.message ?? 'The file could not be saved.');
      }
    } catch {
      this.toast.error('The file could not be read.');
    } finally {
      this.busyFile.set(null);
    }
  }

  /** A file changed: the saved document's file entries, and every screen's seal, photo and forms. */
  private async afterFileChange(): Promise<void> {
    const [result] = await Promise.all([this.api.staffSettings(), this.lgu.refresh()]);
    if (result.kind === 'ok') {
      const current = this.saved();
      this.saved.set(current === null ? result.value : { ...current, seal: result.value.seal, photo: result.value.photo, forms: result.value.forms });
    }
  }
}

function emptyDraft(): Draft {
  return toDraft({
    psgcCode: '', systemName: '', tagline: '', shortCode: '',
    colours: { primary: '', deep: '', accent: '' },
    contact: { address: '', phone: '', email: '', website: '', zipCode: '', landlineExample: '' },
    offices: Object.fromEntries(OFFICE_KEYS.map((k) => [k, { name: '', shortName: '', email: '', phone: '', hours: '', address: '' }])) as LguSettingsInput['offices'],
    signatories: Object.fromEntries(OFFICE_KEYS.map((k) => [k, { name: '', title: '' }])) as LguSettingsInput['signatories'],
    numberFormats: { permit: '', application: '', orderOfPayment: '' },
  });
}

function toDraft(input: LguSettingsInput): Draft {
  return JSON.parse(JSON.stringify(input)) as Draft;
}

/** The draft with every text trimmed, as it is sent. */
function trimmed(draft: Draft): Draft {
  return JSON.parse(JSON.stringify(draft, (_key, value: unknown) => (typeof value === 'string' ? value.trim() : value))) as Draft;
}

/** Every pointer a field on this page answers to. */
export function knownPointers(): ReadonlySet<string> {
  const pointers = ['/psgcCode', '/systemName', '/tagline', '/shortCode'];
  for (const key of ['primary', 'deep', 'accent']) pointers.push(`/colours/${key}`);
  for (const key of ['address', 'phone', 'email', 'website', 'zipCode', 'landlineExample']) pointers.push(`/contact/${key}`);
  for (const office of OFFICE_KEYS) {
    for (const key of ['name', 'shortName', 'email', 'phone', 'hours', 'address']) pointers.push(`/offices/${office}/${key}`);
    for (const key of ['name', 'title']) pointers.push(`/signatories/${office}/${key}`);
  }
  for (const key of ['permit', 'application', 'orderOfPayment']) pointers.push(`/numberFormats/${key}`);
  return new Set(pointers);
}

/**
 * The field a server pointer names: itself when a field has it (`/offices/obo/email`),
 * else its nearest parent that is one; `#/x` and `/body/x` forms are read too.
 * Null when it names nothing on this page.
 */
export function fieldFor(pointer: string, known: ReadonlySet<string> = knownPointers()): string | null {
  let path = pointer.trim().replace(/^#/, '').replace(/^\/?body(?=\/)/, '');
  if (!path.startsWith('/')) path = `/${path.replace(/\./g, '/')}`;
  while (path !== '' && path !== '/') {
    if (known.has(path)) return path;
    path = path.slice(0, path.lastIndexOf('/'));
  }
  return null;
}

export function imageProblem(file: File, maxBytes: number): string | null {
  if (!['image/png', 'image/jpeg'].includes(file.type)) return `${file.name} is not a PNG or JPEG image.`;
  if (file.size > maxBytes) return `${file.name} is larger than ${maxBytes / MB} MB.`;
  return null;
}

export function pdfProblem(file: File): string | null {
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return `${file.name} is not a PDF.`;
  if (file.size > FORM_MAX_BYTES) return `${file.name} is larger than ${FORM_MAX_BYTES / MB} MB.`;
  return null;
}
