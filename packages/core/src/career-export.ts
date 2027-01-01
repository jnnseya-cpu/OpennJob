/**
 * JH-16 — CSV snapshot helper. Pure and deterministic. It escapes spreadsheet formula injection:
 * any value beginning with a formula-sensitive character (= + - @, tab or CR) is prefixed with a
 * single quote so a spreadsheet treats it as text, never a formula. Standard CSV quoting is applied
 * for commas, quotes and newlines. No personal data is added here beyond what the caller passes.
 */

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function escapeCsvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (FORMULA_PREFIX.test(s)) s = `'${s}`; // neutralise formula injection
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function rowsToCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.map(escapeCsvCell).join(','))];
  return lines.join('\r\n');
}
