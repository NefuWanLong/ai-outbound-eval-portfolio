import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import {
  authErrorStatus,
  countAdmins,
  requireAdmin,
  type MemberRole,
} from '@/lib/current-user';

const VALID_ROLES: MemberRole[] = ['admin', 'visitor'];

// 修改成员角色（仅管理员）
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ userId: string }> }
) {
  try {
    await requireAdmin(request);
    const { userId } = await params;
    const body = await request.json();
    const role = String(body.role ?? '').trim() as MemberRole;

    if (!VALID_ROLES.includes(role)) {
      return NextResponse.json({ error: 'role 必须是 admin 或 visitor' }, { status: 400 });
    }

    const target = await queryOne<Record<string, unknown>>(
      'select * from jotl97ayswo1_members where user_id = $1',
      [userId]
    );
    if (!target) {
      return NextResponse.json({ error: '成员不存在' }, { status: 404 });
    }

    // 防止把最后一个 admin 降级成 visitor
    if (target.role === 'admin' && role === 'visitor') {
      const admins = await countAdmins();
      if (admins <= 1) {
        return NextResponse.json(
          { error: '不能降级最后一个管理员' },
          { status: 400 }
        );
      }
    }

    const updated = await queryOne<Record<string, unknown>>(
      `update jotl97ayswo1_members set role = $2, updated_at = now()
       where user_id = $1 returning *`,
      [userId, role]
    );

    return NextResponse.json({
      member: {
        userId: updated?.user_id,
        displayName: updated?.display_name ?? null,
        role: updated?.role,
        addedBy: updated?.added_by ?? null,
      },
    });
  } catch (error) {
    const status = authErrorStatus(error);
    if (status) return NextResponse.json({ error: (error as Error).message }, { status });
    console.error('[PATCH /api/members/[userId]] 失败:', error);
    return NextResponse.json({ error: '修改成员角色失败' }, { status: 500 });
  }
}

// 移除成员（仅管理员）
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ userId: string }> }
) {
  try {
    const admin = await requireAdmin(request);
    const { userId } = await params;

    const target = await queryOne<Record<string, unknown>>(
      'select * from jotl97ayswo1_members where user_id = $1',
      [userId]
    );
    if (!target) {
      return NextResponse.json({ error: '成员不存在' }, { status: 404 });
    }

    // 防止删除最后一个 admin
    if (target.role === 'admin') {
      const admins = await countAdmins();
      if (admins <= 1) {
        return NextResponse.json(
          { error: '不能删除最后一个管理员' },
          { status: 400 }
        );
      }
    }

    await queryOne(
      'delete from jotl97ayswo1_members where user_id = $1 returning user_id',
      [userId]
    );

    return NextResponse.json({ ok: true, removedBy: admin.userId });
  } catch (error) {
    const status = authErrorStatus(error);
    if (status) return NextResponse.json({ error: (error as Error).message }, { status });
    console.error('[DELETE /api/members/[userId]] 失败:', error);
    return NextResponse.json({ error: '移除成员失败' }, { status: 500 });
  }
}
