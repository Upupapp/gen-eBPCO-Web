import { ApplicationAction, PermitType, ALL_PERMIT_TYPES } from './permit.model';
import { EvaluationStage } from './status.model';
import { lguOfficialNameOr, lguSettingsNow } from '../lgu/lgu-state';
import { manilaDay } from '../format/date';

// Per-application-type requirement definitions — the single source every
// surface (the intake form's dynamic checklist, the Documents tab, the
// Evaluation view, the Workflow view, the Forms library) reads instead of
// each one inventing its own document list. Exactly one entry per value
// in `ALL_PERMIT_TYPES` (permit.model.ts) — no extra entries, no
// alternate names for the same type.
//
// SOURCE / VERIFICATION NOTICE: every entry's `sources` array records
// exactly where its content came from — see the `SRC_*` constants below
// for the real citations (title, URL, jurisdiction, effective date,
// verification status) gathered via live research on 2026-08-20. Two
// kinds of source appear:
//   - NATIONAL_LAW_VERIFIED: a national statute/IRR fetched and quoted
//     directly (PD 1096, RA 9514) — applies to every Philippine LGU as a
//     legal baseline.
//   - SAMPLE_REFERENCE_ONLY: another LGU's own published document (Office
//     of the City Building Official, Puerto Princesa) used ONLY as a
//     structural example of how a Unified Application/checklist is laid
//     out — never presented as the LGU's own requirement.
//   - PENDING_LGU_VERIFICATION: the LGU's own Citizen's Charter/OBO
//     checklist; every entry below carries this source so the gap is
//     explicit rather than silently assumed away.
//   - LGU_OFFICIAL_FORM_VERIFIED: an LGU's (or its local BFP station's)
//     actual application form was obtained and reviewed in full. The LGU's
//     own blank forms are now uploaded on the Settings page (LGU settings,
//     "Forms"), so these sources carry no bundled URL.
// The LGU named in these sources is the configured one (LGU settings);
// `verified` stays `false` on every entry until the LGU's own office
// confirms it, OR the entry is built directly from an official form
// obtained and reviewed in full (see LGU_OFFICIAL_FORM_VERIFIED above) —
// do not flip it without one of those two conditions.
export interface RequirementDocument {
  id: string;
  label: string;
  required: boolean;
  reviewingDepartmentId: string;
  description?: string;
  /** The evaluation stage that checks it, as the server stores it (ebpco-api migration 060). Absent on this file's static entries: see `stageOf`. */
  stage?: ChecklistStage;
  /**
   * Asked only of an application filed as this kind (ebpco-api migration 068:
   * the business signatory's authority, for a business). Absent: asked of
   * every application, as every static entry here is.
   */
  applicantKind?: ApplicantKind;
  /**
   * Paper copies the office wants (ebpco-api migration 071), 0-20. Hard copies
   * are up to the LGU, which may do away with them, so 0 (online only) is the
   * default; the BFP requires one. Absent from an older server: read it
   * through `hardCopiesOf`, which answers as 071 would.
   */
  hardCopies?: number;
  /** Where or why the copies go (the BFP's: where to submit it), at most 200 characters; null or absent when none. */
  hardCopyNote?: string | null;
}

/** The BFP's note, which migration 071 set on every document checked at the Fire Safety stage, naming the LGU's own fire station (LGU settings, office `fire`). */
export function bfpHardCopyNote(): string {
  return `The BFP requires a hard copy. Submit it at the ${lguSettingsNow().offices.fire.name}.`;
}

/** The most hard copies a document may ask for, as the server checks it; and the note's length. */
export const MAX_HARD_COPIES = 20;
export const MAX_HARD_COPY_NOTE = 200;

/**
 * The hard copies a document asks for: its own when it has them, otherwise
 * what migration 071 set (and the server reads a pre-071 snapshot as): one
 * copy with the BFP's note for a document checked at Fire Safety, none for
 * the rest.
 */
export function hardCopiesOf(document: {
  hardCopies?: number | null; hardCopyNote?: string | null; stage?: string | null;
}): { hardCopies: number; hardCopyNote: string | null } {
  if (typeof document.hardCopies === 'number') {
    return { hardCopies: document.hardCopies, hardCopyNote: document.hardCopyNote ?? null };
  }
  return document.stage === 'Fire Safety'
    ? { hardCopies: 1, hardCopyNote: bfpHardCopyNote() }
    : { hardCopies: 0, hardCopyNote: null };
}

/** The line under a document saying whether paper copies are needed (the Citizen Portal's words). */
export function hardCopiesText(hardCopies: number): string {
  return hardCopies > 0 ? `Hard copies: ${hardCopies}` : 'Online only, no hard copy';
}

/** A document's hard-copies line and the office's note under it; `count` 0 is online only, which screens no longer print on every row. */
export function hardCopiesLine(document: RequirementDocument): { count: number; text: string; note: string | null } {
  const { hardCopies, hardCopyNote } = hardCopiesOf({ ...document, stage: stageOf(document) });
  return { count: hardCopies, text: hardCopiesText(hardCopies), note: hardCopyNote };
}

/**
 * Who an application is filed as (migration 067's "Applying as"), and so who
 * may apply for a permit type (migration 068). By law (PD 1096) every permit
 * type is open to both; the LGU may restrict one by ordinance.
 */
export type ApplicantKind = 'residential' | 'business';
export const BOTH_APPLICANT_KINDS: readonly ApplicantKind[] = ['residential', 'business'];

export function isApplicantKind(value: unknown): value is ApplicantKind {
  return value === 'residential' || value === 'business';
}

/** Who may apply, as the server sent it — both when it sent nothing usable (an older server). Always in `BOTH_APPLICANT_KINDS` order. */
export function applicantKindsOf(value: unknown): readonly ApplicantKind[] {
  const kinds = Array.isArray(value) ? BOTH_APPLICANT_KINDS.filter((kind) => value.includes(kind)) : [];
  return kinds.length > 0 ? kinds : BOTH_APPLICANT_KINDS;
}

/** The chip the contract words for who may apply: "Homes & businesses", "Business only", "Residential only". */
export function applicantKindsLabel(kinds: readonly ApplicantKind[]): string {
  if (kinds.length === 1) return kinds[0] === 'business' ? 'Business only' : 'Residential only';
  return 'Homes & businesses';
}

/** Whether a checklist row is asked of an application filed as `applyingAs` — a row for everyone always is; with no answer yet, only those are (the server's own rule without `applyingAs`). */
export function appliesToApplicant(document: RequirementDocument, applyingAs: ApplicantKind | '' | null): boolean {
  return document.applicantKind === undefined || document.applicantKind === applyingAs;
}

/**
 * The stages a document can be checked at. Final Approval checks no document of
 * its own. A stage runs for an application only when a REQUIRED document on
 * its checklist names it, so the checklist decides, per permit type, whether
 * the application waits on Zoning, Fire Safety or OBO at all.
 */
export type ChecklistStage = 'Initial' | 'Zoning' | 'Fire Safety' | 'OBO';
export const CHECKLIST_STAGES: readonly ChecklistStage[] = ['Initial', 'Zoning', 'Fire Safety', 'OBO'];

