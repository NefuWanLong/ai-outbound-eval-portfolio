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

/**
 * 只缓存「已确认登录」的结果。
 *
 * 之前的实现会把任何结果（包括 member: null / 未登录 / fetch 异常）都写进模块级缓存，
 * 且 ensureFetch 见到 cachedState 就不再重试。结果：只要首个请求发生在 cookie 就绪前，
 * 或命中一次瞬时重定向/异常，null 就被永久钉在缓存里，导致左下角身份块与「成员管理」
 * 入口在整段 SPA 会话里消失，直到硬刷新。这里改为：只有确认到身份时才缓存并停止重试。
 */
function publish(next: CurrentUserState, cache: boolean) {
  if (cache) {
    cachedState = next;
  }
  subscribers.forEach((fn) => fn(next));
}

function ensureFetch() {
  // 仅当已确认解析到身份时才跳过；未登录/异常等非确定态允许后续重试。
  if (cachedState?.member) return;
  if (inflight) return; // 已在请求中，全局去重
  inflight = fetch('/api/members/me', { credentials: 'include' })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      const member = (data?.member as CurrentUser | null) ?? null;
      publish(
        {
          loading: false,
          authenticated: Boolean(data?.authenticated),
          member,
          isAdmin: member?.role === 'admin',
        },
        // 只有拿到确定身份才写缓存；否则保持可重试，避免把 null 钉死。
        Boolean(member)
      );
    })
    .catch(() => {
      publish(
        { loading: false, authenticated: false, member: null, isAdmin: false },
        false
      );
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
    // 挂载即订阅；若已缓存到确定身份则立即同步一次，避免闪回 loading。
    subscribers.add(setState);
    if (cachedState?.member) {
      setState(cachedState);
    } else {
      // 尚未确认身份（首次 / 上次未登录或异常）→ 触发（可重试的）拉取。
      ensureFetch();
    }
    return () => {
      subscribers.delete(setState);
    };
  }, []);

  return state;
}
