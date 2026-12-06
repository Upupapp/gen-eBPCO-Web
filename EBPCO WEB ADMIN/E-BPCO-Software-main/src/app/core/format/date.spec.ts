import { formatDate, formatDateTime, manilaDay } from './date';

describe('The two date formats (design review, 4 Nov 2026)', () => {
  it('reads a day as "Nov 4, 2026", a plain day as written and a moment in Manila', () => {
    expect(formatDate('2026-11-04')).toBe('Nov 4, 2026');
    expect(formatDate(new Date('2026-11-04T08:00:00Z'))).toBe('Nov 4, 2026');
  });

  it('reads a moment as "Nov 4, 2026 · 4:00 PM"', () => {
    expect(formatDateTime(new Date('2026-11-04T08:00:00Z'))).toBe('Nov 4, 2026 · 4:00 PM');
  });

  it('keeps a fallback for nothing, and passes text that is not a date through', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate('', 'Pending')).toBe('Pending');
    expect(formatDate('Not yet submitted')).toBe('Not yet submitted');
    expect(formatDate('Item 1')).toBe('Item 1');
    expect(formatDateTime(undefined, 'Not set')).toBe('Not set');
  });
});

describe('manilaDay: the calendar day in the Philippines (30 Nov 2026)', () => {
  it('gives the Manila day for a moment between midnight and 8 AM Manila time, not the UTC day before', () => {
    // 01:40 on 30 Nov in Manila is 17:40 on 29 Nov in UTC.
    expect(manilaDay(new Date('2026-11-29T17:40:00Z'))).toBe('2026-11-30');
  });

  it('gives the same day as UTC later in the day, and rolls over at Manila midnight', () => {
    expect(manilaDay(new Date('2026-11-30T03:00:00Z'))).toBe('2026-11-30');
    expect(manilaDay(new Date('2026-11-30T15:59:59Z'))).toBe('2026-11-30');
    expect(manilaDay(new Date('2026-11-30T16:00:00Z'))).toBe('2026-12-01');
  });
});
