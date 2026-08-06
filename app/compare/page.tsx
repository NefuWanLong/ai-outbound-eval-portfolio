'use client';

import { useEffect, useMemo, useState } from 'react';
import { BarChart3, GitCompareArrows, RefreshCcw, Search } from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';

type Provider = 'claude' | 'codex';

type Dataset = { id: string; name: string; totalCases?: number; readyCases?: number };
type Prompt = { id: string; name: string };
type PromptVersion = { id: string; promptId: string; promptName?: string; versionName: string; versionType: string; createdAt: string };
type ModelOption = { id: string; name: string; vendor: string };

type CompareCell = {
  key: string;
  provider: Provider;
  model: string;
  runId: string | null;
  accuracy: number | null;
  matchedCases: number;
  actualRunCases: number;
  parseFailedCases: number;
  apiFailedCases: number;
  startedAt: string | null;
};

type MatrixRow = {
  versionId: string;
  versionName: string;
  promptName: string;
  versionType: string;
  createdAt: string;
  cells: CompareCell[];
};

type CaseCompareCell = {
  available?: boolean;
  runId?: string;
  expectedLabel?: string | null;
  predictedLabel?: string | null;
  matched?: boolean | null;
  status?: string;
  rawModelOutput?: string | null;
  errorMessage?: string | null;
  latencyMs?: number | null;
};

type CaseRow = {
  caseId: string;
  expectedLabel: string | null;
  correctAnswer: string | null;
  sourceTraceUrl: string | null;
  cells: Record<string, CaseCompareCell>;
  availableCount: number;
  correctCount: number;
  wrongCount: number;
  allCorrect: boolean;
  allWrong: boolean;
  hasDisagreement: boolean;
};

type CompareResult = {
  matrix: MatrixRow[];
  caseRows: CaseRow[];
  groups: Record<string, number>;
  groupSamples: Record<string, CaseRow[]>;
};

const MODEL_CATALOG: Record<Provider, ModelOption[]> = {
  codex: [
    { id: 'openai-gpt-5.6-luna', name: 'GPT 5.6 Luna', vendor: 'OpenAI' },
    { id: 'openai-gpt-5.6-sol', name: 'GPT 5.6 Sol', vendor: 'OpenAI' },
    { id: 'openai-gpt-5.6-terra', name: 'GPT 5.6 Terra', vendor: 'OpenAI' },
    { id: 'openai-gpt-5.5', name: 'GPT 5.5', vendor: 'OpenAI' },
    { id: 'openai-gpt-5.4', name: 'GPT 5.4', vendor: 'OpenAI' },
    { id: 'openai-gpt-5.4-mini', name: 'GPT 5.4 Mini', vendor: 'OpenAI' },
    { id: 'openai-gpt-5.3-codex-spark', name: 'Codex Spark', vendor: 'OpenAI' },
    { id: 'azure-openai-gpt-5.5', name: 'GPT 5.5', vendor: 'Azure OpenAI' },
    { id: 'azure-openai-gpt-5.4', name: 'GPT 5.4', vendor: 'Azure OpenAI' },
    { id: 'azure-openai-gpt-5.4-mini', name: 'GPT 5.4 Mini', vendor: 'Azure OpenAI' },
    { id: 'azure-openai-gpt-5.3-codex', name: 'Codex', vendor: 'Azure OpenAI' },
  ],
  claude: [
    { id: 'anthropic-claude-opus-5', name: 'Claude Opus 5', vendor: 'Anthropic' },
    { id: 'anthropic-claude-sonnet-5', name: 'Claude Sonnet 5', vendor: 'Anthropic' },
    { id: 'anthropic-claude-sonnet-4.6', name: 'Claude Sonnet 4.6', vendor: 'Anthropic' },
    { id: 'anthropic-claude-opus-4.8', name: 'Claude Opus 4.8', vendor: 'Anthropic' },
    { id: 'anthropic-claude-opus-4.7', name: 'Claude Opus 4.7', vendor: 'Anthropic' },
    { id: 'anthropic-claude-opus-4.6', name: 'Claude Opus 4.6', vendor: 'Anthropic' },
    { id: 'anthropic-claude-haiku-4.5', name: 'Claude Haiku 4.5', vendor: 'Anthropic' },
    { id: 'anthropic-claude-sonnet-4.6-ark', name: 'Sonnet 4.6 Ark', vendor: 'Volc Ark' },
    { id: 'bedrock-anthropic-claude-sonnet-4-6', name: 'Sonnet 4.6', vendor: 'AWS Bedrock' },
  ],
};

