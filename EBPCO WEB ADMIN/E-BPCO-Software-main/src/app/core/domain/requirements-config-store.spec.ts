import { TestBed } from '@angular/core/testing';
import { RequirementsConfigStore } from './requirements-config-store';
import { requirementsFor, stageOf } from './requirements-catalog';
import { RequirementDocumentDto, RequirementsApi } from '../api/requirements.api';
import { ALL_PERMIT_TYPES } from './permit.model';

describe('RequirementsConfigStore', () => {
  let store: RequirementsConfigStore;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [RequirementsConfigStore] });
    store = TestBed.inject(RequirementsConfigStore);
  });

  it('seeds every permit type from the static catalog, unmodified, at construction', () => {
    for (const type of ALL_PERMIT_TYPES) {
      expect(store.documentsFor(type)).toEqual(requirementsFor(type).documents);
    }
  });

  it('addDocument appends a new document with a real generated id, without touching existing rows', () => {
    const before = store.documentsFor('Building Permit').length;
    const created = store.addDocument('Building Permit', {
      label: 'Notarized Deed of Sale',
      required: true,
      reviewingDepartmentId: 'obo',
    });
    const after = store.documentsFor('Building Permit');
    expect(after.length).toBe(before + 1);
    expect(created.id).toBeTruthy();
    expect(after.some((d) => d.id === created.id && d.label === 'Notarized Deed of Sale')).toBe(
      true,
    );
  });

  it('addDocument only affects the permit type it was added to', () => {
    const beforeElectrical = store.documentsFor('Electrical Permit').length;
    store.addDocument('Building Permit', {
      label: 'Extra Document',
      required: false,
      reviewingDepartmentId: 'obo',
    });
    expect(store.documentsFor('Electrical Permit').length).toBe(beforeElectrical);
  });

  it('updateDocument patches only the matching document, leaving the rest untouched', () => {
    const original = store.documentsFor('Building Permit');
    const target = original[0];
    store.updateDocument('Building Permit', target.id, { label: 'Updated Label' });
    const updated = store.documentsFor('Building Permit');
    expect(updated[0].label).toBe('Updated Label');
    expect(updated.slice(1)).toEqual(original.slice(1));
  });

  it('removeDocument removes exactly the targeted document', () => {
    const original = store.documentsFor('Building Permit');
    const target = original[0];
    store.removeDocument('Building Permit', target.id);
    const after = store.documentsFor('Building Permit');
    expect(after.length).toBe(original.length - 1);
    expect(after.some((d) => d.id === target.id)).toBe(false);
  });

  it('resetToDefault discards every edit and restores the original catalog checklist', () => {
    const original = requirementsFor('Building Permit').documents;
    store.addDocument('Building Permit', {
      label: 'Temp Doc',
      required: false,
      reviewingDepartmentId: 'obo',
    });
    store.removeDocument('Building Permit', original[0].id);
    expect(store.documentsFor('Building Permit')).not.toEqual(original);

    store.resetToDefault('Building Permit');
    expect(store.documentsFor('Building Permit')).toEqual(original);
  });

  it('mutating the array returned by documentsFor() does not affect the store’s own state (defensive copy at seed time)', () => {
    const docs = store.documentsFor('Building Permit');
    const originalLength = docs.length;
    docs.push({ id: 'rogue', label: 'Rogue', required: false, reviewingDepartmentId: 'obo' });
    expect(store.documentsFor('Building Permit').length).toBe(originalLength);
  });
});

describe('RequirementsConfigStore — the stage each document is checked at', () => {
  // The server replaces the whole list on a save and stores a document sent
  // without a stage as Initial. A save that dropped stages would take a permit
  // type out of Zoning / Fire Safety / OBO without anyone choosing to.
  const live: RequirementDocumentDto[] = [
    { code: 'valid-id', label: 'Valid ID', description: '', required: true, stage: 'Initial' },
    { code: 'locational', label: 'Locational Clearance', description: '', required: true, stage: 'Zoning' },
    { code: 'bpnc-fire-safety-clearance', label: 'FSEC', description: '', required: true, stage: 'Fire Safety' },
    { code: 'fence-plan', label: 'Fence plan', description: '', required: true, stage: 'OBO' },
  ];
  let sent: readonly RequirementDocumentDto[] = [];
  let store: RequirementsConfigStore;

  beforeEach(() => {
    sent = [];
    TestBed.configureTestingModule({
      providers: [
        RequirementsConfigStore,
        {
          provide: RequirementsApi,
          useValue: {
            get: async () => ({ kind: 'ok', documents: live }),
            replace: async (_type: string, documents: readonly RequirementDocumentDto[]) => {
              sent = documents;
              return { kind: 'done', documents };
            },
          },
        },
      ],
    });
    store = TestBed.inject(RequirementsConfigStore);
  });

  it('sends every stage back unchanged when an unrelated edit is saved', async () => {
    await store.ensureLoaded('Building Permit', 'New');
    store.updateDocument('Building Permit', 'valid-id', { label: 'Valid government ID' }, 'New');
    await store.saveDocuments('Building Permit', 'New');
    expect(sent.map((d) => [d.code, d.stage])).toEqual([
      ['valid-id', 'Initial'], ['locational', 'Zoning'], ['bpnc-fire-safety-clearance', 'Fire Safety'], ['fence-plan', 'OBO'],
    ]);
  });

  it('shows the department of the stage the server names', async () => {
    await store.ensureLoaded('Fencing Permit');
    expect(store.documentsFor('Fencing Permit').map((d) => d.reviewingDepartmentId)).toEqual(['obo', 'zoning', 'bfp', 'obo']);
  });

  it('gives a document from the static catalog the stage migration 060 would have', () => {
    const fence = requirementsFor('Fencing Permit').documents;
    expect(stageOf(fence.find((d) => d.id.endsWith('-brgy-clearance'))!)).toBe('Initial');
    expect(stageOf(fence.find((d) => d.id.endsWith('-locational'))!)).toBe('Zoning');
  });
});

