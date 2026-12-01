const fs = require('fs');

let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

// Replace AccuracyBar
const newAccuracyBar = `function AccuracyBar({ run }: { run: RunRow }) {
  const { accuracy, matched, mismatched, undecided, unscorable, runFailed } = run;
  const total = matched + mismatched + undecided + unscorable + runFailed;
  if (total === 0) {
    return <span className="text-slate-300">-</span>;
  }
  
  const pct = (val: number) => (val / total) * 100;
  const tooltip = \`1 · 通过: \${matched}\\n0 · 不通过: \${mismatched}\\n-1 · 无法判断: \${undecided}\\n/ · 无法评测: \${unscorable}\\n! · 运行失败: \${runFailed}\`;
  
  return (
    <div className="flex items-center gap-2 justify-end" title={tooltip}>
      <div className="flex h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
        {matched > 0 && <div className="h-full bg-emerald-500" style={{ width: \`\${pct(matched)}%\` }} />}
        {mismatched > 0 && <div className="h-full bg-rose-500" style={{ width: \`\${pct(mismatched)}%\` }} />}
        {undecided > 0 && <div className="h-full bg-amber-400" style={{ width: \`\${pct(undecided)}%\` }} />}
        {unscorable > 0 && <div className="h-full bg-slate-400" style={{ width: \`\${pct(unscorable)}%\` }} />}
        {runFailed > 0 && <div className="h-full bg-violet-500" style={{ width: \`\${pct(runFailed)}%\` }} />}
      </div>
      <span className={\`w-12 text-right text-xs font-bold tabular-nums \${accuracyTone(accuracy)}\`}>
        {formatAccuracy(accuracy)}
      </span>
    </div>
  );
}`;

code = code.replace(/function AccuracyBar\(\{\s*value\s*\}\s*:\s*\{\s*value\s*:\s*number\s*\|\s*null\s*\|\s*undefined\s*\}\)\s*\{[\s\S]*?return\s*\([\s\S]*?\}\s*\)\s*;\s*\}/m, newAccuracyBar);

fs.writeFileSync('app/analytics/page.tsx', code);
