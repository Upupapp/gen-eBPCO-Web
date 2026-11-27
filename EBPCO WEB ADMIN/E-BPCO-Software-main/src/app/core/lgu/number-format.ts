/**
 * The LGU's number formats (docs/LGU-SETTINGS.md "Number formats"): literal
 * text with `{PREFIX}`, `{LGU}`, `{YYYY}`/`{YY}` and `{SEQ:n}`. The server
 * issues the numbers; this only renders examples and checks a format with the
 * server's own rules before it is sent, so a refusal is a rare surprise.
 */

export type NumberFormatKind = 'permit' | 'application' | 'orderOfPayment';

export interface FormatValues {
  readonly prefix?: string;
  readonly shortCode?: string;
  readonly year?: number;
  readonly seq?: number;
}

/** The longest national permit prefix, used to bound a format's expanded length. */
const LONGEST_PREFIX = 'FSEC';
const MAX_EXPANDED = 40;
const TOKEN = /\{([A-Z]+)(?::(\d+))?\}/g;

/** The current year in the Philippines (UTC+8). */
export function philippineYear(now: Date = new Date()): number {
  return new Date(now.getTime() + 8 * 3_600_000).getUTCFullYear();
}

/** A number in this format: `{PREFIX}-{YYYY}-{SEQ:6}` with BP, 2026, 1 → `BP-2026-000001`. */
export function expandFormat(format: string, values: FormatValues = {}): string {
  const year = values.year ?? philippineYear();
  const seq = values.seq ?? 1;
  return format.replace(TOKEN, (whole, name: string, width?: string) => {
    switch (name) {
      case 'PREFIX': return values.prefix ?? 'BP';
      case 'LGU': return values.shortCode ?? '';
      case 'YYYY': return String(year);
      case 'YY': return String(year % 100).padStart(2, '0');
      case 'SEQ': return String(seq).padStart(Number(width ?? 1), '0');
      default: return whole;
    }
  });
}

/**
 * What is wrong with a format, in a sentence for the Settings page; null when
 * nothing is. The same rules the API applies: one `{SEQ:n}` (n 4 to 8), one
 * year token, `{PREFIX}` in the permit format and only there, `{LGU}` only
 * with a short code, literal `A-Z 0-9 - /`, at most 40 characters expanded.
 */
export function formatProblem(format: string, kind: NumberFormatKind, shortCode: string): string | null {
  const value = format.trim();
  if (value === '') return 'Enter a format.';
  const tokens = [...value.matchAll(TOKEN)];
  for (const token of tokens) {
    const name = token[1];
    if (name === 'SEQ') {
      const width = Number(token[2] ?? NaN);
      if (!(width >= 4 && width <= 8)) return 'Write the counter as {SEQ:n}, with n from 4 to 8.';
    } else if (!['PREFIX', 'LGU', 'YYYY', 'YY'].includes(name) || token[2] !== undefined) {
      return `${token[0]} is not a token this format can use.`;
    }
  }
  const count = (name: string): number => tokens.filter((t) => t[1] === name).length;
  if (count('SEQ') !== 1) return 'Use the counter {SEQ:n} exactly once.';
  if (count('YYYY') + count('YY') !== 1) return 'Use exactly one year, {YYYY} or {YY}: counters restart every year.';
  if (kind === 'permit' && count('PREFIX') !== 1) return 'The permit format must contain {PREFIX} once: counters are kept per permit type.';
  if (kind !== 'permit' && count('PREFIX') > 0) return '{PREFIX} belongs only in the permit format.';
  if (count('LGU') > 0 && shortCode.trim() === '') return 'Set a short code before using {LGU}.';
  const literal = value.replace(TOKEN, '');
  if (!/^[A-Z0-9\-/]*$/.test(literal)) return 'Outside the tokens, use only capital letters, digits, - and /.';
  const longest = expandFormat(value, { prefix: LONGEST_PREFIX, shortCode: shortCode || 'XXXXXX', seq: 0 });
  if (longest.length > MAX_EXPANDED) return `Numbers in this format would be ${longest.length} characters; the limit is ${MAX_EXPANDED}.`;
  return null;
}
