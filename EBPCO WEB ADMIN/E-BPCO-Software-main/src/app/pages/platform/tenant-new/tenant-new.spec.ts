import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { PlatformTokenStore } from '../../../core/api/platform-token-store';
import { PlatformStore } from '../platform-store';
import { PlatformTenantNew, SLUG_PATTERN, suggestSlug } from './tenant-new';

describe('suggestSlug', () => {
  it('drops "City of" / "Municipality of" and joins the rest with hyphens', () => {
    expect(suggestSlug('City of Naga')).toBe('naga');
    expect(suggestSlug('Municipality of San Jose')).toBe('san-jose');
  });

  it('strips accents and punctuation', () => {
    expect(suggestSlug('Santo Niño (Poblacion)')).toBe('santo-nino-poblacion');
  });
});

describe('SLUG_PATTERN', () => {
  it('takes lowercase letters, digits and single hyphens, starting with a letter', () => {
    expect(SLUG_PATTERN.test('san-jose')).toBe(true);
    expect(SLUG_PATTERN.test('naga2')).toBe(true);
    expect(SLUG_PATTERN.test('2naga')).toBe(false);
    expect(SLUG_PATTERN.test('san--jose')).toBe(false);
    expect(SLUG_PATTERN.test('San-Jose')).toBe(false);
    expect(SLUG_PATTERN.test('naga-')).toBe(false);
  });
});

describe('PlatformTenantNew', () => {
  let reserveCalls: unknown[];

  beforeEach(async () => {
    sessionStorage.clear();
    reserveCalls = [];
    await TestBed.configureTestingModule({
      imports: [PlatformTenantNew],
      providers: [provideRouter([])],
    }).compileComponents();
    TestBed.inject(PlatformTokenStore).set('t', 'platform-owner');
    const store = TestBed.inject(PlatformStore);
    store.reserve = async (input) => {
      reserveCalls.push(input);
      return {
        id: 'x', ...input, status: 'provisioning', termStart: null, termEnd: null,
      };
    };
  });

  function render() {
    const fixture = TestBed.createComponent(PlatformTenantNew);
    fixture.detectChanges();
    return fixture;
  }

  const click = (el: HTMLElement, text: string) =>
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as HTMLButtonElement).click();

  it('will not leave a step until its fields are right, and says what is wrong', () => {
    const fixture = render();
    click(fixture.nativeElement, 'Continue');
    fixture.detectChanges();
    const errors = Array.from(fixture.nativeElement.querySelectorAll('small.error')).map((e) =>
      (e as HTMLElement).textContent?.trim(),
    );
    expect(errors).toEqual(['Enter the municipality’s official name.', 'Enter its PSGC code.']);
    expect(fixture.nativeElement.querySelector('[aria-current="step"]')?.textContent).toContain('Municipality');
  });

  it('suggests the subdomain from the name, and reserves exactly what was entered', async () => {
    const fixture = render();
    const c = fixture.componentInstance as unknown as {
      setName(v: string): void;
      psgc: { set(v: string): void };
      slug(): string;
      next(): void;
      reserve(): Promise<void>;
      step(): number;
    };
    c.setName('Municipality of San Jose');
    c.psgc.set('051731000');
    expect(c.slug()).toBe('san-jose');
    c.next();
    c.next();
    await c.reserve();
    expect(reserveCalls).toEqual([
      { slug: 'san-jose', psgcCode: '051731000', displayName: 'Municipality of San Jose', plan: 'standard' },
    ]);
    expect(c.step()).toBe(3);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('code')?.textContent).toBe(
      'npm run provision:tenant -- san-jose 051731000 "Municipality of San Jose"',
    );
  });

  it('tells support it cannot reserve, instead of showing the form', () => {
    TestBed.inject(PlatformTokenStore).set('t', 'platform-support');
    const fixture = render();
    expect(fixture.nativeElement.querySelector('.stepper')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Only the platform owner can reserve a tenant.');
  });
});
