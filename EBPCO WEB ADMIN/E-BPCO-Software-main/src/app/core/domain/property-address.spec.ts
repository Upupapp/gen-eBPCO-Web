import { barangayIn, propertyRows } from './property-address';
import {
  CASTILLA_TEST_SETTINGS, MANILA_TEST_BARANGAYS, MANILA_TEST_SETTINGS, NAGA_TEST_BARANGAYS, NAGA_TEST_SETTINGS,
  installCastilla, installLgu, resetLgu,
} from '../lgu/lgu-settings.testing';

const CITY = CASTILLA_TEST_SETTINGS.lgu!.name;
const PROVINCE = CASTILLA_TEST_SETTINGS.lgu!.province!.name;

beforeEach(() => installCastilla());
afterEach(() => resetLgu());

describe('The permit\'s Property section', () => {
  it('prints a Residential application\'s own address once, not "Not on file"', () => {
    const rows = propertyRows(`123 Rizal St., Barangay Poblacion, ${CITY}, ${PROVINCE}`, null);
    expect(rows).toEqual([
      { label: 'Location', value: `123 Rizal St., Barangay Poblacion, ${CITY}, ${PROVINCE}`, wide: true },
    ]);
  });

  it('prefers the application\'s address to the business\'s', () => {
    const rows = propertyRows(`Purok 2, San Rafael, ${CITY}`, {
      street: 'Old Market Road', barangay: 'Poblacion', city: CITY, province: PROVINCE,
    });
    expect(rows.map((r) => r.value)).toEqual([`Purok 2, San Rafael, ${CITY}`]);
  });

  it('falls back to the business\'s address, on one line, only when the application gave none', () => {
    const rows = propertyRows('  ', { street: 'Old Market Road', barangay: 'Poblacion', city: CITY, province: PROVINCE });
    expect(rows.map((r) => [r.label, r.value])).toEqual([
      ['Location', `Old Market Road, Poblacion, ${CITY}, ${PROVINCE}`],
    ]);
  });

  it('says "Not on file" when there is no address at all', () => {
    expect(propertyRows(null, null)).toEqual([{ label: 'Location', value: 'Not on file', wide: true }]);
  });

  it('names a barangay only when the address names exactly one', () => {
    expect(barangayIn('Lot 4, Somewhere Far')).toBeNull();
    expect(barangayIn(`Barangay Poblacion, ${CITY}`)).toBe('Poblacion');
  });
});

describe('barangayIn follows the configured LGU', () => {
  it('finds a barangay of a city in another province, and no longer the old LGU\'s', () => {
    installLgu(NAGA_TEST_SETTINGS, NAGA_TEST_BARANGAYS);
    expect(barangayIn('Purok 1, Barangay Dinaga, City of Naga, Camarines Sur')).toBe('Dinaga');
    expect(barangayIn('Purok 1, Barangay Peñafrancia, City of Naga')).toBe('Peñafrancia');
    expect(barangayIn(`Barangay Poblacion, ${CITY}`)).toBeNull();
  });

  it('works for a Metro Manila city, whose address names no province', () => {
    installLgu(MANILA_TEST_SETTINGS, MANILA_TEST_BARANGAYS);
    expect(barangayIn('1600 Taft Avenue, Barangay 659-A, City of Manila')).toBe('Barangay 659-A');
  });

  it('names nothing before an LGU (and its barangays) is set up', () => {
    resetLgu();
    expect(barangayIn('Barangay Poblacion')).toBeNull();
  });
});
