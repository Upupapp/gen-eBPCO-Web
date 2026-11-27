import { agencyHeaderFor } from './user-portal-document-helpers';
import {
  CASTILLA_TEST_SETTINGS,
  MANILA_TEST_SETTINGS,
  NAGA_TEST_SETTINGS,
  installCastilla,
  installLgu,
  resetLgu,
} from '../../core/lgu/lgu-settings.testing';

/**
 * The letterhead's LGU lines come from the LGU settings: the province (none
 * for Metro Manila, whose "province" is a district) and the official name.
 */
describe('agencyHeaderFor — the LGU letterhead', () => {
  afterEach(() => resetLgu());

  it('prints the configured municipality and its province', () => {
    installCastilla();
    const header = agencyHeaderFor(CASTILLA_TEST_SETTINGS.offices.obo.name);
    expect(header.line1).toBe('Republic of the Philippines');
    expect(header.line2).toBe(`Province of ${CASTILLA_TEST_SETTINGS.lgu!.province!.name}`);
    expect(header.line3).toBe(CASTILLA_TEST_SETTINGS.lgu!.officialName);
    expect(header.officeLine).toBe(CASTILLA_TEST_SETTINGS.offices.obo.name);
    expect(header.isBfp).toBe(false);
  });

  it('prints a city in another province, not a hard-coded LGU', () => {
    installLgu(NAGA_TEST_SETTINGS);
    const header = agencyHeaderFor('Office of the Building Official');
    expect(header.line2).toBe('Province of Camarines Sur');
    expect(header.line3).toBe('City of Naga');
  });

  it('prints no province line for a Metro Manila city', () => {
    installLgu(MANILA_TEST_SETTINGS);
    const header = agencyHeaderFor('Office of the Building Official');
    expect(header.line2).toBeUndefined();
    expect(header.line3).toBe('City of Manila');
  });

  it('prints neither line before an LGU is set', () => {
    const header = agencyHeaderFor('Office of the Building Official');
    expect(header.line2).toBeUndefined();
    expect(header.line3).toBeUndefined();
  });

  it('keeps the national DILG / BFP header for the fire station, whatever the LGU', () => {
    installLgu(NAGA_TEST_SETTINGS);
    const header = agencyHeaderFor(NAGA_TEST_SETTINGS.offices.fire.name);
    expect(header.isBfp).toBe(true);
    expect(header.line2).toBe('Department of the Interior and Local Government');
    expect(header.line3).toBe('Bureau of Fire Protection');
  });
});
