import { NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { getCurrentMember, guardMember } from '@/lib/current-user';

/**
 * 按用户隔离的置顶运行结果（结果汇总页）。
 *
 * 置顶是「个人视图偏好」：每个用户各自置顶自己关心的 run，数据按 (run_id, user_id)
 * 唯一存储，不同用户之间互不冲突、互不可见。run 被删除时置顶记录随外键级联清理。
 */

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET：返回当前用户置顶的 runId 列表（全量，供需要的地方使用） */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const member = await getCurrentMember(request);
  if (!member) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const { id } = await params;
  if (!uuidRegex.test(id)) {
    return NextResponse.json({ error: '无效的运行 ID' }, { status: 400 });
  }

  try {
    const row = await queryOne<{ pinned: boolean }>(
      `select exists(
         select 1 from jotl97ayswo1_evaluation_run_pins
         where run_id = $1::uuid and user_id = $2
       ) as pinned`,
      [id, member.userId]
    );
    return NextResponse.json({ pinned: row?.pinned === true });
  } catch (error) {
    console.error('[api/runs/pin] GET failed:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '查询置顶状态失败' },
      { status: 500 }
    );
  }
}

/** POST：切换当前用户对该 run 的置顶状态（已置顶 → 取消；未置顶 → 置顶） */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const member = await getCurrentMember(request);
  if (!member) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const { id } = await params;
  if (!uuidRegex.test(id)) {
    return NextResponse.json({ error: '无效的运行 ID' }, { status: 400 });
  }

  try {
    // 校验 run 存在（避免给不存在的运行置顶；外键也会拦，这里提前给出可读错误）
    const run = await queryOne<{ id: string }>(
      'select id from jotl97ayswo1_evaluation_runs where id = $1::uuid',
      [id]
    );
    if (!run) {
      return NextResponse.json({ error: '运行记录不存在' }, { status: 404 });
    }

    // 切换：按 (run_id, user_id) 唯一维度增删，只影响当前登录人自己的数据
    const removed = await query(
      `delete from jotl97ayswo1_evaluation_run_pins
       where run_id = $1::uuid and user_id = $2
       returning user_id`,
      [id, member.userId]
    );
    const deletedRows = (removed.rows || removed) as Array<Record<string, unknown>>;
    if (deletedRows.length > 0) {
      return NextResponse.json({ pinned: false });
    }

    await query(
      `insert into jotl97ayswo1_evaluation_run_pins (run_id, user_id)
       values ($1::uuid, $2)
       on conflict (run_id, user_id) do nothing`,
      [id, member.userId]
    );
    return NextResponse.json({ pinned: true });
  } catch (error) {
    console.error('[api/runs/pin] POST failed:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '切换置顶失败' },
      { status: 500 }
    );
  }
}
