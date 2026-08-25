import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { computeCaseState } from '@/lib/case-utils';
import { guardAdmin } from '@/lib/current-user';

function mapCase(row: Record<string, unknown>) {
  return {
    id: row.id,
    datasetId: row.dataset_id,
    caseId: row.case_id,
    caseJson: row.case_json,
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

// caseId here is the row primary key (uuid)
export async function PUT(request: Request, { params }: { params: Promise<{ id: string; caseId: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id, caseId } = await params;
  const body = await request.json();

  const existing = await queryOne<Record<string, unknown>>(
    'select * from jotl97ayswo1_cases where id = $1 and dataset_id = $2',
    [caseId, id]
  );
  if (!existing) return NextResponse.json({ error: 'Case not found' }, { status: 404 });

  // Resolve incoming values, falling back to existing when not provided
  let caseJson = existing.case_json;
  let jsonValid = true;
  if (body.caseJson !== undefined) {
    if (typeof body.caseJson === 'string') {
      try {
        caseJson = JSON.parse(body.caseJson);
      } catch {
        return NextResponse.json({ error: 'caseJson 不是合法的 JSON' }, { status: 400 });
      }
    } else {
      caseJson = body.caseJson;
    }
  }
  const hasJson = caseJson !== null && caseJson !== undefined;

  const rawLabel = body.csvLabel !== undefined ? body.csvLabel : (existing.csv_case_category_raw ?? existing.csv_label);
  const state = computeCaseState({ hasJson, jsonValid, csvLabel: rawLabel });

  const businessCaseId = body.businessCaseId !== undefined ? String(body.businessCaseId).trim() : existing.case_id;
  const csvDescription = body.csvDescription !== undefined ? (body.csvDescription || null) : existing.csv_description;
  const csvGroundTruth = body.csvGroundTruth !== undefined ? (body.csvGroundTruth || null) : existing.csv_ground_truth;
  const csvSourceTraceUrl = body.csvSourceTraceUrl !== undefined ? (body.csvSourceTraceUrl || null) : existing.csv_source_trace_url;
  const csvCaseCategoryRaw = body.csvLabel !== undefined ? (body.csvLabel || null) : existing.csv_case_category_raw;

  const updated = await queryOne<Record<string, unknown>>(
    `update jotl97ayswo1_cases
     set case_id = $2,
         case_json = $3::jsonb,
         csv_label = $4,
         csv_description = $5,
         csv_ground_truth = $6,
         csv_source_trace_url = $7,
         csv_case_category_raw = $8,
         status = $9,
         testable = $10,
         updated_at = now()
     where id = $1
     returning *`,
    [
      caseId,
      businessCaseId,
      JSON.stringify(caseJson ?? null),
      state.csvLabel,
      csvDescription,
      csvGroundTruth,
      csvSourceTraceUrl,
      csvCaseCategoryRaw,
      state.status,
      state.testable,
    ]
  );

  return NextResponse.json({ case: mapCase(updated || {}) });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string; caseId: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id, caseId } = await params;
  const deleted = await queryOne<Record<string, unknown>>(
    'delete from jotl97ayswo1_cases where id = $1 and dataset_id = $2 returning id',
    [caseId, id]
  );
  if (!deleted) return NextResponse.json({ error: 'Case not found' }, { status: 404 });
  return NextResponse.json({ success: true });
}
