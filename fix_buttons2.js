const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

const oldExpand = `<button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? '展开该批次' : '收起该批次'}
          title={collapsed ? '展开' : '收起'}
          className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
        >
          <ChevronDown className={\`h-4 w-4 transition-transform \${collapsed ? '-rotate-90' : ''}\`} />
        </button>`;

const newExpand = `<Tooltip content={collapsed ? '展开' : '收起'}>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? '展开该批次' : '收起该批次'}
            className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <ChevronDown className={\`h-4 w-4 transition-transform \${collapsed ? '-rotate-90' : ''}\`} />
          </button>
        </Tooltip>`;

const oldRename = `<button
              onClick={(e) => { e.stopPropagation(); setIsEditing(true); }}
              title="重命名"
              className="opacity-0 group-hover/title:opacity-100 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
            >
              <Pencil className="h-3 w-3" />
            </button>`;

const newRename = `<Tooltip content="重命名">
              <button
                onClick={(e) => { e.stopPropagation(); setIsEditing(true); }}
                className="opacity-0 group-hover/title:opacity-100 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
              >
                <Pencil className="h-3 w-3" />
              </button>
            </Tooltip>`;

code = code.replace(oldExpand, newExpand);
code = code.replace(oldRename, newRename);
fs.writeFileSync('app/analytics/page.tsx', code);
