/**
 * The LGU this deployment serves, as `GET /lgu` describes it
 * (ebpco-api docs/LGU-SETTINGS.md). Everything that differs between LGUs —
 * name, province, barangays, seal, photo, colours, offices, signatories,
 * number formats and blank forms — is read from here, never written in code.
 *
 * What is national stays in code: permit types and prefixes, BFP and DILG
 * wording, the time zone, mobile-number and postal-code rules.
 */

/** The six offices the workflow depends on; fixed keys, LGU-specific names. */
export const OFFICE_KEYS = ['obo', 'zoning', 'fire', 'health', 'treasury', 'mayor'] as const;
export type OfficeKey = (typeof OFFICE_KEYS)[number];

export interface LguPlace {
  readonly code: string;
  readonly name: string;
}

export interface LguRegion extends LguPlace {
  /** "Region V", "NCR" … */
  readonly short?: string;
}

export interface LguIdentity {
  readonly psgcCode: string;
  /** "San Jose", or "City of Naga" — the PSGC name already says "City of …" for cities. */
  readonly name: string;
  readonly kind: 'city' | 'municipality';
  /** "Municipality of San Jose", "City of Naga". */
  readonly officialName: string;
  /** For a Metro Manila LGU, its district. */
  readonly province: LguPlace | null;
  readonly region: LguRegion;
}

export interface LguColours {
  readonly primary: string;
  readonly deep: string;
  readonly accent: string;
}

export interface LguFileRef {
  /** Path on the API, e.g. `/lgu/seal?v=3f2a…`; changes whenever the file does. */
  readonly url: string;
}

export interface LguContact {
  readonly address: string;
  readonly phone: string;
  readonly email: string;
  readonly website: string;
  readonly zipCode: string;
  readonly landlineExample: string;
}

export interface LguOffice {
  readonly name: string;
  readonly shortName: string;
  readonly email: string;
  readonly phone: string;
  readonly hours: string;
  readonly address: string;
}

export interface LguSignatory {
  readonly name: string;
  readonly title: string;
}

export interface LguNumberFormats {
  readonly permit: string;
  readonly application: string;
  readonly orderOfPayment: string;
}

/** `GET /lgu` — the public settings. */
export interface LguSettingsResponse {
  readonly configured: boolean;
  readonly systemName: string;
  readonly tagline: string;
  readonly shortCode: string;
  readonly lgu: LguIdentity | null;
  readonly colours: LguColours;
  readonly seal: LguFileRef | null;
  readonly photo: LguFileRef | null;
  readonly contact: LguContact;
  readonly offices: Readonly<Record<OfficeKey, LguOffice>>;
  readonly signatories: Readonly<Record<OfficeKey, LguSignatory>>;
  readonly numberFormats: LguNumberFormats;
  readonly forms: Readonly<Record<string, LguFileRef | null>>;
}

/** `GET /staff/settings/lgu` — the same, plus who changed it last. */
export interface StaffLguSettings extends LguSettingsResponse {
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
}

/** `PUT /staff/settings/lgu` — every editable field at once. */
export interface LguSettingsInput {
  readonly psgcCode: string;
  readonly systemName: string;
  readonly tagline: string;
  readonly shortCode: string;
  readonly colours: LguColours;
  readonly contact: LguContact;
  readonly offices: Readonly<Record<OfficeKey, LguOffice>>;
  readonly signatories: Readonly<Record<OfficeKey, LguSignatory>>;
  readonly numberFormats: LguNumberFormats;
}

export interface LguBarangay {
  readonly code: string;
  readonly name: string;
}

/** The default palette: today's red, so an unconfigured portal looks as it always has. */
export const DEFAULT_COLOURS: LguColours = { primary: '#1f4e8c', deep: '#0f2747', accent: '#ffe096' };