export function isChecklistStage(value: unknown): value is ChecklistStage {
  return typeof value === 'string' && (CHECKLIST_STAGES as readonly string[]).includes(value);
}

/** Who checks at each stage, in the words the checklist editor shows. */
export const CHECKLIST_STAGE_LABELS: Readonly<Record<ChecklistStage, string>> = {
  Initial: 'Initial (completeness at intake)',
  Zoning: 'Zoning (MPDO)',
  'Fire Safety': 'Fire Safety (BFP clearance)',
  OBO: 'OBO (Building Official)',
};

// Identity, ownership, the barangay's clearance and the application form itself:
// checked for completeness at intake. The server's own seed (migration 060)
// puts these at Initial, and so must the fallback: missing the Building
// Permit's -oct-tct and -unified-form here sent them to OBO, and the Initial
// Evaluator was never offered Accept on them (QA TC-01, 2026-10-03).
const INITIAL_CODE_SUFFIXES = [
  '-land-title', '-owner-consent', '-brgy-clearance', '-id', '-oct-tct', '-unified-form', '-proof-address',
];
const INITIAL_CODES = ['prior-permit-proof', 'renovation-existing-permit'];

/**
 * The stage a document is checked at: the server's own answer when it gave
 * one, otherwise read from this file's static entry the same way migration 060
 * seeded the live checklists (MPDO documents at Zoning, the BFP's at Fire
 * Safety, identity and ownership at Initial, everything technical at OBO).
 */
export function stageOf(document: RequirementDocument): ChecklistStage {
  if (document.stage !== undefined) return document.stage;
  if (document.reviewingDepartmentId === 'zoning') return 'Zoning';
  if (document.reviewingDepartmentId === 'bfp') return 'Fire Safety';
  return INITIAL_CODES.includes(document.id) || INITIAL_CODE_SUFFIXES.some((suffix) => document.id.endsWith(suffix))
    ? 'Initial' : 'OBO';
}

/**
 * The stage an APPLICATION's document is checked at: the application's own
 * checklist, as the server snapshotted it at filing (`checklist` on
 * `GET /staff/applications/:id`), matched by code and then by label -- the
 * same answer the server enforces when the document is accepted. Falls back
 * to `stageOf` for an application whose snapshot has no stage (filed before
 * migration 060) or an older server that sends no checklist.
 */
export function stageForApplication(
  document: RequirementDocument,
  checklist: readonly { code: string; label: string; stage: string | null }[] | null | undefined,
): ChecklistStage {
  const entry = checklist?.find((e) => e.code === document.id) ?? checklist?.find((e) => e.label === document.label);
  return entry !== undefined && isChecklistStage(entry.stage) ? entry.stage : stageOf(document);
}

/** The office behind a stage, for the Department column the document tables show. */
export function departmentForStage(stage: ChecklistStage): string {
  return stage === 'Zoning' ? 'zoning' : stage === 'Fire Safety' ? 'bfp' : 'obo';
}

/**
 * The documents an APPLICATION is judged against: the checklist the server
 * snapshotted when it was filed (`checklist` on `GET /staff/applications/:id`),
 * which is exactly what the Citizen Portal and the app asked the applicant
 * for. This file's static entries are only the fallback for an application
 * with no snapshot (an older server or record): they went stale once offices
 * published their own checklists, and a Certificate of Occupancy here listed a
 * land title, owner's consent, barangay clearance and locational clearance the
 * citizen is never asked for, so the Documents tab called a complete
 * application "7 required documents still missing" (found 2026-11-04).
 */
export function documentsForApplication(
  permitType: PermitType | null,
  checklist: readonly {
    code: string; label: string; required: boolean; stage: string | null;
    hardCopies?: number; hardCopyNote?: string | null;
  }[] | null | undefined,
): RequirementDocument[] {
  if (!checklist || checklist.length === 0) return requirementsFor(permitType).documents;
  return checklist.map((entry) => {
    const document: RequirementDocument = {
      id: entry.code,
      label: entry.label,
      required: entry.required,
      reviewingDepartmentId: 'obo',
      ...(isChecklistStage(entry.stage) ? { stage: entry.stage } : {}),
      // Migration 071: what the citizen was asked to bring on paper; 071's defaults from an older server.
      ...hardCopiesOf(entry),
    };
    return { ...document, reviewingDepartmentId: departmentForStage(stageOf(document)) };
  });
}

/**
 * Whether a permit type keeps a separate checklist for each application
 * action (New / Renewal / Amendment): Building Permit, since migration 047.
 * The server answers for such a type only when asked for one action, so the
 * checklist editor has to say which.
 */
export function checklistVariesByAction(permitType: PermitType | null): boolean {
  return permitType !== null && requirementsFor(permitType).documentsByAction !== undefined;
}

export interface EvaluationSequenceStep {
  stage: EvaluationStage;
  departmentId: string;
}

export type SourceVerificationStatus =
  | 'NATIONAL_LAW_VERIFIED'
  | 'SAMPLE_REFERENCE_ONLY'
  | 'PENDING_LGU_VERIFICATION'
  | 'LGU_OFFICIAL_FORM_VERIFIED';

export interface RequirementSource {
  title: string;
  url: string;
  jurisdiction: string;
  effectiveDate: string;
  verificationStatus: SourceVerificationStatus;
}

export interface ApplicationTypeRequirements {
  permitType: PermitType;
  requiredForm: string;
  documents: RequirementDocument[];
  /**
   * Present only where the checklist genuinely differs by application
   * action — today just Building Permit, since backend migration 047
   * consolidated its three former permit-type entries ('– New
   * Construction' / '– Renovation / Alteration' / '– Addition / Extension')
   * into one. `documents` above still holds a real, non-empty answer (the
   * 'New' set) for any caller that reads only that field.
   */
  documentsByAction?: Partial<Record<ApplicationAction, RequirementDocument[]>>;
  responsibleDepartmentId: string;
  evaluationSequence: EvaluationSequenceStep[];
  paymentRequirements: string;
  inspectionRequirements: string;
  validityRules: string;
  /** Whole months of validity from issuance, or null when the permit type carries no fixed expiry (e.g. Certificate of Occupancy). Drives ApplicationStore.generatePermit's expiry date. */
  validityMonths: number | null;
  finalDocument: string;
  releaseRequirements: string;
  /** Short human-readable summary — kept for existing UI text; see `sources` for the actual citations. */
  sourceNote: string;
  /** Catalog-entry review date (when this record was last checked against its sources), not a source's own effective date. */
  effectiveDate: string;
  /** True only once the LGU has confirmed this entry — see the module notice above. */
  verified: boolean;
  /** Every source consulted for this entry, each independently dated and status-tagged. */
  sources: RequirementSource[];
}

const EFFECTIVE_DATE = '2026-08-20';

// ---- Real, independently fetched sources (2026-08-20) ----------------------

const SRC_PD1096: RequirementSource = {
  title:
    'Presidential Decree No. 1096 — National Building Code of the Philippines (official text, DPWH)',
  url: 'https://www.dpwh.gov.ph/DPWH/files/nbc/PD.pdf',
  jurisdiction: 'Republic of the Philippines — national law, binds every LGU',
  effectiveDate: '1977-02-19',
  verificationStatus: 'NATIONAL_LAW_VERIFIED',
};

