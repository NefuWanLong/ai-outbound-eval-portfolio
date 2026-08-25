import { NextResponse } from 'next/server';
import { getCurrentMember } from '@/lib/current-user';

// 返回当前登录用户的身份 + 角色，供前端渲染权限
export async function GET(request: Request) {
  try {
    // 开发环境无登录 cookie，返回虚拟管理员身份，方便本地预览成员管理功能。
    if (process.env.NODE_ENV === 'development') {
      return NextResponse.json({
        authenticated: true,
        member: { userId: 'dev', displayName: '本地开发', role: 'admin' },
        dev: true,
      });
    }

    const member = await getCurrentMember(request);
    if (!member) {
      // 未登录 / 无法解析身份
      return NextResponse.json(
        { authenticated: false, member: null },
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
