const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

const newAccuracyBar = `function AccuracyBar({ run }: { run: RunRow }) {
  const { accuracy, matched, mismatched, undecided, unscorable, runFailed } = run;
  const total = matched + mismatched + undecided + unscorable + runFailed;
  if (total === 0) {
    return <span className="text-slate-300">-</span>;
  }
  
  const pct = (val) => (val / total) * 100;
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

const oldAccuracyBarRegex = /function AccuracyBar\(\{ value \}: \{ value: number \| null \| undefined \}\) \{[\s\S]*?return \([\s\S]*?\}\s*\);\s*\}/m;
code = code.replace(oldAccuracyBarRegex, newAccuracyBar);

const oldHeaders = `<th className="px-5 py-3">通过率</th>
              <th className="px-5 py-3">评测模型准确率</th>
              <th className="px-5 py-3 text-right">1 · 通过</th>
              <th className="px-5 py-3 text-right">0 · 不通过</th>
              <th className="px-5 py-3 text-right">-1 · 无法判断</th>
              <th className="px-5 py-3 text-right">/ · 无法评测</th>
              <th className="px-5 py-3 text-right">! · 运行失败</th>
              <th className="px-5 py-3 text-right">评测次数</th>
              <th className="px-5 py-3 text-right">操作</th>`;

const newHeaders = `<th className="px-5 py-3 text-right">通过率 / 判定分布</th>
              <th className="px-5 py-3 text-right">评测模型准确率</th>
              <th className="px-5 py-3 text-right">评测次数</th>
              <th className="sticky right-0 bg-white px-5 py-3 text-right shadow-[-4px_0_12px_rgba(0,0,0,0.05)] z-10">操作</th>`;

code = code.replace(oldHeaders, newHeaders);

const tbodyReplaceRegex = /<td className="px-5 py-3">\s*<AccuracyBar value=\{r.accuracy\} \/>\s*<\/td>[\s\S]*?<td className="px-5 py-3 text-right">\s*<div className="inline-flex items-center gap-1\.5">/m;

const newTbodyContent = `<td className="px-5 py-3">
                      <AccuracyBar run={r} />
                    </td>
                    <td className="px-5 py-3 text-right">
                      {r.manualAccuracy !== null ? (
                        <div className="flex items-center justify-end" title="评测模型判定准确率（已核验 cases 一致率）">
                          <span className="rounded bg-blue-50 text-blue-600 font-semibold px-2 py-0.5 text-xs">{formatAccuracy(r.manualAccuracy)}</span>
                        </div>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right text-slate-500 tabular-nums">{r.actualCases}</td>
                    <td className={\`sticky right-0 px-5 py-3 text-right shadow-[-4px_0_12px_rgba(0,0,0,0.05)] \${isOpen ? 'bg-blue-50/30' : 'bg-white group-hover:bg-slate-50/60'}\`}>
                      <div className="inline-flex items-center justify-end gap-1.5 w-full">`;

code = code.replace(tbodyReplaceRegex, newTbodyContent);

code = code.split('className={`cursor-pointer border-b border-slate-50 last:border-0 ${isOpen ? \'bg-blue-50/30\' : \'hover:bg-slate-50/60\'}`}').join('className={`group cursor-pointer border-b border-slate-50 last:border-0 ${isOpen ? \'bg-blue-50/30\' : \'hover:bg-slate-50/60\'}`}');

code = code.replace(/<tbody>/, `<tbody className="text-xs text-slate-700">`);
code = code.replace(/<td colSpan=\{12\}/, '<td colSpan={7}');

fs.writeFileSync('app/analytics/page.tsx', code);
