import { NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { computeCaseState, parseCsv } from '@/lib/case-utils';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const form = await request.formData();
  const file = form.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'CSV file is required' }, { status: 400 });

  const rows = parseCsv(await file.text());
  const report = { total: rows.length, success: 0, errors: 0, missingJson: 0, invalidLabel: 0, items: [] as Array<Record<string, unknown>> };

  for (const row of rows) {
    const caseId = String(row.case_id || '').trim();
    if (!caseId) continue;
    const state = computeCaseState({ hasJson: true, csvLabel: row.case_category });
    const existing = await queryOne<Record<string, unknown>>(
      'select * from jotl97ayswo1_cases where dataset_id = $1 and case_id = $2 order by version_no desc limit 1',
      [id, caseId]
    );
    const hasJson = Boolean(existing?.case_json);
    const finalState = computeCaseState({ hasJson, jsonValid: true, csvLabel: row.case_category });
    if (!hasJson) report.missingJson += 1;
    if (state.status === 'invalid_label') report.invalidLabel += 1;

    if (existing) {
      await query(
        `update jotl97ayswo1_cases set csv_label = $3, csv_description = $4, csv_ground_truth = $5, csv_source_trace_url = $6, csv_case_category_raw = $7, status = $8, testable = $9, updated_at = now() where id = $1`,
        [existing.id, id, finalState.csvLabel, row.ground_truth || null, row.description || null, row.source_trace_url || null, row.case_category || null, finalState.status, finalState.testable]
      );
    } else {
      await query(
        `insert into jotl97ayswo1_cases (dataset_id, case_id, csv_label, csv_description, csv_ground_truth, csv_source_trace_url, csv_case_category_raw, status, testable)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, caseId, finalState.csvLabel, row.ground_truth || null, row.description || null, row.source_trace_url || null, row.case_category || null, finalState.status, finalState.testable]
      );
    }
    report.success += 1;
    report.items.push({ caseId, status: finalState.status, label: finalState.csvLabel, answer: row.description || null });
  }

  await query(
    `insert into jotl97ayswo1_import_batches (dataset_id, import_type, duplicate_strategy, total_count, success_count, error_count, report)
     values ($1,'csv','overwrite',$2,$3,$4,$5::jsonb)`,
    [id, report.total, report.success, report.errors, JSON.stringify(report)]
  );
  return NextResponse.json({ report });
}
