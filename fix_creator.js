const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

const oldSpan = `<span className="inline-flex items-center gap-1.5" title={\`登录名 \${r.createdBy}\`}>`;
const newSpan = `<Tooltip content={\`登录名 \${r.createdBy}\`}>
                          <span className="inline-flex items-center gap-1.5 cursor-default">`;

const oldEnd = `</span>
                      ) : (`;
const newEnd = `</span>
                        </Tooltip>
                      ) : (`;

code = code.replace(oldSpan, newSpan);
code = code.replace(oldEnd, newEnd);
fs.writeFileSync('app/analytics/page.tsx', code);
