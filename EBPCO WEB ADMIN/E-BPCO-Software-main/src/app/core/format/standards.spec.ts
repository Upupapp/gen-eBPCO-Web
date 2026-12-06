import { addressLine, barangayLabel } from './address';
import { formatDate, formatDateTime, formatTime, manilaDayOf, manilaYear, paperDate, timeAgo } from './date';
import { EMPTY, orDash } from './empty';
import { formatCount, formatPeso, formatPesoAmount, parsePeso } from './money';
import {
  displayNameOf, officialNameOf, personName, personSortName, sortedNameOf, tidyNamePart,
} from './person-name';
import { PERSON_NAME_CASES } from './person-names.fixture';
import { formatLandline, formatMobile, normalizeMobile } from './phone';
import { plural, pluralWord } from './plural';

describe('Standards round (6 Dec 2026): one helper per standard', () => {
  describe('names: the shared fixture', () => {
    for (const c of PERSON_NAME_CASES) {
      const parts = { firstName: c.saved.first, middleName: c.saved.middle, lastName: c.saved.last, suffix: c.saved.suffix };
      it(`formats ${c.display}`, () => {
        expect(displayNameOf(parts)).toBe(c.display);
        expect(sortedNameOf(parts)).toBe(c.sorted);
        expect(officialNameOf(parts)).toBe(c.official);
      });
      it(`tidies the typed first and last name of ${c.display} as the server saves them`, () => {
        expect(tidyNamePart(c.in.first)).toBe(c.saved.first);
        expect(tidyNamePart(c.in.last)).toBe(c.saved.last);
      });
    }

    it('prefers the server\'s name and nameSort, and builds them from the parts for an older API', () => {
      expect(personName({ name: 'Juan S. Dela Cruz Jr.', firstName: 'x', lastName: 'y' })).toBe('Juan S. Dela Cruz Jr.');
      expect(personName({ firstName: 'Juan', middleName: 'Santos', lastName: 'Dela Cruz' })).toBe('Juan S. Dela Cruz');
      expect(personName({})).toBe(EMPTY);
      expect(personSortName({ nameSort: 'Dela Cruz, Juan' })).toBe('Dela Cruz, Juan');
      expect(personSortName({ firstName: 'Juan', lastName: 'Dela Cruz', suffix: 'Jr.' })).toBe('Dela Cruz, Juan Jr.');
      expect(personSortName({ name: 'Juan Dela Cruz' })).toBe('Juan Dela Cruz');
    });
  });

  describe('mobiles', () => {
    it('stores 09XXXXXXXXX from any PH typing', () => {
      for (const typed of ['09171234567', '+63 917 123 4567', '639171234567', '9171234567', '0917-123-4567', '0917.123.4567']) {
        expect(normalizeMobile(typed)).toBe('09171234567');
      }
      expect(normalizeMobile('Not provided')).toBeNull();
      expect(normalizeMobile('12345')).toBeNull();
    });

    it('shows "0917 123 4567", "—" for nothing, and anything else as stored', () => {
      expect(formatMobile('+639171234567')).toBe('0917 123 4567');
      expect(formatMobile('')).toBe('—');
      expect(formatMobile(null)).toBe('—');
      expect(formatMobile('ask at the desk')).toBe('ask at the desk');
      expect(formatLandline('0561234567')).toBe('(056) 123 4567');
    });
  });

  describe('money', () => {
    it('reads "₱1,234.00" from centavos, "—" for none', () => {
      expect(formatPeso(123400)).toBe('₱1,234.00');
      expect(formatPeso(5)).toBe('₱0.05');
      expect(formatPeso(null)).toBe('—');
      expect(formatPeso(undefined, 'Pending')).toBe('Pending');
      expect(formatPesoAmount('1234.5')).toBe('₱1,234.50');
    });

    it('parses what an officer types, refusing blank and more than 2 decimals', () => {
      expect(parsePeso('1,234.5')).toBe(123450);
      expect(parsePeso('₱ 1234.50')).toBe(123450);
      expect(parsePeso('1234')).toBe(123400);
      expect(parsePeso('')).toBeNull();
      expect(parsePeso('1.234')).toBeNull();
      expect(parsePeso('-5')).toBeNull();
      expect(formatCount(1234567)).toBe('1,234,567');
    });
  });

  describe('dates: Manila, whatever the browser zone', () => {
    it('reads a moment in Manila: 17:40 UTC on 29 Nov is 1:40 AM on 30 Nov', () => {
      expect(formatDate('2026-11-29T17:40:00Z')).toBe('Nov 30, 2026');
      expect(formatDateTime('2026-11-29T17:40:00Z')).toBe('Nov 30, 2026 · 1:40 AM');
      expect(formatTime('2026-11-04T08:00:00Z')).toBe('4:00 PM');
      expect(manilaDayOf('2026-11-29T17:40:00Z')).toBe('2026-11-30');
      expect(manilaYear(new Date('2026-12-31T16:30:00Z'))).toBe(2027);
    });

    it('keeps a plain day as written, with no time', () => {
      expect(formatDate('2026-11-04')).toBe('Nov 4, 2026');
      expect(formatDateTime('2026-11-04')).toBe('Nov 4, 2026');
      expect(paperDate('2026-12-06')).toBe('December 6, 2026');
      expect(formatDate('2026-02-30')).toBe('2026-02-30');
    });

    it('says how long ago, then switches to the date', () => {
      const now = new Date('2026-12-06T04:00:00Z');
      expect(timeAgo('2026-12-06T03:59:40Z', now)).toBe('Just now');
      expect(timeAgo('2026-12-06T03:55:00Z', now)).toBe('5 min ago');
      expect(timeAgo('2026-12-06T01:00:00Z', now)).toBe('3 hours ago');
      expect(timeAgo('2026-12-05T04:00:00Z', now)).toBe('Yesterday');
      expect(timeAgo('2026-10-22T04:00:00Z', now)).toBe('Oct 22, 2026');
    });
  });

  describe('plurals, empty values and addresses', () => {
    it('says "1 officer" and "3 officers"', () => {
      expect(plural(1, 'officer')).toBe('1 officer');
      expect(plural(3, 'officer')).toBe('3 officers');
      expect(plural(2, 'business', 'businesses')).toBe('2 businesses');
      expect(pluralWord(1, 'record')).toBe('record');
    });

    it('shows "—" for an empty value', () => {
      expect(orDash('  ')).toBe('—');
      expect(orDash(null)).toBe('—');
      expect(orDash(' Poblacion ')).toBe('Poblacion');
    });

    it('writes "Brgy. X" in lists and "Barangay X" on papers', () => {
      expect(barangayLabel('Poblacion')).toBe('Brgy. Poblacion');
      expect(barangayLabel('Barangay Poblacion', 'paper')).toBe('Barangay Poblacion');
      expect(addressLine({ street: 'Purok 2', barangay: 'Brgy. Aguila', city: 'San Jose', province: 'Batangas' }))
        .toBe('Purok 2, Brgy. Aguila, San Jose, Batangas');
      expect(addressLine({ street: '', barangay: null })).toBe('—');
    });
  });
});
