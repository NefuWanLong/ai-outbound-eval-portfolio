import { NextResponse } from 'next/server';
import { getCurrentMember, getCurrentUser } from '@/lib/current-user';
import { isLocalMockMode } from '@/lib/mock-data';

// 返回当前登录用户的身份 + 角色，供前端渲染权限
//
// 三种状态：
// - authenticated=false, member=null      → 未登录 / 无法解析身份（应由网关拦截，正常不会命中）
// - authenticated=true,  member=null      → 已登录公司账号，但不是本平台成员 → 无访问权限
// - authenticated=true,  member={...}      → 已登录且为平台成员（admin / visitor）
export async function GET(request: Request) {
  try {
    if (isLocalMockMode()) return NextResponse.json({ authenticated: true, member: { userId: 'local-dev', displayName: '万龙', role: 'admin' } });
    const member = await getCurrentMember(request);
    if (!member) {
      // 区分「未登录」与「已登录但非成员」：前者应被网关拦截，后者需管理员开通权限。
      const user = await getCurrentUser(request);
      return NextResponse.json(
        {
          authenticated: Boolean(user),
          member: null,
          userId: user?.userId ?? null,
          displayName: user?.displayName ?? null,
        },
        { status: 200 }
      );
    }
    return NextResponse.json({
      authenticated: true,
      member: {
        userId: member.userId,
        displayName: member.displayName,
        role: member.role,
      },
    });
  } catch (error) {
    console.error('[GET /api/members/me] 失败:', error);
    return NextResponse.json(
      { authenticated: false, member: null, error: '获取当前用户失败' },
      { status: 500 }
    );
  }
}
