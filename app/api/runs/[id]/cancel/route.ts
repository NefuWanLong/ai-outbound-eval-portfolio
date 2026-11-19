import { NextResponse } from 'next/server';
import { guardMember } from '@/lib/current-user';
import { requestRunCancel } from '@/lib/run-cancel';
import { queryOne } from '@/lib/db';

/**
 * 停止运行：给该 run 打进程内取消标记，批处理循环会在下一个 case 前停止发起新调用。
 * 已在途的模型调用会自然结算，随后 run 状态会被置为 cancelled。
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  if (!id) return NextResponse.json({ error: 'run id is required' }, { status: 400 });

  const run = await queryOne<Record<string, unknown>>(
    'select id, status from jotl97ayswo1_evaluation_runs where id = $1',
    [id]
  );
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });

  const status = String(run.status);
  if (status !== 'running' && status !== 'pending') {
    // 已经结束（completed / failed / cancelled），无需再停
    return NextResponse.json({ ok: true, status, alreadyFinished: true });
  }

  requestRunCancel(id);
  return NextResponse.json({ ok: true, status: 'stopping' });
}
