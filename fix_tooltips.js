const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

// Remove tooltip around creator
const oldCreator = `<Tooltip content={\`登录名 \${r.createdBy}\`}>
                          <span className="inline-flex items-center gap-1.5 cursor-default">
                          <UserRound className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span className="font-medium text-slate-700">{r.creatorName || r.createdBy}</span>
                        </span>
                        </Tooltip>`;
const newCreator = `<span className="inline-flex items-center gap-1.5">
                          <UserRound className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span className="font-medium text-slate-700">{r.creatorName || r.createdBy}</span>
                        </span>`;
code = code.replace(oldCreator, newCreator);

// Remove tooltip around delete run
const oldDelete = `<Tooltip content="删除这条运行结果" position="top-right">
                          <button
                            onClick={(e) => { e.stopPropagation(); onDeleteRun(r); }}
                            disabled={deleting}
                            className="inline-flex items-center rounded-lg border border-rose-200 bg-white px-2 py-1.5 text-xs font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                          >
                            <Trash2 className={\`h-3 w-3 \${deleting ? 'animate-pulse' : ''}\`} />
                          </button>
                        </Tooltip>`;
const newDelete = `<button
                            onClick={(e) => { e.stopPropagation(); onDeleteRun(r); }}
                            disabled={deleting}
                            className="inline-flex items-center rounded-lg border border-rose-200 bg-white px-2 py-1.5 text-xs font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                          >
                            <Trash2 className={\`h-3 w-3 \${deleting ? 'animate-pulse' : ''}\`} />
                          </button>`;
code = code.replace(oldDelete, newDelete);

fs.writeFileSync('app/analytics/page.tsx', code);
