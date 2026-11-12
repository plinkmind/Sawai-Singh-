// ─────────────────────────────────────────────────────────────
// CSV helpers — used by every "Download CSV" button in the app.
//
//   downloadCsv('leads.csv', [
//     { header: 'Name',  value: (row) => row.name },
//     { header: 'Email', value: (row) => row.email },
//   ], rows);
//
// The file opens correctly in Excel, Google Sheets and Numbers:
//   • UTF-8 with a BOM, so ₹ and Hindi text show properly in Excel
//   • every cell quoted, so commas and new lines inside text are safe
//   • cells that start with = @ + - are neutralised, so a scraped title
//     can't run as a spreadsheet formula (phone numbers like +91… are kept)
// ─────────────────────────────────────────────────────────────

// a leading + or - is only allowed when the rest is a plain number / phone (+91-98290-12345)
const FORMULA_START = /^[=@\t\r]|^[+-](?![\d\s()-]*$)/;

/** One CSV cell: quoted, escaped and safe to open in a spreadsheet. */
export function csvCell(value) {
  let text = value == null ? '' : Array.isArray(value) ? value.join(', ') : String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Turn rows into CSV text using a list of { header, value(row) } columns. */
export function toCsv(columns, rows) {
  const head = columns.map((c) => csvCell(c.header)).join(',');
  const body = rows.map((row) => columns.map((c) => csvCell(c.value(row))).join(','));
  return [head, ...body].join('\r\n');
}

/** Build the CSV and make the browser download it. */
export function downloadCsv(filename, columns, rows) {
  const blob = new Blob(['﻿', toCsv(columns, rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "plinkmind-leads-2026-11-05.csv" */
export const datedFilename = (name) => `plinkmind-${name}-${new Date().toISOString().slice(0, 10)}.csv`;

/** Date as "5 Nov 2026" for spreadsheets (empty when missing). */
export const csvDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
