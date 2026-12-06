/**
 * The Admin Portal's one plural helper (standards round, 6 Dec 2026): no
 * more "1 officers", "1 records imported" or "(s)".
 */

/** "1 officer", "3 officers" (with thousands separators). */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
}

/** Just the word: "officer" for 1, "officers" otherwise. */
export function pluralWord(count: number, one: string, many = `${one}s`): string {
  return count === 1 ? one : many;
}