export const DEFAULT_NUMBER_FORMATS: LguNumberFormats = {
  permit: '{PREFIX}-{YYYY}-{SEQ:6}',
  application: 'E-BPCO-{YYYY}-{SEQ:6}',
  orderOfPayment: 'OP-{YYYY}-{SEQ:6}',
};

/** Neutral office names: what any Philippine LGU calls them, before its own are entered. */
export const DEFAULT_OFFICES: Readonly<Record<OfficeKey, LguOffice>> = {
  obo: office('Office of the Building Official', 'OBO'),
  zoning: office('Planning and Development Office (Zoning Administrator)', 'Zoning'),
  fire: office('Bureau of Fire Protection', 'BFP'),
  health: office('Health Office (Sanitary Permit Unit)', 'Health Office'),
  treasury: office("Treasurer's Office", "Treasurer's Office"),
  mayor: office('Office of the Mayor (Releasing Unit)', 'Mayor’s Office'),
};

export const DEFAULT_SIGNATORIES: Readonly<Record<OfficeKey, LguSignatory>> = {
  obo: { name: '', title: 'Building Official' },
  zoning: { name: '', title: 'Zoning Administrator' },
  fire: { name: '', title: 'Fire Marshal' },
  health: { name: '', title: 'Health Officer' },
  treasury: { name: '', title: 'Treasurer' },
  mayor: { name: '', title: 'Mayor' },
};

export const DEFAULT_CONTACT: LguContact = {
  address: '', phone: '', email: '', website: '', zipCode: '', landlineExample: '(02) 123 4567',
};

/** What the portal shows when the API has no settings, or cannot be reached: no LGU, the product name, the default blue. */
export const DEFAULT_LGU_SETTINGS: LguSettingsResponse = {
  configured: false,
  systemName: 'eBPCO',
  tagline: 'Electronic Building Permit and Certificate of Occupancy',
  shortCode: '',
  lgu: null,
  colours: DEFAULT_COLOURS,
  seal: null,
  photo: null,
  contact: DEFAULT_CONTACT,
  offices: DEFAULT_OFFICES,
  signatories: DEFAULT_SIGNATORIES,
  numberFormats: DEFAULT_NUMBER_FORMATS,
  forms: {},
};

function office(name: string, shortName: string): LguOffice {
  return { name, shortName, email: '', phone: '', hours: '', address: '' };
}