describe('RequirementsConfigStore — who may apply (migration 068)', () => {
  // The PUT replaces the whole list and stores a row sent without its kind as
  // asked of everyone: dropping it would ask a residential applicant for a
  // business's board resolution.
  const live: RequirementDocumentDto[] = [
    { code: 'valid-id', label: 'Valid ID', description: '', required: true, stage: 'Initial' },
    {
      code: 'business-signatory-authority',
      label: 'Authority to sign for the business (Board Resolution or Secretary\'s Certificate; SPA for a representative)',
      description: '', required: false, stage: 'Initial', applicantKind: 'business',
    },
  ];
  let sent: readonly RequirementDocumentDto[] = [];
  let kindsSent: unknown[] = [];
  let applicantKinds: unknown;
  let store: RequirementsConfigStore;

  beforeEach(() => {
    sent = [];
    kindsSent = [];
    applicantKinds = ['business'];
    TestBed.configureTestingModule({
      providers: [
        RequirementsConfigStore,
        {
          provide: RequirementsApi,
          useValue: {
            get: async () => ({
              kind: 'ok', documents: live, ...(applicantKinds === undefined ? {} : { applicantKinds }),
            }),
            replace: async (_type: string, documents: readonly RequirementDocumentDto[]) => {
              sent = documents;
              return { kind: 'done', documents };
            },
            setApplicantKinds: async (_type: string, kinds: readonly string[]) => {
              kindsSent.push(kinds);
              return { kind: 'done', applicantKinds: kinds };
            },
          },
        },
      ],
    });
    store = TestBed.inject(RequirementsConfigStore);
  });

  it('keeps a row\'s applicant kind through an unrelated edit and save, and adds none to the others', async () => {
    await store.ensureLoaded('Sign Permit');
    store.updateDocument('Sign Permit', 'valid-id', { label: 'Valid government ID' });
    await store.saveDocuments('Sign Permit');
    expect(sent.find((d) => d.code === 'business-signatory-authority')?.applicantKind).toBe('business');
    // Never sent on a row for everyone, so a save still reaches an older server.
    expect('applicantKind' in sent.find((d) => d.code === 'valid-id')!).toBe(false);
  });

  it('Reset to Default keeps the row asked of one kind of applicant, which has no static entry', async () => {
    await store.ensureLoaded('Sign Permit');
    store.resetToDefault('Sign Permit');
    const docs = store.documentsFor('Sign Permit');
    expect(docs.some((d) => d.id === 'business-signatory-authority' && d.applicantKind === 'business')).toBe(true);
    expect(docs.filter((d) => d.applicantKind === undefined)).toEqual(requirementsFor('Sign Permit').documents);
  });

  it('records who may apply from the checklist read, and saves a change', async () => {
    expect(store.applicantKindsFor('Sign Permit')).toEqual(['residential', 'business']);
    expect(store.applicantKindsKnown('Sign Permit')).toBe(false);

    await store.ensureLoaded('Sign Permit');
    expect(store.applicantKindsFor('Sign Permit')).toEqual(['business']);
    expect(store.applicantKindsKnown('Sign Permit')).toBe(true);

    const result = await store.saveApplicantKinds('Sign Permit', ['residential', 'business']);
    expect(result.kind).toBe('done');
    expect(kindsSent).toEqual([['residential', 'business']]);
    expect(store.applicantKindsFor('Sign Permit')).toEqual(['residential', 'business']);
  });

  it('treats an older server, which sends no answer, as open to both and unknown', async () => {
    applicantKinds = undefined;
    await store.ensureLoaded('Fencing Permit');
    expect(store.applicantKindsFor('Fencing Permit')).toEqual(['residential', 'business']);
    expect(store.applicantKindsKnown('Fencing Permit')).toBe(false);
  });
});
