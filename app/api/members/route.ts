import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import {
  authErrorStatus,
  listMembers,
  requireAdmin,
  type MemberRole,
} from '@/lib/current-user';
import { isLocalMockMode } from '@/lib/mock-data';

const VALID_ROLES: MemberRole[] = ['admin', 'visitor'];

// 列出所有成员（仅管理员）
export async function GET(request: Request) {
  try {
    await requireAdmin(request);
    if (isLocalMockMode()) return NextResponse.json({ members: [{ userId: 'local-dev', displayName: '万龙', role: 'admin', addedBy: 'local-dev' }] });
    const members = await listMembers();
    return NextResponse.json({ members });
  } catch (error) {
    const status = authErrorStatus(error);
    if (status) return NextResponse.json({ error: (error as Error).message }, { status });
    console.error('[GET /api/members] 失败:', error);
    return NextResponse.json({ error: '获取成员列表失败' }, { status: 500 });
  }
}

// 添加成员（仅管理员）
export async function POST(request: Request) {
  try {
    const admin = await requireAdmin(request);
    const body = await request.json();
    const userId = String(body.userId ?? '').trim();
    const role = String(body.role ?? 'visitor').trim() as MemberRole;
    const displayName = body.displayName ? String(body.displayName).trim() : null;

    if (!userId) {
      return NextResponse.json({ error: 'userId 不能为空' }, { status: 400 });
    }
    if (!VALID_ROLES.includes(role)) {
      return NextResponse.json({ error: 'role 必须是 admin 或 visitor' }, { status: 400 });
    }

    const existing = await queryOne<{ user_id: string }>(
      'select user_id from jotl97ayswo1_members where user_id = $1',
      [userId]
    );
    if (existing) {
      return NextResponse.json({ error: '该 userId 已是成员' }, { status: 409 });
    }

    const created = await queryOne<Record<string, unknown>>(
      `insert into jotl97ayswo1_members (user_id, display_name, role, added_by)
       values ($1, $2, $3, $4)
       returning *`,
      [userId, displayName, role, admin.userId]
    );

    return NextResponse.json(
      {
        member: {
          userId: created?.user_id,
          displayName: created?.display_name ?? null,
          role: created?.role,
          addedBy: created?.added_by ?? null,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    const status = authErrorStatus(error);
    if (status) return NextResponse.json({ error: (error as Error).message }, { status });
    console.error('[POST /api/members] 失败:', error);
    return NextResponse.json({ error: '添加成员失败' }, { status: 500 });
  }
}
