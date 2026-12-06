import { EvaluationStage } from './status.model';
import { OfficeKey } from '../lgu/lgu-settings.model';
import { lguSettingsNow } from '../lgu/lgu-state';
import { formatLandline } from '../format/phone';

// The office directory every surface that shows "which department owns this"
// (Application Details, Document Checklist, Evaluation view, Workflow view,
// Forms library) reads from, so an office name never drifts between screens.
//
// What each office DOES is national (the National Building Code, RA 9514)
// and stays here. What it is CALLED, and how to reach it, is the LGU's own
// and comes from the LGU settings (docs/LGU-SETTINGS.md, "Offices"); before
// an LGU is set up, neutral names stand in.

/**
 * The issuing offices by name, one source for every screen and document
 * (design review, 4 Nov 2026: one office printed under five or six names).
 * `short` only in chips and tight table cells.
 */
export function issuingOffices(): {
  readonly buildingOfficial: { readonly full: string; readonly short: string };
  readonly zoning: { readonly full: string; readonly short: string };
  readonly treasurer: { readonly full: string; readonly short: string };
} {
  const offices = lguSettingsNow().offices;
  return {
    buildingOfficial: { full: offices.obo.name, short: offices.obo.shortName },
    zoning: { full: offices.zoning.name, short: offices.zoning.shortName },
    treasurer: { full: offices.treasury.name, short: offices.treasury.shortName },
  };
}

export interface Department {
  id: string;
  name: string;
  shortName: string;
  responsibility: string;
  formsHandled: string[];
  documentsReviewed: string[];
  evaluationStages: EvaluationStage[];
  contactEmail: string;
  contactPhone: string;
  officeHours: string;
  verified: false;
}

/** The national part of each office; `office` is its key in the LGU settings (the BFP station is `fire`). */
const NATIONAL: readonly (Omit<Department, 'name' | 'shortName' | 'contactEmail' | 'contactPhone' | 'officeHours'> & { readonly office: OfficeKey })[] = [
  {
    id: 'obo',
    office: 'obo',
    responsibility:
      "Evaluates and issues the Building Permit and every ancillary/certificate permit under the National Building Code (PD 1096) — this office is responsible for fourteen of this system's seventeen permit types (all except Zoning/Locational Clearance and the BFP-issued FSEC/FSIC).",
    formsHandled: [
      'Building Permit',
      'Demolition Permit',
      'Architectural Permit',
      'Civil / Structural Permit',
      'Electrical Permit',
      'Mechanical Permit',
      'Sanitary Permit',
      'Plumbing Permit',
      'Electronics Permit',
      'Interior Design Permit',
      'Fencing Permit',
      'Sign Permit',
      'Excavation Permit',
      'Certificate of Occupancy',
    ],
    documentsReviewed: [
      'Building Permit Application',
      'Architectural/Structural/Electrical/Mechanical/Sanitary Plans',
      'Bill of Materials',
      'Structural Design Analysis',
      "Professional's PRC ID and PTR",
    ],
    evaluationStages: ['Initial', 'OBO', 'Final Approval'],
    verified: false,
  },
  {
    id: 'zoning',
    office: 'zoning',
    responsibility:
      'Reviews land-use classification, zoning compliance, and locational clearance for every permit application.',
    formsHandled: ['Zoning / Locational Clearance'],
    documentsReviewed: [
      'Locational Clearance',
      'Land Use/Zoning Compliance Certificate',
      'Site Development Plan',
    ],
    evaluationStages: ['Zoning'],
    verified: false,
  },
  {
    id: 'bfp',
    office: 'fire',
    responsibility:
      'Conducts fire safety inspection and issues the Fire Safety Inspection Certificate (FSIC) required under RA 9514 (Fire Code of the Philippines).',
    formsHandled: ['FSEC for Building Permit (BFP)', 'FSIC for Occupancy Permit (BFP)'],
    documentsReviewed: [
      'Fire Safety Inspection Certificate',
      'Fire Safety Evaluation Report',
      'Fire Insurance (if applicable)',
    ],
    evaluationStages: ['Fire Safety'],
    verified: false,
  },
  {
    id: 'health',
    office: 'health',
    responsibility:
      'Reviews sanitation compliance and issues the Sanitary Permit referenced by the Sanitary / Plumbing Permit type and Certificate of Occupancy inspections.',
    formsHandled: ['Sanitary Permit'],
    documentsReviewed: ['Sanitary Permit', 'Health Certificate of Employees/Owner'],
    // Not part of the current automated evaluation sequence (see
    // requirements-catalog.ts's EVAL_SEQUENCE, which routes every stage
    // through OBO/Zoning/BFP) — kept as a directory entry only.
    evaluationStages: [],
    verified: false,
  },
  {
    id: 'treasury',
    office: 'treasury',
    responsibility:
      'Computes fees and taxes due, and receives payment for every permit/license application.',
    formsHandled: ['Order of Payment / Assessment Form', 'Official Receipt'],
    documentsReviewed: ['Order of Payment', 'Proof of Payment'],
    evaluationStages: [],
    verified: false,
  },
  {
    id: 'mayor',
    office: 'mayor',
    responsibility:
      'Approves and signs the final permit/license and releases the completed document to the applicant or authorized representative.',
    formsHandled: ['Mayor’s Permit', 'Release Form'],
    documentsReviewed: ['Approval Notice', 'Release Form'],
    evaluationStages: ['Final Approval'],
    verified: false,
  },
];

/** Every office, named as this LGU names it. Reactive inside `computed` and templates. */
export function departments(): Department[] {
  const offices = lguSettingsNow().offices;
  return NATIONAL.map(({ office, ...national }) => ({
    ...national,
    name: offices[office].name,
    shortName: offices[office].shortName,
    contactEmail: offices[office].email,
    // One landline shape, "(043) 123 4567" (ED-10), whatever was typed in Settings.
    contactPhone: formatLandline(offices[office].phone, ''),
    officeHours: offices[office].hours,
  }));
}

export function departmentById(id: string): Department | undefined {
  return departments().find((d) => d.id === id);
}

export function departmentName(id: string): string {
  return departmentById(id)?.name ?? id;
}

export function departmentsForStage(stage: EvaluationStage): Department[] {
  return departments().filter((d) => d.evaluationStages.includes(stage));
}