function formatAccuracy(value: number | null) {
  if (value === null || Number.isNaN(value)) return '-';
  return `${Math.round(value * 1000) / 10}%`;
}

function modelName(id: string) {
  for (const options of Object.values(MODEL_CATALOG)) {
    const found = options.find((item) => item.id === id);
    if (found) return found.name;
  }
  return id;
}

function cellTone(cell: CompareCell) {
  if (!cell.runId) return 'bg-slate-50 text-slate-400 border-slate-200';
  if ((cell.accuracy || 0) >= 0.9) return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if ((cell.accuracy || 0) >= 0.75) return 'bg-blue-50 text-blue-800 border-blue-200';
  return 'bg-rose-50 text-rose-800 border-rose-200';
}

function statusBadge(cell?: CaseCompareCell) {
  if (!cell?.available) return <span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-bold text-slate-400">未运行</span>;
  if (cell.matched === true) return <span className="rounded-full bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200">正确</span>;
  if (cell.status === 'parse_failed') return <span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-bold text-amber-700 ring-1 ring-amber-200">解析失败</span>;
  if (cell.status === 'failed') return <span className="rounded-full bg-rose-50 px-2 py-1 text-xs font-bold text-rose-700 ring-1 ring-rose-200">API 失败</span>;
  return <span className="rounded-full bg-rose-50 px-2 py-1 text-xs font-bold text-rose-700 ring-1 ring-rose-200">错误</span>;
}

function cellKey(versionId: string, modelKey: string) {
  return `${versionId}__${modelKey}`;
}