const SRC_RA9514: RequirementSource = {
  title:
    'Republic Act No. 9514 — Fire Code of the Philippines of 2008, Sec. 5(g) & 7(a) (Fire Safety Inspection Certificate is a prerequisite to any occupancy/operating permit)',
  url: 'https://lawphil.net/statutes/repacts/ra2008/ra_9514_2008.html',
  jurisdiction: 'Republic of the Philippines — national law, binds every LGU',
  effectiveDate: '2008-12-19',
  verificationStatus: 'NATIONAL_LAW_VERIFIED',
};

const SRC_PPC_OCBO: RequirementSource = {
  title:
    'City of Puerto Princesa, Office of the City Building Official — "Documentary Requirements for Building Permit Applications" (structural reference only)',
  url: 'https://ocbo.puertoprincesa.ph/wp-content/uploads/2022/01/1.-Building-Permit-Checklist.pdf',
  get jurisdiction(): string {
    return `City of Puerto Princesa, Palawan — NOT ${lguOfficialNameOr('this LGU')}; used only as a structural example of how a Unified Application/Ancillary Permit checklist under PD 1096 is laid out`;
  },
  effectiveDate: '2022-01-01',
  verificationStatus: 'SAMPLE_REFERENCE_ONLY',
};

// The sources below name the configured LGU (LGU settings), read when shown:
// getters, so a settings change reaches them without rebuilding the catalog.
// Their `url` is the LGU's own website when one is set — the blank forms
// themselves are uploaded on the Settings page, not bundled here.

/** The LGU's own name for an office. */
function officeName(key: 'obo' | 'zoning' | 'fire'): string {
  return lguSettingsNow().offices[key].name;
}

const SRC_LGU_PENDING: RequirementSource = {
  get title(): string {
    return `${lguOfficialNameOr('The LGU')} — official Citizen's Charter / OBO documentary checklist`;
  },
  get url(): string {
    return lguSettingsNow().contact.website;
  },
  get jurisdiction(): string {
    return lguOfficialNameOr('The LGU');
  },
  get effectiveDate(): string {
    return `UNKNOWN — obtain directly from the ${officeName('obo')} before production use`;
  },
  verificationStatus: 'PENDING_LGU_VERIFICATION',
};

const SRC_BFP_ARTA_CHARTER: RequirementSource = {
  title: "Bureau of Fire Protection — CY 2021 Updates on BFP Citizen's Charter (ARTA)",
  url: 'https://bfp.gov.ph/wp-content/uploads/2021/12/1-CY-2021-Updates-on-BFP-Citizens-Charter-for-ARTA-Final.pdf',
  jurisdiction:
    "Bureau of Fire Protection — national agency; a general/national-level citizen's charter, NOT the local BFP station's own checklist",
  effectiveDate: '2021-12-01',
  verificationStatus: 'SAMPLE_REFERENCE_ONLY',
};

// A zoning office's "Application for Locational Clearance / Certificate of
// Zoning Compliance" form, from which this document list was transcribed.
const SRC_LGU_ZONING_FORM: RequirementSource = {
  get title(): string {
    return `${lguOfficialNameOr('The LGU')} — ${officeName('zoning')}, "Application for Locational Clearance / Certificate of Zoning Compliance"`;
  },
  get url(): string {
    return lguSettingsNow().contact.website;
  },
  get jurisdiction(): string {
    return `${lguOfficialNameOr('The LGU')} — ${officeName('zoning')}`;
  },
  effectiveDate: '2024-08-01',
  // Transcribed from one LGU's own zoning form. Zoning forms differ between
  // LGUs, so this is not verified for whichever LGU is configured until its
  // own form is checked against it — unlike the national BFP forms below.
  verificationStatus: 'PENDING_LGU_VERIFICATION',
};

// The BFP's national Fire Safety Evaluation Clearance application form
// (BFP-QSF-FSED-001 Rev.02), as filed at the LGU's fire station.
const SRC_LGU_BFP_FSEC_FORM: RequirementSource = {
  get title(): string {
    return `${officeName('fire')}, "Fire Safety Evaluation Clearance Application Form" (BFP-QSF-FSED-001 Rev.02)`;
  },
  url: 'https://bfp.gov.ph/',
  get jurisdiction(): string {
    return [officeName('fire'), lguOfficialNameOr('')].filter(Boolean).join(', ');
  },
  effectiveDate: '2020-08-24',
  verificationStatus: 'LGU_OFFICIAL_FORM_VERIFIED',
};

// The BFP's national Fire Safety Inspection Certificate application form
// (BFP-QSF-FSED-002 Rev.02), as filed at the LGU's fire station.
const SRC_LGU_BFP_FSIC_FORM: RequirementSource = {
  get title(): string {
    return `${officeName('fire')}, "Fire Safety Inspection Certificate Application Form" (BFP-QSF-FSED-002 Rev.02)`;
  },
  url: 'https://bfp.gov.ph/fsic/',
  get jurisdiction(): string {
    return [officeName('fire'), lguOfficialNameOr('')].filter(Boolean).join(', ');
  },
  effectiveDate: '2020-08-24',
  verificationStatus: 'LGU_OFFICIAL_FORM_VERIFIED',
};

// The Building Official's "Building Permit Documentary Requirements"
// checklist (the `checklist` form in LGU settings). Also the source of Box 6
// ("Assessed Fees") referenced in fee-rule.model.ts's SRC_LGU_UNIFIED_FORM —
// the two describe the same application package.
const SRC_LGU_OBO_CHECKLIST: RequirementSource = {
  get title(): string {
    return `${lguOfficialNameOr('The LGU')} — ${officeName('obo')}, "Building Permit Documentary Requirements" checklist`;
  },
  get url(): string {
    return lguSettingsNow().contact.website;
  },
  get jurisdiction(): string {
    return `${lguOfficialNameOr('The LGU')} — ${officeName('obo')}`;
  },
  effectiveDate: 'UNDATED on the form itself',
  // Transcribed from one LGU's own OBO checklist; another LGU's may ask for
  // more or less, so it stays pending until the configured LGU's is checked.
  verificationStatus: 'PENDING_LGU_VERIFICATION',
};

const PERMIT_SOURCES: RequirementSource[] = [
  SRC_PD1096,
  SRC_RA9514,
  SRC_PPC_OCBO,
  SRC_LGU_PENDING,
];

function doc(
  id: string,
  label: string,
  required: boolean,
  reviewingDepartmentId: string,
  description?: string,
): RequirementDocument {
  // Migration 071: the BFP's documents (checked at Fire Safety) one hard copy, every other none.
  const bfp = reviewingDepartmentId === 'bfp';
  const document: RequirementDocument = {
    id, label, required, reviewingDepartmentId, description, hardCopies: bfp ? 1 : 0, hardCopyNote: null,
  };
  // The note names the LGU's fire station, read when the document is.
  if (bfp) Object.defineProperty(document, 'hardCopyNote', { get: bfpHardCopyNote, enumerable: true });
  return document;
}

