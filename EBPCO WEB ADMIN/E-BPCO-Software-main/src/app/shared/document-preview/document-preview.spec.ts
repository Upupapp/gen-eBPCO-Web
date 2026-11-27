import { TestBed } from '@angular/core/testing';

import { DocumentPreview, SampleDocumentKind } from './document-preview';
import { ApplicationStore } from '../../core/domain/application-store';
import { StaffApplicationsApi } from '../../core/api/staff-applications.api';
import { LguSettings } from '../../core/lgu/lgu-settings';
import {
  CASTILLA_TEST_SETTINGS,
  MANILA_TEST_SETTINGS,
  NAGA_TEST_SETTINGS,
  installCastilla,
  installLgu,
  resetLgu,
} from '../../core/lgu/lgu-settings.testing';

/**
 * The document preview's letterhead and blank permit forms come from the LGU
 * settings: the seal, province and name on the letterhead, and the form the
 * LGU uploaded for the permit type — or a plain notice when it uploaded none.
 */
describe('DocumentPreview — the LGU settings', () => {
  const MOUNT_BUDGET = 20_000;

  afterEach(() => resetLgu());

  /** `setup` runs once the module is configured, before the component is made. */
  async function render(kind: SampleDocumentKind, setup: () => void = () => undefined, permitType = 'Building Permit') {
    TestBed.configureTestingModule({
      imports: [DocumentPreview],
      providers: [
        { provide: StaffApplicationsApi, useValue: { detail: () => Promise.resolve({ kind: 'failed', message: 'offline' }) } },
      ],
    });
    setup();
    const store = TestBed.inject(ApplicationStore);
    const app = store.applications().find((a) => a.permitType === permitType) ?? store.applications()[0];
    const fixture = TestBed.createComponent(DocumentPreview);
    fixture.componentRef.setInput('applicationId', app.id);
    fixture.componentRef.setInput('kind', kind);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { el: fixture.nativeElement as HTMLElement, fixture };
  }

  it('says no form was uploaded for this LGU, and shows the permit details instead', async () => {
    installLgu(NAGA_TEST_SETTINGS);
    const { el } = await render('permit');
    expect(el.textContent).toContain('No form uploaded for this LGU');
    expect(el.querySelector('iframe')).toBeNull();
    expect(el.querySelector('.doc-page')).not.toBeNull();
  }, MOUNT_BUDGET);

  it('frames the LGU\'s own form, fetched as a blob, when one was uploaded', async () => {
    installCastilla();
    let fetched!: ReturnType<typeof vi.spyOn>;
    const { el, fixture } = await render('permit', () => {
      fetched = vi.spyOn(TestBed.inject(LguSettings), 'formBlobUrl').mockResolvedValue('blob:http://localhost/form-1');
    });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fetched).toHaveBeenCalledWith('Building Permit');
    expect(el.textContent).not.toContain('No form uploaded for this LGU');
    expect(el.querySelector('iframe')?.getAttribute('src')).toBe('blob:http://localhost/form-1');
    // The checklist is a link to the API's own copy.
    const checklist = el.querySelector<HTMLAnchorElement>('.doc-checklist-link');
    expect(checklist?.getAttribute('href')).toContain(CASTILLA_TEST_SETTINGS.forms['checklist']!.url.split('?')[0]);
  }, MOUNT_BUDGET);

  it('prints the configured LGU and its province on the letterhead', async () => {
    installLgu(NAGA_TEST_SETTINGS);
    const { el } = await render('application-form');
    const letterhead = el.querySelector('.doc-letterhead')?.textContent ?? '';
    expect(letterhead).toContain('Province of Camarines Sur');
    expect(letterhead).toContain('City of Naga');
    // No seal set: no image rather than a broken or borrowed one.
    expect(el.querySelector('.doc-seal')).toBeNull();
  }, MOUNT_BUDGET);

  it('prints no province for a Metro Manila city', async () => {
    installLgu(MANILA_TEST_SETTINGS);
    const { el } = await render('application-form');
    const letterhead = el.querySelector('.doc-letterhead')?.textContent ?? '';
    expect(letterhead).not.toContain('Province of');
    expect(letterhead).toContain('City of Manila');
  }, MOUNT_BUDGET);
});
