import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Welcome } from './welcome';
import {
  CASTILLA_TEST_SETTINGS,
  MANILA_TEST_SETTINGS,
  NAGA_TEST_SETTINGS,
  installCastilla,
  installLgu,
  resetLgu,
} from '../../core/lgu/lgu-settings.testing';

function render(): HTMLElement {
  const fixture = TestBed.createComponent(Welcome);
  fixture.detectChanges();
  return fixture.nativeElement;
}

describe('Welcome', () => {
  let nativeElement: HTMLElement;

  beforeEach(async () => {
    installCastilla();
    await TestBed.configureTestingModule({
      imports: [Welcome],
      providers: [provideRouter([])],
    }).compileComponents();
    nativeElement = render();
  });

  afterEach(() => resetLgu());

  it('identifies the system as eBPCO Administration in its one <h1>', () => {
    const h1s = nativeElement.querySelectorAll('h1');
    expect(h1s.length).toBe(1);
    expect(h1s[0].textContent?.trim()).toBe('Welcome to eBPCO Administration');
  });

  it('states this is authorized-personnel access', () => {
    expect(nativeElement.textContent).toContain('Authorized Personnel Access');
    expect(nativeElement.textContent).toContain('For authorized municipal personnel only');
  });

  it('has exactly one link, and it goes to /login', () => {
    const links = Array.from(nativeElement.querySelectorAll('a')) as HTMLAnchorElement[];
    expect(links.length).toBe(1);
    expect(links[0].getAttribute('href')).toBe('/login');
  });

  it('names the configured LGU and office, not the design-inspiration placeholder', () => {
    const text = nativeElement.textContent ?? '';
    expect(text).toContain(CASTILLA_TEST_SETTINGS.lgu!.officialName);
    expect(text).toContain(`Province of ${CASTILLA_TEST_SETTINGS.lgu!.province!.name}`);
    expect(text).toContain('Electronic Building Permit and Certificate of Occupancy');
    expect(text).not.toContain('Esperanza');

    // `toContain` above proves the correct name appears SOMEWHERE on the page.
    // It does not prove the wrong one is absent, and for months it was not:
    // the body copy offered "managing the complete business permit and
    // clearance process" while this assertion passed on the footer. The owner's
    // ruling is that this system is not a business-permit system at all, so on
    // THIS page that vocabulary is always wrong. (Repo-wide it is not: the
    // ServiceDomain union has a legitimate 'Business Permit' member.)
    expect(text.toLowerCase()).not.toContain('business permit');
    expect(text.toLowerCase()).not.toContain('business clearance');
  });

  /**
   * "Citizen", "applicant" and "business owner" are ONE population under three
   * names (owner, 2026-08-31) — not three roles. So this test and the
   * `/register` page guard the same boundary from two directions: that
   * population is never offered an account on the ADMIN portal.
   *
   * The words are not banned vocabulary, and must not be treated as such.
   * "Citizen's Charter" is a proper noun — the LGU's official service-standards
   * document, required of every Philippine LGU — and this repo cites it as a
   * genuine source in `fee-rule.model.ts` and `requirements-catalog.ts`.
   * A careless sweep for "citizen" would corrupt that sourcing.
   */
  it('shows no citizen-facing portal choice or public account creation', () => {
    const text = nativeElement.textContent ?? '';
    expect(text).not.toContain('Citizen Portal');
    expect(text.toLowerCase()).not.toContain('create a citizen account');
    expect(text.toLowerCase()).not.toContain('citizen account');
  });

  it('renders a dynamic copyright year, not a hardcoded one', () => {
    const year = new Date().getFullYear();
    expect(nativeElement.querySelector('.welcome-footer')?.textContent).toContain(String(year));
  });

  it('follows the configured LGU: a city in another province', () => {
    installLgu(NAGA_TEST_SETTINGS);
    const text = render().textContent ?? '';
    expect(text).toContain('City of Naga');
    expect(text).toContain('Province of Camarines Sur');
    expect(text).toContain('For authorized city personnel only');
    expect(text).not.toContain(CASTILLA_TEST_SETTINGS.lgu!.name);
  });

  it('prints no province line for Metro Manila', () => {
    installLgu(MANILA_TEST_SETTINGS);
    const element = render();
    expect(element.querySelector('.visual-muni')?.textContent).toContain('City of Manila');
    expect(element.querySelector('.visual-province')).toBeNull();
    expect(element.querySelector('.welcome-footer')?.textContent).toContain('City of Manila. All rights reserved.');
  });

  it('names no LGU before one is set up', () => {
    resetLgu();
    const element = render();
    expect(element.querySelector('.visual-muni')?.textContent?.trim()).toBe('eBPCO');
    expect(element.querySelector('.visual-province')).toBeNull();
    expect(element.textContent).toContain('For authorized LGU personnel only');
  });

  it('uses exactly one <main> landmark', () => {
    expect(nativeElement.querySelectorAll('main').length).toBe(1);
  });
});
