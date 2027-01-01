import { describe, expect, it } from 'vitest';
import { escapeCsvCell, rowsToCsv } from '../src';

/** JH-16 CSV snapshot. Neutralises spreadsheet formula injection and quotes correctly. */

describe('escapeCsvCell', () => {
  it('neutralises formula-sensitive leading characters', () => {
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell('+1')).toBe("'+1");
    expect(escapeCsvCell('-1')).toBe("'-1");
    expect(escapeCsvCell('@cmd')).toBe("'@cmd");
  });
  it('quotes commas, quotes and newlines', () => {
    expect(escapeCsvCell('a,b')).toBe('"a,b"');
    expect(escapeCsvCell('he said "hi"')).toBe('"he said ""hi"""');
    expect(escapeCsvCell('ordinary')).toBe('ordinary');
  });
});

describe('rowsToCsv', () => {
  it('joins headers and rows with CRLF and escapes each cell', () => {
    const csv = rowsToCsv(['employer', 'note'], [['Example Ltd', '=BAD()'], ['A, B', 'ok']]);
    expect(csv).toBe('employer,note\r\nExample Ltd,\'=BAD()\r\n"A, B",ok');
  });
});
