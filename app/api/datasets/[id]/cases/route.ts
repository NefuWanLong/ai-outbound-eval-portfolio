import { NextResponse } from 'next/server';
import { queryOne, queryRows } from '@/lib/db';
import { computeCaseState, normalizeSeverity, hasTargetTurnContent } from '@/lib/case-utils';
import { guardAdmin, guardMember } from '@/lib/current-user';
import { isLocalMockMode, mockCases } from '@/lib/mock-data';

function mapCase(row: Record<string, unknown>, includeDetail = false) {
  return {
    id: row.id,
    datasetId: row.dataset_id,
    sampleId: row.sample_id,
    messages: includeDetail ? row.messages : undefined,
    targetTurn: includeDetail ? row.target_turn : undefined,
    problemTypes: row.problem_types ?? [],
    severity: row.severity,
    labelComment: row.label_comment,
    expectedBehavior: row.expected_behavior,
    contextMode: row.context_mode,
    meta: includeDetail ? row.meta : undefined,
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

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  if (isLocalMockMode()) {
    const { searchParams } = new URL(request.url);
    const cases = mockCases(id).filter((item) => {
      const status = searchParams.get('status');
      const severity = searchParams.get('severity');
      const problemType = searchParams.get('problemType');
      const search = searchParams.get('search')?.toLowerCase();
      return (!status || item.status === status) && (!severity || item.severity === severity) && (!problemType || item.problemTypes.some((type) => type === problemType)) && (!search || `${item.sampleId} ${item.labelComment}`.toLowerCase().includes(search));
    });
    const problemTypeCounts = Object.fromEntries(mockCases(id).flatMap((item) => item.problemTypes).map((type) => [type, mockCases(id).filter((item) => item.problemTypes.includes(type)).length]));
    return NextResponse.json({ cases, problemTypeCounts });
  }
  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status');
  const severity = searchParams.get('severity');
  const problemType = searchParams.get('problemType');
  const sessionId = searchParams.get('sessionId');
  const annotator = searchParams.get('annotator');
  const reviewStatus = searchParams.get('reviewStatus');
  const search = searchParams.get('search');
  const includeDetail = searchParams.get('includeDetail') === '1';

  const conditions = ['dataset_id = $1'];
  const values: unknown[] = [id];
  if (status) {
    values.push(status);
    conditions.push(`status = $${values.length}`);
  }
  if (severity) {
    values.push(severity);
    conditions.push(`severity = $${values.length}`);
  }
  if (problemType) {
    values.push(problemType);
    conditions.push(`$${values.length} = ANY(problem_types)`);
  }
  if (sessionId) {
    values.push(sessionId);
    conditions.push(`session_id = $${values.length}`);
  }
  if (annotator) {
    values.push(annotator);
    conditions.push(`annotator = $${values.length}`);
  }
  if (reviewStatus) {
    values.push(reviewStatus);
    conditions.push(`review_status = $${values.length}`);
  }
  if (search) {
    values.push(`%${search.toLowerCase()}%`);
    conditions.push(`(lower(sample_id) like $${values.length} or lower(coalesce(label_comment,'')) like $${values.length})`);
  }

  const rows = await queryRows<Record<string, unknown>>(
    `select * from jotl97ayswo1_cases where ${conditions.join(' and ')} order by sample_id asc, version_no desc`,
    values
  );

  // 问题类型去重全集：来自该数据集全部 case 实际存储的 problem_types（不受当前筛选影响），
  // 并附带每个类型的 case 数量。字典表可能滞后于标注数据（case 里存在字典外的自由文本类型），
  // 筛选项必须以实际数据为准。
  const ptRows = await queryRows<{ pt: string; n: string }>(
    `select pt, count(*)::text as n
     from jotl97ayswo1_cases c, unnest(c.problem_types) as pt
     where c.dataset_id = $1
     group by pt`,
    [id]
  );
  const problemTypeCounts: Record<string, number> = {};
  for (const r of ptRows) {
    if (r.pt) problemTypeCounts[r.pt] = Number(r.n) || 0;
  }

  return NextResponse.json({
    cases: rows.map((row) => mapCase(row, includeDetail)),
    problemTypeCounts,
  });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const body = await request.json();

  const sampleId = String(body.sampleId || '').trim();
  if (!sampleId) return NextResponse.json({ error: 'sampleId is required' }, { status: 400 });

  const messages = Array.isArray(body.messages) ? body.messages : [];
  const targetTurn = body.targetTurn ?? {};
  const state = computeCaseState({
    hasMessages: messages.length > 0,
    hasTargetTurn: hasTargetTurnContent(targetTurn),
  });

  const existing = await queryOne<Record<string, unknown>>(
    `select * from jotl97ayswo1_cases where dataset_id = $1 and sample_id = $2 order by version_no desc limit 1`,
    [id, sampleId]
  );
  const strategy = String(body.duplicateStrategy || 'overwrite');

  if (existing && strategy === 'skip') return NextResponse.json({ case: mapCase(existing), skipped: true });

  const problemTypes = Array.isArray(body.problemTypes) ? body.problemTypes.map(String) : [];
  const severity = normalizeSeverity(body.severity);
  const labelComment = body.labelComment ?? body.comment ?? null;
  const expectedBehavior = body.expectedBehavior ?? null;
  const contextMode = body.contextMode ?? 'full';
  const meta = body.meta ?? {};
  const sessionId = meta.session_id ? String(meta.session_id) : (body.sessionId ?? null);
  const annotator = meta.annotator ? String(meta.annotator) : (body.annotator ?? null);
  const reviewStatus = meta.review ? String(meta.review) : (body.reviewStatus ?? null);

  if (existing && strategy === 'version') {
    const nextVersion = Number(existing.version_no || 1) + 1;
    const created = await queryOne<Record<string, unknown>>(
      `insert into jotl97ayswo1_cases (dataset_id, sample_id, messages, target_turn, problem_types, severity, label_comment, expected_behavior, context_mode, meta, session_id, annotator, review_status, status, testable, version_no)
       values ($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16) returning *`,
      [id, sampleId, JSON.stringify(messages), JSON.stringify(targetTurn), problemTypes, severity, labelComment, expectedBehavior, contextMode, JSON.stringify(meta), sessionId, annotator, reviewStatus, state.status, state.testable, nextVersion]
    );
    return NextResponse.json({ case: mapCase(created || {}, true) }, { status: 201 });
  }

  const row = existing
    ? await queryOne<Record<string, unknown>>(
        `update jotl97ayswo1_cases set messages = $2::jsonb, target_turn = $3::jsonb, problem_types = $4, severity = $5, label_comment = $6, expected_behavior = $7, context_mode = $8, meta = $9::jsonb, session_id = $10, annotator = $11, review_status = $12, status = $13, testable = $14, updated_at = now() where id = $1 returning *`,
        [existing.id, JSON.stringify(messages), JSON.stringify(targetTurn), problemTypes, severity, labelComment, expectedBehavior, contextMode, JSON.stringify(meta), sessionId, annotator, reviewStatus, state.status, state.testable]
      )
    : await queryOne<Record<string, unknown>>(
        `insert into jotl97ayswo1_cases (dataset_id, sample_id, messages, target_turn, problem_types, severity, label_comment, expected_behavior, context_mode, meta, session_id, annotator, review_status, status, testable)
         values ($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15) returning *`,
        [id, sampleId, JSON.stringify(messages), JSON.stringify(targetTurn), problemTypes, severity, labelComment, expectedBehavior, contextMode, JSON.stringify(meta), sessionId, annotator, reviewStatus, state.status, state.testable]
      );

  return NextResponse.json({ case: mapCase(row || {}, true) }, { status: existing ? 200 : 201 });
}
