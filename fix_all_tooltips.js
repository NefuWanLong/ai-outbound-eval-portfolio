const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

// Revert 展开
code = code.replace(
  /<Tooltip content=\{collapsed \? '展开' : '收起'\}>\s*<button\s*type="button"\s*onClick=\{\(\) => setCollapsed\(\(v\) => !v\)\}\s*aria-expanded=\{!collapsed\}\s*aria-label=\{collapsed \? '展开该批次' : '收起该批次'\}\s*className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"\s*>\s*<ChevronDown className=\{\`h-4 w-4 transition-transform \$\{collapsed \? '-rotate-90' : ''\}\`\} \/>\s*<\/button>\s*<\/Tooltip>/,
  `<button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? '展开该批次' : '收起该批次'}
            title={collapsed ? '展开' : '收起'}
            className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <ChevronDown className={\`h-4 w-4 transition-transform \${collapsed ? '-rotate-90' : ''}\`} />
          </button>`
);

// Revert 重命名
code = code.replace(
  /<Tooltip content="重命名">\s*<button\s*onClick=\{\(e\) => \{ e\.stopPropagation\(\); setIsEditing\(true\); \}\}\s*className="rounded-md p-1\.5 text-slate-400 opacity-0 transition hover:bg-slate-100 hover:text-slate-700 group-hover:opacity-100"\s*>\s*<Pencil className="h-3 w-3" \/>\s*<\/button>\s*<\/Tooltip>/,
  `<button
                onClick={(e) => { e.stopPropagation(); setIsEditing(true); }}
                title="重命名"
                className="rounded-md p-1.5 text-slate-400 opacity-0 transition hover:bg-slate-100 hover:text-slate-700 group-hover:opacity-100"
              >
                <Pencil className="h-3 w-3" />
              </button>`
);

// Revert 追加
code = code.replace(
  /<Tooltip content="追加 Case、模型或 Prompt">\s*<button\s*onClick=\{\(\) => onAppendClick\(batch\)\}\s*className="inline-flex flex-row items-center gap-0\.5 whitespace-nowrap shrink-0 min-w-\[85px\] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700 transition hover:bg-slate-50"\s*>\s*<Plus className="h-3 w-3 shrink-0" \/>追加评测\s*<\/button>\s*<\/Tooltip>/,
  `<button
              onClick={() => onAppendClick(batch)}
              title="追加 Case、模型或 Prompt"
              className="inline-flex flex-row items-center gap-0.5 whitespace-nowrap shrink-0 min-w-[85px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
            >
              <Plus className="h-3 w-3 shrink-0" />追加评测
            </button>`
);

// Revert 删除整个批次记录
code = code.replace(
  /<Tooltip content="删除整个批次记录">\s*<button\s*onClick=\{onDelete\}\s*disabled=\{deleting\}\s*className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-xs font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 shrink-0"\s*>\s*<Trash2 className="h-3 w-3 shrink-0" \/>\{deleting \? '删除中' : '删除'\}\s*<\/button>\s*<\/Tooltip>/,
  `<button
              onClick={onDelete}
              disabled={deleting}
              title="删除整个批次记录"
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-xs font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 shrink-0"
            >
              <Trash2 className="h-3 w-3 shrink-0" />{deleting ? '删除中' : '删除'}
            </button>`
);

fs.writeFileSync('app/analytics/page.tsx', code);
