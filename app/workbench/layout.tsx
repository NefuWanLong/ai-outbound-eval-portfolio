'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const items = [
  { href: '/workbench/tasks', label: '评测任务' },
  { href: '/workbench/results', label: '结果汇总' },
  { href: '/workbench/datasets', label: 'Dataset 管理' },
];

export default function WorkbenchLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <>
      <div className="sticky top-0 z-40 border-b border-slate-200 bg-white px-5 py-2 md:pl-[17rem]">
        <nav className="flex items-center gap-1" aria-label="单论评测子目录">
          <span className="mr-3 text-xs font-bold uppercase tracking-wider text-slate-400">单论评测</span>
          {items.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return <Link key={item.href} href={item.href} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${active ? 'bg-blue-50 text-blue-700' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'}`}>{item.label}</Link>;
          })}
        </nav>
      </div>
      {children}
    </>
  );
}
