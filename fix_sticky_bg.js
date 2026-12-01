const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

code = code.replace(
  "className={`sticky right-0 px-5 py-3 text-right shadow-[-4px_0_12px_rgba(0,0,0,0.05)] ${isOpen ? 'bg-blue-50/30' : 'bg-white group-hover:bg-slate-50/60'}`}",
  "className={`sticky right-0 px-5 py-3 text-right shadow-[-4px_0_12px_rgba(0,0,0,0.05)] z-10 ${isOpen ? 'bg-blue-50' : 'bg-white group-hover:bg-slate-50'}`}"
);

fs.writeFileSync('app/analytics/page.tsx', code);
