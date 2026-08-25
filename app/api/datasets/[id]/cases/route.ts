import { NextResponse } from 'next/server';
import { queryOne, queryRows } from '@/lib/db';
import { computeCaseState, extractCaseIdFromJson } from '@/lib/case-utils';
import { guardAdmin, guardMember } from '@/lib/current-user';

function mapCase(row: Record<string, unknown>, includeJson = false) {
  return {
    id: row.id,
    datasetId: row.dataset_id,
    caseId: row.case_id,
    caseJson: includeJson ? row.case_json : Boolean(row.case_json),
    caseJsonFileName: row.case_json_file_name,
    csvLabel: row.csv_label,
    csvDescription: row.csv_description,
    csvGroundTruth: row.csv_ground_truth,
    csvSourceTraceUrl: row.csv_source_trace_url,
    csvCaseCategoryRaw: row.csv_case_category_raw,
    status: row.status,
    testable: row.testable,
    versionNo: row.version_no,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status');
  const label = searchParams.get('label');
  const search = searchParams.get('search');
  const includeJson = searchParams.get('includeJson') === '1';

  const conditions = ['dataset_id = $1'];
  const values: unknown[] = [id];
  if (status) {
    values.push(status);
    conditions.push(`status = $${values.length}`);
  }
  if (label) {
    values.push(label);
    conditions.push(`csv_label = $${values.length}`);
  }
  if (search) {
    values.push(`%${search.toLowerCase()}%`);
    conditions.push(`(lower(case_id) like $${values.length} or lower(coalesce(csv_description,'')) like $${values.length})`);
  }

  const rows = await queryRows<Record<string, unknown>>(
    `select * from jotl97ayswo1_cases where ${conditions.join(' and ')} order by case_id asc, version_no desc`,
    values
  );
  return NextResponse.json({ cases: rows.map((row) => mapCase(row, includeJson)) });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const body = await request.json();
  const caseJson = body.caseJson;
  const caseId = String(body.caseId || extractCaseIdFromJson(caseJson) || '').trim();
  if (!caseId) return NextResponse.json({ error: 'case_id is required in JSON or request body' }, { status: 400 });

  const existing = await queryOne<Record<string, unknown>>(
    `select * from jotl97ayswo1_cases where dataset_id = $1 and case_id = $2 order by version_no desc limit 1`,
    [id, caseId]
  );
  const state = computeCaseState({ hasJson: true, jsonValid: true, csvLabel: existing?.csv_case_category_raw ?? existing?.csv_label });
  const strategy = String(body.duplicateStrategy || 'overwrite');

  if (existing && strategy === 'skip') return NextResponse.json({ case: mapCase(existing), skipped: true });

  if (existing && strategy === 'version') {
    const nextVersion = Number(existing.version_no || 1) + 1;
    const created = await queryOne<Record<string, unknown>>(
      `insert into jotl97ayswo1_cases (dataset_id, case_id, case_json, case_json_file_name, csv_label, csv_description, csv_ground_truth, csv_source_trace_url, csv_case_category_raw, status, testable, version_no)
       values ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`,
      [id, caseId, JSON.stringify(caseJson), body.fileName || null, state.csvLabel, existing.csv_description || null, existing.csv_ground_truth || null, existing.csv_source_trace_url || null, existing.csv_case_category_raw || null, state.status, state.testable, nextVersion]
    );
    return NextResponse.json({ case: mapCase(created || {}) }, { status: 201 });
  }

  const row = existing
    ? await queryOne<Record<string, unknown>>(
        `update jotl97ayswo1_cases set case_json = $2::jsonb, case_json_file_name = $3, csv_label = $4, status = $5, testable = $6, updated_at = now() where id = $1 returning *`,
        [existing.id, JSON.stringify(caseJson), body.fileName || null, state.csvLabel, state.status, state.testable]
      )
    : await queryOne<Record<string, unknown>>(
        `insert into jotl97ayswo1_cases (dataset_id, case_id, case_json, case_json_file_name, status, testable)
         values ($1,$2,$3::jsonb,$4,'missing_label',false) returning *`,
        [id, caseId, JSON.stringify(caseJson), body.fileName || null]
      );

  return NextResponse.json({ case: mapCase(row || {}) }, { status: existing ? 200 : 201 });
}
