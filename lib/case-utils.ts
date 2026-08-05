import { parseCaseLabel, type CaseLabel } from './model-gateway';
import type { CaseStatus } from './prompt-eval-types';

export interface CsvCaseRow {
  case_id: string;
  description?: string;
  ground_truth?: string;
  source_trace_url?: string;
  case_category?: string;
}

export function normalizeTags(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value.split(/[，,;；\n]/).map((item) => item.trim()).filter(Boolean);
  }
  return [];
}

export function normalizeCaseLabel(value: unknown): Exclude<CaseLabel, 'unknown'> | null {
  const parsed = parseCaseLabel(String(value ?? ''));
  return parsed === 'unknown' ? null : parsed;
}

export function computeCaseState(input: { hasJson: boolean; jsonValid?: boolean; csvLabel?: unknown }) {
  const label = normalizeCaseLabel(input.csvLabel);
  let status: CaseStatus = 'ready';

  if (input.hasJson && input.jsonValid === false) status = 'invalid_json';
  else if (!input.hasJson) status = 'missing_json';
  else if (input.csvLabel === undefined || input.csvLabel === null || String(input.csvLabel).trim() === '') status = 'missing_label';
  else if (!label) status = 'invalid_label';

  return {
    csvLabel: label,
    status,
    testable: status === 'ready',
  };
}

export function extractCaseIdFromJson(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const maybeCaseId = (value as { case_id?: unknown; caseId?: unknown }).case_id ?? (value as { caseId?: unknown }).caseId;
  const caseId = String(maybeCaseId ?? '').trim();
  return caseId || null;
}

export function safeJsonParse(text: string) {
  try {
    return { ok: true as const, value: JSON.parse(text), error: null };
  } catch (error) {
    return { ok: false as const, value: null, error: error instanceof Error ? error.message : 'JSON parse failed' };
  }
}

function parseCsvLine(line: string) {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const next = line[index + 1];

    if (char === '"' && inQuotes && next === '"') {
      current += '"';
      index += 1;
      continue;
    }

    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }

    if (char === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
      continue;
    }

    current += char;
  }

  cells.push(current.trim());
  return cells;
}

export function parseCsv(text: string): CsvCaseRow[] {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n').filter((line) => line.trim());
  if (lines.length === 0) return [];

  const headers = parseCsvLine(lines[0]).map((header) => header.trim());
  return lines.slice(1).map((line) => {
    const cells = parseCsvLine(line);
    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      row[header] = cells[index] ?? '';
    });
    return row as unknown as CsvCaseRow;
  }).filter((row) => String(row.case_id ?? '').trim());
}

export function toJson(value: unknown) {
  return JSON.stringify(value ?? null);
}
