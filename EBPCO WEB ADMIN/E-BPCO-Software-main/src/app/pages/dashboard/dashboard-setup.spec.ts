import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';

import { Dashboard } from './dashboard';
import { ApplicationStore } from '../../core/domain/application-store';
import { SessionService } from '../../core/session/session.service';
import { StaffRole } from '../../core/session/permissions';
import { LguSettings } from '../../core/lgu/lgu-settings';
import { DEFAULT_LGU_SETTINGS } from '../../core/lgu/lgu-settings.model';
import { CASTILLA_TEST_SETTINGS, resetLgu } from '../../core/lgu/lgu-settings.testing';

/**
 * Before an LGU is set up (docs/LGU-SETTINGS.md), every address write is
 * refused. An administrator landing on the dashboard is taken to Settings to
 * choose it; every other officer is told plainly why.
 */
async function mount(role: StaffRole, lgu: 'unconfigured' | 'configured' | 'loading') {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    imports: [Dashboard],
    providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
  });
  resetLgu();
  const session = TestBed.inject(SessionService);
  session.devBypass();
  session.setRole(role);
  const store = TestBed.inject(LguSettings);
  if (lgu === 'unconfigured') await store.install(DEFAULT_LGU_SETTINGS);
  if (lgu === 'configured') await store.install(CASTILLA_TEST_SETTINGS);
  const router = TestBed.inject(Router);
  const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
  TestBed.inject(ApplicationStore).replaceApplications([]);
  const fixture = TestBed.createComponent(Dashboard);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { navigate, text: (fixture.nativeElement as HTMLElement).textContent ?? '' };
}

describe('Dashboard — an LGU not set up yet', () => {
  afterEach(() => resetLgu());

  it('sends an administrator to Settings, saying why', async () => {
    const { navigate } = await mount('Administrator', 'unconfigured');
    expect(navigate).toHaveBeenCalledWith(['/settings'], { queryParams: { setup: '1' } });
  });

  it('tells any other officer plainly, and sends them nowhere', async () => {
    const { navigate, text } = await mount('Evaluator', 'unconfigured');
    expect(navigate).not.toHaveBeenCalledWith(['/settings'], expect.anything());
    expect(text).toContain('This portal has not been set up yet. An administrator needs to choose the LGU in Settings.');
  });

  it('does nothing once the LGU is set up', async () => {
    const { navigate, text } = await mount('Administrator', 'configured');
    expect(navigate).not.toHaveBeenCalledWith(['/settings'], expect.anything());
    expect(text).not.toContain('has not been set up yet');
  });

  it('does nothing while the settings have not answered — a slow or absent API is not "not set up"', async () => {
    const { navigate, text } = await mount('Administrator', 'loading');
    expect(navigate).not.toHaveBeenCalledWith(['/settings'], expect.anything());
    expect(text).not.toContain('has not been set up yet');
  });
});
