const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');
code = code.replace(/<td colSpan=\{12\}/, '<td colSpan={7}');
fs.writeFileSync('app/analytics/page.tsx', code);
