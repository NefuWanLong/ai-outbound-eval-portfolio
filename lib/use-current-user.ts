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
 * 读取当前登录用户的身份 + 角色（来自 /api/members/me）。
 * 供页面按角色隐藏写操作按钮（访客只读）。
 * 注意：这是体验优化，真正的强校验在后端 requireAdmin。
 */
export function useCurrentUser(): CurrentUserState {
  const [state, setState] = useState<CurrentUserState>({
    loading: true,
    authenticated: false,
    member: null,
    isAdmin: false,
  });

  useEffect(() => {
    let cancelled = false;
    fetch('/api/members/me')
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        const member = (data?.member as CurrentUser | null) ?? null;
        setState({
          loading: false,
          authenticated: Boolean(data?.authenticated),
          member,
          isAdmin: member?.role === 'admin',
        });
      })
      .catch(() => {
        if (cancelled) return;
        setState({ loading: false, authenticated: false, member: null, isAdmin: false });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
