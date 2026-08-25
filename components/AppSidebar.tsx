'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, BarChart3, Database, PieChart, TerminalSquare, Users } from 'lucide-react';
import { useCurrentUser } from '@/lib/use-current-user';

const navItems = [
  { href: '/workbench', label: '评测工作台', icon: Activity },
  { href: '/prompts', label: 'Prompt 管理', icon: TerminalSquare },
  { href: '/datasets', label: 'Dataset 管理', icon: Database },
  { href: '/runs', label: '运行结果', icon: BarChart3 },
  { href: '/analytics', label: '结果汇总', icon: PieChart },
];

// 仅管理员可见的导航项
const adminNavItems = [
  { href: '/members', label: '成员管理', icon: Users },
];

function isActive(pathname: string, href: string) {
  if (href === '/workbench') return pathname === '/' || pathname === '/workbench';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AppSidebar() {
  const pathname = usePathname() || '/workbench';
  const { isAdmin, member } = useCurrentUser();

  const items = isAdmin ? [...navItems, ...adminNavItems] : navItems;

  return (
    <aside className="hidden min-h-screen w-64 shrink-0 border-r border-slate-800 bg-slate-950 px-4 py-5 text-slate-300 lg:block">
      <div className="mb-8 flex items-center gap-3 px-2">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-sm font-black text-white">PE</div>
        <div>
          <div className="text-sm font-bold text-white">PromptEval</div>
          <div className="text-xs text-slate-500">Regression Console</div>
        </div>
      </div>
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
      {member ? (
        <div className="mt-8 border-t border-slate-800 px-2 pt-4">
          <div className="text-xs text-slate-500">当前登录</div>
          <div className="mt-1 truncate text-sm font-semibold text-slate-200">
            {member.displayName || member.userId}
          </div>
          <div className="mt-1 inline-flex items-center rounded-full bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-300">
            {member.role === 'admin' ? '管理员' : '访客'}
          </div>
        </div>
      ) : null}
    </aside>
  );
}
