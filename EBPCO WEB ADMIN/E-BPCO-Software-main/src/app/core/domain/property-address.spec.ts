import { barangayIn, propertyRows } from './property-address';

describe('The permit\'s Property section', () => {
  it('prints a Residential application\'s own address once, not "Not on file"', () => {
    const rows = propertyRows('123 Rizal St., Barangay Poblacion, Castilla, Sorsogon', null);
    expect(rows).toEqual([
      { label: 'Location', value: '123 Rizal St., Barangay Poblacion, Castilla, Sorsogon', wide: true },
    ]);
  });

  it('prefers the application\'s address to the business\'s', () => {
    const rows = propertyRows('Purok 2, San Rafael, Castilla', {
      street: 'Old Market Road', barangay: 'Poblacion', city: 'Castilla', province: 'Sorsogon',
    });
    expect(rows.map((r) => r.value)).toEqual(['Purok 2, San Rafael, Castilla']);
  });

  it('falls back to the business\'s address, on one line, only when the application gave none', () => {
    const rows = propertyRows('  ', { street: 'Old Market Road', barangay: 'Poblacion', city: 'Castilla', province: 'Sorsogon' });
    expect(rows.map((r) => [r.label, r.value])).toEqual([
      ['Location', 'Old Market Road, Poblacion, Castilla, Sorsogon'],
    ]);
  });

  it('says "Not on file" when there is no address at all', () => {
    expect(propertyRows(null, null)).toEqual([{ label: 'Location', value: 'Not on file', wide: true }]);
  });

  it('names a barangay only when the address names exactly one', () => {
    expect(barangayIn('Lot 4, Somewhere Far')).toBeNull();
    expect(barangayIn('Barangay Poblacion, Castilla')).toBe('Poblacion');
  });
});
