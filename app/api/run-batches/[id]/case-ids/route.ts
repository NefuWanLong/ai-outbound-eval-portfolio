import { NextResponse } from 'next/server';
import { queryRows } from '@/lib/db';
import { guardMember } from '@/lib/current-user';

/** Return the deduplicated case_id union for every run in a batch. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: '无效的批次 ID' }, { status: 400 });
  }

  try {
    const rows = await queryRows<{ case_id: string }>(
      `select distinct i.case_id
       from jotl97ayswo1_evaluation_runs r
       join jotl97ayswo1_evaluation_run_items i on i.run_id = r.id
       where coalesce(r.matrix_batch_id, r.id) = $1::uuid
         and nullif(trim(i.case_id), '') is not null
       order by i.case_id asc`,
      [id]
    );
    if (rows.length === 0) {
      const exists = await queryRows<{ exists: boolean }>(
        `select exists(select 1 from jotl97ayswo1_evaluation_runs where coalesce(matrix_batch_id, id) = $1::uuid) as exists`,
        [id]
      );
      if (!exists[0]?.exists) return NextResponse.json({ error: '未找到该任务' }, { status: 404 });
    }
    return NextResponse.json({ caseIds: rows.map((row) => row.case_id) });
  } catch (error) {
    console.error('[api/run-batches/case-ids] GET failed:', error);
    return NextResponse.json({ error: '获取任务 case_id 失败' }, { status: 500 });
  }
}
