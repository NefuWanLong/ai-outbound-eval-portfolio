import { NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { computeCaseState, extractCaseIdFromJson, safeJsonParse } from '@/lib/case-utils';
import { guardAdmin } from '@/lib/current-user';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const form = await request.formData();
  const strategy = String(form.get('duplicateStrategy') || 'overwrite') as 'overwrite' | 'skip' | 'version';
  const files = form.getAll('files').filter((item): item is File => item instanceof File);
  const report = { total: files.length, success: 0, errors: 0, skipped: 0, versioned: 0, items: [] as Array<Record<string, unknown>> };

  for (const file of files) {
    if (!file.name.toLowerCase().endsWith('.json')) continue;
    const text = await file.text();
    const parsed = safeJsonParse(text);
    if (!parsed.ok) {
      report.errors += 1;
      report.items.push({ fileName: file.name, status: 'invalid_json', error: parsed.error });
      continue;
    }
    const caseId = extractCaseIdFromJson(parsed.value);
    if (!caseId) {
      report.errors += 1;
      report.items.push({ fileName: file.name, status: 'invalid_json', error: 'missing case_id' });
      continue;
    }

    const existing = await queryOne<Record<string, unknown>>(
      'select * from jotl97ayswo1_cases where dataset_id = $1 and case_id = $2 order by version_no desc limit 1',
      [id, caseId]
    );
    if (existing && strategy === 'skip') {
      report.skipped += 1;
      report.items.push({ fileName: file.name, caseId, status: 'skipped' });
      continue;
    }

    const state = computeCaseState({ hasJson: true, jsonValid: true, csvLabel: existing?.csv_case_category_raw ?? existing?.csv_label });
    if (existing && strategy === 'version') {
      await query(
        `insert into jotl97ayswo1_cases (dataset_id, case_id, case_json, case_json_file_name, csv_label, csv_description, csv_ground_truth, csv_source_trace_url, csv_case_category_raw, status, testable, version_no)
         values ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [id, caseId, JSON.stringify(parsed.value), file.name, state.csvLabel, existing.csv_description || null, existing.csv_ground_truth || null, existing.csv_source_trace_url || null, existing.csv_case_category_raw || null, state.status, state.testable, Number(existing.version_no || 1) + 1]
      );
      report.versioned += 1;
    } else if (existing) {
      await query(
        `update jotl97ayswo1_cases set case_json = $2::jsonb, case_json_file_name = $3, csv_label = $4, status = $5, testable = $6, updated_at = now() where id = $1`,
        [existing.id, JSON.stringify(parsed.value), file.name, state.csvLabel, state.status, state.testable]
      );
    } else {
      await query(
        `insert into jotl97ayswo1_cases (dataset_id, case_id, case_json, case_json_file_name, status, testable)
         values ($1,$2,$3::jsonb,$4,'missing_label',false)`,
        [id, caseId, JSON.stringify(parsed.value), file.name]
      );
    }
    report.success += 1;
    report.items.push({ fileName: file.name, caseId, status: 'success' });
  }

  await query(
    `insert into jotl97ayswo1_import_batches (dataset_id, import_type, duplicate_strategy, total_count, success_count, error_count, report)
     values ($1,'json_folder',$2,$3,$4,$5,$6::jsonb)`,
    [id, strategy, report.total, report.success, report.errors, JSON.stringify(report)]
  );
  return NextResponse.json({ report });
}
