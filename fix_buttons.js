const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

const oldAppend = `<button
            onClick={() => onAppendClick(batch)}
            title="追加 Case、模型或 Prompt"
            className="inline-flex flex-row items-center gap-0.5 whitespace-nowrap shrink-0 min-w-[85px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
          >
            <Plus className="h-3 w-3 shrink-0" />追加评测
          </button>`;

const newAppend = `<Tooltip content="追加 Case、模型或 Prompt">
            <button
              onClick={() => onAppendClick(batch)}
              className="inline-flex flex-row items-center gap-0.5 whitespace-nowrap shrink-0 min-w-[85px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
            >
              <Plus className="h-3 w-3 shrink-0" />追加评测
            </button>
          </Tooltip>`;

const oldDelete = `<button
            onClick={onDelete}
            disabled={deleting}
            title="删除记录"
            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-xs font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 shrink-0"
          >
            <Trash2 className="h-3 w-3 shrink-0" />{deleting ? '删除中' : '删除'}
          </button>`;

const newDelete = `<Tooltip content="删除整个批次记录">
            <button
              onClick={onDelete}
              disabled={deleting}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-xs font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 shrink-0"
            >
              <Trash2 className="h-3 w-3 shrink-0" />{deleting ? '删除中' : '删除'}
            </button>
          </Tooltip>`;

code = code.replace(oldAppend, newAppend);
code = code.replace(oldDelete, newDelete);
fs.writeFileSync('app/analytics/page.tsx', code);
