import { signal } from '@angular/core';

import { DEFAULT_LGU_SETTINGS, LguSettingsResponse, isMetroManila, printedProvince } from './lgu-settings.model';

/**
 * The settings as a module-level signal, so the plain functions of the
 * domain layer (office names, the address pattern, letterheads) read the LGU
 * without being injected. Only the `LguSettings` store writes it; reads are
 * reactive inside `computed` and templates like any signal.
 */
const settingsSignal = signal<LguSettingsResponse>(DEFAULT_LGU_SETTINGS);
/** The configured LGU's barangay names, sorted; empty until loaded. */
const barangaysSignal = signal<readonly string[]>([]);

export const lguSettingsNow = settingsSignal.asReadonly();
export const lguBarangaysNow = barangaysSignal.asReadonly();

/** Which LGU (PSGC code) the barangay list belongs to; null when none is loaded. */
let barangaysFor: string | null = null;

/** For the store (and the test helper) only. A changed LGU empties the barangays unless a list is given. */
export function writeLguState(settings: LguSettingsResponse, barangays?: readonly string[]): void {
  const code = settings.lgu?.psgcCode ?? null;
  settingsSignal.set(settings);
  if (barangays !== undefined) {
    barangaysSignal.set(barangays);
    barangaysFor = code;
  } else if (code !== barangaysFor) {
    barangaysSignal.set([]);
    barangaysFor = null;
  }
}

export function writeLguBarangays(psgcCode: string, barangays: readonly string[]): void {
  barangaysSignal.set(barangays);
  barangaysFor = psgcCode;
}

/** The PSGC code the loaded barangays belong to. */
export function lguBarangaysFor(): string | null {
  return barangaysFor;
}

/** "San Jose" / "City of Naga"; empty before an LGU is set. */
export function lguName(): string {
  return lguSettingsNow().lgu?.name ?? '';
}

/** The province name an address carries (for Metro Manila, the district); empty when none. */
export function lguProvinceName(): string {
  return lguSettingsNow().lgu?.province?.name ?? '';
}

/** "Municipality of San Jose"; empty before an LGU is set. */
export function lguOfficialName(): string {
  return lguSettingsNow().lgu?.officialName ?? '';
}

/** The province line of a letterhead, or null (Metro Manila, or none). */
export function lguPrintedProvince(): string | null {
  return printedProvince(lguSettingsNow().lgu);
}

export function lguIsMetroManila(): boolean {
  return isMetroManila(lguSettingsNow().lgu);
}

/**
 * What follows the barangay in a written address: "San Jose, Province",
 * "City of Manila" (Metro Manila prints no province); empty before an LGU is set.
 */
export function lguAddressTail(): string {
  return [lguName(), lguPrintedProvince() ?? ''].filter((part) => part !== '').join(', ');
}

/** The region as an address carries it: "Region V", else the region's name. */
export function lguRegionLabel(): string {
  const region = lguSettingsNow().lgu?.region;
  return region?.short || region?.name || '';
}

/** An official, or "the LGU" when none is set, for sentences like "a document issued by …". */
export function lguOfficialNameOr(fallback: string): string {
  return lguOfficialName() || fallback;
}

/**
 * The domain for example e-mail addresses: the LGU website's host without
 * `www.`, else `example.gov.ph`.
 */
export function lguEmailDomain(): string {
  const website = lguSettingsNow().contact.website.trim();
  if (website !== '') {
    try {
      const host = new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`).hostname;
      if (host.includes('.')) return host.replace(/^www\./i, '');
    } catch {
      // Not a URL; fall through to the neutral example.
    }
  }
  return 'example.gov.ph';
}
