/**
 * 应用级身份 / 授权工具（服务端）
 *
 * 说明：
 * - 登录认证仍由 Rush 统一登录网关处理（middleware.ts）。此模块只在「已登录」的前提下，
 *   基于请求 cookie 解析出真实 userid，并映射到应用级角色（admin / visitor）。
 * - userid 通过服务端携带 cookie 调用公司用户信息接口获得，前端无法伪造。
 */

import { NextResponse } from 'next/server';
import { query, queryOne, queryRows } from './db';

const USER_INFO_URL = 'https://www.zhenguanyu.com/api/home/v2/user/info';

export type MemberRole = 'admin' | 'visitor';

export interface Member {
  userId: string;
  displayName: string | null;
  role: MemberRole;
  addedBy: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface CurrentUser {
  /** 身份主键：登录名（如 wanlongbj）。成员表 user_id 即以此为准。 */
  userId: string;
  /** 登录名（与 userId 相同，语义化别名，便于阅读） */
  loginName: string;
  /** 姓名（真名，如 万龙），用于「登录名 + 姓名」双重校验 */
  realName: string | null;
  /** 展示名：优先取姓名，回退登录名 */
  displayName: string | null;
}

/**
 * 从用户信息接口收集可能承载字段的对象层级（根 + data）。
 */
function collectSources(data: unknown): Array<Record<string, unknown>> {
  if (!data || typeof data !== 'object') return [];
  const root = data as Record<string, unknown>;
  const sources: Array<Record<string, unknown>> = [root];
  if (root.data && typeof root.data === 'object') {
    sources.push(root.data as Record<string, unknown>);
  }
  return sources;
}

/**
 * 解析登录名（身份主键）。
 * 公司用户信息接口以 `name` 字段返回登录名（如 wanlongbj），做字段名防御。
 */
function extractLoginName(data: unknown): string | null {
  for (const src of collectSources(data)) {
    for (const key of ['name', 'loginName', 'login_name', 'username', 'account']) {
      const v = src[key];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
  }
  return null;
}

/**
 * 解析姓名（真名），用于与登录名一起做双重校验。
 * 接口以 `realName` 返回（如 万龙）。
 */
function extractRealName(data: unknown): string | null {
  for (const src of collectSources(data)) {
    for (const key of ['realName', 'real_name', 'realname']) {
      const v = src[key];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
  }
  return null;
}

/**
 * 基于请求 cookie 解析当前登录用户（userid + 展示名）。
 * 未登录 / 解析失败返回 null。
 */
export async function getCurrentUser(request: Request): Promise<CurrentUser | null> {
  const cookies = request.headers.get('cookie') || '';
  if (!cookies) return null;

  try {
    const response = await fetch(USER_INFO_URL, {
      method: 'GET',
      // 服务端手动透传 cookie
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookies,
      },
      credentials: 'omit',
    });

    if (!response.ok) {
      return null;
    }

    const data = await response.json();
    const loginName = extractLoginName(data);
    // 身份主键 = 登录名。解析不到登录名视为无法确认身份。
    if (!loginName) return null;
    const realName = extractRealName(data);
    return {
      userId: loginName,
      loginName,
      realName,
      displayName: realName ?? loginName,
    };
  } catch (error) {
    console.error('[current-user] 解析用户身份失败:', error);
    return null;
  }
}

function mapMemberRow(row: Record<string, unknown> | null): Member | null {
  if (!row) return null;
  return {
    userId: String(row.user_id),
    displayName: (row.display_name as string) ?? null,
    role: (row.role as MemberRole) ?? 'visitor',
    addedBy: (row.added_by as string) ?? null,
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

async function countMembers(): Promise<number> {
  const row = await queryOne<{ count: string }>(
    'select count(*)::int as count from jotl97ayswo1_members'
  );
  return Number(row?.count ?? 0);
}

/**
 * 开放访问模式下的兜底成员。
 *
 * ⚠️ 当前项目已关闭登录/权限验证：所有人都可以浏览和编辑（应用户明确要求）。
 * 当无法从 cookie 解析出真实身份、或该用户尚未登记为成员时，一律回退为该
 * 匿名管理员，从而让前端渲染出全部编辑入口、后端各守卫全部放行。
 * 若后续要恢复「按身份鉴权」，删除此兜底并还原下方 getCurrentMember 的
 * `return null` 分支即可。
 */
const OPEN_ACCESS_MEMBER: Member = {
  userId: 'anonymous',
  displayName: '访客',
  role: 'admin',
  addedBy: null,
};

/**
 * 获取当前登录用户对应的成员记录（含角色）。
 *
 * ⚠️ 开放访问模式：验证已关闭，所有人都可浏览和编辑。
 * 逻辑：
 * 1. 尽力解析真实身份并返回其成员记录（便于正确记录 added_by / 展示名）。
 * 2. 解析不到身份、或该用户未登记 → 回退为匿名管理员（OPEN_ACCESS_MEMBER），
 *    保证所有人都有 admin 权限，可浏览可编辑。
 */
export async function getCurrentMember(request: Request): Promise<Member | null> {
  const user = await getCurrentUser(request);
  if (!user) return OPEN_ACCESS_MEMBER;

  const existing = await queryOne<Record<string, unknown>>(
    'select * from jotl97ayswo1_members where user_id = $1',
    [user.userId]
  );

  if (existing) {
    // 「登录名 + 姓名」双重校验：登录名已通过 user_id 匹配，这里再校验姓名。
    const storedName = (existing.display_name as string | null)?.trim() || null;
    if (storedName && user.realName && storedName !== user.realName) {
      // 登录名对得上但姓名对不上 → 视为身份不一致，拒绝授予该成员身份。
      console.warn(
        `[current-user] 身份校验失败：登录名 ${user.userId} 的姓名不匹配（记录=${storedName}，本次=${user.realName}）`
      );
      return null;
    }
    // 姓名缺失时用本次解析到的姓名回填（登录名一致即认为是同一人）。
    if (!storedName && user.realName) {
      await query(
        'update jotl97ayswo1_members set display_name = $2, updated_at = now() where user_id = $1',
        [user.userId, user.realName]
      );
      existing.display_name = user.realName;
    }
    return mapMemberRow(existing);
  }

  // Bootstrap：成员表为空时，第一个访问的合法用户成为管理员
  const total = await countMembers();
  if (total === 0) {
    const created = await queryOne<Record<string, unknown>>(
      `insert into jotl97ayswo1_members (user_id, display_name, role, added_by)
       values ($1, $2, 'admin', 'bootstrap')
       on conflict (user_id) do update set role = 'admin', updated_at = now()
       returning *`,
      [user.userId, user.displayName]
    );
    return mapMemberRow(created);
  }

  // 开放访问模式：未登记的登录用户也放行为匿名管理员（原为 return null）。
  // ⚠️ 若要恢复「未登记即拒绝」，把这一行改回 `return null`。
  return { ...OPEN_ACCESS_MEMBER, userId: user.userId, displayName: user.displayName };
}

export class ForbiddenError extends Error {
  status: number;
  constructor(message = '无权限执行此操作') {
    super(message);
    this.name = 'ForbiddenError';
    this.status = 403;
  }
}

export class UnauthorizedError extends Error {
  status: number;
  constructor(message = '未登录') {
    super(message);
    this.name = 'UnauthorizedError';
    this.status = 401;
  }
}

/**
 * 写操作守卫：要求当前用户为 admin。
 * - 未登录 → 抛 UnauthorizedError(401)
 * - 非 admin → 抛 ForbiddenError(403)
 * 返回该 admin 成员，供调用方记录 added_by 等。
 */
export async function requireAdmin(request: Request): Promise<Member> {
  const member = await getCurrentMember(request);
  if (!member) throw new UnauthorizedError();
  if (member.role !== 'admin') throw new ForbiddenError();
  return member;
}

/** 列出所有成员，admin 优先，其次按创建时间 */
export async function listMembers(): Promise<Member[]> {
  const rows = await queryRows<Record<string, unknown>>(
    `select * from jotl97ayswo1_members
     order by case when role = 'admin' then 0 else 1 end, created_at asc`
  );
  return rows.map((r) => mapMemberRow(r)!).filter(Boolean);
}

/** 统计管理员数量（用于防止删除/降级最后一个 admin） */
export async function countAdmins(): Promise<number> {
  const row = await queryOne<{ count: string }>(
    "select count(*)::int as count from jotl97ayswo1_members where role = 'admin'"
  );
  return Number(row?.count ?? 0);
}

/**
 * 把 API 里捕获的授权异常转换成 NextResponse 需要的结构。
 * 用法：catch (e) { const r = toAuthErrorResponse(e); if (r) return NextResponse.json(...) }
 */
export function authErrorStatus(error: unknown): number | null {
  if (error instanceof UnauthorizedError) return 401;
  if (error instanceof ForbiddenError) return 403;
  return null;
}

/**
 * 读操作守卫：要求当前用户为已登记成员（admin 或 visitor 皆可）。
 * - 未登录 → 抛 UnauthorizedError(401)
 * - 已登录但非成员 → 抛 ForbiddenError(403)
 * 返回该成员记录。
 */
export async function requireMember(request: Request): Promise<Member> {
  const member = await getCurrentMember(request);
  if (member) return member;
  // 区分未登录与「已登录但无身份」：后者需管理员开通权限。
  const user = await getCurrentUser(request);
  if (!user) throw new UnauthorizedError();
  throw new ForbiddenError('无访问权限，请联系管理员开通');
}

/**
 * 写操作路由守卫（便捷版）。
 * - 有权限：返回 null，调用方继续执行业务逻辑。
 * - 无权限 / 未登录：返回一个 NextResponse（401 / 403），调用方直接 return 即可。
 *
 * 用法：
 *   const denied = await guardAdmin(request);
 *   if (denied) return denied;
 */
export async function guardAdmin(request: Request): Promise<Response | null> {
  try {
    await requireAdmin(request);
    return null;
  } catch (error) {
    const status = authErrorStatus(error);
    if (status) {
      return NextResponse.json({ error: (error as Error).message }, { status });
    }
    console.error('[guardAdmin] 授权检查异常:', error);
    return NextResponse.json({ error: '授权检查失败' }, { status: 500 });
  }
}

/**
 * 读操作路由守卫（便捷版）：要求当前用户为已登记成员。
 * 「没有身份的人无法访问网站」的服务端强校验，用于保护数据读取接口。
 * - 有身份：返回 null，调用方继续执行。
 * - 未登录 / 非成员：返回 NextResponse（401 / 403），调用方直接 return。
 */
export async function guardMember(request: Request): Promise<Response | null> {
  try {
    await requireMember(request);
    return null;
  } catch (error) {
    const status = authErrorStatus(error);
    if (status) {
      return NextResponse.json({ error: (error as Error).message }, { status });
    }
    console.error('[guardMember] 授权检查异常:', error);
    return NextResponse.json({ error: '授权检查失败' }, { status: 500 });
  }
}
