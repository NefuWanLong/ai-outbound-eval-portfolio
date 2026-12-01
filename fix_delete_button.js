const fs = require('fs');
let code = fs.readFileSync('app/runs/[id]/page.tsx', 'utf-8');

// Add state
const oldState = `const [rerunningCaseIds, setRerunningCaseIds] = useState<Set<string>>(new Set());`;
const newState = oldState + `\n  const [deletingCaseIds, setDeletingCaseIds] = useState<Set<string>>(new Set());`;
if (!code.includes('deletingCaseIds')) {
  code = code.replace(oldState, newState);
}

// Add import Trash2 if missing
if (!code.includes('Trash2')) {
  code = code.replace('RefreshCcw, Pencil, Check, X, Plus', 'RefreshCcw, Pencil, Check, X, Plus, Trash2');
}

// Add button next to 重新运行
const oldButton = `<button onClick={async (event) => {
    event.stopPropagation();
    const key = item.caseId;
    if (rerunningCaseIds.has(key) || isItemInFlight(item)) return;
    setRerunningCaseIds((prev) => new Set(prev).add(key));
    try {
      const res = await fetch(\`/api/runs/\${runId}/case/\${item.caseId}/rerun\`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '重新运行失败');
      // 不再逐个 alert 打断：结果直接体现在列表里；只有异常情形（仍是运行失败 / 出错）给行内提示
      loadDetail();
      if (data.warning) {
        setRerunNotice({ tone: 'warn', text: \`\${item.caseId} 已重新运行，但结果仍是「运行失败」：\${data.warning}\` });
      }
    } catch (err) {
      setRerunNotice({ tone: 'error', text: \`\${item.caseId} 重新运行失败：\${err instanceof Error ? err.message : '未知错误'}\` });
    } finally {
      setRerunningCaseIds((prev) => { const next = new Set(prev); next.delete(key); return next; });
    }
  }} disabled={rerunningCaseIds.has(item.caseId) || isItemInFlight(item)} title={isItemInFlight(item) ? '该 case 正在运行中，等出结果后才能重跑' : '按本次运行的模型 / Prompt 配置重新评测该 case，覆盖原结果'} className="whitespace-nowrap rounded-lg border border-violet-200 px-3 py-1.5 text-xs font-semibold text-violet-700 transition-colors hover:bg-violet-50 disabled:cursor-not-allowed disabled:opacity-60">
    {rerunningCaseIds.has(item.caseId) ? <><RefreshCcw className="mr-1 inline h-3 w-3 animate-spin" />重跑中…</> : isItemInFlight(item) ? '运行中' : '重新运行'}
  </button>`;

const newButtons = oldButton + `
  <button onClick={async (event) => {
    event.stopPropagation();
    if (!confirm(\`确定要从当前运行结果中删除 \${item.caseId} 吗？\\n删除后上方统计指标将自动更新。\`)) return;
    const key = item.caseId;
    if (deletingCaseIds.has(key)) return;
    setDeletingCaseIds((prev) => new Set(prev).add(key));
    try {
      const res = await fetch(\`/api/runs/\${runId}/case/\${item.caseId}\`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '删除失败');
      loadDetail();
    } catch (err) {
      alert(err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeletingCaseIds((prev) => { const next = new Set(prev); next.delete(key); return next; });
    }
  }} disabled={deletingCaseIds.has(item.caseId)} title="从当前结果中删除该 case（重算指标）" className="whitespace-nowrap rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60">
    {deletingCaseIds.has(item.caseId) ? <><Trash2 className="mr-1 inline h-3 w-3 animate-pulse" />删除中…</> : <><Trash2 className="mr-1 inline h-3 w-3" />删除</>}
  </button>`;

code = code.split(oldButton).join(newButtons);

fs.writeFileSync('app/runs/[id]/page.tsx', code);
