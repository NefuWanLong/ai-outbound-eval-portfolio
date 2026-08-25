import { NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { computeCaseState, parseCsv } from '@/lib/case-utils';
import { guardAdmin } from '@/lib/current-user';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const form = await request.formData();
  const file = form.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'CSV file is required' }, { status: 400 });

  const rows = parseCsv(await file.text());
  const report = {
    total: rows.length,
    success: 0,
    errors: [] as Array<{ caseId?: string; error: string }>,
    missingJson: 0,
    invalidLabel: 0,
    items: [] as Array<Record<string, unknown>>,
  };

  for (const row of rows) {
    const caseId = String(row.case_id || '').trim();
    if (!caseId) continue;

    const rawLabel = row.case_category;
    const labelState = computeCaseState({ hasJson: true, csvLabel: rawLabel });
    const existing = await queryOne<Record<string, unknown>>(
      'select * from jotl97ayswo1_cases where dataset_id = $1 and case_id = $2 order by version_no desc limit 1',
      [id, caseId]
    );
    const hasJson = Boolean(existing?.case_json);
    const finalState = computeCaseState({ hasJson, jsonValid: true, csvLabel: rawLabel });

    if (!hasJson) report.missingJson += 1;
    if (labelState.status === 'invalid_label') report.invalidLabel += 1;

    const correctAnswer = row.description || null;
    const note = row.ground_truth || null;

    try {
      if (existing) {
        await query(
          `update jotl97ayswo1_cases set csv_label = $2, csv_description = $3, csv_ground_truth = $4, csv_source_trace_url = $5, csv_case_category_raw = $6, status = $7, testable = $8, updated_at = now() where id = $1`,
          [existing.id, finalState.csvLabel, correctAnswer, note, row.source_trace_url || null, rawLabel || null, finalState.status, finalState.testable]
        );
      } else {
        await query(
          `insert into jotl97ayswo1_cases (dataset_id, case_id, csv_label, csv_description, csv_ground_truth, csv_source_trace_url, csv_case_category_raw, status, testable)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [id, caseId, finalState.csvLabel, correctAnswer, note, row.source_trace_url || null, rawLabel || null, finalState.status, finalState.testable]
        );
      }
      report.success += 1;
      report.items.push({ caseId, status: finalState.status, label: finalState.csvLabel, answer: correctAnswer });
    } catch (error) {
      report.errors.push({ caseId, error: error instanceof Error ? error.message : 'CSV row import failed' });
    }
  }

  await query(
    `insert into jotl97ayswo1_import_batches (dataset_id, import_type, duplicate_strategy, total_count, success_count, error_count, report)
     values ($1,'csv','overwrite',$2,$3,$4,$5::jsonb)`,
    [id, report.total, report.success, report.errors.length, JSON.stringify(report)]
  );
  return NextResponse.json({ report });
}
