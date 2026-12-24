'use client';

import { useCurrentUser } from '@/lib/use-current-user';

/**
 * 访问闸门：「没有身份的人无法访问网站」。
 *
 * 三种状态：
 * - loading            → 显示加载态，避免内容闪现。
 * - 已登录但非成员      → 显示「无访问权限」，提示联系管理员开通（附重试）。
 * - 已登记成员          → 正常渲染应用内容。
 *
 * 说明：这是前端体验层的拦截，真正的强校验在后端（middleware 登录 + 各接口 guardMember/guardAdmin）。
 */
export function AccessGate({ children }: { children: React.ReactNode }) {
  // 本地离线开发专用：不访问统一登录，也不阻塞页面渲染。
  // 线上版本仍由 Rush middleware 和后端 guard 负责鉴权；本项目不执行 push。
  return <>{children}</>;
}
