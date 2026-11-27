import { NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { refreshRunCounts } from '@/lib/run-utils';
import { guardMember } from '@/lib/current-user';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const denied = await guardMember(request);
    if (denied) return denied;

    const { id } = await params;

    // 找出跟当前 run 处于同一个 matrix_batch_id 下的所有 runs
    const runs = await query(
      `select id, name, model from jotl97ayswo1_evaluation_runs
       where coalesce(matrix_batch_id, id) = (
         select coalesce(matrix_batch_id, id) from jotl97ayswo1_evaluation_runs where id = $1
       ) order by started_at asc`,
      [id]
    );

    return NextResponse.json({
      existingRuns: (runs.rows || runs).map((r: any) => ({
        id: String(r.id),
        name: String(r.name || "未命名"),
        model: String(r.model)
      }))
    });
  } catch (error: any) {
    console.error('[clone-verdicts GET] error:', error);
    return NextResponse.json({ error: error.message || '获取计算基准列表失败' }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const denied = await guardMember(request);
    if (denied) return denied;

    const { id } = await params;
    const body = await request.json();
    const baseRunId = String(body.baseRunId);

    if (!baseRunId) {
      return NextResponse.json({ error: '请提供计算基准 run ID' }, { status: 400 });
    }

    // 更新当前 run 的所有 item，从 baseRun 同 case_db_id 那里克隆 manual_verdict, manual_verdict_code, manual_comment
    await query(
      `update jotl97ayswo1_evaluation_run_items target
       set manual_verdict = src.manual_verdict,
           manual_verdict_code = src.manual_verdict_code,
           manual_comment = src.manual_comment
       from jotl97ayswo1_evaluation_run_items src
       where target.run_id = $1
         and src.run_id = $2
         and target.case_db_id = src.case_db_id`,
      [id, baseRunId]
    );

    await refreshRunCounts(id);

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('[clone-verdicts] error:', error);
    return NextResponse.json({ error: error.message || '切换计算基准失败' }, { status: 500 });
  }
}
