'use client';

import { useEffect } from 'react';

const RUSH_BRIDGE_SCRIPT_ID = 'rush-bridge';
const RUSH_BRIDGE_SRC = '/api/rush-bridge';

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

/**
 * 说明：这里只负责注入 Rush Bridge 预览通信脚本。
 *
 * 之前的「客户端身份校验」已移除——它每次整页加载都会用 credentials: 'include'
 * 跨域请求 www.zhenguanyu.com 的用户信息接口，且该接口不返回 CORS 头、GET 带
 * Content-Type: application/json 还会触发预检，几乎必然失败；失败后又无条件跳转
 * account.zhenguanyu.com/login，已登录用户会被反复「应用 → 登录页 → 应用」地踢来踢去。
 *
 * 身份校验由 AccessGate（/api/members/me，服务端转发 cookie、无跨域问题）与后端
 * guardMember/guardAdmin 统一负责，前端无需再重复校验。
 */
export function ClientScripts() {
  useEffect(() => {
    injectRushBridge();
  }, []);

  return null;
}
