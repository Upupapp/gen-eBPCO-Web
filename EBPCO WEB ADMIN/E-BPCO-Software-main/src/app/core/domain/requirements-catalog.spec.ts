import { ALL_PERMIT_TYPES, PermitType } from './permit.model';
import {
  REQUIREMENTS_CATALOG,
  assertCatalogComplete,
  checklistVariesByAction,
  documentsFor,
  documentsForApplication,
  hardCopiesLine,
  requirementsFor,
} from './requirements-catalog';
import { CASTILLA_TEST_SETTINGS, NAGA_TEST_SETTINGS, installCastilla, installLgu, resetLgu } from '../lgu/lgu-settings.testing';

// Types whose documentary requirements are built directly from a real
// LGU/BFP form (LGU_OFFICIAL_FORM_VERIFIED —
// see requirements-catalog.ts) rather than a national-law baseline, a
// same-format sample, or a pending placeholder. They carry honest sourcing
// that has nothing to do with Puerto Princesa's OCBO checklist (used only
// as a structural reference for the still-unverified building-code types)
// — they need their own assertions rather than being forced through the
// Puerto-Princesa-specific checks below.
const NEW_BFP_ZONING_TYPES: PermitType[] = [
  'Zoning / Locational Clearance',
  'FSEC for Building Permit (BFP)',
  'FSIC for Occupancy Permit (BFP)',
  'Building Permit',
];
const PUERTO_PRINCESA_REFERENCED_TYPES = ALL_PERMIT_TYPES.filter(
  (t) => !NEW_BFP_ZONING_TYPES.includes(t),
);

describe('Requirements catalog — completeness', () => {
  // This is the test that fails loudly if a new PermitType is introduced
  // (in permit.model.ts) without a matching requirements-catalog entry —
  // the exact "fail if unsupported permit types are introduced" guard the
  // spec asks for. Do not special-case a new type here; add it to
  // REQUIREMENTS_CATALOG instead.
  it('assertCatalogComplete does not throw — every permit type has an entry', () => {
    expect(() => assertCatalogComplete()).not.toThrow();
  });

  it('has exactly one entry per centralized permit type, no extras', () => {
    const catalogKeys = Object.keys(REQUIREMENTS_CATALOG);
    expect(catalogKeys.sort()).toEqual([...ALL_PERMIT_TYPES].sort());
  });

  it('requirementsFor never falls through to undefined for a real type', () => {
    for (const type of ALL_PERMIT_TYPES) {
      expect(requirementsFor(type)).toBeTruthy();
      expect(requirementsFor(type).permitType).toBe(type);
    }
  });
});

