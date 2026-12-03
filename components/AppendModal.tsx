'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { X, Loader2, Search } from 'lucide-react';

interface AppendModalProps {
  open: boolean;
  onClose: () => void;
  batchKey: string;
  datasetId: string;
  existingCases?: string[]; // 已经运行过的 case DB IDs (case_db_id / id)
  existingModels?: string[]; // 已经运行过的模型名称 (model)
  existingPrompts?: string[]; // 已经运行过的 prompt (promptId:versionId)
  onSuccess: () => void;
}

type AvailableModel = {
  id: string;
  name: string;
  category: 'generator' | 'eval' | 'both';
};

type CaseItem = {
  id: string;
  sampleId: string;
  labelComment: string | null;
  expectedBehavior: string | null;
};

type SelectablePrompt = {
  id: string;
  promptId: string;
  promptName: string;
  versionId: string;
  versionName: string;
};

type ExistingRun = {
  id: string;
  name: string;
  model: string;
  promptName?: string | null;
  versionName?: string | null;
  startedAt?: string | null;
};

export default function AppendModal({
  open,
  onClose,
  batchKey,
  datasetId,
  existingCases,
  existingModels,
  existingPrompts,
  onSuccess
}: AppendModalProps) {
  const [tab, setTab] = useState<'case' | 'eval'>('case');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState('');

  const [cases, setCases] = useState<CaseItem[]>([]);
  const [models, setModels] = useState<AvailableModel[]>([]);
  const [prompts, setPrompts] = useState<SelectablePrompt[]>([]);
  const [selectedCases, setSelectedCases] = useState<Set<string>>(new Set());
  const [selectedModels, setSelectedModels] = useState<Set<string>>(new Set());
  const [selectedPrompts, setSelectedPrompts] = useState<Set<string>>(new Set());
  const [existingRuns, setExistingRuns] = useState<ExistingRun[]>([]);
  // 计算基准：克隆哪次运行的生成结果与人工标注（模型 / Prompt 追加共用）
  const [baseRunId, setBaseRunId] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  // 加载候选数据
  useEffect(() => {
    if (!open) return;
    setError(null);
    setSelectedCases(new Set());
    setSelectedModels(new Set());
    setSelectedPrompts(new Set());
    setSearch('');

    async function loadData() {
      setLoading(true);
      try {
        // 1. 加载所有 cases
        const casesRes = await fetch(`/api/datasets/${datasetId}/cases`);
        const casesData = await casesRes.json();
        if (!casesRes.ok) throw new Error(casesData.error || '加载 Case 列表失败');

        // 2. 加载所有模型
        const modelsRes = await fetch('/api/models');
        const modelsData = await modelsRes.json();
        if (!modelsRes.ok) throw new Error(modelsData.error || '加载模型列表失败');

        // 3. 加载所有 Prompts
        const promptsRes = await fetch('/api/prompts');
        const promptsData = await promptsRes.json();
        if (!promptsRes.ok) throw new Error(promptsData.error || '加载 Prompt 列表失败');

        // 4. 加载批次已有数据（计算基准下拉必须依赖 existingRuns，因此始终请求）
        let finalExistingCases = existingCases;
        let finalExistingModels = existingModels;
        let finalExistingPrompts = existingPrompts;

        if (batchKey && batchKey !== 'null') {
          const appendInfoRes = await fetch(`/api/run-batches/${batchKey}/append`);
          const appendInfoData = await appendInfoRes.json();
          if (appendInfoRes.ok) {
            finalExistingCases = finalExistingCases || appendInfoData.existingCases || [];
            finalExistingModels = finalExistingModels || appendInfoData.existingModels || [];
            finalExistingPrompts = finalExistingPrompts || appendInfoData.existingPrompts || [];
            if (appendInfoData.existingRuns) {
              setExistingRuns(appendInfoData.existingRuns);
              if (appendInfoData.existingRuns.length > 0) {
                setBaseRunId(appendInfoData.existingRuns[0].id);
              }
            }
          } else {
            throw new Error(appendInfoData.error || '加载已有测试数据失败');
          }
        }

        const allCases: CaseItem[] = Array.isArray(casesData.cases) ? casesData.cases : [];
        const allModels: AvailableModel[] = Array.isArray(modelsData.models) ? modelsData.models : [];

        // 过滤：过滤掉已经存在于该批次中的 case；模型按类别过滤（同模型重复组合由后端去重）
        const existingCaseSet = new Set(finalExistingCases);

        const candidateCases = allCases.filter(c => !existingCaseSet.has(c.id));
        const candidateModels = allModels.filter(
          m => m.category === 'both' || m.category === 'eval'
        );

        const candidatePrompts: SelectablePrompt[] = [];
        for (const p of promptsData.prompts || []) {
          if (!p.versions || p.versions.length === 0) {
            const pKey = `${p.id}:`;
            candidatePrompts.push({ id: pKey, promptId: p.id, promptName: p.name, versionId: '', versionName: '草稿' });
          } else {
            for (const v of p.versions) {
              const pKey = `${p.id}:${v.id}`;
              candidatePrompts.push({ id: pKey, promptId: p.id, promptName: p.name, versionId: v.id, versionName: v.versionName });
            }
          }
        }

        setCases(candidateCases);
        setModels(candidateModels);
        setPrompts(candidatePrompts);
      } catch (err) {
        setError(err instanceof Error ? err.message : '加载候选数据失败');
      } finally {
        setLoading(false);
      }
    }

    loadData();
  }, [open, batchKey, datasetId, existingCases, existingModels, existingPrompts]);

  // 过滤后的 Case
  const filteredCases = useMemo(() => {
    if (!search.trim()) return cases;
    const s = search.toLowerCase();
    return cases.filter(
      c =>
        c.sampleId.toLowerCase().includes(s) ||
        (c.labelComment && c.labelComment.toLowerCase().includes(s))
    );
  }, [cases, search]);

  // 过滤后的 Model
  const filteredModels = useMemo(() => {
    if (!search.trim()) return models;
    const s = search.toLowerCase();
    return models.filter(
      m => m.id.toLowerCase().includes(s) || m.name.toLowerCase().includes(s)
    );
  }, [models, search]);

  // 过滤后的 Prompts
  const filteredPrompts = useMemo(() => {
    if (!search.trim()) return prompts;
    const s = search.toLowerCase();
    return prompts.filter(
      p => p.promptName.toLowerCase().includes(s) || p.versionName.toLowerCase().includes(s)
    );
  }, [prompts, search]);

  // 运行的可读标签：run 的 name 几乎总是空的，用「Prompt 名 + 版本」才能认出是哪次运行
  // 例：「通用｜评审模板 2.0 · doubao-seed... · 11/26 11:34」
  const runLabel = (r: ExistingRun) => {
    const time = r.startedAt
      ? new Date(r.startedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      : '';
    const pv = [r.promptName, r.versionName].filter(Boolean).join(' ');
    if (r.name && r.name !== '未命名') return `${r.name} · ${time}`;
    if (pv) return `${pv} · ${r.model} · ${time}`;
    return `${r.model} · ${time}`;
  };

  // 全选/反选 Cases
  const allCasesChecked = filteredCases.length > 0 && filteredCases.every(c => selectedCases.has(c.id));
  const toggleAllCases = () => {
    const next = new Set(selectedCases);
    if (allCasesChecked) {
      filteredCases.forEach(c => next.delete(c.id));
    } else {
      filteredCases.forEach(c => next.add(c.id));
    }
    setSelectedCases(next);
  };

  // 全选/反选 Models
  const allModelsChecked = filteredModels.length > 0 && filteredModels.every(m => selectedModels.has(m.id));
  const toggleAllModels = () => {
    const next = new Set(selectedModels);
    if (allModelsChecked) {
      filteredModels.forEach(m => next.delete(m.id));
    } else {
      filteredModels.forEach(m => next.add(m.id));
    }
    setSelectedModels(next);
  };

  // 全选/反选 Prompts
  const allPromptsChecked = filteredPrompts.length > 0 && filteredPrompts.every(p => selectedPrompts.has(p.id));
  const toggleAllPrompts = () => {
    const next = new Set(selectedPrompts);
    if (allPromptsChecked) {
      filteredPrompts.forEach(p => next.delete(p.id));
    } else {
      filteredPrompts.forEach(p => next.add(p.id));
    }
    setSelectedPrompts(next);
  };

  // 切换 item 选择状态
  const toggleCase = (id: string) => {
    const next = new Set(selectedCases);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedCases(next);
  };

  const toggleModel = (id: string) => {
    const next = new Set(selectedModels);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedModels(next);
  };

  const togglePrompt = (id: string) => {
    const next = new Set(selectedPrompts);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedPrompts(next);
  };

  // 提交追加数据
  const handleSubmit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        caseIds: tab === 'case' ? Array.from(selectedCases) : [],
        // 追加评测 tab：模型与 Prompt 均可多选（都选 = 模型 × Prompt 组合；不选 =
        // 沿用计算基准 run 自己的模型 / Prompt 版本）
        models: tab === 'eval' ? Array.from(selectedModels) : [],
        prompts: tab === 'eval' ? Array.from(selectedPrompts) : [],
        baseRunId: tab === 'eval' ? baseRunId : undefined
      };

      const res = await fetch(`/api/run-batches/${batchKey}/append`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '追加数据失败');

      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '追加执行失败');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 animate-fade-in">
      <div className="relative w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-2xl flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <h2 className="text-lg font-bold text-slate-900">追加评测内容</h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-50 hover:text-slate-700 transition"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Error alert */}
        {error && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
            {error}
          </div>
        )}

        {/* Tab Buttons */}
        <div className="mt-4 flex border-b border-slate-100">
          <button
            type="button"
            onClick={() => { setTab('case'); setSearch(''); }}
            className={`px-4 py-2 text-sm font-bold border-b-2 transition-colors ${tab === 'case' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
          >
            追加评测数据 (Case)
          </button>
          <button
            type="button"
            onClick={() => { setTab('eval'); setSearch(''); }}
            className={`px-4 py-2 text-sm font-bold border-b-2 transition-colors ${tab === 'eval' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
          >
            追加评测模型 / Prompt
          </button>
        </div>

        {/* Search */}
        <div className="relative mt-4">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder={tab === 'case' ? "搜索 Case ID 或标注备注..." : "搜索模型或 Prompt 名称 / 版本..."}
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-10 pr-4 py-2 text-sm outline-none focus:border-blue-500 focus:bg-white transition"
          />
        </div>

        {/* List Content */}
        <div className="flex-1 flex flex-col overflow-y-auto mt-4 border border-slate-100 rounded-lg min-h-[30vh]">
          {(tab === 'eval') && existingRuns.length > 0 && (
            <div className="bg-blue-50 border-b border-blue-100 p-3 px-4 shrink-0 flex items-center justify-between gap-2">
              <div className="text-sm font-semibold text-blue-800">
                请选择计算基准（即克隆哪个人工标注结果）：
              </div>
              <select
                value={baseRunId}
                onChange={e => setBaseRunId(e.target.value)}
                className="border border-blue-200 bg-white rounded-md text-sm px-2 py-1 outline-none focus:ring-2 focus:ring-blue-500 max-w-[260px] truncate"
                title="新运行的生成结果与人工标注将克隆自所选运行；生成模型不会被重新调用"
              >
                {existingRuns.map(r => (
                  <option key={r.id} value={r.id}>
                    {runLabel(r)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(tab === 'eval') && existingRuns.length > 0 && (
            <div className="bg-slate-50 border-b border-slate-100 px-4 py-2 shrink-0 text-xs text-slate-500">
              模型与 Prompt 都可不选：不选 = 沿用计算基准运行自己的模型 / Prompt 版本；都选 = 按「模型 × Prompt」组合追加。
            </div>
          )}

          {loading ? (
            <div className="flex h-48 flex-col items-center justify-center text-sm text-slate-400">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600 mb-2" />
              正在加载可选资源...
            </div>
          ) : tab === 'case' ? (
            <div className="flex-1 overflow-y-auto">
              {filteredCases.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-400">没有可选的追加 Cases</div>
              ) : (
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 sticky top-0 border-b border-slate-100">
                    <tr>
                      <th className="w-10 p-3 text-center">
                        <input
                          type="checkbox"
                          checked={allCasesChecked}
                          onChange={toggleAllCases}
                          className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                      </th>
                      <th className="p-3 font-semibold text-slate-600">Case ID</th>
                      <th className="p-3 font-semibold text-slate-600">标注备注与期望</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {filteredCases.map(c => (
                      <tr
                        key={c.id}
                        onClick={() => toggleCase(c.id)}
                        className={`cursor-pointer hover:bg-slate-50/60 transition-colors ${selectedCases.has(c.id) ? 'bg-blue-50/30' : ''}`}
                      >
                        <td className="p-3 text-center" onClick={e => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selectedCases.has(c.id)}
                            onChange={() => toggleCase(c.id)}
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          />
                        </td>
                        <td className="p-3 font-mono font-bold text-slate-900">{c.sampleId}</td>
                        <td className="p-3 text-xs text-slate-500 max-w-xs truncate" title={c.labelComment || c.expectedBehavior || ''}>
                          {c.labelComment || c.expectedBehavior || '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ) : (
            <div className="flex-1 flex flex-col overflow-hidden">
              {filteredModels.length === 0 && filteredPrompts.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-400">没有可选的追加模型或 Prompt</div>
              ) : (
                <div className="flex-1 overflow-y-auto">
                  {/* 追加模型 */}
                  <div className="px-3 py-2 text-xs font-bold text-slate-500 bg-slate-50/80 sticky top-0 border-b border-slate-100">
                    追加评测模型（Judge）
                  </div>
                  {filteredModels.length === 0 ? (
                    <div className="px-4 py-3 text-xs text-slate-400">没有可选的追加模型</div>
                  ) : (
                    <table className="w-full text-sm text-left">
                      <tbody className="divide-y divide-slate-50">
                        {filteredModels.map(m => (
                          <tr
                            key={m.id}
                            onClick={() => toggleModel(m.id)}
                            className={`cursor-pointer hover:bg-slate-50/60 transition-colors ${selectedModels.has(m.id) ? 'bg-blue-50/30' : ''}`}
                          >
                            <td className="w-10 p-2.5 text-center" onClick={e => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={selectedModels.has(m.id)}
                                onChange={() => toggleModel(m.id)}
                                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                              />
                            </td>
                            <td className="p-2.5 font-mono font-semibold text-slate-800">{m.id}</td>
                            <td className="p-2.5 text-slate-600">{m.name}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}

                  {/* 追加 Prompt */}
                  <div className="px-3 py-2 text-xs font-bold text-slate-500 bg-slate-50/80 sticky top-0 border-b border-slate-100 mt-2">
                    追加评审 Prompt 版本（裁判调优）
                  </div>
                  {filteredPrompts.length === 0 ? (
                    <div className="px-4 py-3 text-xs text-slate-400">没有可选的追加 Prompt</div>
                  ) : (
                    <table className="w-full text-sm text-left">
                      <tbody className="divide-y divide-slate-50">
                        {filteredPrompts.map(p => (
                          <tr
                            key={p.id}
                            onClick={() => togglePrompt(p.id)}
                            className={`cursor-pointer hover:bg-slate-50/60 transition-colors ${selectedPrompts.has(p.id) ? 'bg-blue-50/30' : ''}`}
                          >
                            <td className="w-10 p-2.5 text-center" onClick={e => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={selectedPrompts.has(p.id)}
                                onChange={() => togglePrompt(p.id)}
                                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                              />
                            </td>
                            <td className="p-2.5 font-semibold text-slate-800">{p.promptName}</td>
                            <td className="p-2.5 text-slate-600 font-mono text-xs">{p.versionName}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-4">
          <div className="text-xs text-slate-400">
            {tab === 'case'
              ? `已选中 ${selectedCases.size} 个 Cases`
              : `已选中 ${selectedModels.size} 个模型、${selectedPrompts.size} 个 Prompt`}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50 transition"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={
                submitting ||
                loading ||
                (tab === 'case' ? selectedCases.size === 0 : (selectedModels.size === 0 && selectedPrompts.size === 0))
              }
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 transition disabled:opacity-55"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              确认追加
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
