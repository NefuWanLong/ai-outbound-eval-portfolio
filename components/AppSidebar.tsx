'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, Cpu, Database, ExternalLink, PieChart, Tags, TerminalSquare, Users } from 'lucide-react';
import { useCurrentUser } from '@/lib/use-current-user';

const navItems = [
  { href: '/workbench', label: '评测工作台', icon: Activity },
  { href: '/models', label: '模型配置', icon: Cpu },
  { href: '/prompts', label: 'Prompt 管理', icon: TerminalSquare },
  { href: '/datasets', label: 'Dataset 管理', icon: Database },
  { href: '/analytics', label: '结果汇总', icon: PieChart },
];

// 「评测集标注」：指向外部标注平台
const annotationUrl = 'https://aiwh.rush.zhenguanyu.com/admin/data';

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
