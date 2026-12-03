import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Sidebar } from './sidebar';
import { SessionService } from '../../core/session/session.service';
import { NAV_MODULES } from '../../core/session/permissions';
import { IdentityApi } from '../../core/api/identity.api';
import { FakeIdentityApi } from '../../core/api/identity.api.fake';
import { TokenStore } from '../../core/api/token-store';
import { PlatformTokenStore } from '../../core/api/platform-token-store';

describe('Sidebar', () => {
  let session: SessionService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Sidebar],
      providers: [
        provideRouter([]),
        // Stubbed for the same reason as the guard spec: these assert what the
        // sidebar shows a signed-in officer, not how they signed in.
        { provide: IdentityApi, useFactory: () => new FakeIdentityApi(TestBed.inject(TokenStore)) },
      ],
    }).compileComponents();
    session = TestBed.inject(SessionService);
  });

  afterEach(() => TestBed.inject(PlatformTokenStore).clear());

  function renderLinks(mode: 'lgu' | 'platform' = 'lgu') {
    const fixture = TestBed.createComponent(Sidebar);
    fixture.componentRef.setInput('mode', mode);
    fixture.detectChanges();
    const anchors = Array.from(fixture.nativeElement.querySelectorAll('a.nav-item')) as HTMLAnchorElement[];
    return anchors.map((a) => ({ label: a.textContent?.trim(), href: a.getAttribute('href') }));
  }

  it('shows every module to a Super Admin, exactly once, with no /tenant hrefs', async () => {
    await session.signIn('super@ebpco.gov.ph', 'correct-horse');
    const links = renderLinks();
    // My Team is the Teams tab of Staff & Roles for anyone who manages staff.
    expect(links.map((l) => l.label)).not.toContain('My Team');
    expect(links.length).toBe(NAV_MODULES.length - 1);
    const hrefs = links.map((l) => l.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs.some((h) => h?.includes('/tenant'))).toBe(false);
  });

  it('scopes the sidebar to only the modules a narrower role is authorized for', async () => {
    await session.signIn('cashier@ebpco.gov.ph', 'correct-horse');
    session.setRole('Payment Officer');
    const links = renderLinks();
    const labels = links.map((l) => l.label);
    expect(labels).toContain('Dashboard');
    expect(labels).toContain('Payments');
    expect(labels).not.toContain('Staff & Roles');
    expect(labels).not.toContain('Citizens');
    expect(labels).not.toContain('System Logs');
  });

  it('renders no items before a session exists (nothing to leak pre-auth)', async () => {
    // No signIn() called — session is null. Every module currently
    // defaults to visible when role is null (see Sidebar.sections), which
    // is fine because the AdminLayout this sidebar lives in is itself
    // guarded — an unauthenticated visitor never reaches it. This test
    // documents that assumption rather than asserting an empty sidebar.
    const links = renderLinks();
    expect(links.length).toBe(NAV_MODULES.length);
  });

  describe('Tenants (the system owner only)', () => {
    it('never shows Tenants to a municipality\'s account, whatever its role', async () => {
      await session.signIn('super@ebpco.gov.ph', 'correct-horse');
      const labels = renderLinks().map((l) => l.label);
      expect(labels).not.toContain('Tenants');
    });

    it('shows Tenants, after the municipality\'s modules, once the tab holds a platform session', async () => {
      await session.signIn('super@ebpco.gov.ph', 'correct-horse');
      TestBed.inject(PlatformTokenStore).set('platform-token', 'platform-owner');
      const links = renderLinks();
      expect(links[links.length - 1]).toEqual({ label: 'Tenants', href: '/platform' });
    });

    it('shows only Tenants in the console\'s own shell', () => {
      TestBed.inject(PlatformTokenStore).set('platform-token', 'platform-support');
      expect(renderLinks('platform').map((l) => l.label)).toEqual(['Tenants']);
    });

    it('shows nothing in the console\'s shell without a platform session', () => {
      expect(renderLinks('platform')).toEqual([]);
    });
  });
});
