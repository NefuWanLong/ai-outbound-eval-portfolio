'use client';

import { useEffect, useMemo, useState } from 'react';
import { AppSidebar } from '@/components/AppSidebar';
import type { Config, Data, Run } from '@/lib/scenario-types';

type Row = { key: string; model: string; prompt: string; runs: Run[] };
const emptyRole = { model: '', prompt: '' };

async function call<T>(body?: object): Promise<T> {
  const response = await fetch('/api/scenarios', body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '请求失败');
  return data;
}

function score(runs: Run[]) {
  const completed = runs.filter((r) => r.state.report);
  const valid = completed.filter((r) => r.state.report?.valid);
  const passed = valid.filter((r) => r.state.report?.pass);
  const average = valid.length ? valid.reduce((sum, r) => sum + (r.state.report?.score || 0), 0) / valid.length : 0;
  const turns = completed.length ? completed.reduce((sum, r) => sum + r.state.lines.length, 0) / completed.length : 0;
  return { completed: completed.length, valid: valid.length, passed: passed.length, average, turns };
}

export default function ScenarioComparePage() {
  const [data, setData] = useState<Data>({ models: [], prompts: [], scenes: [], runs: [] });
  const [scenario, setScenario] = useState('');
  const [user, setUser] = useState(emptyRole);
  const [judge, setJudge] = useState(emptyRole);
  const [targetPrompt, setTargetPrompt] = useState('');
  const [targets, setTargets] = useState<string[]>([]);
  const [repeat, setRepeat] = useState(1);
  const [results, setResults] = useState<Run[]>([]);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const [detail, setDetail] = useState<Run | null>(null);

  useEffect(() => { call<Data>().then((value) => { setData(value); setScenario(value.scenes[0]?.id || ''); }).catch((e) => setMessage(e.message)); }, []);
  const rows = useMemo<Row[]>(() => {
    const map = new Map<string, Row>();
    for (const run of results) {
      const key = `${run.config.target.model}|${run.config.target.prompt}`;
      if (!map.has(key)) map.set(key, { key, model: run.config.target.model, prompt: run.config.target.prompt, runs: [] });
      map.get(key)!.runs.push(run);
    }
    return Array.from(map.values());
  }, [results]);
  const optionName = (id: string) => data.models.find((m) => m.id === id)?.name || id;
  const promptName = (id: string) => data.prompts.find((p) => p.id === id)?.name || id;
  const total = targets.length * repeat;

  async function start() {
    if (!scenario || !user.model || !judge.model || !user.prompt || !judge.prompt || !targetPrompt || !targets.length) return setMessage('请选择剧本、用户模拟模型、裁判模型、被测 Prompt 和至少一个被测模型');
    setRunning(true); setMessage(''); setResults([]);
    try {
      let completed: Run[] = [];
      let index = 0;
      for (const model of targets) for (let i = 0; i < repeat; i += 1) {
        setMessage(`正在运行 ${++index} / ${total}`);
        let run = await call<Run>({ action: 'start', scenario, config: { target: { model, prompt: targetPrompt }, user, judge } satisfies Config });
        while (!run.state.report && !run.state.error) run = await call<Run>({ action: 'step', id: run.id });
        completed = [...completed, run]; setResults([...completed]);
      }
      setMessage(`已完成 ${completed.length} 通场景评测`);
    } catch (e) { setMessage(e instanceof Error ? e.message : '运行失败'); } finally { setRunning(false); }
  }

  return <div className="flex min-h-screen bg-slate-50"><AppSidebar /><main className="min-w-0 flex-1 px-8 py-8"><div className="mx-auto max-w-7xl space-y-6">
    <header><p className="text-sm font-semibold text-indigo-600">Scenario Evaluation</p><h1 className="mt-1 text-3xl font-bold text-slate-900">场景评测对比</h1><p className="mt-2 text-sm text-slate-500">固定同一用户模拟模型、裁判模型和剧本，横向比较多个被测模型的多轮表现。</p></header>
    <section className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:grid-cols-4">
      <label className="text-sm font-semibold">剧本<select className="mt-2 w-full rounded-lg border p-2 font-normal" value={scenario} onChange={(e) => setScenario(e.target.value)}>{data.scenes.map((s) => <option key={s.id} value={s.id}>{s.script.name} · v{s.version}</option>)}</select></label>
      <RoleSelect title="用户模拟模型" value={user} setValue={setUser} data={data} />
      <RoleSelect title="裁判模型" value={judge} setValue={setJudge} data={data} />
      <label className="text-sm font-semibold">重复次数<input type="number" min={1} max={20} className="mt-2 w-full rounded-lg border p-2 font-normal" value={repeat} onChange={(e) => setRepeat(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} /></label>
      <label className="text-sm font-semibold lg:col-span-2">被测 Prompt<select className="mt-2 w-full rounded-lg border p-2 font-normal" value={targetPrompt} onChange={(e) => setTargetPrompt(e.target.value)}><option value="">请选择</option>{data.prompts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <div className="lg:col-span-2"><div className="text-sm font-semibold">被测模型（可多选）</div><div className="mt-2 flex max-h-28 flex-wrap gap-2 overflow-auto">{data.models.map((m) => <label key={m.id} className={`cursor-pointer rounded-lg border px-3 py-2 text-xs ${targets.includes(m.id) ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-200'}`}><input className="mr-1" type="checkbox" checked={targets.includes(m.id)} onChange={() => setTargets((v) => v.includes(m.id) ? v.filter((x) => x !== m.id) : [...v, m.id])} />{m.name}</label>)}</div></div>
      <div className="flex items-end lg:col-span-4"><button disabled={running} onClick={start} className="rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-40">{running ? '运行中…' : `开始对比（${total} 通）`}</button>{message && <span className="ml-4 text-sm text-slate-500">{message}</span>}</div>
    </section>
    {rows.length > 0 && <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="border-b px-5 py-4"><h2 className="font-bold">模型对比结果</h2></div><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-5 py-3">被测模型</th><th className="px-5 py-3">样本数</th><th className="px-5 py-3">平均分</th><th className="px-5 py-3">通过率</th><th className="px-5 py-3">有效率</th><th className="px-5 py-3">平均轮数</th><th className="px-5 py-3">详情</th></tr></thead><tbody>{rows.map((row) => { const s = score(row.runs); return <tr key={row.key} className="border-t"><td className="px-5 py-4 font-semibold">{optionName(row.model)}<div className="text-xs font-normal text-slate-400">{promptName(row.prompt)}</div></td><td className="px-5 py-4">{s.completed}/{row.runs.length}</td><td className="px-5 py-4 font-bold text-indigo-700">{s.valid ? s.average.toFixed(1) : '—'}</td><td className="px-5 py-4">{s.valid ? `${Math.round(s.passed / s.valid * 100)}%` : '—'}</td><td className="px-5 py-4">{s.completed ? `${Math.round(s.valid / s.completed * 100)}%` : '—'}</td><td className="px-5 py-4">{s.completed ? s.turns.toFixed(1) : '—'}</td><td className="px-5 py-4"><button className="text-indigo-600 hover:underline" onClick={() => setDetail(row.runs[row.runs.length - 1])}>查看回放</button></td></tr>; })}</tbody></table></section>}
    {detail && <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex justify-between"><h2 className="font-bold">{optionName(detail.config.target.model)} · 对话回放</h2><button className="text-sm text-slate-500" onClick={() => setDetail(null)}>关闭</button></div><div className="mt-3 rounded-lg bg-slate-50 p-3 text-sm">{detail.state.report?.summary || detail.state.error || '未完成'}</div><div className="mt-4 space-y-2">{detail.state.lines.map((line, i) => <div key={i} className={`rounded-lg p-3 text-sm ${line.role === 'target' ? 'ml-8 bg-indigo-50' : 'mr-8 bg-slate-100'}`}><b>{line.role === 'target' ? '被测模型' : '用户模拟'}：</b>{line.text}{line.event ? <span className="ml-2 text-xs text-amber-600">({line.event})</span> : null}</div>)}</div></section>}
  </div></main></div>;
}

function RoleSelect({ title, value, setValue, data }: { title: string; value: { model: string; prompt: string }; setValue: (v: { model: string; prompt: string }) => void; data: Data }) { return <label className="text-sm font-semibold">{title}<select className="mt-2 w-full rounded-lg border p-2 font-normal" value={value.model} onChange={(e) => setValue({ ...value, model: e.target.value })}><option value="">请选择模型</option>{data.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select><select className="mt-2 w-full rounded-lg border p-2 font-normal" value={value.prompt} onChange={(e) => setValue({ ...value, prompt: e.target.value })}><option value="">请选择 Prompt</option>{data.prompts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>; }