// The office behind each stage is the same for every permit type. WHICH
// stages an application goes through is not decided here: the server reads it
// off the application's own checklist (ebpco-api migration 060 — a stage runs
// only when a required document is checked there) and sends it as
// `evaluationStages`; see `applicableStages` in status.model.ts.
const EVAL_SEQUENCE: EvaluationSequenceStep[] = [
  { stage: 'Initial', departmentId: 'obo' },
  { stage: 'Zoning', departmentId: 'zoning' },
  { stage: 'Fire Safety', departmentId: 'bfp' },
  { stage: 'OBO', departmentId: 'obo' },
  { stage: 'Final Approval', departmentId: 'obo' },
];

interface PermitSpec {
  permitType: PermitType;
  requiredForm: string;
  professionalDoc: RequirementDocument | null;
  planDocs: RequirementDocument[];
  extraDocs?: RequirementDocument[];
  /** When set, completely replaces the constructed document list (COMMON_DOCS + planDocs + professionalDoc + extraDocs) — used when a real official checklist doesn't match the generic template's assumptions closely enough to build from it. */
  documents?: RequirementDocument[];
  /** See `ApplicationTypeRequirements.documentsByAction`'s own doc comment — only Building Permit sets this, since 047. */
  documentsByAction?: Partial<Record<ApplicationAction, RequirementDocument[]>>;
  inspectionRequirements: string;
  validityMonths: number | null;
  validityRules: string;
  finalDocument: string;
  /** Defaults to 'obo'. Overridden for types routed to another office (Zoning, BFP). */
  responsibleDepartmentId?: string;
  /** Defaults to PERMIT_SOURCES (PD1096/RA9514/PPC-OCBO/LGU-pending). Overridden for types whose honest sourcing is different (e.g. BFP citizen's charters for FSEC/FSIC). */
  sources?: RequirementSource[];
  /** Defaults to the generic PD1096/RA9514/OCBO paragraph below. */
  sourceNote?: string;
  /** Defaults to the generic building/permit-fee paragraph below. */
  paymentRequirements?: string;
  /** Defaults to the generic "OBO final sign-off" paragraph below. */
  releaseRequirements?: string;
  /** True only for Zoning/Locational Clearance, whose own checklist would otherwise circularly require "Locational Clearance" as one of its own documents. */
  skipLocationalCommonDoc?: boolean;
  /** Defaults to false. Set true only when this entry's documents were built directly from an actual LGU/BFP form (LGU_OFFICIAL_FORM_VERIFIED source) rather than a national-law baseline, a same-format sample, or a pending placeholder. */
  verified?: boolean;
}

const COMMON_DOCS = (prefix: string, opts?: { skipLocational?: boolean }): RequirementDocument[] => [
  doc(`${prefix}-land-title`, 'Land Title or Tax Declaration of the property', true, 'obo'),
  doc(
    `${prefix}-owner-consent`,
    "Owner's Written Consent (if applicant is not the lot owner)",
    false,
    'obo',
  ),
  // Checked for completeness at intake (the Initial stage, OBO), as the server's checklist has it.
  doc(`${prefix}-brgy-clearance`, 'Barangay Clearance', true, 'obo'),
  ...(opts?.skipLocational
    ? []
    : [doc(`${prefix}-locational`, 'Locational Clearance / Zoning Certification', true, 'zoning')]),
  doc(`${prefix}-id`, 'Valid Government-Issued ID of Applicant/Owner', true, 'obo'),
];

const DEFAULT_PAYMENT_REQUIREMENTS =
  'Building/permit fee, line-item fees per discipline (architectural/structural/electrical/mechanical/sanitary as applicable), and other regulatory fees assessed by the Municipal Treasurer’s Office based on project cost/floor area.';

const DEFAULT_RELEASE_REQUIREMENTS =
  'Full payment verified, OBO final sign-off recorded, and permit signed by the Municipal Engineer/Building Official.';

const DEFAULT_SOURCE_NOTE =
  "Legal basis: PD 1096 (National Building Code) for the permit itself and RA 9514 Sec. 5(g) where a Fire Safety Inspection Certificate is required; Puerto Princesa OCBO's published checklist used only as a structural example of the Unified Application/Ancillary Permit format. The LGU's own OBO checklist and fee schedule are to be confirmed with its office — see `sources` below.";

function buildRequirements(spec: PermitSpec): ApplicationTypeRequirements {
  const prefix = spec.permitType.toLowerCase().replace(/[^a-z]+/g, '-');
  const documents =
    spec.documents ?? [
      ...COMMON_DOCS(prefix, { skipLocational: spec.skipLocationalCommonDoc }),
      ...spec.planDocs,
      ...(spec.professionalDoc ? [spec.professionalDoc] : []),
      ...(spec.extraDocs ?? []),
    ];
  return {
    permitType: spec.permitType,
    requiredForm: spec.requiredForm,
    documents,
    documentsByAction: spec.documentsByAction,
    responsibleDepartmentId: spec.responsibleDepartmentId ?? 'obo',
    evaluationSequence: EVAL_SEQUENCE,
    paymentRequirements: spec.paymentRequirements ?? DEFAULT_PAYMENT_REQUIREMENTS,
    inspectionRequirements: spec.inspectionRequirements,
    validityRules: spec.validityRules,
    validityMonths: spec.validityMonths,
    finalDocument: spec.finalDocument,
    releaseRequirements: spec.releaseRequirements ?? DEFAULT_RELEASE_REQUIREMENTS,
    sourceNote: spec.sourceNote ?? DEFAULT_SOURCE_NOTE,
    effectiveDate: EFFECTIVE_DATE,
    verified: spec.verified ?? false,
    sources: spec.sources ?? PERMIT_SOURCES,
  };
}

