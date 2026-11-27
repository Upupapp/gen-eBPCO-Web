import { PermitType } from './permit.model';

// The blank application forms are the LGU's own and are uploaded on the
// Settings page (docs/LGU-SETTINGS.md, "Forms"): one PDF per permit type,
// keyed by the permit type's name, plus `checklist` for the documentary-
// requirements checklist. Nothing is bundled with the portal; a permit type
// whose LGU uploaded no form shows "No form uploaded for this LGU".
// `LguSettings.formUrl(key)` / `formBlobUrl(key)` turn a key into a file.

/** The settings form key of a permit type's blank application form. */
export function permitFormKey(permitType: PermitType): string {
  return permitType;
}

/** The settings form key of the documentary-requirements checklist. */
export const PERMIT_CHECKLIST_KEY = 'checklist';

// The checklist is one combined reference sheet for the Building Permit
// family and Certificate of Occupancy, offered alongside (not instead of)
// each type's own form.
const PERMIT_CHECKLIST_TYPES: ReadonlySet<PermitType> = new Set<PermitType>([
  'Building Permit',
  'Certificate of Occupancy',
]);

/** Whether the documentary-requirements checklist is offered with this permit type. */
export function checklistAppliesTo(permitType: PermitType): boolean {
  return PERMIT_CHECKLIST_TYPES.has(permitType);
}
