'use client';

import { useEffect } from 'react';

const RUSH_BRIDGE_SCRIPT_ID = 'rush-bridge';
const RUSH_BRIDGE_SRC = '/api/rush-bridge';

function isDevelopmentPreviewPath(pathname: string) {
  return (
    pathname === '/' ||
    pathname === '/workbench' ||
    pathname === '/prompts' ||
    pathname === '/datasets' ||
    pathname === '/runs' ||
    pathname.startsWith('/runs/') ||
    pathname === '/analytics' ||
    pathname === '/members' ||
    pathname === '/style-preview' ||
    pathname === '/style-preview/'
  );
}

function injectRushBridge() {
  if (process.env.NODE_ENV === 'production') return;
  if (typeof document === 'undefined') return;
  if (document.getElementById(RUSH_BRIDGE_SCRIPT_ID)) return;

  const script = document.createElement('script');
  script.id = RUSH_BRIDGE_SCRIPT_ID;
  script.src = RUSH_BRIDGE_SRC;
  script.dataset.source = 'next-client-effect';
  script.async = false;
  document.head.appendChild(script);
}

async function runPermissionCheck() {
  if (typeof window === 'undefined') return;

  const { pathname, port, hostname, href } = window.location;
  const isDevelopmentHost = port === '8000' || hostname === 'localhost' || hostname === '127.0.0.1';

  if (isDevelopmentHost && isDevelopmentPreviewPath(pathname)) {
    return;
  }

  if (pathname === '/style-preview' || pathname === '/style-preview/') {
    return;
  }

  const url = 'https://www.zhenguanyu.com/api/home/v2/user/info';
  const loginUrl = `https://account.zhenguanyu.com/login?service=${encodeURIComponent(href)}`;

  function handleAuthError(status: number, error: unknown) {
    console.error('[Permission Service] 权限检查失败:', status, error);
    if (status === 401) {
      window.location.href = loginUrl;
    }
  }

  try {
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      handleAuthError(response.status, response.statusText);
    }
  } catch (error) {
    console.error('[Login Service] 登录检查失败:', error);
    window.location.href = loginUrl;
  }
}

export function ClientScripts() {
  useEffect(() => {
    injectRushBridge();
    void runPermissionCheck();
  }, []);

  return null;
}
