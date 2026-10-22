import { ImportKind, SheetData, templateFor, toSheetData } from '../../core/domain/record-import';

/**
 * The spreadsheet, read in the officer's own browser with SheetJS -- loaded
 * only here, when an import window asks for it, so no other screen carries
 * its weight. Nothing is uploaded: the rows go to the server as text after the
 * officer has checked the columns.
 */

type SheetJs = typeof import('xlsx');

let sheetJs: Promise<SheetJs> | null = null;
function loadSheetJs(): Promise<SheetJs> {
  sheetJs ??= import('xlsx');
  return sheetJs;
}

export interface OpenedWorkbook {
  readonly fileName: string;
  /** SHA-256 of the file's bytes, hex; null where the browser offers no Web Crypto (an insecure origin). */
  readonly sha256: string | null;
  readonly sheetNames: readonly string[];
  /** Reads one sheet of it. */
  readonly sheet: (name: string) => SheetData;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string | null> {
  try {
    if (!globalThis.crypto?.subtle) return null;
    const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

/** A CSV saved by Excel on Windows is often not UTF-8: read it as UTF-8 when it is, else as Windows-1252 (ñ survives). */
function decodeText(buffer: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

export async function openWorkbook(file: File): Promise<OpenedWorkbook> {
  const XLSX = await loadSheetJs();
  const buffer = await file.arrayBuffer();
  const csv = /\.(csv|txt)$/i.test(file.name);
  // A CSV keeps every cell as written (raw): "0412" stays "0412" and a date
  // stays the text the officer chose an order for, rather than SheetJS's guess.
  const workbook = csv
    ? XLSX.read(decodeText(buffer), { type: 'string', raw: true })
    : XLSX.read(buffer, { type: 'array' });
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
  return {
    fileName: file.name,
    sha256: await sha256Hex(buffer),
    sheetNames: workbook.SheetNames,
    sheet: (name: string): SheetData => {
      const ws = workbook.Sheets[name];
      if (ws === undefined || ws['!ref'] === undefined) return { headers: [], rows: [], date1904 };
      const range = XLSX.utils.decode_range(ws['!ref']);
      // Twice: the value as stored (a date cell's serial) and as shown ("0412").
      const raw = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: true });
      const text = XLSX.utils.sheet_to_json<(string | null)[]>(ws, { header: 1, raw: false, defval: null, blankrows: true });
      return toSheetData(raw, text, range.s.r + 1, date1904);
    },
  };
}

/** The template as an .xlsx: the columns, one example row, and a sheet that says how to fill it. */
export async function downloadTemplateXlsx(kind: ImportKind, fileName: string, notes: readonly string[]): Promise<void> {
  const XLSX = await loadSheetJs();
  const { headers, example } = templateFor(kind);
  const ws = XLSX.utils.aoa_to_sheet([headers, example]);
  ws['!cols'] = headers.map((h) => ({ wch: Math.max(14, h.length + 2) }));
  const readMe = XLSX.utils.aoa_to_sheet([['How to fill this register'], [], ...notes.map((n) => [n])]);
  readMe['!cols'] = [{ wch: 110 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, kind === 'permits' ? 'Permits' : 'Businesses');
  XLSX.utils.book_append_sheet(wb, readMe, 'How to fill');
  XLSX.writeFile(wb, fileName);
}