export default function ComparePage() {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [versions, setVersions] = useState<PromptVersion[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState('');
  const [selectedVersionIds, setSelectedVersionIds] = useState<string[]>([]);
  const [selectedModelKeys, setSelectedModelKeys] = useState<string[]>(['codex:openai-gpt-5.6-luna', 'claude:anthropic-claude-opus-5']);
  const [result, setResult] = useState<CompareResult | null>(null);
  const [activeGroup, setActiveGroup] = useState<'disagreement' | 'allWrong' | 'allCorrect' | 'baselineLost' | 'baselineWon'>('disagreement');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [versionSearch, setVersionSearch] = useState('');

  async function loadBase() {
    setMessage('');
    try {
      const [datasetRes, promptRes] = await Promise.all([fetch('/api/datasets'), fetch('/api/prompts')]);
      const datasetData = await datasetRes.json();
      const promptData = await promptRes.json();
      if (!datasetRes.ok) throw new Error(datasetData.error || '加载 Dataset 失败');
      if (!promptRes.ok) throw new Error(promptData.error || '加载 Prompt 失败');
      const datasetList: Dataset[] = datasetData.datasets || [];
      const promptList: Prompt[] = promptData.prompts || [];
      setDatasets(datasetList);
      setPrompts(promptList);
      setSelectedDatasetId((current) => current || datasetList[0]?.id || '');

      const versionGroups = await Promise.all(promptList.map(async (prompt) => {
        const response = await fetch(`/api/prompts/${prompt.id}/versions`);
        const data = await response.json();
        if (!response.ok) return [];
        return (data.versions || []).map((version: PromptVersion) => ({ ...version, promptName: prompt.name }));
      }));
      const allVersions = versionGroups.flat().sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
      setVersions(allVersions);
      setSelectedVersionIds((current) => current.length > 0 ? current : allVersions.slice(0, 3).map((item) => item.id));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '加载失败');
    }
  }

  async function runCompare() {
    if (!selectedDatasetId || selectedVersionIds.length === 0 || selectedModelKeys.length === 0) {
      setMessage('请选择 Dataset、Prompt 版本和模型');
      return;
    }
    setLoading(true);
    setMessage('');
    try {
      const params = new URLSearchParams();
      params.set('datasetId', selectedDatasetId);
      params.set('versionIds', selectedVersionIds.join(','));
      params.set('models', selectedModelKeys.join(','));
      const response = await fetch(`/api/compare?${params}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '生成对比失败');
      setResult(data);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '生成对比失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadBase(); }, []);

  const modelChoices = useMemo(() => (Object.entries(MODEL_CATALOG) as Array<[Provider, ModelOption[]]>).flatMap(([provider, models]) => models.map((model) => ({ provider, model, key: `${provider}:${model.id}` }))), []);
  const filteredVersions = versions.filter((version) => `${version.promptName} ${version.versionName}`.toLowerCase().includes(versionSearch.toLowerCase()));
  const groupRows = result?.groupSamples?.[activeGroup] || [];

  useEffect(() => {
    if (selectedDatasetId && selectedVersionIds.length > 0 && selectedModelKeys.length > 0) {
      runCompare();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDatasetId, selectedVersionIds.join(','), selectedModelKeys.join(',')]);

  return (
    <main className="flex min-h-screen bg-slate-100 text-slate-950">
      <AppSidebar />
      <section className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><GitCompareArrows className="h-4 w-4" />Compare</div>
              <h1 className="text-2xl font-bold tracking-tight">多模型多版本对比</h1>
              <p className="mt-1 text-sm text-slate-500">选择多个 Prompt 版本与多个模型，基于已有运行结果生成准确率矩阵和 case 差异分析。</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <a href="/workbench" className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">回到工作台</a>
              <button onClick={runCompare} disabled={loading} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60"><RefreshCcw className="h-4 w-4" />{loading ? '生成中...' : '生成对比'}</button>
            </div>
          </div>
        </header>

        <div className="px-5 py-5 md:px-8">
          {message && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{message}</div>}

          <section className="mb-5 grid gap-5 xl:grid-cols-[420px_1fr]">
            <aside className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="font-bold">对比配置</h2>
                <label className="mt-4 block text-xs font-bold text-slate-500">Dataset</label>
                <select value={selectedDatasetId} onChange={(event) => setSelectedDatasetId(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold">
                  {datasets.map((dataset) => <option key={dataset.id} value={dataset.id}>{dataset.name}（可测试 {dataset.readyCases || 0}）</option>)}
                </select>

                <div className="mt-5 flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-500">Prompt Versions</label>
                  <span className="text-xs font-bold text-blue-700">已选 {selectedVersionIds.length}</span>
                </div>
                <div className="relative mt-2">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input value={versionSearch} onChange={(event) => setVersionSearch(event.target.value)} placeholder="搜索 Prompt / Version" className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3 text-sm" />
                </div>
                <div className="mt-3 max-h-72 space-y-2 overflow-auto pr-1">
                  {filteredVersions.map((version) => {
                    const checked = selectedVersionIds.includes(version.id);
                    return <label key={version.id} className={`flex cursor-pointer gap-3 rounded-xl border p-3 text-sm ${checked ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
                      <input type="checkbox" checked={checked} onChange={() => setSelectedVersionIds((current) => checked ? current.filter((id) => id !== version.id) : [...current, version.id])} />
                      <span className="min-w-0">
                        <span className="block truncate font-bold">{version.promptName}</span>
                        <span className="block truncate text-xs text-slate-500">{version.versionName} · {version.versionType}</span>
                      </span>
                    </label>;
                  })}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between">
                  <h2 className="font-bold">Models</h2>
                  <span className="text-xs font-bold text-blue-700">已选 {selectedModelKeys.length}</span>
                </div>
                <div className="mt-3 space-y-2">
                  {modelChoices.map(({ provider, model, key }) => {
                    const checked = selectedModelKeys.includes(key);
                    return <label key={key} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm ${checked ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
                      <input type="checkbox" checked={checked} onChange={() => setSelectedModelKeys((current) => checked ? current.filter((item) => item !== key) : [...current, key])} />
                      <span className="flex-1 min-w-0">
                        <span className="block font-bold">{model.name}</span>
                        <span className="block truncate text-xs text-slate-500">{provider} · {model.vendor} · {model.id}</span>
                      </span>
                    </label>;
                  })}
                </div>
              </div>
            </aside>

            <section className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
                <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">错变对候选</div><div className="mt-2 text-2xl font-black">{result?.groups?.baselineWon ?? '-'}</div></div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">对变错风险</div><div className="mt-2 text-2xl font-black">{result?.groups?.baselineLost ?? '-'}</div></div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">模型分歧</div><div className="mt-2 text-2xl font-black">{result?.groups?.disagreement ?? '-'}</div></div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">一直正确</div><div className="mt-2 text-2xl font-black">{result?.groups?.allCorrect ?? '-'}</div></div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">一直错误</div><div className="mt-2 text-2xl font-black">{result?.groups?.allWrong ?? '-'}</div></div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-4 flex items-center justify-between"><div><h2 className="font-bold">Prompt Version × Model 矩阵</h2><p className="text-sm text-slate-500">单元格显示最近一次完成运行；空单元格表示该组合尚未运行。</p></div><BarChart3 className="h-5 w-5 text-slate-400" /></div>
                <div className="overflow-auto rounded-xl border border-slate-200">
                  <table className="w-full min-w-[880px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-3">Prompt Version</th>{selectedModelKeys.map((key) => <th key={key} className="px-3 py-3">{modelName(key.split(':').slice(1).join(':'))}<div className="mt-0.5 font-mono text-[10px] normal-case text-slate-400">{key}</div></th>)}</tr></thead>
                    <tbody>{result?.matrix?.map((row) => <tr key={row.versionId} className="border-t border-slate-200"><td className="px-3 py-3"><div className="font-bold">{row.promptName}</div><div className="text-xs text-slate-500">{row.versionName}</div></td>{row.cells.map((cell) => <td key={cell.key} className="px-3 py-3"><a href={cell.runId ? `/runs/${cell.runId}` : '#'} className={`block rounded-xl border p-3 ${cellTone(cell)} ${cell.runId ? 'hover:brightness-95' : 'pointer-events-none'}`}><div className="text-lg font-black">{formatAccuracy(cell.accuracy)}</div><div className="mt-1 text-xs font-semibold">{cell.runId ? `${cell.matchedCases}/${cell.actualRunCases}` : '未运行'}</div>{cell.parseFailedCases + cell.apiFailedCases > 0 && <div className="mt-1 text-[11px]">异常 {cell.parseFailedCases + cell.apiFailedCases}</div>}</a></td>)}</tr>)}</tbody>
                  </table>
                  {!result && <div className="p-10 text-center text-sm text-slate-500">选择配置后点击“生成对比”。</div>}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-4 flex flex-wrap gap-2">
                  {[
                    ['disagreement', '模型分歧'],
                    ['baselineWon', '错变对候选'],
                    ['baselineLost', '对变错风险'],
                    ['allWrong', '一直错误'],
                    ['allCorrect', '一直正确'],
                  ].map(([key, label]) => <button key={key} onClick={() => setActiveGroup(key as typeof activeGroup)} className={`rounded-xl px-3 py-2 text-sm font-bold ${activeGroup === key ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}>{label} {result?.groups?.[key] ?? 0}</button>)}
                </div>
                <div className="overflow-auto rounded-xl border border-slate-200">
                  <table className="w-full min-w-[980px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-3">Case</th><th className="px-3 py-3">正确答案</th>{selectedVersionIds.flatMap((versionId) => selectedModelKeys.map((modelKey) => <th key={cellKey(versionId, modelKey)} className="px-3 py-3">{modelName(modelKey.split(':').slice(1).join(':'))}</th>))}</tr></thead>
                    <tbody>{groupRows.map((row) => <tr key={row.caseId} className="border-t border-slate-200 align-top"><td className="px-3 py-3 font-mono font-bold">{row.caseId}<div className="mt-1 text-xs font-sans text-slate-500">expected: {row.expectedLabel || '-'}</div></td><td className="max-w-md px-3 py-3 text-xs text-slate-600"><div className="line-clamp-4">{row.correctAnswer || '-'}</div>{row.sourceTraceUrl && <a href={row.sourceTraceUrl} target="_blank" className="mt-1 inline-block font-bold text-blue-700">trace</a>}</td>{selectedVersionIds.flatMap((versionId) => selectedModelKeys.map((modelKey) => {
                      const key = cellKey(versionId, modelKey);
                      const cell = row.cells[key];
                      return <td key={key} className="px-3 py-3">{statusBadge(cell)}<div className="mt-1 text-xs text-slate-500">pred: {cell?.predictedLabel || '-'}</div>{cell?.runId && <a href={`/runs/${cell.runId}`} className="mt-1 inline-block text-xs font-bold text-blue-700">看 Run</a>}</td>;
                    }))}</tr>)}</tbody>
                  </table>
                  {result && groupRows.length === 0 && <div className="p-10 text-center text-sm text-slate-500">当前分组暂无 case。</div>}
                  {!result && <div className="p-10 text-center text-sm text-slate-500">生成对比后展示 case 差异。</div>}
                </div>
              </div>
            </section>
          </section>
        </div>
      </section>
    </main>
  );
}