// The real Building Permit – New Construction checklist, transcribed
// directly from an Office of the Building Official's "Building Permit
// Documentary Requirements" (see SRC_LGU_OBO_CHECKLIST above) — replaces COMMON_DOCS/
// BUILDING_PLAN_SET's generic assumptions for this one type via
// PermitSpec.documents, since the real checklist's shape (a combined
// "Design Plans" line, a "Building permit & Ancillary Forms" set of
// per-discipline application forms distinct from the plans themselves,
// Survey Plan, Cost Estimate, Technical Specifications, Structural Design
// & Analysis, Soil Analysis, and DOLE/DPWH clearances) doesn't match the
// generic template closely enough to build from it. Required/optional
// follows the checklist's own checkbox groupings: the ownership proof,
// core plan/analysis documents, and clearances are all required; the
// per-discipline ancillary permit forms are conditional on the project's
// actual scope of work (not every Building Permit needs, say, an
// Electronics Permit form). Since migration 071 (the LGU's findings, 4 Nov
// 2026) the structural design and analysis, the soil analysis, the CSHP and
// the road clearance are "if applicable" too, as the server has them.
const BUILDING_PERMIT_NEW_CONSTRUCTION_DOCS: RequirementDocument[] = [
  doc(
    'bpnc-oct-tct',
    'Certified True Copy of OCT/TCT',
    true,
    'obo',
    'Or, if the applicant is not the registered owner: Deed of Sale, Deed of Donation, Lease Contract, Assignment of Rights, or other valid proof of ownership.',
  ),
  doc('bpnc-survey-plan', 'Survey Plan', true, 'obo'),
  doc(
    'bpnc-design-plans',
    'Design Plans (duly signed and sealed)',
    true,
    'obo',
    'Covers Architectural, Civil/Structural, Electrical, Sanitary/Plumbing, and Mechanical plans as applicable to the scope of work.',
  ),
  doc('bpnc-unified-form', 'Unified Building Permit Form', true, 'obo'),
  doc(
    'bpnc-ancillary-electrical',
    'Electrical Permit (ancillary application form)',
    false,
    'obo',
    'Submit only if the project scope includes electrical work.',
  ),
  doc(
    'bpnc-ancillary-fencing',
    'Fencing Permit (ancillary application form)',
    false,
    'obo',
    'Submit only if the project scope includes fencing.',
  ),
  doc(
    'bpnc-ancillary-architectural',
    'Architectural Permit (ancillary application form)',
    false,
    'obo',
  ),
  doc(
    'bpnc-ancillary-sanitary-plumbing',
    'Sanitary/Plumbing Permit (ancillary application form)',
    false,
    'obo',
    'Submit only if the project scope includes sanitary/plumbing work.',
  ),
  doc(
    'bpnc-ancillary-mechanical',
    'Mechanical Permit (ancillary application form)',
    false,
    'obo',
    'Submit only if the project scope includes mechanical work.',
  ),
  doc(
    'bpnc-ancillary-civil-structural',
    'Civil/Structural Permit (ancillary application form)',
    false,
    'obo',
  ),
  doc(
    'bpnc-ancillary-excavation',
    'Excavation Permit (ancillary application form)',
    false,
    'obo',
    'Submit only if the project scope includes excavation.',
  ),
  doc(
    'bpnc-ancillary-electronics',
    'Electronics Permit (ancillary application form)',
    false,
    'obo',
    'Submit only if the project scope includes electronics/communications installation.',
  ),
  doc('bpnc-cost-estimate', 'Cost Estimate (duly signed and sealed)', true, 'obo'),
  doc('bpnc-technical-specs', 'Technical Specifications (duly signed and sealed)', true, 'obo'),
  // If applicable since migration 071, with the server's own descriptions.
  doc(
    'bpnc-structural-design-analysis',
    'Structural Design and Analysis',
    false,
    'obo',
    'For structures that need structural computations, as the Office of the Building Official advises.',
  ),
  doc(
    'bpnc-soil-analysis',
    'Soil Analysis / Plate Load Test / Seismic Analysis',
    false,
    'obo',
    'When the structural design or the Building Official calls for it.',
  ),
  doc(
    'bpnc-professional-licenses',
    'Valid Licenses (PRC) of all involved professionals',
    true,
    'obo',
  ),
  doc('bpnc-valid-id', 'Valid ID of Applicant and Owner of Lot', true, 'obo'),
  doc('bpnc-zoning-locational', 'Zoning / Locational Clearance', true, 'zoning', 'Issued by the MPDO.'),
  doc('bpnc-fire-safety-clearance', 'Fire Safety Evaluation Clearance', true, 'bfp', 'Issued by BFP.'),
  doc(
    'bpnc-construction-safety-health',
    'Approved Construction Safety and Health Program',
    false,
    'obo',
    'Not required for the building permit since NBCDO Memorandum Circular No. 02, s. 2026. Your contractor files the CSHP with DOLE before construction starts; attach the approved CSHP here only if you already have it.',
  ),
  doc(
    'bpnc-road-clearance',
    'Road Clearance',
    false,
    'obo',
    'Issued by DPWH or the Provincial Engineering Office. Only if the project is along, or opens onto, a national or provincial road.',
  ),
];

// One entry per value in `ALL_PERMIT_TYPES` — same order, exact same
// spelling, no extras.
// 047 mapped New Construction -> 'New', Renovation/Alteration -> 'Renewal',
// Addition/Extension -> 'Amendment' (the order the product owner gave the
// three names in). These two build the Renewal/Amendment document sets that
// used to be their own PERMIT_SPECS entries — same COMMON_DOCS + plan +
// professional-doc shape `buildRequirements` would have produced, kept as
// their own prefix ('building-permit-renovation-alteration' /
// '-addition-extension') so their ids stay distinct from each other and
// from the New-Construction set under the one merged 'Building Permit' spec.
// `prior-permit-proof`'s id and wording match the backend's own seed (053)
// exactly, on both these lists — the intake form's `isRequired()` override
// keys on this literal id to make it required specifically on the claim
// path (eBPCO has no matching permit on file for this applicant), the same
// as the live, staff-published checklist already does.
const BUILDING_PERMIT_RENEWAL_DOCS: RequirementDocument[] = [
  ...COMMON_DOCS('building-permit-renovation-alteration'),
  doc('renovation-plan', 'Renovation/Alteration Plans (signed and sealed)', true, 'obo'),
  doc('prior-permit-proof', 'Copy of your existing/prior permit', false, 'obo'),
  doc('renovation-bom', 'Bill of Materials and Specifications', true, 'obo'),
  doc('renovation-prc', 'PRC License and PTR of Engineer/Architect of Record', true, 'obo'),
];

const BUILDING_PERMIT_AMENDMENT_DOCS: RequirementDocument[] = [
  ...COMMON_DOCS('building-permit-addition-extension'),
  doc('addition-plan', 'Addition / Extension Plans (signed and sealed)', true, 'obo'),
  doc('prior-permit-proof', 'Copy of your existing/prior permit', false, 'obo'),
  doc(
    'addition-struct-plan',
    'Structural Analysis for the added load (signed and sealed)',
    false,
    'obo',
    'When the added load needs structural computations, as the Office of the Building Official advises.',
  ),
  doc('addition-bom', 'Bill of Materials and Specifications', true, 'obo'),
  doc('addition-prc', 'PRC License and PTR of Engineer/Architect of Record', true, 'obo'),
];

