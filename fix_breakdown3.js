const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

const oldContainer = `<div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">`;
const newContainer = `<div className="flex h-2.5 w-full rounded-full bg-slate-100">`;

const oldChild = `<div key={s.label} className={\`group relative \${s.cls}\`} style={{ width: \`\${(s.value / total) * 100}%\` }}>`;
const newChild = `<div key={s.label} className={\`group relative \${s.cls} \${segs.length === 1 ? 'rounded-full' : ''} \${segs.length > 1 && s === segs[0] ? 'rounded-l-full' : ''} \${segs.length > 1 && s === segs[segs.length - 1] ? 'rounded-r-full' : ''}\`} style={{ width: \`\${(s.value / total) * 100}%\` }}>`;

code = code.replace(oldContainer, newContainer);
code = code.replace(oldChild, newChild);
fs.writeFileSync('app/analytics/page.tsx', code);
