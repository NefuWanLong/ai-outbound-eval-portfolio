'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { X, Loader2, Search, ChevronDown, ChevronRight, RotateCcw, Check } from 'lucide-react';
import {
  DEFAULT_JUDGE_FIELD_VISIBILITY,
  JUDGE_FIELD_VISIBILITY_META,
  enforceJudgeRequiredFields,
  normalizeJudgeFieldVisibility,
  upgradeLegacyJudgeVisibility,
  type JudgeFieldVisibility,
} from '@/lib/prompt-eval-types';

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

type ExistingRun = {
  id: string;
  name: string;
  model: string;
  promptName?: string | null;
  versionName?: string | null;
  isBaseline?: boolean;
  judgeFieldVisibility?: JudgeFieldVisibility;
  startedAt?: string | null;
};

type SelectablePrompt = {
  id: string;
  promptId: string;
  promptName: string;
  versionId: string;
  versionName: string;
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
  const [tab, setTab] = useState<'case' | 'model' | 'prompt'>('case');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState('');

  const [cases, setCases] = useState<CaseItem[]>([]);
  const [models, setModels] = useState<AvailableModel[]>([]);
  const [prompts, setPrompts] = useState<SelectablePrompt[]>([]);
  const [selectedCases, setSelectedCases] = useState<Set<string>>(new Set());
  const [selectedModels, setSelectedModels] = useState<Set<string>>(new Set());
  const [selectedPrompts, setSelectedPrompts] = useState<Set<string>>(new Set());
  const [selectedPromptModels, setSelectedPromptModels] = useState<Set<string>>(new Set());
  const [existingRuns, setExistingRuns] = useState<ExistingRun[]>([]);
  const [error, setError] = useState<string | null>(null);

  // 评测模型输入内容范围（重跑评测时可重选，修正此前配置有误的输入范围；
  // 生成模型结果照常克隆，不受影响）。model / prompt 两标签页共用同一份配置。
  const [judgeVisibility, setJudgeVisibility] = useState<JudgeFieldVisibility>(DEFAULT_JUDGE_FIELD_VISIBILITY);
  // 默认收起：展开态的 10 行开关约 300px，会把弹窗内选择列表 / 底部按钮挤出 85vh 可视区；
  // 折叠条上常驻显示当前开启模块摘要，需要调整时再展开
  const [judgeVisibilityOpen, setJudgeVisibilityOpen] = useState(false);

  // 加载候选数据
  useEffect(() => {
    if (!open) return;
    setError(null);
    setSelectedCases(new Set());
    setSelectedModels(new Set());
    setSelectedPrompts(new Set());
    setSelectedPromptModels(new Set());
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

        // 4. 加载已有数据（如果未直接传入）
        let finalExistingCases = existingCases;
        let finalExistingModels = existingModels;
        let finalExistingPrompts = existingPrompts;

        if (!finalExistingCases || !finalExistingModels || !finalExistingPrompts) {
          if (!batchKey || batchKey === 'null') {
            setLoading(false);
            return; // 还在加载中，不发起无效的请求
          }
          const appendInfoRes = await fetch(`/api/run-batches/${batchKey}/append`);
          const appendInfoData = await appendInfoRes.json();
          if (appendInfoRes.ok) {
            finalExistingCases = finalExistingCases || appendInfoData.existingCases || [];
            finalExistingModels = finalExistingModels || appendInfoData.existingModels || [];
            finalExistingPrompts = finalExistingPrompts || appendInfoData.existingPrompts || [];
            if (appendInfoData.existingRuns) {
              setExistingRuns(appendInfoData.existingRuns);
              // 克隆来源一律 = 批次基准运行（结果汇总里「设为基准」的那次），不再支持自定义选择
              // 回显克隆来源当前生效的评测输入配置，作为重选的起点
              const runs: ExistingRun[] = appendInfoData.existingRuns || [];
              const source = runs.find((r) => r.isBaseline) || runs[0];
              if (source?.judgeFieldVisibility) {
                // 必选材料（生成模型输入/输出）归真；旧默认（标注参考全关）识别升级为新默认，
                // 用户主动定制过的配置原样保留
                setJudgeVisibility(
                  enforceJudgeRequiredFields(
                    upgradeLegacyJudgeVisibility(normalizeJudgeFieldVisibility(source.judgeFieldVisibility))
                  )
                );
              }
            }
          } else {
            throw new Error(appendInfoData.error || '加载已有测试数据失败');
          }
        }

        const allCases: CaseItem[] = Array.isArray(casesData.cases) ? casesData.cases : [];
        const allModels: AvailableModel[] = Array.isArray(modelsData.models) ? modelsData.models : [];

        // 过滤：过滤掉已经存在于该批次中的 case 与模型
        const existingCaseSet = new Set(finalExistingCases);
        const existingModelSet = new Set(finalExistingModels);
        const existingPromptSet = new Set(finalExistingPrompts);
        setSelectedPromptModels(new Set(finalExistingModels));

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

  // 裁判调优模式：可重跑的模型列表（批次内已出现的模型去重）
  const promptModelOptions = useMemo(
    () => Array.from(new Set([...(existingModels || []), ...existingRuns.map(r => r.model)])),
    [existingModels, existingRuns]
  );

  // 运行的可读标签：run 的 name 几乎总是空的，用「Prompt 名 + 版本」才能认出是哪次运行
  // 例：「通用｜评审模板 2.0 · 11/26 11:34」；同一 Prompt+版本多次运行时再靠时间区分
  const runLabel = (r: { name?: string | null, promptName?: string | null, versionName?: string | null, model?: string, startedAt?: string | null }) => {
    const time = r.startedAt
      ? new Date(r.startedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      : '';
    const pv = [r.promptName, r.versionName].filter(Boolean).join(' ');
    if (r.name && r.name !== '未命名') return `${r.name} · ${time}`;
    if (pv) return `${pv} · ${time}`;
    return `${r.model || '运行'} · ${time}`;
  };

  // 克隆来源一律 = 批次基准运行（结果汇总里「设为基准」的那次）；不可自定义选择
  const baselineRun = existingRuns.find(r => r.isBaseline) || null;

  // 评测模型必选材料 = 「生成模型输出」（唯一评判对象）+「生成模型输入」（评审判据）；
  // 「历史对话」「用户输入」等其余模块为可选参考，不再强制
  const judgeRequiredFieldsOk = judgeVisibility.generatorOutput && judgeVisibility.generatorInput;
  const judgeVisibilitySummary = () => {
    const on = JUDGE_FIELD_VISIBILITY_META.filter((m) => judgeVisibility[m.key]).map((m) => m.label);
    return on.length > 0 ? on.join('、') : '无';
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
        models: tab === 'model' ? Array.from(selectedModels) : [],
        prompts: tab === 'prompt' ? Array.from(selectedPrompts) : [],
        promptModels: tab === 'prompt' ? Array.from(selectedPromptModels) : [],
        // 重跑评测（追加模型 / 裁判调优）时重选的评测模型输入内容范围；追加 Case 不涉及。
        // 必选材料（生成模型输入/输出）在构造 payload 时再归真一次，防 state 被旧数据污染
        judgeFieldVisibility: tab === 'case' ? undefined : enforceJudgeRequiredFields(judgeVisibility)
        // 克隆来源不再由前端指定：一律由后端取批次基准运行（is_baseline=true）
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

  /** 评测模型输入配置（重选输入范围）：model / prompt 两标签页共用 */
  const judgeVisibilityConfig = (
    <div className="mt-2 rounded-md border border-blue-200 bg-white">
      <button
        type="button"
        onClick={() => setJudgeVisibilityOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left"
      >
        {judgeVisibilityOpen ? <ChevronDown className="h-3.5 w-3.5 text-blue-600" /> : <ChevronRight className="h-3.5 w-3.5 text-blue-600" />}
        <span className="text-xs font-bold text-slate-700">评测模型输入配置</span>
        <span className="min-w-0 flex-1 truncate text-[10px] text-slate-400" title={judgeVisibilitySummary()}>
          {judgeVisibilitySummary()}
        </span>
        <span
          role="button"
          tabIndex={0}
          onClick={(e) => { e.stopPropagation(); setJudgeVisibility(DEFAULT_JUDGE_FIELD_VISIBILITY); }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); setJudgeVisibility(DEFAULT_JUDGE_FIELD_VISIBILITY); } }}
          className="shrink-0 rounded px-1 py-0.5 text-[10px] font-bold text-slate-400 hover:bg-slate-50 hover:text-blue-600 transition inline-flex items-center gap-0.5"
        >
          <RotateCcw className="h-3 w-3" />重置
        </span>
      </button>
      {judgeVisibilityOpen && (
        <div className="max-h-56 overflow-y-auto border-t border-blue-100 px-2.5 py-2">
          {!judgeRequiredFieldsOk && (
            <div className="mb-1.5 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-700">
              「生成模型输入」「生成模型输出」为评测模型必选材料，请保持开启
            </div>
          )}
          <div className="space-y-0.5">
            {JUDGE_FIELD_VISIBILITY_META.map((meta) => {
              // 「生成模型输出」= 唯一评判对象、「生成模型输入」= 评审判据：克隆生成结果重跑评测，两者恒开不可关
              const toggleDisabled = meta.key === 'generatorOutput' || meta.key === 'generatorInput';
              return (
                <div key={meta.key} className={`flex items-center gap-2 rounded px-1 py-0.5 ${toggleDisabled ? 'opacity-60' : 'hover:bg-slate-50'}`}>
                  <span className="text-[11px] font-semibold text-slate-700">{meta.label}</span>
                  {meta.sensitive && <span className="rounded bg-amber-50 px-1 text-[9px] font-bold text-amber-600 ring-1 ring-amber-200">敏感</span>}
                  {meta.key === 'generatorOutput' && <span className="rounded bg-blue-50 px-1 text-[9px] font-bold text-blue-600 ring-1 ring-blue-200">评判对象</span>}
                  {meta.key === 'generatorInput' && <span className="rounded bg-blue-50 px-1 text-[9px] font-bold text-blue-600 ring-1 ring-blue-200">必选</span>}
                  <span className="min-w-0 flex-1 truncate text-[10px] text-slate-400" title={meta.hint}>{meta.hint}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={judgeVisibility[meta.key]}
                    aria-label={`${meta.label}对评测模型${judgeVisibility[meta.key] ? '可见' : '隐藏'}`}
                    disabled={toggleDisabled}
                    onClick={() => setJudgeVisibility((cur) => ({ ...cur, [meta.key]: !cur[meta.key] }))}
                    className={`relative h-4.5 w-8 shrink-0 rounded-full transition-colors ${judgeVisibility[meta.key] || toggleDisabled ? 'bg-blue-600' : 'bg-slate-300'} ${toggleDisabled ? 'cursor-not-allowed' : ''}`}
                  >
                    <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white shadow transition-all ${judgeVisibility[meta.key] || toggleDisabled ? 'left-4' : 'left-0.5'}`} />
                  </button>
                </div>
              );
            })}
          </div>
          <div className="mt-1.5 text-[10px] leading-4 text-slate-400">
            开启的模块将作为「输入（仅供参考）」放进评测输入；<b className="text-slate-500">生成模型输入</b>与<b className="text-slate-500">生成模型输出</b>为评测模型必选材料恒定包含（前者是评审判据，后者是唯一评判对象）；标注参考模块（当前错的输出、期望输出、问题类型、严重程度、标注备注、轮次备注）默认开启，「历史对话」「用户输入」默认关闭、按需选配。生成模型结果照常克隆，不会被重新生成。
          </div>
        </div>
      )}
    </div>
  );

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
            onClick={() => { setTab('model'); setSearch(''); }}
            className={`px-4 py-2 text-sm font-bold border-b-2 transition-colors ${tab === 'model' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
          >
            追加评测模型 (Judge)
          </button>
          <button
            type="button"
            onClick={() => { setTab('prompt'); setSearch(''); }}
            className={`px-4 py-2 text-sm font-bold border-b-2 transition-colors ${tab === 'prompt' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
          >
            裁判调优模式 (Prompt)
          </button>
        </div>

        {/* Search */}
        <div className="relative mt-4">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder={tab === 'case' ? "搜索 Case ID 或标注备注..." : tab === 'model' ? "搜索模型名称或 ID..." : "搜索 Prompt 名称或版本..."}
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-10 pr-4 py-2 text-sm outline-none focus:border-blue-500 focus:bg-white transition"
          />
        </div>

        {/* List Content：min-h-0 允许被压缩，保证配置区展开时 Footer 也不会被挤出弹窗 */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto mt-4 border border-slate-100 rounded-lg">
          {(tab === 'model') && existingRuns.length > 0 && (
            <div className="bg-blue-50 border-b border-blue-100 p-3 px-4 shrink-0 text-sm flex flex-col gap-1">
              <div className="font-semibold text-blue-800">
                新模型将克隆基准运行的生成结果与人工标注，只重跑评测。
              </div>
              {/* 克隆来源一律 = 批次基准运行（结果汇总里「设为基准」的那次），不可自定义选择 */}
              {baselineRun ? (
                <div className="mt-1 flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800">
                  <span className="font-semibold shrink-0">克隆基准运行：</span>
                  <span className="truncate">{runLabel(baselineRun)}</span>
                  <span className="shrink-0 text-emerald-600">（在结果汇总「设为基准」可更换）</span>
                </div>
              ) : (
                <div className="mt-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
                  该批次还没有设置基准运行，将自动使用明细最多的一次运行作为克隆来源；建议先在结果汇总里「设为基准」。
                </div>
              )}
            </div>
          )}

          {(tab === 'prompt') && (
            <div className="bg-blue-50 border-b border-blue-100 p-3 px-4 shrink-0 text-sm flex flex-col gap-1">
              <div className="font-semibold text-blue-800">
                请选择需要重跑评测的模型：<span className="font-normal">新 Prompt 将复用基准运行的生成结果和人工标注，只重跑评测。</span>
              </div>
              {/* 统一克隆来源提示：裁判调优一律克隆批次基准运行（结果汇总里「设为基准」的那次） */}
              {baselineRun ? (
                <div className="mt-1 flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800">
                  <span className="font-semibold shrink-0">克隆基准运行：</span>
                  <span className="truncate">{runLabel(baselineRun)}</span>
                  <span className="shrink-0 text-emerald-600">（在结果汇总「设为基准」可更换）</span>
                </div>
              ) : (
                <div className="mt-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
                  该批次还没有设置基准运行，将自动使用明细最多的一次运行作为克隆来源；建议先在结果汇总里「设为基准」。
                </div>
              )}
              {/* 模型选择用 chip 快捷按钮横向排列：逐行平铺时模型一多就把下方 Prompt 列表挤出弹窗可视区 */}
              <div className="flex flex-wrap gap-1.5 mt-1">
                {promptModelOptions.length === 0 && (
                  <div className="text-xs text-blue-700/70">该批次还没有任何已评测的模型。</div>
                )}
                {promptModelOptions.map(model => {
                  const picked = selectedPromptModels.has(model);
                  return (
                    <button
                      key={model}
                      type="button"
                      title={model}
                      onClick={() => {
                        const next = new Set(selectedPromptModels);
                        if (picked) next.delete(model);
                        else next.add(model);
                        setSelectedPromptModels(next);
                      }}
                      className={`flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${picked ? 'border-blue-500 bg-blue-600 text-white shadow-sm' : 'border-blue-200 bg-white text-blue-900 hover:border-blue-400'}`}
                    >
                      {picked && <Check className="h-3 w-3 shrink-0" />}
                      <span className="truncate">{model}</span>
                    </button>
                  );
                })}
              </div>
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
          ) : tab === 'model' ? (
            <div className="flex-1 overflow-y-auto">
              {filteredModels.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-400">没有可选的追加模型</div>
              ) : (
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 sticky top-0 border-b border-slate-100">
                    <tr>
                      <th className="w-10 p-3 text-center">
                        <input
                          type="checkbox"
                          checked={allModelsChecked}
                          onChange={toggleAllModels}
                          className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                      </th>
                      <th className="p-3 font-semibold text-slate-600">模型 ID</th>
                      <th className="p-3 font-semibold text-slate-600">展示名</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {filteredModels.map(m => (
                      <tr
                        key={m.id}
                        onClick={() => toggleModel(m.id)}
                        className={`cursor-pointer hover:bg-slate-50/60 transition-colors ${selectedModels.has(m.id) ? 'bg-blue-50/30' : ''}`}
                      >
                        <td className="p-3 text-center" onClick={e => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selectedModels.has(m.id)}
                            onChange={() => toggleModel(m.id)}
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          />
                        </td>
                        <td className="p-3 font-mono font-semibold text-slate-800">{m.id}</td>
                        <td className="p-3 text-slate-600">{m.name}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto">
              {filteredPrompts.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-400">没有可选的追加 Prompt</div>
              ) : (
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 sticky top-0 border-b border-slate-100">
                    <tr>
                      <th className="w-10 p-3 text-center">
                        <input
                          type="checkbox"
                          checked={allPromptsChecked}
                          onChange={toggleAllPrompts}
                          className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                      </th>
                      <th className="p-3 font-semibold text-slate-600">Prompt 名称</th>
                      <th className="p-3 font-semibold text-slate-600">版本</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {filteredPrompts.map(p => (
                      <tr
                        key={p.id}
                        onClick={() => togglePrompt(p.id)}
                        className={`cursor-pointer hover:bg-slate-50/60 transition-colors ${selectedPrompts.has(p.id) ? 'bg-blue-50/30' : ''}`}
                      >
                        <td className="p-3 text-center" onClick={e => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selectedPrompts.has(p.id)}
                            onChange={() => togglePrompt(p.id)}
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          />
                        </td>
                        <td className="p-3 font-semibold text-slate-800">{p.promptName}</td>
                        <td className="p-3 text-slate-600 font-mono text-xs">{p.versionName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>

        {/* 评测模型输入配置（重选输入范围）：model / prompt 两标签页在列表下方独立展示；shrink-0 保证自身不被压缩、Footer 恒在弹窗内 */}
        {!loading && (tab === 'model' || tab === 'prompt') && (
          <div className="shrink-0">
            {judgeVisibilityConfig}
          </div>
        )}

        {/* Footer */}
        <div className="mt-6 flex shrink-0 items-center justify-between border-t border-slate-100 pt-4">
          <div className="text-xs text-slate-400">
            {tab === 'case'
              ? `已选中 ${selectedCases.size} 个 Cases`
              : tab === 'model'
              ? `已选中 ${selectedModels.size} 个模型`
              : `已选中 ${selectedPrompts.size} 个 Prompt`}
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
                (tab === 'case' ? selectedCases.size === 0 : tab === 'model' ? selectedModels.size === 0 : (selectedPrompts.size === 0 || selectedPromptModels.size === 0)) ||
                // 评测输入配置：「生成模型输入」「生成模型输出」为必选材料
                (tab !== 'case' && !judgeRequiredFieldsOk)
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
