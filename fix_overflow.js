const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

// Fix batch.name
const oldName = `<button type="button" onClick={() => setCollapsed((v) => !v)} className="text-sm font-bold text-slate-900 hover:text-blue-600 transition">`;
const newName = `<button type="button" onClick={() => setCollapsed((v) => !v)} className="text-sm font-bold text-slate-900 hover:text-blue-600 transition text-left truncate max-w-[200px] lg:max-w-[300px]" title={batch.name || formatDate(batch.startedAt)}>`;
code = code.replace(oldName, newName);

// Fix batch.datasetName
const oldDataset = `{batch.datasetName ? <span className="text-xs text-slate-400">{batch.datasetName}</span> : null}`;
const newDataset = `{batch.datasetName ? <span className="text-xs text-slate-400 truncate max-w-[150px] lg:max-w-[250px]" title={batch.datasetName}>{batch.datasetName}</span> : null}`;
code = code.replace(oldDataset, newDataset);

fs.writeFileSync('app/analytics/page.tsx', code);
