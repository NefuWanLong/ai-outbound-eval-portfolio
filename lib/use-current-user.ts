'use client';

import { useEffect, useState } from 'react';

export type CurrentUser = {
  userId: string;
  displayName: string | null;
  role: 'admin' | 'visitor';
};

export type CurrentUserState = {
  loading: boolean;
  authenticated: boolean;
  member: CurrentUser | null;
  isAdmin: boolean;
};

/**
 * 模块级缓存：跨组件卸载/重新挂载保留身份，避免导航切换时反复回到 loading 态。
 *
 * 背景：每个页面各自渲染 <AppSidebar />，路由切换会重新挂载侧边栏，
 * 若每次都从 loading 重新拉取，「成员管理」入口与左下角身份块会闪烁/短暂消失。
 * 这里用模块级缓存 + 订阅，让重新挂载时立即命中已解析结果，并全局去重请求。
 */
const LOADING_STATE: CurrentUserState = {
  loading: true,
  authenticated: false,
  member: null,
  isAdmin: false,
};

let cachedState: CurrentUserState | null = null;
let inflight: Promise<void> | null = null;
const subscribers = new Set<(s: CurrentUserState) => void>();

function publish(next: CurrentUserState) {
  cachedState = next;
  subscribers.forEach((fn) => fn(next));
}

function ensureFetch() {
  if (cachedState) return; // 已有结果，无需重复拉取
  if (inflight) return; // 已在请求中，全局去重
  inflight = fetch('/api/members/me')
    .then((res) => res.json())
    .then((data) => {
      const member = (data?.member as CurrentUser | null) ?? null;
      publish({
        loading: false,
        authenticated: Boolean(data?.authenticated),
        member,
        isAdmin: member?.role === 'admin',
      });
    })
    .catch(() => {
      publish({ loading: false, authenticated: false, member: null, isAdmin: false });
    })
    .finally(() => {
      inflight = null;
    });
}

/**
 * 读取当前登录用户的身份 + 角色（来自 /api/members/me）。
 * 供页面按角色隐藏写操作按钮（访客只读）。
 * 注意：这是体验优化，真正的强校验在后端 requireAdmin。
 */
export function useCurrentUser(): CurrentUserState {
  const [state, setState] = useState<CurrentUserState>(() => cachedState ?? LOADING_STATE);

  useEffect(() => {
    // 挂载即订阅；若已有缓存立即同步一次，避免闪回 loading。
    subscribers.add(setState);
    if (cachedState) {
      setState(cachedState);
    } else {
      ensureFetch();
    }
    return () => {
      subscribers.delete(setState);
    };
  }, []);

  return state;
}
