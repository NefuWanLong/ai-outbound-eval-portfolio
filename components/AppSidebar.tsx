'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, ChevronDown, ChevronRight, Cpu, ExternalLink, Tags, TerminalSquare, Users, FlaskConical } from 'lucide-react';
import { useCurrentUser } from '@/lib/use-current-user';

const navItems = [
  { href: '/workbench', label: '单轮评测', icon: Activity },
  { href: '/scenarios', label: '场景评测', icon: FlaskConical },
  { href: '/models', label: '模型配置', icon: Cpu },
  { href: '/prompts', label: 'Prompt 管理', icon: TerminalSquare },
];

// 单轮评测的二级目录
const workbenchSubItems = [
  { href: '/workbench/tasks', label: '评测任务' },
  { href: '/workbench/results', label: '结果汇总' },
  { href: '/workbench/datasets', label: 'Dataset 管理' },
];

// 「评测集标注」：指向外部标注平台
const annotationUrl = 'https://aiwh.rush.zhenguanyu.com/admin/data';

// 仅管理员可见的导航项
const adminNavItems = [
  { href: '/members', label: '成员管理', icon: Users },
];

function isActive(pathname: string, href: string) {
  if (href === '/workbench') return pathname === '/' || pathname === '/workbench' || pathname.startsWith('/workbench/') || pathname === '/analytics' || pathname === '/runs' || pathname.startsWith('/runs/');
  return pathname === href || pathname.startsWith(`${href}/`);
}

// 二级目录高亮：旧的结果/运行记录路径归入「结果汇总」
function isSubActive(pathname: string, href: string) {
  if (pathname === href || pathname.startsWith(`${href}/`)) return true;
  if (href === '/workbench/results') return pathname === '/analytics' || pathname === '/runs' || pathname.startsWith('/runs/');
  return false;
}

export function AppSidebar() {
  const pathname = usePathname() || '/workbench';
  const { isAdmin, member } = useCurrentUser();
  // 手动展开/收起优先于「所在页面自动展开」，切换页面后恢复自动
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  useEffect(() => { setManualOpen(null); }, [pathname]);

  const items = isAdmin ? adminNavItems : [];
  const workbenchActive = isActive(pathname, '/workbench');
  const workbenchOpen = manualOpen ?? workbenchActive;

  return (
    <aside className="sticky top-0 flex h-screen w-64 shrink-0 flex-col self-start overflow-y-auto border-r border-slate-200/70 bg-slate-50 px-4 py-5 text-slate-600">
      {member ? (
        <div className="mb-5 flex items-center gap-3 border-b border-slate-200/70 px-1 pb-5">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white ${
              member.role === 'admin' ? 'bg-blue-600' : 'bg-slate-400'
            }`}
          >
            {(member.displayName || member.userId || '?').slice(0, 1)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-slate-900">
              {member.displayName || member.userId}
            </div>
            <div className="text-xs text-slate-400">
              {member.role === 'admin' ? '管理员' : '访客'}
            </div>
          </div>
        </div>
      ) : null}
      <nav className="space-y-0.5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = isActive(pathname, item.href);
          const isWorkbench = item.href === '/workbench';
          return (
            <div key={item.href}>
              <div
                className={`flex items-center gap-1 rounded-lg pr-1 transition-colors ${
                  active ? 'bg-blue-50 text-blue-700' : 'text-slate-500 hover:bg-white hover:text-slate-900'
                }`}
              >
                <Link
                  href={item.href}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium"
                >
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
                  <span>{item.label}</span>
                </Link>
                {isWorkbench && (
                  <button
                    type="button"
                    aria-label={workbenchOpen ? '收起单轮评测子目录' : '展开单轮评测子目录'}
                    onClick={() => setManualOpen(!workbenchOpen)}
                    className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    {workbenchOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  </button>
                )}
              </div>
              {isWorkbench && workbenchOpen && (
                <div className="mt-0.5 mb-1 space-y-0.5 pl-7">
                  {workbenchSubItems.map((sub) => {
                    const subActive = isSubActive(pathname, sub.href);
                    return (
                      <Link
                        key={sub.href}
                        href={sub.href}
                        className={`block rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors ${
                          subActive
                            ? 'bg-blue-50 text-blue-700'
                            : 'text-slate-500 hover:bg-white hover:text-slate-900'
                        }`}
                      >
                        {sub.label}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {/* 评测集标注：外部标注平台 */}
        <a
          href={annotationUrl}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-500 transition-colors hover:bg-white hover:text-slate-900"
        >
          <Tags className="h-4 w-4 text-slate-400" />
          <span>评测集标注</span>
          <ExternalLink className="ml-auto h-3 w-3 text-slate-300" />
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
                  ? 'bg-blue-50 text-blue-700'
                  : 'text-slate-500 hover:bg-white hover:text-slate-900'
              }`}
            >
              <Icon className={`h-4 w-4 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
