const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

const oldBtn = `<button
                          onClick={(e) => { e.stopPropagation(); onDeleteRun(r); }}
                          disabled={deleting}
                          title="删除这条运行结果"
                          className="inline-flex items-center rounded-lg border border-rose-200 bg-white px-2 py-1.5 text-xs font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                        >
                          <Trash2 className={\`h-3 w-3 \${deleting ? 'animate-pulse' : ''}\`} />
                        </button>`;

const newBtn = `<Tooltip content="删除这条运行结果" position="top-right">
                          <button
                            onClick={(e) => { e.stopPropagation(); onDeleteRun(r); }}
                            disabled={deleting}
                            className="inline-flex items-center rounded-lg border border-rose-200 bg-white px-2 py-1.5 text-xs font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                          >
                            <Trash2 className={\`h-3 w-3 \${deleting ? 'animate-pulse' : ''}\`} />
                          </button>
                        </Tooltip>`;

code = code.replace(oldBtn, newBtn);
fs.writeFileSync('app/analytics/page.tsx', code);
