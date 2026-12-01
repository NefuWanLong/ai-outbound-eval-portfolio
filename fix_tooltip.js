const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

const oldAccBar = `<div className="flex items-center gap-2 justify-end" title={tooltip}>
      <div className="flex h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">`;
const newAccBar = `<div className="group relative flex items-center gap-2 justify-end">
      {/* 纯 CSS 悬浮气泡 */}
      <div className="pointer-events-none absolute bottom-full right-0 z-50 mb-2 w-max opacity-0 transition-opacity group-hover:opacity-100">
        <div className="rounded-lg bg-zinc-900 px-3 py-2 text-xs leading-relaxed text-white shadow-lg whitespace-pre-line text-left">
          {tooltip}
        </div>
        <div className="absolute right-6 top-full border-4 border-transparent border-t-zinc-900" />
      </div>

      <div className="flex h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">`;

code = code.replace(oldAccBar, newAccBar);

fs.writeFileSync('app/analytics/page.tsx', code);
