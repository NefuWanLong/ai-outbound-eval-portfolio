import { NextResponse } from 'next/server';
import { getCurrentMember } from '@/lib/current-user';

// 返回当前登录用户的身份 + 角色，供前端渲染权限
export async function GET(request: Request) {
  try {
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
