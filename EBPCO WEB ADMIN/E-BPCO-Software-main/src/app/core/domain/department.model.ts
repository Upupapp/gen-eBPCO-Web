import { EvaluationStage } from './status.model';

// The consistent office directory every surface that shows "which
// department owns this" (Application Details, Document Checklist,
// Evaluation view, Workflow view, Forms library, Information Portal)
// reads from — so an office name/contact never drifts between screens.
//
// SAMPLE DATA NOTICE: office names follow the standard functional units
// every Philippine municipality organizes around (BPLO, Office of the
// Building Official, Municipal Planning & Development, local BFP
// station, Municipal Health Office, Municipal Treasurer, Office of the
// Mayor) per DILG's Local Government Code / BPLS structure — but the
// exact office names, contact numbers, and office hours below are
// UNVERIFIED placeholders and must be confirmed against the Municipality
// of Castilla's actual organizational chart before production use. Do
// not present this list as Castilla's official directory until verified.
/**
 * The issuing offices by name, one source for every screen and document
 * (design review, 4 Nov 2026: one office printed under five or six names).
 * `full` is the backend's own, word for word (ebpco-api issuing-office.ts:
 * BUILDING_OFFICIAL_OFFICE, ZONING_OFFICE), which the public website and the
 * Citizen Portal use too. `short` only in chips and tight table cells.
 */
export const OFFICES = {
  buildingOfficial: {
    full: 'Office of the Building Official (Municipal Engineering Office)',
    short: 'OBO',
  },
  zoning: {
    full: 'Municipal Planning and Development Office (Zoning Administrator)',
    short: 'MPDO',
  },
  treasurer: {
    full: "Municipal Treasurer's Office",
    short: "Treasurer's Office",
  },
} as const;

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

export const DEPARTMENTS: Department[] = [
  {
    id: 'obo',
    name: OFFICES.buildingOfficial.full,
    shortName: OFFICES.buildingOfficial.short,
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
    contactEmail: 'obo@castilla.gov.ph',
    contactPhone: '(056) 000-0002',
    officeHours: 'Monday–Friday, 8:00 AM–5:00 PM',
    verified: false,
  },
  {
    id: 'zoning',
    name: OFFICES.zoning.full,
    shortName: OFFICES.zoning.short,
    responsibility:
      'Reviews land-use classification, zoning compliance, and locational clearance for every permit application.',
    formsHandled: ['Zoning / Locational Clearance'],
    documentsReviewed: [
      'Locational Clearance',
      'Land Use/Zoning Compliance Certificate',
      'Site Development Plan',
    ],
    evaluationStages: ['Zoning'],
    contactEmail: 'mpdo@castilla.gov.ph',
    contactPhone: '(056) 000-0003',
    officeHours: 'Monday–Friday, 8:00 AM–5:00 PM',
    verified: false,
  },
  {
    id: 'bfp',
    name: 'Bureau of Fire Protection – Castilla Fire Station',
    shortName: 'BFP Castilla',
    responsibility:
      'Conducts fire safety inspection and issues the Fire Safety Inspection Certificate (FSIC) required under RA 9514 (Fire Code of the Philippines).',
    formsHandled: ['FSEC for Building Permit (BFP)', 'FSIC for Occupancy Permit (BFP)'],
    documentsReviewed: [
      'Fire Safety Inspection Certificate',
      'Fire Safety Evaluation Report',
      'Fire Insurance (if applicable)',
    ],
    evaluationStages: ['Fire Safety'],
    contactEmail: 'bfp.castilla@bfp.gov.ph',
    contactPhone: '(056) 000-0004',
    officeHours: 'Monday–Friday, 8:00 AM–5:00 PM (inspections by schedule)',
    verified: false,
  },
  {
    id: 'health',
    name: 'Municipal Health Office (Sanitary Permit Unit)',
    shortName: 'MHO',
    responsibility:
      'Reviews sanitation compliance and issues the Sanitary Permit referenced by the Sanitary / Plumbing Permit type and Certificate of Occupancy inspections.',
    formsHandled: ['Sanitary Permit'],
    documentsReviewed: ['Sanitary Permit', 'Health Certificate of Employees/Owner'],
    // Not part of the current automated evaluation sequence (see
    // requirements-catalog.ts's EVAL_SEQUENCE, which routes every stage
    // through OBO/Zoning/BFP) — kept as a directory entry only.
    evaluationStages: [],
    contactEmail: 'mho@castilla.gov.ph',
    contactPhone: '(056) 000-0005',
    officeHours: 'Monday–Friday, 8:00 AM–5:00 PM',
    verified: false,
  },
  {
    id: 'treasury',
    name: OFFICES.treasurer.full,
    shortName: 'MTO',
    responsibility:
      'Computes fees and taxes due, and receives payment for every permit/license application.',
    formsHandled: ['Order of Payment / Assessment Form', 'Official Receipt'],
    documentsReviewed: ['Order of Payment', 'Proof of Payment'],
    evaluationStages: [],
    contactEmail: 'treasury@castilla.gov.ph',
    contactPhone: '(056) 000-0006',
    officeHours: 'Monday–Friday, 8:00 AM–5:00 PM',
    verified: false,
  },
  {
    id: 'mayor',
    name: 'Office of the Municipal Mayor (Releasing Unit)',
    shortName: 'Mayor’s Office',
    responsibility:
      'Approves and signs the final permit/license and releases the completed document to the applicant or authorized representative.',
    formsHandled: ['Mayor’s Permit', 'Release Form'],
    documentsReviewed: ['Approval Notice', 'Release Form'],
    evaluationStages: ['Final Approval'],
    contactEmail: 'mayors.office@castilla.gov.ph',
    contactPhone: '(056) 000-0007',
    officeHours: 'Monday–Friday, 8:00 AM–5:00 PM',
    verified: false,
  },
];

const DEPARTMENT_BY_ID = new Map(DEPARTMENTS.map((d) => [d.id, d]));

export function departmentById(id: string): Department | undefined {
  return DEPARTMENT_BY_ID.get(id);
}

export function departmentName(id: string): string {
  return DEPARTMENT_BY_ID.get(id)?.name ?? id;
}

export function departmentsForStage(stage: EvaluationStage): Department[] {
  return DEPARTMENTS.filter((d) => d.evaluationStages.includes(stage));
}
