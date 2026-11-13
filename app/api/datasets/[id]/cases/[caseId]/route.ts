import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { computeCaseState, normalizeSeverity } from '@/lib/case-utils';
import { guardAdmin } from '@/lib/current-user';

function mapCase(row: Record<string, unknown>) {
  return {
    id: row.id,
    datasetId: row.dataset_id,
    sampleId: row.sample_id,
    messages: row.messages,
    targetTurn: row.target_turn,
    problemTypes: row.problem_types ?? [],
    severity: row.severity,
    labelComment: row.label_comment,
    expectedBehavior: row.expected_behavior,
    contextMode: row.context_mode,
    meta: row.meta,
    sessionId: row.session_id,
    annotator: row.annotator,
    reviewStatus: row.review_status,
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
  const messages = body.messages !== undefined ? (Array.isArray(body.messages) ? body.messages : []) : existing.messages;
  const targetTurn = body.targetTurn !== undefined ? body.targetTurn : existing.target_turn;
  const state = computeCaseState({
    hasMessages: Array.isArray(messages) && messages.length > 0,
    hasTargetTurn: Boolean(targetTurn && typeof targetTurn === 'object' && Object.keys(targetTurn).length > 0),
  });

  const sampleId = body.sampleId !== undefined ? String(body.sampleId).trim() : existing.sample_id;
  const problemTypes = body.problemTypes !== undefined
    ? (Array.isArray(body.problemTypes) ? body.problemTypes.map(String) : [])
    : (existing.problem_types ?? []);
  const severity = body.severity !== undefined ? normalizeSeverity(body.severity) : existing.severity;
  const labelComment = body.labelComment !== undefined ? (body.labelComment || null) : existing.label_comment;
  const expectedBehavior = body.expectedBehavior !== undefined ? (body.expectedBehavior || null) : existing.expected_behavior;
  const contextMode = body.contextMode !== undefined ? body.contextMode : existing.context_mode;
  const meta = body.meta !== undefined ? body.meta : existing.meta;
  const sessionId = body.sessionId !== undefined ? (body.sessionId || null)
    : (meta && typeof meta === 'object' && meta.session_id ? String(meta.session_id) : existing.session_id);
  const annotator = body.annotator !== undefined ? (body.annotator || null)
    : (meta && typeof meta === 'object' && meta.annotator ? String(meta.annotator) : existing.annotator);
  const reviewStatus = body.reviewStatus !== undefined ? (body.reviewStatus || null)
    : (meta && typeof meta === 'object' && meta.review ? String(meta.review) : existing.review_status);

  const updated = await queryOne<Record<string, unknown>>(
    `update jotl97ayswo1_cases
     set sample_id = $2,
         messages = $3::jsonb,
         target_turn = $4::jsonb,
         problem_types = $5,
         severity = $6,
         label_comment = $7,
         expected_behavior = $8,
         context_mode = $9,
         meta = $10::jsonb,
         session_id = $11,
         annotator = $12,
         review_status = $13,
         status = $14,
         testable = $15,
         updated_at = now()
     where id = $1
     returning *`,
    [
      caseId,
      sampleId,
      JSON.stringify(messages ?? []),
      JSON.stringify(targetTurn ?? {}),
      problemTypes,
      severity,
      labelComment,
      expectedBehavior,
      contextMode,
      JSON.stringify(meta ?? {}),
      sessionId,
      annotator,
      reviewStatus,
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
