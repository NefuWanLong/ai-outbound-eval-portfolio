const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

const oldDiv = `<Tooltip key={s.label} content={\`\${s.label}: \${s.value}\`}>
              <div className={s.cls} style={{ width: \`\${(s.value / total) * 100}%\`, height: '10px', minWidth: '4px' }} />
            </Tooltip>`;
const newDiv = `<div key={s.label} className={\`group relative \${s.cls}\`} style={{ width: \`\${(s.value / total) * 100}%\` }}>
              <div className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 z-50 mb-2 w-max opacity-0 transition-opacity group-hover:opacity-100">
                <div className="rounded-lg bg-zinc-900 px-3 py-2 text-xs text-white shadow-lg">
                  {s.label}: {s.value}
                </div>
                <div className="absolute left-1/2 top-full -translate-x-1/2 border-4 border-transparent border-t-zinc-900" />
              </div>
            </div>`;

code = code.replace(oldDiv, newDiv);
fs.writeFileSync('app/analytics/page.tsx', code);