const PERMIT_SPECS: PermitSpec[] = [
  {
    permitType: 'Building Permit',
    requiredForm: 'Unified Building Permit Form',
    professionalDoc: null,
    planDocs: [],
    documents: BUILDING_PERMIT_NEW_CONSTRUCTION_DOCS,
    documentsByAction: {
      Renewal: BUILDING_PERMIT_RENEWAL_DOCS,
      Amendment: BUILDING_PERMIT_AMENDMENT_DOCS,
    },
    inspectionRequirements:
      'Site inspection prior to permit issuance; periodic inspections during construction; final inspection before Certificate of Occupancy.',
    validityMonths: 12,
    validityRules:
      'Valid for twelve (12) months from issuance; work must commence within one year or the permit lapses and must be renewed.',
    finalDocument: 'Building Permit',
    sources: [SRC_LGU_OBO_CHECKLIST, SRC_PD1096],
    sourceNote:
      "Documentary requirements transcribed directly from an Office of the Building Official's own \"Building Permit Documentary Requirements\" checklist — see `sources`. Legal basis for the permit itself remains PD 1096 (National Building Code). The Renewal and Amendment document sets (`documentsByAction`) are what this entry's checklist used to be under its own now-retired permit-type names ('– Renovation / Alteration', '– Addition / Extension') before migration 047 consolidated them.",
    // Built from one LGU's own form; not verified for the configured LGU until checked against its own.
    verified: false,
  },
  {
    permitType: 'Demolition Permit',
    requiredForm: 'Application for Demolition Permit',
    professionalDoc: doc(
      'demolition-prc',
      'PRC License and PTR of Engineer of Record',
      true,
      'obo',
    ),
    planDocs: [
      doc('demolition-method', 'Method of Demolition / Work Plan', true, 'obo'),
      doc(
        'demolition-safety',
        'Structural Safety Assessment and Safety Measures Plan',
        true,
        'obo',
      ),
    ],
    extraDocs: [
      doc(
        'demolition-utility-clearance',
        'Utility Disconnection Clearance (water/power)',
        false,
        'obo',
      ),
    ],
    inspectionRequirements:
      'Pre-demolition site inspection for safety compliance; post-demolition site clearance inspection.',
    validityMonths: 6,
    validityRules: 'Valid for six (6) months from issuance.',
    finalDocument: 'Demolition Permit',
  },
  {
    // Document list matches a real zoning office's "Application for
    // Locational Clearance / Certificate of Zoning Compliance" form exactly
    // (see SRC_LGU_ZONING_FORM), not general PH LGU practice.
    permitType: 'Zoning / Locational Clearance',
    requiredForm:
      'Application for Locational Clearance / Certificate of Zoning Compliance (Form FM-MPD-12)',
    professionalDoc: null,
    planDocs: [
      doc(
        'zoning-letter-request',
        'Notarized Letter Request addressed to the Zoning Administrator',
        true,
        'zoning',
      ),
      doc('zoning-site-plan', 'Site Development Plan', true, 'zoning'),
      doc('zoning-vicinity-map', 'Vicinity Map', true, 'zoning'),
      doc('zoning-sketch-plan', 'Sketch Plan of the House', true, 'zoning'),
      doc('zoning-bom', 'Bill of Materials', true, 'zoning'),
    ],
    extraDocs: [
      doc('zoning-ownership', 'Proof of Ownership', true, 'zoning'),
      doc('zoning-tax-dec', 'Tax Declaration / Certificate of Title (COT) / OCT', true, 'zoning'),
      doc('zoning-land-tax', 'Land Tax Receipt (Current Year)', true, 'zoning'),
      doc('zoning-brgy-building-clearance', 'Barangay Building Clearance', true, 'zoning'),
      doc('zoning-cedula', 'Cedula (Photocopy)', true, 'zoning'),
      doc('zoning-dpwh', 'DPWH Clearance (if applicable)', false, 'zoning'),
      doc('zoning-ecc', 'Environmental Compliance Certificate / ECC (if applicable)', false, 'zoning'),
    ],
    inspectionRequirements:
      "Ocular site inspection and preparation of a project evaluation report by the Zoning Officer, per FM-MPD-12's own stated procedure.",
    validityMonths: 12,
    validityRules:
      "Valid for twelve (12) months from issuance, per standard LGU clearance practice — the zoning office's form itself does not print a fixed validity period on its face.",
    finalDocument: 'Zoning / Locational Clearance',
    responsibleDepartmentId: 'zoning',
    skipLocationalCommonDoc: true,
    // Built from one LGU's own form; not verified for the configured LGU until checked against its own.
    verified: false,
    sourceNote:
      "This clearance is a prerequisite before filing a Building Permit application (its output is the 'Locational Clearance / Zoning Certification' document required by every other permit type's checklist). Document list and procedure transcribed directly from a zoning office's own Locational Clearance form, obtained and reviewed in full — see `sources` below.",
    paymentRequirements:
      "Zoning fee ('Locational / Zoning of Land' line item) computed and assessed by the Zoning Administrator, per the Unified Application Form's own Box 6 fee schedule.",
    releaseRequirements:
      'Order of Payment issued and paid, evaluation and decision encoded, then the Locational / Zoning Clearance is approved and issued by the Zoning Administrator.',
    sources: [SRC_LGU_ZONING_FORM],
  },
  {
    permitType: 'Architectural Permit',
    requiredForm: 'Application for Architectural Permit',
    professionalDoc: doc('arch-prc', 'PRC License and PTR of Architect of Record', true, 'obo'),
    planDocs: [doc('arch-plan', 'Architectural Plans (signed and sealed)', true, 'obo')],
    inspectionRequirements:
      'Included as part of the overall Building Permit site inspection when filed jointly; independent site check when filed standalone.',
    validityMonths: 12,
    validityRules: 'Valid for twelve (12) months from issuance.',
    finalDocument: 'Architectural Permit',
  },
  {
    permitType: 'Civil / Structural Permit',
    requiredForm: 'Application for Civil / Structural Permit',
    professionalDoc: doc(
      'struct-prc',
      'PRC License and PTR of Civil Engineer of Record',
      true,
      'obo',
    ),
    planDocs: [
      doc('struct-plan', 'Structural Plans (signed and sealed)', true, 'obo'),
      doc('struct-analysis', 'Structural Design Analysis', true, 'obo'),
    ],
    inspectionRequirements:
      'Structural site inspection during key pours/erection stages; final structural inspection.',
    validityMonths: 12,
    validityRules: 'Valid for twelve (12) months from issuance.',
    finalDocument: 'Civil / Structural Permit',
  },
  {
    permitType: 'Electrical Permit',
    requiredForm: 'Application for Electrical Permit',
    professionalDoc: doc(
      'elec-prc',
      'PRC License and PTR of Professional Electrical Engineer of Record',
      true,
      'obo',
    ),
    planDocs: [doc('elec-plan', 'Electrical Plans (signed and sealed)', true, 'obo')],
    inspectionRequirements:
      'Electrical rough-in inspection and final electrical inspection prior to energization.',
    validityMonths: 12,
    validityRules: 'Valid for twelve (12) months from issuance.',
    finalDocument: 'Electrical Permit',
  },
  {
    permitType: 'Mechanical Permit',
    requiredForm: 'Application for Mechanical Permit',
    professionalDoc: doc(
      'mech-prc',
      'PRC License and PTR of Professional Mechanical Engineer of Record',
      true,
      'obo',
    ),
    planDocs: [doc('mech-plan', 'Mechanical Plans (signed and sealed)', true, 'obo')],
    inspectionRequirements: 'Mechanical equipment installation inspection prior to operation.',
    validityMonths: 12,
    validityRules: 'Valid for twelve (12) months from issuance.',
    finalDocument: 'Mechanical Permit',
  },
  {
    permitType: 'Sanitary Permit',
    requiredForm: 'Application for Sanitary Permit',
    professionalDoc: doc(
      'sanplumb-prc',
      'PRC License and PTR of Sanitary Engineer/Master Plumber of Record',
      true,
      'obo',
    ),
    planDocs: [doc('sanplumb-plan', 'Sanitary / Plumbing Plans (signed and sealed)', true, 'obo')],
    inspectionRequirements: 'Plumbing rough-in inspection and final sanitary inspection.',
    validityMonths: 12,
    validityRules: 'Valid for twelve (12) months from issuance.',
    finalDocument: 'Sanitary Permit',
  },
  {
    permitType: 'Plumbing Permit',
    requiredForm: 'Application for Plumbing Permit',
    professionalDoc: doc(
      'plumb-prc',
      'PRC License and PTR of Master Plumber of Record',
      true,
      'obo',
    ),
    planDocs: [doc('plumb-plan', 'Plumbing Layout Plans (signed and sealed)', true, 'obo')],
    inspectionRequirements: 'Plumbing rough-in and final inspection.',
    validityMonths: 12,
    validityRules: 'Valid for twelve (12) months from issuance.',
    finalDocument: 'Plumbing Permit',
  },
  {
    permitType: 'Electronics Permit',
    requiredForm: 'Application for Electronics Permit',
    professionalDoc: doc(
      'electronics-prc',
      'PRC License and PTR of Professional Electronics Engineer of Record',
      true,
      'obo',
    ),
    planDocs: [
      doc(
        'electronics-plan',
        'Electronics/Communications Layout Plans (signed and sealed)',
        true,
        'obo',
      ),
    ],
    inspectionRequirements:
      'Installation inspection of electronics/communication systems prior to operation.',
    validityMonths: 12,
    validityRules: 'Valid for twelve (12) months from issuance.',
    finalDocument: 'Electronics Permit',
  },
  {
    permitType: 'Interior Design Permit',
    requiredForm: 'Application for Interior Design Permit',
    professionalDoc: doc(
      'interior-prc',
      'PRC License and PTR of Interior Designer of Record',
      true,
      'obo',
    ),
    planDocs: [
      doc('interior-plan', 'Interior Design Layout Plans (signed and sealed)', true, 'obo'),
    ],
    inspectionRequirements:
      'Site verification that fit-out matches submitted layout and fire egress is preserved.',
    validityMonths: 12,
    validityRules: 'Valid for twelve (12) months from issuance.',
    finalDocument: 'Interior Design Permit',
  },
  {
    permitType: 'Fencing Permit',
    requiredForm: 'Application for Fencing Permit',
    professionalDoc: null,
    planDocs: [doc('fencing-plan', 'Fence Plan / Site Development Plan', true, 'obo')],
    inspectionRequirements: 'Site inspection to confirm fence height/setback compliance.',
    validityMonths: 6,
    validityRules: 'Valid for six (6) months from issuance.',
    finalDocument: 'Fencing Permit',
  },
  {
    permitType: 'Sign Permit',
    requiredForm: 'Application for Signboard/Billboard Permit',
    professionalDoc: doc(
      'sign-prc',
      'PRC License and PTR of Engineer of Record (required for elevated/structural signs)',
      false,
      'obo',
    ),
    planDocs: [
      doc(
        'sign-plan',
        'Sign Design and Structural Detail (if elevated or free-standing)',
        true,
        'obo',
      ),
    ],
    inspectionRequirements: 'Structural safety inspection for elevated or free-standing signs.',
    validityMonths: 12,
    validityRules: 'Valid for twelve (12) months from issuance; subject to annual renewal.',
    finalDocument: 'Sign Permit',
  },
  {
    permitType: 'Excavation Permit',
    requiredForm: 'Application for Excavation Permit',
    professionalDoc: doc(
      'excavation-prc',
      'PRC License and PTR of Engineer of Record',
      true,
      'obo',
    ),
    planDocs: [
      doc('excavation-plan', 'Excavation/Site Development Plan', true, 'obo'),
      doc(
        'excavation-geotech',
        'Geotechnical/Soil Assessment (if excavation exceeds regulated depth)',
        false,
        'obo',
      ),
    ],
    inspectionRequirements:
      'Pre-excavation site inspection for shoring/safety measures; ongoing monitoring for deep excavations.',
    validityMonths: 6,
    validityRules: 'Valid for six (6) months from issuance.',
    finalDocument: 'Excavation Permit',
  },
  {
    // Document list matches the BFP form BFP-QSF-FSED-001 "Fire Safety
    // Evaluation Clearance Application Form" exactly (see
    // SRC_LGU_BFP_FSEC_FORM), not a national-charter generalization.
    permitType: 'FSEC for Building Permit (BFP)',
    requiredForm:
      'Fire Safety Evaluation Clearance Application Form (BFP-QSF-FSED-001)',
    professionalDoc: null,
    planDocs: [
      doc(
        'fsec-plan-set',
        'Three (3) complete sets of proposed plans: Architectural, Civil/Structural, Electrical, Mechanical, Plumbing, Electronics, Sanitary, and Fire Protection documents',
        true,
        'bfp',
      ),
    ],
    extraDocs: [
      doc('fsec-fscr', 'Fire Safety Compliance Report (FSCR), one (1) set (if necessary)', false, 'bfp'),
      doc(
        'fsec-cost-estimate',
        "Cost Estimate of the building, including labor cost, signed and sealed by the designer/contractor and duly notarized, one (1) set",
        true,
        'bfp',
      ),
      doc(
        'fsec-hotworks-clearance',
        'Fire Safety Clearance for Welding, Cutting, and other Hot Work Operations (if required)',
        false,
        'bfp',
      ),
    ],
    inspectionRequirements:
      "Plan evaluation by the local BFP fire station's personnel (CRO, FCA, FCCA, C,FSES, BPE, CFM/MFM per the form's own monitoring routing); the Fire Marshal approves or disapproves the FSEC application.",
    validityMonths: 12,
    validityRules:
      'Serves as a prerequisite to Building Permit issuance under RA 9514; the form itself does not print a fixed validity/expiry period.',
    finalDocument: 'FSEC for Building Permit (BFP)',
    responsibleDepartmentId: 'bfp',
    verified: true,
    sourceNote:
      "Legal basis: RA 9514 (Fire Code of the Philippines of 2008) — plan evaluation for fire-safety compliance is a statutory prerequisite to a Building Permit. Document list transcribed directly from the actual BFP FSEC application form (BFP-QSF-FSED-001), obtained and reviewed in full — see `sources` below. (An authorized representative must present an authorization letter and a copy of the owner's ID, per the form's own note.)",
    paymentRequirements:
      "Fire Code Construction Tax and related fire-code fees under RA 9514 and its IRR, collected by BFP (see the Unified Application Form's own Box 6 'FOR FIRE SAFETY (BFP)' fee lines).",
    releaseRequirements:
      "Full payment verified and FSEC signed/certified by the local BFP fire station's Customer Relation Officer and Fire Marshal.",
    sources: [SRC_RA9514, SRC_LGU_BFP_FSEC_FORM, SRC_BFP_ARTA_CHARTER],
  },
  {
    permitType: 'Certificate of Occupancy',
    requiredForm: 'Application for Certificate of Occupancy',
    professionalDoc: null,
    planDocs: [
      doc('coo-asbuilt', 'As-Built Plans', true, 'obo'),
      doc('coo-completion', 'Certificate of Completion', true, 'obo'),
      doc('coo-fsic', 'Fire Safety Inspection Certificate (final)', true, 'bfp'),
      doc('coo-electrical-final', 'Certificate of Final Electrical Inspection', true, 'obo'),
    ],
    inspectionRequirements:
      'Final multi-discipline inspection (architectural, structural, electrical, mechanical, sanitary, fire safety) confirming the completed structure matches approved plans.',
    validityMonths: null,
    validityRules:
      'Valid for the life of the structure unless a change in use, occupancy, or ownership requires re-certification.',
    finalDocument: 'Certificate of Occupancy',
  },
  {
    // Document list matches the BFP form
    // BFP-QSF-FSED-002 "Fire Safety Inspection Certificate Application
    // Form" — specifically its "FSIC FOR CERTIFICATE OF OCCUPANCY" section
    // (see SRC_LGU_BFP_FSIC_FORM); the form's separate "FSIC FOR
    // BUSINESS PERMIT" section (new/renewal business) does not apply to
    // this permit type and is intentionally excluded here.
    permitType: 'FSIC for Occupancy Permit (BFP)',
    requiredForm:
      'Fire Safety Inspection Certificate Application Form — FSIC for Certificate of Occupancy (BFP-QSF-FSED-002)',
    professionalDoc: null,
    planDocs: [
      doc(
        'fsic-asbuilt',
        'As-Built Plan (if necessary)',
        false,
        'bfp',
      ),
    ],
    extraDocs: [
      doc('fsic-obo-endorsement', 'Endorsement from the Office of the Building Official (OBO)', true, 'bfp'),
      doc('fsic-completion-cert', 'Certificate of Completion', true, 'bfp'),
      doc(
        'fsic-assessment-copy',
        'Certified True Copy of the Assessment Fee for securing the Certificate of Occupancy from OBO',
        true,
        'bfp',
      ),
      doc('fsic-fsccr', 'Fire Safety Compliance and Commissioning Report (FSCCR), one (1) set (if necessary)', false, 'bfp'),
    ],
    inspectionRequirements:
      "Final fire safety inspection by the local BFP fire station's personnel confirming the completed building complies with fire safety standards, per the form's own monitoring routing (CRO, FCA, FCCA, C,FSES, FSI, CFM/MFM).",
    validityMonths: 12,
    validityRules:
      'A final FSIC is a statutory prerequisite to a Certificate of Occupancy under RA 9514 Sec. 5(g)/7(a); the form itself does not print a fixed validity/expiry period for the occupancy FSIC.',
    finalDocument: 'FSIC for Occupancy Permit (BFP)',
    responsibleDepartmentId: 'bfp',
    verified: true,
    sourceNote:
      "Legal basis: RA 9514 Sec. 5(g)/7(a) — a final Fire Safety Inspection Certificate is a statutory prerequisite to occupancy. This entry exposes FSIC as its own independently-filable permit type for applicants who file the fire inspection separately from the Certificate of Occupancy application itself (which retains its own bundled `coo-fsic` document requirement in the Certificate of Occupancy entry, unchanged). Document list transcribed directly from the actual BFP FSIC application form (BFP-QSF-FSED-002), obtained and reviewed in full — see `sources` below.",
    paymentRequirements:
      "Fire code assessment fee under RA 9514 and its IRR, assessed by BFP and collected through/coordinated with the Municipal Treasurer's Office.",
    releaseRequirements:
      "Full payment verified and FSIC signed/certified by the local BFP fire station's Customer Relation Officer and Fire Marshal.",
    sources: [SRC_RA9514, SRC_LGU_BFP_FSIC_FORM, SRC_BFP_ARTA_CHARTER],
  },
];

