const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

const oldDiv = `<div key={s.label} className={s.cls} style={{ width: \`\${(s.value / total) * 100}%\` }} title={\`\${s.label} \${s.value}\`} />`;
const newDiv = `<Tooltip key={s.label} content={\`\${s.label}: \${s.value}\`}>
              <div className={s.cls} style={{ width: \`\${(s.value / total) * 100}%\`, height: '10px', minWidth: '4px' }} />
            </Tooltip>`;

code = code.replace(oldDiv, newDiv);
fs.writeFileSync('app/analytics/page.tsx', code);
