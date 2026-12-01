const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

const oldAcc = `<div className="group relative flex items-center justify-end">
                          <div className="pointer-events-none absolute bottom-full right-0 z-50 mb-2 w-max opacity-0 transition-opacity group-hover:opacity-100">
                            <div className="rounded-lg bg-zinc-900 px-3 py-2 text-xs text-white shadow-lg">
                              评测模型判定准确率（已核验 cases 一致率）
                            </div>
                            <div className="absolute right-6 top-full border-4 border-transparent border-t-zinc-900" />
                          </div>
                          <span className="rounded bg-blue-50 text-blue-600 font-semibold px-2 py-0.5 text-xs">{formatAccuracy(r.manualAccuracy)}</span>
                        </div>`;
                        
const newAcc = `<div className="flex items-center justify-end" title="评测模型判定准确率（已核验 cases 一致率）">
                          <span className="rounded bg-blue-50 text-blue-600 font-semibold px-2 py-0.5 text-xs">{formatAccuracy(r.manualAccuracy)}</span>
                        </div>`;

code = code.replace(oldAcc, newAcc);

// Also remove Tooltip definition
code = code.replace(/function Tooltip[\s\S]*?<\/div>\s*\);\s*\}/, '');

fs.writeFileSync('app/analytics/page.tsx', code);