// ---- Assembled catalog ------------------------------------------------------

export const REQUIREMENTS_CATALOG: Record<PermitType, ApplicationTypeRequirements> =
  Object.fromEntries(
    PERMIT_SPECS.map((spec) => [spec.permitType, buildRequirements(spec)]),
  ) as Record<PermitType, ApplicationTypeRequirements>;

// Every catalog entry references a real PermitType from the centralized
// list (never a duplicate/inconsistent name) — asserted here rather than
// left implicit, so a future edit that forgets a type fails loudly.
export function assertCatalogComplete(): void {
  for (const type of ALL_PERMIT_TYPES) {
    if (!REQUIREMENTS_CATALOG[type]) {
      throw new Error(`REQUIREMENTS_CATALOG is missing an entry for permit type "${type}"`);
    }
  }
}

/**
 * The answer for a permit type this catalogue does not hold — including `null`,
 * meaning the portal could not name the permit at all.
 *
 * Everything is empty rather than plausible: no required documents, no
 * evaluation sequence. A consumer reads "nothing to check", which is true, and
 * the prose says why rather than leaving a reader to guess at blank fields.
 */
const UNKNOWN_PERMIT_REQUIREMENTS: ApplicationTypeRequirements = {
  permitType: 'Certificate of Occupancy',
  requiredForm: '—',
  documents: [],
  responsibleDepartmentId: '',
  evaluationSequence: [],
  paymentRequirements: 'Not known — this portal has no requirements for this permit type.',
  inspectionRequirements: 'Not known — this portal has no requirements for this permit type.',
  validityRules: 'Not known — this portal has no requirements for this permit type.',
  validityMonths: null,
  finalDocument: '—',
  releaseRequirements: 'Not known — this portal has no requirements for this permit type.',
  sourceNote: 'No catalogue entry for this permit type.',
  effectiveDate: '',
  verified: false,
  sources: [],
};

