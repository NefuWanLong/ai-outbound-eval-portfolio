const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

code = code.replace(
  /<Tooltip content="重命名">\s*<button\s*onClick=\{\(e\) => \{ e\.stopPropagation\(\); setIsEditing\(true\); \}\}\s*className="opacity-0 group-hover\/title:opacity-100 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"\s*>\s*<Pencil className="h-3 w-3" \/>\s*<\/button>\s*<\/Tooltip>/,
  `<button
                onClick={(e) => { e.stopPropagation(); setIsEditing(true); }}
                title="重命名"
                className="opacity-0 group-hover/title:opacity-100 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
              >
                <Pencil className="h-3 w-3" />
              </button>`
);

fs.writeFileSync('app/analytics/page.tsx', code);
