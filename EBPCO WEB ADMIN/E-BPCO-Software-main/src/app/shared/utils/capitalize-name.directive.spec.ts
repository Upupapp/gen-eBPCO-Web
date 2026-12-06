import { capitalizeName } from './capitalize-name.directive';

describe('capitalizeName', () => {
  it('capitalizes the first letter of a single word', () => {
    expect(capitalizeName('juan')).toBe('Juan');
  });

  it('capitalizes the first letter of every word, hyphens included', () => {
    expect(capitalizeName('juan dela cruz')).toBe('Juan Dela Cruz');
    expect(capitalizeName('mary-jane santos')).toBe('Mary-Jane Santos');
  });

  it('keeps mixed case exactly as typed, and re-cases ALL CAPS (owner decision ED-03)', () => {
    expect(capitalizeName('mcdonald')).toBe('Mcdonald');
    expect(capitalizeName('McDonald')).toBe('McDonald');
    expect(capitalizeName('de la Cruz')).toBe('de la Cruz');
    expect(capitalizeName('DELA CRUZ')).toBe('Dela Cruz');
    expect(capitalizeName('DE LOS SANTOS')).toBe('De Los Santos');
    expect(capitalizeName('PEÑA')).toBe('Peña');
    expect(capitalizeName("O'NEIL")).toBe("O'Neil");
    expect(capitalizeName('  jose   rizal ')).toBe('Jose Rizal');
  });

  it('capitalizes accented letters, not just plain a-z', () => {
    expect(capitalizeName('ñoño')).toBe('Ñoño');
  });

  it('is a no-op on an empty string', () => {
    expect(capitalizeName('')).toBe('');
  });
});