/**
 * Requirements for a permit type — never `undefined`, even for a type this
 * catalogue does not hold.
 *
 * It used to be a bare `REQUIREMENTS_CATALOG[permitType]`. Six call sites
 * dereference the result immediately (`.documents`, `.evaluationSequence`), so
 * an unknown key was a **TypeError**, not a missing lookup. The wire made that
 * reachable: it sends internal keys ('New Construction') while this catalogue
 * is keyed by published names ('Building Permit – New Construction'), and a
 * cast used to let one through as the other.
 *
 * `null` — the portal cannot name this permit — yields the same empty answer:
 * no documents required, no evaluation sequence, and prose saying so. Empty is
 * a safe claim here because every consumer treats it as "nothing to check",
 * whereas a throw takes the whole page down.
 */
export function requirementsFor(permitType: PermitType | null): ApplicationTypeRequirements {
  if (permitType === null) return UNKNOWN_PERMIT_REQUIREMENTS;
  return REQUIREMENTS_CATALOG[permitType] ?? UNKNOWN_PERMIT_REQUIREMENTS;
}

/**
 * The permit type's own last valid day counted from `from` (its
 * `validityMonths`), as YYYY-MM-DD, to prefill the generate-permit form; ''
 * for a type with no fixed expiry (Certificate of Occupancy). The server
 * applies the same validity when no date is sent (backend 655acc6).
 */
export function defaultPermitExpiry(permitType: PermitType | null, from: Date): string {
  const months = requirementsFor(permitType).validityMonths;
  if (months === null || months <= 0) return '';
  const until = new Date(from);
  until.setMonth(until.getMonth() + months);
  return manilaDay(until);
}

/**
 * The checklist for one permit type AND ONE ACTION — falls back to the
 * type's plain `documents` for a type that does not distinguish by action
 * (everything but Building Permit today) or for an action with no override.
 * Mirrors the citizen portal's own `documentsFor` in
 * `requirements-catalog.ts`.
 */
export function documentsFor(
  permitType: PermitType | null, applicationAction: ApplicationAction,
): RequirementDocument[] {
  const entry = requirementsFor(permitType);
  return entry.documentsByAction?.[applicationAction] ?? entry.documents;
}
