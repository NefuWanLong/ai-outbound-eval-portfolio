import { NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { getCurrentMember, guardMember } from '@/lib/current-user';

/**
 * 按用户隔离的置顶结果集（结果汇总页批次卡片）。
 *
 * 置顶对象是「批次汇总」（结果集），不是单条 run。置顶是「个人视图偏好」：
 * 每个 batch_key 只属于当前登录人自己的置顶集合（主键 batch_key + user_id），
 * 不同用户之间互不冲突、互不可见。批次内所有 run 被删光后置顶记录自然失效，
 * 查询侧 join 批次数据时自动过滤，无需特殊清理。
 */

/** GET：返回当前用户是否置顶了该批次 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const member = await getCurrentMember(request);
  if (!member) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const { id } = await params;

  try {
    const row = await queryOne<{ pinned: boolean }>(
      `select exists(
         select 1 from jotl97ayswo1_evaluation_batch_pins
         where batch_key = $1 and user_id = $2
       ) as pinned`,
      [id, member.userId]
    );
    return NextResponse.json({ pinned: row?.pinned === true });
  } catch (error) {
    console.error('[api/run-batches/pin] GET failed:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '查询置顶状态失败' },
      { status: 500 }
    );
  }
}

/** POST：切换当前用户对该结果集（批次）的置顶状态（已置顶 → 取消；未置顶 → 置顶） */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const member = await getCurrentMember(request);
  if (!member) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const { id } = await params;

  try {
    // 校验批次存在（batch_key 与 analytics 查询口径一致：coalesce(matrix_batch_id, id)）
    const batch = await queryOne<{ batch_key: string }>(
      `select coalesce(matrix_batch_id::text, id::text) as batch_key
       from jotl97ayswo1_evaluation_runs
       where coalesce(matrix_batch_id::text, id::text) = $1
       limit 1`,
      [id]
    );
    if (!batch) {
      return NextResponse.json({ error: '批次不存在' }, { status: 404 });
    }

    // 切换：按 (batch_key, user_id) 唯一维度增删，只影响当前登录人自己的数据
    const removed = await query(
      `delete from jotl97ayswo1_evaluation_batch_pins
       where batch_key = $1 and user_id = $2
       returning user_id`,
      [id, member.userId]
    );
    const deletedRows = (removed.rows || removed) as Array<Record<string, unknown>>;
    if (deletedRows.length > 0) {
      return NextResponse.json({ pinned: false });
    }

    await query(
      `insert into jotl97ayswo1_evaluation_batch_pins (batch_key, user_id)
       values ($1, $2)
       on conflict (batch_key, user_id) do nothing`,
      [id, member.userId]
    );
    return NextResponse.json({ pinned: true });
  } catch (error) {
    console.error('[api/run-batches/pin] POST failed:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '切换置顶失败' },
      { status: 500 }
    );
  }
}
