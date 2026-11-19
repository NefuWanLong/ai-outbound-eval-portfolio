'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, ChevronDown, Cpu, Database, ExternalLink, PieChart, Tags, TerminalSquare, Users } from 'lucide-react';
import { useCurrentUser } from '@/lib/use-current-user';

const navItems = [
  { href: '/workbench', label: '评测工作台', icon: Activity },
  { href: '/models', label: '模型配置', icon: Cpu },
  { href: '/prompts', label: 'Prompt 管理', icon: TerminalSquare },
  { href: '/datasets', label: 'Dataset 管理', icon: Database },
];

// 「结果汇总」分组：可折叠，展开后是其两个视图
const analyticsChildren = [
  { href: '/analytics', label: '批次结果' },
  { href: '/analytics?view=problems', label: '问题 Case' },
];

// 「评测集标注」：指向外部标注平台
const annotationUrl = 'https://aiwh.rush.zhenguanyu.com/admin/data';

// 仅管理员可见的导航项
const adminNavItems = [
  { href: '/members', label: '成员管理', icon: Users },
];

const SIDEBAR_ANALYTICS_KEY = 'app-sidebar-analytics-open';

function isActive(pathname: string, href: string) {
  if (href === '/workbench') return pathname === '/' || pathname === '/workbench';
  return pathname === href || pathname.startsWith(`${href}/`);
}

// 「结果汇总」相关路由：/analytics、/runs 及运行详情 /runs/[id]
function isAnalyticsRoute(pathname: string) {
  return pathname === '/analytics' || pathname === '/runs' || pathname.startsWith('/runs/');
}

export function AppSidebar() {
  const pathname = usePathname() || '/workbench';
  const { isAdmin, member } = useCurrentUser();

  const analyticsActive = isAnalyticsRoute(pathname);
  // 默认收起；命中结果汇总相关路由时自动展开
  const [analyticsOpen, setAnalyticsOpen] = useState(false);

  useEffect(() => {
    try {
      setAnalyticsOpen(window.localStorage.getItem(SIDEBAR_ANALYTICS_KEY) === '1');
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (analyticsActive) setAnalyticsOpen(true);
  }, [analyticsActive]);

  function toggleAnalytics() {
    setAnalyticsOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_ANALYTICS_KEY, next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  const items = isAdmin ? adminNavItems : [];

  return (
    <aside className="sticky top-0 flex h-screen w-64 shrink-0 flex-col self-start overflow-y-auto border-r border-zinc-200/70 bg-zinc-50 px-4 py-5 text-zinc-600">
      {member ? (
        <div className="mb-5 flex items-center gap-3 border-b border-zinc-200/70 px-1 pb-5">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white ${
              member.role === 'admin' ? 'bg-indigo-600' : 'bg-zinc-400'
            }`}
          >
            {(member.displayName || member.userId || '?').slice(0, 1)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-zinc-900">
              {member.displayName || member.userId}
            </div>
            <div className="text-xs text-zinc-400">
              {member.role === 'admin' ? '管理员' : '访客'}
            </div>
          </div>
        </div>
      ) : null}
      <nav className="space-y-0.5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                active
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-zinc-500 hover:bg-white hover:text-zinc-900'
              }`}
            >
              <Icon className={`h-4 w-4 ${active ? 'text-indigo-600' : 'text-zinc-400'}`} />
              <span>{item.label}</span>
            </Link>
          );
        })}

        {/* 结果汇总：可折叠分组，展开后是其两个视图 */}
        <div
          className={`flex items-center rounded-lg transition-colors ${
            analyticsActive ? 'bg-indigo-50 text-indigo-700' : 'text-zinc-500 hover:bg-white'
          }`}
        >
          <Link
            href="/analytics"
            className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium"
          >
            <PieChart className={`h-4 w-4 shrink-0 ${analyticsActive ? 'text-indigo-600' : 'text-zinc-400'}`} />
            <span className="truncate">结果汇总</span>
          </Link>
          <button
            type="button"
            onClick={toggleAnalytics}
            aria-expanded={analyticsOpen}
            aria-label={analyticsOpen ? '收起结果汇总' : '展开结果汇总'}
            title={analyticsOpen ? '收起' : '展开'}
            className={`mr-1.5 rounded-md p-1 transition-colors ${
              analyticsActive ? 'hover:bg-indigo-100' : 'hover:bg-white'
            }`}
          >
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${analyticsOpen ? '' : '-rotate-90'} ${
                analyticsActive ? 'text-indigo-500' : 'text-zinc-400'
              }`}
            />
          </button>
        </div>
        {analyticsOpen ? (
          <div className="ml-4 space-y-0.5 border-l border-zinc-200 pl-2">
            {analyticsChildren.map((child) => (
              // 用普通 a 标签：子视图靠 URL 上的 view=problems 区分，整页加载才能保证状态切换生效
              <a
                key={child.href}
                href={child.href}
                className="block rounded-lg px-3 py-1.5 text-sm text-zinc-500 transition-colors hover:bg-white hover:text-zinc-900"
              >
                {child.label}
              </a>
            ))}
          </div>
        ) : null}

        {/* 评测集标注：外部标注平台 */}
        <a
          href={annotationUrl}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-zinc-500 transition-colors hover:bg-white hover:text-zinc-900"
        >
          <Tags className="h-4 w-4 text-zinc-400" />
          <span>评测集标注</span>
          <ExternalLink className="ml-auto h-3 w-3 text-zinc-300" />
        </a>

        {items.map((item) => {
          const Icon = item.icon;
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                active
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-zinc-500 hover:bg-white hover:text-zinc-900'
              }`}
            >
              <Icon className={`h-4 w-4 ${active ? 'text-indigo-600' : 'text-zinc-400'}`} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
