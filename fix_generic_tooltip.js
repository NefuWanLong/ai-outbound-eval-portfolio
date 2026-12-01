const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

const tooltipComponent = `
function Tooltip({ children, content, position = 'top' }: { children: React.ReactNode, content: React.ReactNode, position?: 'top' | 'top-right' }) {
  if (!content) return <>{children}</>;
  return (
    <div className="group relative inline-flex items-center justify-center">
      {children}
      <div className={\`pointer-events-none absolute z-50 w-max opacity-0 transition-opacity group-hover:opacity-100 \${
        position === 'top' 
          ? 'bottom-full left-1/2 -translate-x-1/2 mb-2' 
          : 'bottom-full right-0 mb-2'
      }\`}>
        <div className="rounded-lg bg-zinc-900 px-3 py-2 text-xs leading-relaxed text-white shadow-lg whitespace-pre-line text-left">
          {content}
        </div>
        <div className={\`absolute top-full border-4 border-transparent border-t-zinc-900 \${
          position === 'top' ? 'left-1/2 -translate-x-1/2' : 'right-4'
        }\`} />
      </div>
    </div>
  );
}
`;

// Insert after AccuracyBar
code = code.replace(/function AccuracyBar/g, tooltipComponent + '\nfunction AccuracyBar');

fs.writeFileSync('app/analytics/page.tsx', code);
