/** Download a one-column CSV containing case IDs. Intended for browser-side callers. */
export function downloadCaseIdsCsv(caseIds: string[], filenameBase: string) {
  if (caseIds.length === 0) return false;

  const csvCell = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const csv = ['case_id', ...caseIds].map(csvCell).join('\r\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const safeBase = filenameBase.trim().replace(/[\\/:*?"<>|]/g, '_') || 'cases';
  anchor.href = url;
  anchor.download = `${safeBase}_case_ids.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  return true;
}
