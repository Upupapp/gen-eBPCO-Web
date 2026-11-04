import { formatDate, formatDateTime } from './date';

describe('The two date formats (design review, 4 Nov 2026)', () => {
  it('reads a day as "Nov 4, 2026", a plain day in local time', () => {
    expect(formatDate('2026-11-04')).toBe('Nov 4, 2026');
    expect(formatDate(new Date(2026, 10, 4, 16, 0))).toBe('Nov 4, 2026');
  });

  it('reads a moment as "Nov 4, 2026 · 4:00 PM"', () => {
    expect(formatDateTime(new Date(2026, 10, 4, 16, 0))).toBe('Nov 4, 2026 · 4:00 PM');
  });

  it('keeps a fallback for nothing, and passes text that is not a date through', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate('', 'Pending')).toBe('Pending');
    expect(formatDate('Not yet submitted')).toBe('Not yet submitted');
    expect(formatDate('Item 1')).toBe('Item 1');
    expect(formatDateTime(undefined, 'Not set')).toBe('Not set');
  });
});
