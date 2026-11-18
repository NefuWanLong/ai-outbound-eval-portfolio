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
  const { loading, authenticated, member } = useCurrentUser();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-400">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-700 border-t-blue-500" />
          <div className="text-sm">正在校验身份…</div>
        </div>
      </div>
    );
  }

  if (member) {
    return <>{children}</>;
  }

  // 无身份：已登录但不是平台成员，或身份解析失败。
  const notLoggedIn = !authenticated;
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-6 text-center">
      <div className="max-w-md rounded-2xl border border-slate-800 bg-slate-900 px-8 py-10 shadow-xl">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-rose-500/10 text-2xl">
          🔒
        </div>
        <h1 className="mb-2 text-lg font-bold text-white">
          {notLoggedIn ? '请先登录' : '无访问权限'}
        </h1>
        <p className="mb-6 text-sm leading-relaxed text-slate-400">
          {notLoggedIn
            ? '未检测到有效登录，请通过公司统一登录后再访问。'
            : '你的账号尚未被授权访问本平台。请联系管理员将你添加为成员后再试。'}
        </p>
        {notLoggedIn ? (
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                window.location.href = `https://account.zhenguanyu.com/login?service=${encodeURIComponent(
                  window.location.href
                )}`;
              }}
              className="inline-flex items-center justify-center rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-500"
            >
              前往登录
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center rounded-xl border border-slate-700 px-4 py-2 text-sm font-semibold text-slate-300 transition-colors hover:bg-slate-800"
            >
              重试
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center justify-center rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-500"
          >
            重试
          </button>
        )}
      </div>
    </div>
  );
}