const HEX = /^#[0-9a-f]{6}$/i;

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/** A non-blank string, else the fallback: an office saved with no name still prints a name. */
function filled(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value : fallback;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function fileRef(value: unknown): LguFileRef | null {
  const url = record(value)['url'];
  return typeof url === 'string' && url !== '' ? { url } : null;
}

function place(value: unknown): LguPlace | null {
  const raw = record(value);
  return typeof raw['name'] === 'string' && raw['name'] !== ''
    ? { code: text(raw['code']), name: raw['name'] as string }
    : null;
}

/**
 * Reads a `GET /lgu` body without trusting it: every group the server left
 * out, or sent half-filled (`"zoning": {}`), falls back to the defaults, so a
 * screen never renders `undefined`.
 */
export function normalizeLguSettings(body: unknown): LguSettingsResponse {
  const raw = record(body);
  const d = DEFAULT_LGU_SETTINGS;
  const lguRaw = record(raw['lgu']);
  let lgu: LguIdentity | null = null;
  if (typeof lguRaw['name'] === 'string' && lguRaw['name'] !== '') {
    const kind = lguRaw['kind'] === 'city' ? 'city' : 'municipality';
    const name = lguRaw['name'] as string;
    const region = record(lguRaw['region']);
    lgu = {
      psgcCode: text(lguRaw['psgcCode']),
      name,
      kind,
      officialName: filled(lguRaw['officialName'], kind === 'city' && /^city of /i.test(name) ? name : `${kind === 'city' ? 'City' : 'Municipality'} of ${name}`),
      province: place(lguRaw['province']),
      region: {
        code: text(region['code']),
        name: text(region['name']),
        ...(typeof region['short'] === 'string' ? { short: region['short'] as string } : {}),
      },
    };
  }
  const colours = record(raw['colours']);
  const colour = (key: keyof LguColours): string =>
    typeof colours[key] === 'string' && HEX.test(colours[key] as string) ? (colours[key] as string).toLowerCase() : d.colours[key];
  const contact = record(raw['contact']);
  const offices = record(raw['offices']);
  const signatories = record(raw['signatories']);
  const formats = record(raw['numberFormats']);
  const forms: Record<string, LguFileRef | null> = {};
  for (const [key, value] of Object.entries(record(raw['forms']))) {
    const ref = fileRef(value);
    if (ref !== null) forms[key] = ref;
  }
  const officeOf = (key: OfficeKey): LguOffice => {
    const o = record(offices[key]);
    const base = d.offices[key];
    return {
      name: filled(o['name'], base.name),
      shortName: filled(o['shortName'], base.shortName),
      email: text(o['email']),
      phone: text(o['phone']),
      hours: text(o['hours']),
      address: text(o['address']),
    };
  };
  const signatoryOf = (key: OfficeKey): LguSignatory => {
    const s = record(signatories[key]);
    return { name: text(s['name']), title: filled(s['title'], d.signatories[key].title) };
  };
  return {
    configured: raw['configured'] === true && lgu !== null,
    systemName: filled(raw['systemName'], d.systemName),
    tagline: text(raw['tagline'], d.tagline),
    shortCode: text(raw['shortCode']),
    lgu,
    colours: { primary: colour('primary'), deep: colour('deep'), accent: colour('accent') },
    seal: fileRef(raw['seal']),
    photo: fileRef(raw['photo']),
    contact: {
      address: text(contact['address']),
      phone: text(contact['phone']),
      email: text(contact['email']),
      website: text(contact['website']),
      zipCode: text(contact['zipCode']),
      landlineExample: filled(contact['landlineExample'], d.contact.landlineExample),
    },
    offices: Object.fromEntries(OFFICE_KEYS.map((key) => [key, officeOf(key)])) as Record<OfficeKey, LguOffice>,
    signatories: Object.fromEntries(OFFICE_KEYS.map((key) => [key, signatoryOf(key)])) as Record<OfficeKey, LguSignatory>,
    numberFormats: {
      permit: filled(formats['permit'], d.numberFormats.permit),
      application: filled(formats['application'], d.numberFormats.application),
      orderOfPayment: filled(formats['orderOfPayment'], d.numberFormats.orderOfPayment),
    },
    forms,
  };
}

/** The editable part of a settings document, as `PUT /staff/settings/lgu` takes it. */
export function toSettingsInput(settings: LguSettingsResponse): LguSettingsInput {
  return {
    psgcCode: settings.lgu?.psgcCode ?? '',
    systemName: settings.systemName,
    tagline: settings.tagline,
    shortCode: settings.shortCode,
    colours: settings.colours,
    contact: settings.contact,
    offices: settings.offices,
    signatories: settings.signatories,
    numberFormats: settings.numberFormats,
  };
}

/** Whether the LGU is in Metro Manila, which has districts in place of a province (PSGC region 13). */
export function isMetroManila(lgu: LguIdentity | null): boolean {
  if (lgu === null) return false;
  return /^13/.test(lgu.region.code) || /^ncr$/i.test(lgu.region.short ?? '') || /national capital/i.test(lgu.region.name);
}

/** The province as it is printed: null for Metro Manila (a district is not a province) and for an LGU with none. */
export function printedProvince(lgu: LguIdentity | null): string | null {
  if (lgu === null || lgu.province === null || isMetroManila(lgu)) return null;
  return lgu.province.name;
}

/** WCAG relative luminance of `#rrggbb`. */
export function luminance(hex: string): number {
  const channel = (i: number): number => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast ratio between two `#rrggbb` colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export function isHexColour(value: string): boolean {
  return HEX.test(value);
}
