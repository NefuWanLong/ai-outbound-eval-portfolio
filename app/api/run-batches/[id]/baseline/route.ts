import { NextResponse } from 'next/server';
import { query, queryOne, queryRows } from '@/lib/db';
import { guardMember } from '@/lib/current-user';

/**
 * 批次基准运行（Batch baseline run）。
 *
 * 「设为基准」把批次内的某个 run 标记为该批次的唯一基准：后续所有追加评测
 * （追加模型 Judge / 裁判调优 Prompt）一律克隆基准 run 的生成结果与人工标注，
 * 保证同一结果汇总里生成数据一致，且不会重新调用生成模型。
 */

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET：返回批次当前基准 run 的 id（没有基准时返回 null，前端回退到默认逻辑） */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  if (!uuidRegex.test(id)) {
    return NextResponse.json({ error: '无效的评测批次 ID' }, { status: 400 });
  }

  try {
    const row = await queryOne<{ id: string }>(
      `select id from jotl97ayswo1_evaluation_runs
       where coalesce(matrix_batch_id, id) = $1::uuid and is_baseline
       limit 1`,
      [id]
    );
    return NextResponse.json({ baselineRunId: row ? String(row.id) : null });
  } catch (error: any) {
    console.error('GET /api/run-batches/[id]/baseline error:', error);
    return NextResponse.json({ error: error.message || '查询基准运行失败' }, { status: 500 });
  }
}

/** POST { runId }：把 runId 设为该批次的基准（事务内先清批次内旧基准再设置，保证唯一） */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  if (!uuidRegex.test(id)) {
    return NextResponse.json({ error: '无效的评测批次 ID' }, { status: 400 });
  }

  try {
    const body = await request.json();
    const runId = body.runId ? String(body.runId) : '';
    if (!uuidRegex.test(runId)) {
      return NextResponse.json({ error: '无效的运行 ID' }, { status: 400 });
    }

    // 校验目标 run 属于该批次（coalesce 口径与批次聚合一致）
    const target = await queryOne<{ id: string; matrix_batch_id: string | null }>(
      `select id, matrix_batch_id from jotl97ayswo1_evaluation_runs where id = $1::uuid`,
      [runId]
    );
    if (!target || String(target.matrix_batch_id || target.id) !== id) {
      return NextResponse.json({ error: '该运行不属于此批次' }, { status: 400 });
    }

    // 事务内切换：批次内所有 run 先清掉 is_baseline，再只把目标 run 置 true
    await query('begin');
    try {
      await query(
        `update jotl97ayswo1_evaluation_runs set is_baseline = false
         where coalesce(matrix_batch_id, id) = $1::uuid`,
        [id]
      );
      await query(
        `update jotl97ayswo1_evaluation_runs set is_baseline = true where id = $1::uuid`,
        [runId]
      );
      await query('commit');
    } catch (txErr: any) {
      await query('rollback').catch(() => {});
      throw txErr;
    }

    // 读回确认（防止意外：行不存在时报错）
    const confirm = await queryRows<{ id: string }>(
      `select id from jotl97ayswo1_evaluation_runs where id = $1::uuid and is_baseline`,
      [runId]
    );
    if (confirm.length === 0) {
      return NextResponse.json({ error: '基准设置未生效，请重试' }, { status: 500 });
    }

    return NextResponse.json({ success: true, baselineRunId: runId });
  } catch (error: any) {
    console.error('POST /api/run-batches/[id]/baseline error:', error);
    return NextResponse.json({ error: error.message || '设置基准运行失败' }, { status: 500 });
  }
}
