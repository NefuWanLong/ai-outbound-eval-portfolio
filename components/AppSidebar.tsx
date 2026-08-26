'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, Database, PieChart, TerminalSquare, Users } from 'lucide-react';
import { useCurrentUser } from '@/lib/use-current-user';

const navItems = [
  { href: '/workbench', label: '评测工作台', icon: Activity },
  { href: '/prompts', label: 'Prompt 管理', icon: TerminalSquare },
  { href: '/datasets', label: 'Dataset 管理', icon: Database },
  { href: '/analytics', label: '结果汇总', icon: PieChart },
];

// 仅管理员可见的导航项
const adminNavItems = [
  { href: '/members', label: '成员管理', icon: Users },
];

function isActive(pathname: string, href: string) {
  if (href === '/workbench') return pathname === '/' || pathname === '/workbench';
  // 结果汇总已合并运行结果：/runs 及运行详情 /runs/[id] 也高亮到「结果汇总」
  if (href === '/analytics') return pathname === '/analytics' || pathname === '/runs' || pathname.startsWith('/runs/');
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AppSidebar() {
  const pathname = usePathname() || '/workbench';
  const { isAdmin, member } = useCurrentUser();

  const items = isAdmin ? [...navItems, ...adminNavItems] : navItems;

  return (
    <aside className="hidden min-h-screen w-64 shrink-0 flex-col border-r border-slate-800 bg-slate-950 px-4 py-5 text-slate-300 lg:flex">
      <div className="mb-6 flex items-center gap-3 px-2">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-sm font-black text-white">PE</div>
        <div>
          <div className="text-sm font-bold text-white">PromptEval</div>
          <div className="text-xs text-slate-500">Regression Console</div>
        </div>
      </div>
      {member ? (
        <div className="mb-6 flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2.5">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
              member.role === 'admin'
                ? 'bg-amber-500/15 text-amber-300 ring-1 ring-inset ring-amber-500/30'
                : 'bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-500/30'
            }`}
          >
            {(member.displayName || member.userId || '?').slice(0, 1)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-slate-100">
              {member.displayName || member.userId}
            </div>
            <span
              className={`mt-0.5 inline-flex items-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none ${
                member.role === 'admin'
                  ? 'bg-amber-500/15 text-amber-400 ring-1 ring-inset ring-amber-500/30'
                  : 'bg-sky-500/15 text-sky-400 ring-1 ring-inset ring-sky-500/30'
              }`}
            >
              {member.role === 'admin' ? '管理员' : '访客'}
            </span>
          </div>
        </div>
      ) : null}
      <nav className="space-y-1">
        {items.map((item) => {
          const Icon = item.icon;
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors ${
                active
                  ? 'bg-blue-600 text-white shadow-lg shadow-blue-950/30'
                  : 'text-slate-400 hover:bg-slate-900 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