describe('Requirements catalog — per-entry shape', () => {
  it('every entry has at least one required document', () => {
    for (const type of ALL_PERMIT_TYPES) {
      const entry = requirementsFor(type);
      expect(entry.documents.some((d) => d.required)).toBe(true);
    }
  });

  it('every document requirement has a unique id within its entry', () => {
    for (const type of ALL_PERMIT_TYPES) {
      const ids = requirementsFor(type).documents.map((d) => d.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('every entry has a non-empty evaluation sequence with a department per step', () => {
    for (const type of ALL_PERMIT_TYPES) {
      const seq = requirementsFor(type).evaluationSequence;
      expect(seq.length).toBeGreaterThan(0);
      for (const step of seq) expect(step.departmentId.length).toBeGreaterThan(0);
    }
  });

  // Zoning/FSEC/FSIC/Building Permit are the only 4 entries built
  // directly from an actual LGU/BFP form obtained and reviewed in full (see
  // requirements-catalog.ts's LGU_OFFICIAL_FORM_VERIFIED sources) — every
  // other entry stays unverified/pending until the LGU's own office confirms
  // it directly.
  // Only the two built from the BFP's national forms, the same in every LGU.
  // Zoning and Building Permit were transcribed from one LGU's own forms, so
  // they stay pending for whichever LGU is configured.
  const FORM_VERIFIED_TYPES: PermitType[] = ['FSEC for Building Permit (BFP)', 'FSIC for Occupancy Permit (BFP)'];
  const NOT_YET_VERIFIED_TYPES = ALL_PERMIT_TYPES.filter(
    (t) => !FORM_VERIFIED_TYPES.includes(t),
  );

  beforeEach(() => installCastilla());
  afterEach(() => resetLgu());

  it('every entry without an actual LGU/BFP form on hand is explicitly unverified (never fabricated as official)', () => {
    for (const type of NOT_YET_VERIFIED_TYPES) {
      expect(requirementsFor(type).verified).toBe(false);
    }
  });

  it("FSEC and FSIC are marked verified — built from the BFP's national forms", () => {
    for (const type of FORM_VERIFIED_TYPES) {
      expect(requirementsFor(type).verified).toBe(true);
    }
  });

  it('every entry cites at least one real source with a URL and verification status', () => {
    for (const type of ALL_PERMIT_TYPES) {
      const sources = requirementsFor(type).sources;
      expect(sources.length).toBeGreaterThan(0);
      for (const src of sources) {
        // The LGU's own sources link its website (LGU settings); nothing is
        // bundled any more.
        expect(src.url).toMatch(/^https:\/\//);
        expect([
          'NATIONAL_LAW_VERIFIED',
          'SAMPLE_REFERENCE_ONLY',
          'PENDING_LGU_VERIFICATION',
          'LGU_OFFICIAL_FORM_VERIFIED',
        ]).toContain(src.verificationStatus);
      }
    }
  });

  it('every entry without an actual LGU/BFP form on hand carries a PENDING_LGU_VERIFICATION source — the local checklist is never presented as confirmed', () => {
    for (const type of NOT_YET_VERIFIED_TYPES) {
      const sources = requirementsFor(type).sources;
      expect(sources.some((s) => s.verificationStatus === 'PENDING_LGU_VERIFICATION')).toBe(
        true,
      );
    }
  });

  it('FSEC and FSIC each carry an LGU_OFFICIAL_FORM_VERIFIED source instead — the gap is closed, not just pending', () => {
    for (const type of FORM_VERIFIED_TYPES) {
      const sources = requirementsFor(type).sources;
      expect(sources.some((s) => s.verificationStatus === 'LGU_OFFICIAL_FORM_VERIFIED')).toBe(
        true,
      );
    }
  });

  it("no construction/building-code entry ever cites a source claiming to BE the LGU's official document", () => {
    for (const type of PUERTO_PRINCESA_REFERENCED_TYPES) {
      const sources = requirementsFor(type).sources;
      // The one non-national, non-pending source used for construction
      // types is Puerto Princesa's own document — must be explicitly
      // marked SAMPLE_REFERENCE_ONLY, name its real jurisdiction, and
      // explicitly disclaim being the configured LGU's.
      const sampleSources = sources.filter((s) => s.verificationStatus === 'SAMPLE_REFERENCE_ONLY');
      expect(sampleSources.length).toBeGreaterThan(0);
      for (const s of sampleSources) {
        expect(s.jurisdiction.toLowerCase()).toContain('puerto princesa');
        expect(s.jurisdiction.toLowerCase()).toContain(`not ${CASTILLA_TEST_SETTINGS.lgu!.officialName.toLowerCase()}`);
      }
    }
  });

  it("FSEC and FSIC (BFP-issued) never cite a source claiming to BE the local station's official document", () => {
    for (const type of ['FSEC for Building Permit (BFP)', 'FSIC for Occupancy Permit (BFP)'] as PermitType[]) {
      const sources = requirementsFor(type).sources;
      const sampleSources = sources.filter((s) => s.verificationStatus === 'SAMPLE_REFERENCE_ONLY');
      expect(sampleSources.length).toBeGreaterThan(0);
      for (const s of sampleSources) {
        expect(s.jurisdiction.toLowerCase()).toContain('bureau of fire protection');
        expect(s.jurisdiction.toLowerCase()).toContain("not the local bfp station's own checklist");
      }
    }
  });

  it("Zoning and Building Permit, transcribed from one LGU's own forms, are never presented as verified for the configured LGU", () => {
    installLgu(NAGA_TEST_SETTINGS);
    for (const type of ['Zoning / Locational Clearance', 'Building Permit'] as PermitType[]) {
      const entry = requirementsFor(type);
      expect(entry.verified).toBe(false);
      expect(entry.sources.some((s) => s.verificationStatus === 'LGU_OFFICIAL_FORM_VERIFIED')).toBe(false);
      expect(entry.sources.some((s) => s.verificationStatus === 'PENDING_LGU_VERIFICATION')).toBe(true);
    }
  });

  it('Zoning / Locational Clearance cites no fabricated sample source', () => {
    // Unlike the other 18 types, no verifiable outside reference
    // document was available during research for this type, so it
    // deliberately carries zero SAMPLE_REFERENCE_ONLY sources rather than
    // inventing one — see requirements-catalog.ts's module notice.
    const sources = requirementsFor('Zoning / Locational Clearance').sources;
    expect(sources.filter((s) => s.verificationStatus === 'SAMPLE_REFERENCE_ONLY').length).toBe(0);
  });

  it("names the configured LGU and its offices in the LGU's own sources, and follows a change of LGU", () => {
    const zoning = () => requirementsFor('Zoning / Locational Clearance').sources
      .find((s) => s.title.includes('Locational Clearance'))!;
    expect(zoning().jurisdiction).toBe(`${CASTILLA_TEST_SETTINGS.lgu!.officialName} — ${CASTILLA_TEST_SETTINGS.offices.zoning.name}`);
    expect(zoning().url).toBe(CASTILLA_TEST_SETTINGS.contact.website);
    const fsec = requirementsFor('FSEC for Building Permit (BFP)').sources
      .find((s) => s.verificationStatus === 'LGU_OFFICIAL_FORM_VERIFIED')!;
    expect(fsec.title).toContain(CASTILLA_TEST_SETTINGS.offices.fire.name);

    installLgu(NAGA_TEST_SETTINGS);
    expect(zoning().jurisdiction).toContain('City of Naga');
    expect(zoning().url).toBe('https://www.naga.gov.ph');
  });

  it('before an LGU is set up, its own sources name "The LGU" and link nothing', () => {
    resetLgu();
    const pending = requirementsFor('Electrical Permit').sources
      .find((s) => s.verificationStatus === 'PENDING_LGU_VERIFICATION')!;
    expect(pending.jurisdiction).toBe('The LGU');
    expect(pending.url).toBe('');
  });
});

describe('Requirements catalog — Building Permit varies by application action (047)', () => {
  // Migration 047 consolidated 'Building Permit – New Construction',
  // '– Renovation / Alteration', and '– Addition / Extension' into one
  // 'Building Permit' entry; what used to distinguish those three names now
  // distinguishes `documentsByAction`'s three buckets instead. requiredForm/
  // finalDocument/validityMonths stay the SAME real, verified Unified
  // Building Permit Form across all three — it is genuinely one physical
  // form covering all three via its own Scope of Work checkboxes (see
  // permit-form-templates.ts) — only the document checklist itself varies.
  it("has a real, non-generic required form shared across every action, and a non-empty, distinct document set for each", () => {
    const entry = requirementsFor('Building Permit');
    expect(entry.requiredForm.toLowerCase()).toContain('building permit');
    expect(entry.finalDocument.toLowerCase()).toContain('permit');
    expect(entry.validityMonths).toBeGreaterThan(0);

    const newDocs = documentsFor('Building Permit', 'New');
    const renewalDocs = documentsFor('Building Permit', 'Renewal');
    const amendmentDocs = documentsFor('Building Permit', 'Amendment');
    for (const docs of [newDocs, renewalDocs, amendmentDocs]) {
      expect(docs.length).toBeGreaterThan(0);
      expect(docs.some((d) => d.required)).toBe(true);
    }
    expect(renewalDocs.map((d) => d.id).sort()).not.toEqual(newDocs.map((d) => d.id).sort());
    expect(amendmentDocs.map((d) => d.id).sort()).not.toEqual(newDocs.map((d) => d.id).sort());
    expect(renewalDocs.map((d) => d.id).sort()).not.toEqual(amendmentDocs.map((d) => d.id).sort());
  });
});

describe('Requirements catalog — an application is judged against its own checklist (4 Nov 2026)', () => {
  // A Certificate of Occupancy filed with the 9 documents the Citizen Portal asked for read
  // "7 required documents still missing": the Documents tab used this file's static list.
  const filed = [
    { code: 'co-application-form', label: 'Unified Application Form for Certificate of Occupancy', required: true, stage: 'Initial' },
    { code: 'co-fire-safety', label: 'Fire Safety Inspection Certificate (FSIC)', required: true, stage: 'Fire Safety' },
    { code: 'co-as-built', label: 'As-Built Plans', required: false, stage: 'OBO' },
  ];

  it('uses the snapshotted checklist when the application has one', () => {
    const docs = documentsForApplication('Certificate of Occupancy', filed);
    expect(docs.map((d) => d.id)).toEqual(['co-application-form', 'co-fire-safety', 'co-as-built']);
    expect(docs.map((d) => d.required)).toEqual([true, true, false]);
    expect(docs.map((d) => d.stage)).toEqual(['Initial', 'Fire Safety', 'OBO']);
    expect(docs[1].reviewingDepartmentId).toBe('bfp');
  });

  it('falls back to the static catalog without a snapshot', () => {
    const fallback = requirementsFor('Certificate of Occupancy').documents;
    expect(documentsForApplication('Certificate of Occupancy', undefined)).toEqual(fallback);
    expect(documentsForApplication('Certificate of Occupancy', [])).toEqual(fallback);
  });

  it('reads a stage-less (pre-060) entry the same way as the static fallback', () => {
    const [doc] = documentsForApplication('Building Permit', [{ code: 'bp-land-title', label: 'Land title', required: true, stage: null }]);
    expect(doc.stage).toBeUndefined();
    expect(doc.reviewingDepartmentId).toBe('obo');
  });
});

/** ebpco-api migration 071 (the LGU's findings, 4 Nov 2026), in the static fallback too. */
describe('Requirements catalog — if-applicable documents and hard copies (071)', () => {
  const byId = (action: 'New' | 'Amendment', id: string) => documentsFor('Building Permit', action).find((d) => d.id === id)!;

  it('no longer requires the four Building Permit documents that apply only to some projects, nor the added-load analysis', () => {
    for (const id of ['bpnc-structural-design-analysis', 'bpnc-soil-analysis', 'bpnc-construction-safety-health', 'bpnc-road-clearance']) {
      expect(byId('New', id).required).toBe(false);
    }
    expect(byId('Amendment', 'addition-struct-plan').required).toBe(false);
    expect(byId('New', 'bpnc-construction-safety-health').description).toBe(
      'Not required for the building permit since NBCDO Memorandum Circular No. 02, s. 2026. Your contractor files the CSHP with DOLE before construction starts; attach the approved CSHP here only if you already have it.',
    );
    expect(byId('New', 'bpnc-road-clearance').description).toBe(
      'Issued by DPWH or the Provincial Engineering Office. Only if the project is along, or opens onto, a national or provincial road.',
    );
  });

  it('asks one hard copy of the BFP’s documents, with its note naming the LGU’s fire station, and none of the rest', () => {
    installCastilla();
    expect(hardCopiesLine(byId('New', 'bpnc-fire-safety-clearance'))).toEqual({
      count: 1, text: 'Hard copies: 1',
      note: `The BFP requires a hard copy. Submit it at the ${CASTILLA_TEST_SETTINGS.offices.fire.name}.`,
    });
    resetLgu();
    expect(hardCopiesLine(byId('New', 'bpnc-fire-safety-clearance')).note)
      .toBe('The BFP requires a hard copy. Submit it at the Bureau of Fire Protection.');
    expect(hardCopiesLine(byId('New', 'bpnc-oct-tct'))).toEqual({ count: 0, text: 'Online only, no hard copy', note: null });
  });

  it('reads a pre-071 checklist snapshot as 071 set it, and a newer one as filed', () => {
    const [bfp, other, set] = documentsForApplication('Building Permit', [
      { code: 'fsec', label: 'FSEC', required: true, stage: 'Fire Safety' },
      { code: 'plans', label: 'Plans', required: true, stage: 'OBO' },
      { code: 'cert', label: 'Certificate', required: true, stage: 'OBO', hardCopies: 2, hardCopyNote: 'Bring the originals.' },
    ]);
    expect(hardCopiesLine(bfp).text).toBe('Hard copies: 1');
    expect(hardCopiesLine(other)).toEqual({ count: 0, text: 'Online only, no hard copy', note: null });
    expect(hardCopiesLine(set)).toEqual({ count: 2, text: 'Hard copies: 2', note: 'Bring the originals.' });
  });

  it('only Building Permit keeps a checklist per application action', () => {
    expect(checklistVariesByAction('Building Permit')).toBe(true);
    expect(checklistVariesByAction('Sign Permit')).toBe(false);
    expect(checklistVariesByAction(null)).toBe(false);
  });
});
