'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, BarChart3, Check, CheckCircle2, Clock, Copy, ExternalLink, Play, RefreshCcw, Sparkles, XCircle } from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import { serializeYamlSample } from '@/lib/case-utils';
import {
  describeGeneratorFieldVisibility,
  describeJudgeFieldVisibility,
  normalizeGeneratorFieldVisibility,
  normalizeJudgeFieldVisibility,
  normalizeJudgeInputMaxChars,
  type DialogueMessage,
  type GeneratorFieldVisibility,
  type JudgeFieldVisibility,
  type TargetTurn,
} from '@/lib/prompt-eval-types';

type Run = {
  id: string;
  promptId?: string;
  datasetId?: string;
  promptName?: string;
  promptGroupName?: string | null;
  promptVersionId: string | null;
  promptDescription?: string | null;
  datasetName?: string;
  datasetDescription?: string | null;
  versionName?: string | null;
  versionType?: string | null;
  versionNote?: string | null;
  model: string;
  generatorModel?: string | null;
  generatorPromptId?: string | null;
  generatorPromptName?: string | null;
  generatorPromptVersionId?: string | null;
  generatorPromptVersionName?: string | null;
  /** 本次 Run 生成模型可见的 case 字段（老 run 未记录时按默认解释） */
  generatorFieldVisibility?: GeneratorFieldVisibility | null;
  /** 本次 Run 评测模型输入可见的 case 字段（模型输出恒可见；老 run 按默认解释） */
  judgeFieldVisibility?: JudgeFieldVisibility | null;
  /** 评测模型输入长度上限（字符；null = 不限制） */
  judgeInputMaxChars?: number | null;
  /** 是否经过生成模型（false = 跳过第一步生成，直接评 case 错误轮次输出） */
  useGenerator?: boolean;
  runScope: string;
  concurrency: number;
  retryCount: number;
  status: string;
  totalCases: number;
  testableCases: number;
  actualRunCases: number;
  matchedCases: number;
  mismatchedCases: number;
  parseFailedCases: number;
  apiFailedCases: number;
  skippedCases: number;
  skippedSummary: Record<string, number>;
  accuracy: number | null;
  startedAt: string;
  finishedAt: string | null;
};

type ChatMessage = { role?: string; content?: unknown };

type RunItem = {
  id: string;
  caseId: string;
  messages?: unknown;
  targetTurn?: unknown;
  originalText?: string | null;
  expectedLabel: string | null;
  predictedLabel: string | null;
  rawModelOutput: string | null;
  generatorOutput?: string | null;
  generatorMatched?: boolean | null;
  judgeOutput?: string | null;
  judgeScore?: number | null;
  /** 评审输出里解析出的原因/理由/说明 */
  judgeReason?: string | null;
  /** 第二步评测模型收到的用户消息输入 */
  judgeInput?: string | null;
  matched: boolean | null;
  /** 判定来源：judge = 第二步评审结论；text_match = 评审未给出结论，回退与 original_text 的文本精确匹配 */
  matchedBy?: 'judge' | 'text_match' | null;
  status: string;
  latencyMs: number | null;
  errorMessage: string | null;
  retryAttempts: number;
  labelComment?: string | null;
  expectedBehavior?: string | null;
  problemTypes?: string[];
  severity?: string | null;
  contextMode?: string | null;
  meta?: Record<string, unknown>;
  caseStatus?: string | null;
};

/** Prompt 选择条目 = 版本条目（id=版本 id，unitId=Prompt 单元 id） */
type PromptOption = { id: string; unitId: string; unitName: string; versionName: string };

function Sidebar() {
  return <AppSidebar />;
}

function Badge({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'purple' }) {
  const cls = { slate: 'bg-slate-100 text-slate-700', green: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200', red: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200', amber: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200', blue: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200', purple: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200' }[tone];
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${cls}`}>{children}</span>;
}

function formatAccuracy(value: number | null) {
  if (value === null || Number.isNaN(value)) return '-';
  return `${Math.round(value * 1000) / 10}%`;
}

function formatDate(value: string | null) {
  if (!value) return '-';
  return new Date(value).toLocaleString('zh-CN');
}

function durationMs(run: Run | null) {
  if (!run?.finishedAt) return null;
  return new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function messageText(content: unknown) {
  if (typeof content === 'string') return content;
  if (content === null || content === undefined) return '';
  try {
    return JSON.stringify(content, null, 2);
  } catch {
    return String(content);
  }
}

function prettyJson(value: unknown) {
  if (value === null || value === undefined) return '-';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function getMessages(messages: unknown) {
  const list = Array.isArray(messages) ? messages as ChatMessage[] : [];
  return list;
}

/** 把 run item 的 case 数据序列化成 evalset.yaml 同构 YAML（用于复制） */
function buildSampleYaml(item: RunItem) {
  const messages: DialogueMessage[] = getMessages(item.messages).map((m) => ({
    role: (String(m.role || 'user').toLowerCase() as DialogueMessage['role']) || 'user',
    content: messageText(m.content),
  }));
  const rawTarget = asRecord(item.targetTurn) || {};
  const targetTurn: Partial<TargetTurn> = {
    turn: Number(rawTarget.turn || 0),
    role: String(rawTarget.role || 'assistant'),
    original_text: String(rawTarget.original_text ?? item.originalText ?? ''),
    user_prompt: String(rawTarget.user_prompt ?? ''),
    note: String(rawTarget.note ?? ''),
  };
  return serializeYamlSample({
    sample_id: item.caseId,
    messages,
    target_turn: targetTurn,
    label: {
      problem_types: item.problemTypes || [],
      severity: item.severity || null,
      comment: item.labelComment || '',
      expected_behavior: item.expectedBehavior || '',
    },
    context_range: { mode: item.contextMode || 'full' },
    meta: item.meta || {},
  });
}

function roleMeta(message: ChatMessage, section: 'input' | 'output') {
  const role = String(message.role || 'user').toLowerCase();
  const content = messageText(message.content);
  if (section === 'output') return { label: role === 'assistant' ? '标准答案 / AI输出' : `标准答案 / ${role}`, tone: 'green' as const };
  if (role === 'assistant') return { label: 'AI输出', tone: 'blue' as const };
  if (content.includes('[Student Speak]')) return { label: '用户发言', tone: 'amber' as const };
  if (content.includes('[Commit Reason] 学生沉默')) return { label: '用户沉默', tone: 'amber' as const };
  return { label: role === 'user' ? '输入上下文 / 用户侧' : role, tone: 'slate' as const };
}

function snippet(value: string | null | undefined, max = 120) {
  if (!value) return '-';
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length > max ? `${normalized.slice(0, max)}...` : normalized;
}

function CopyButton({ text, label = '复制', className = '' }: { text: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return <button
    type="button"
    onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleCopy(); }}
    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold transition ${copied ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'} ${className}`}
  >
    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
    {copied ? '已复制' : label}
  </button>;
}

function CaseConversation({ item, useGenerator = true }: { item: RunItem; useGenerator?: boolean }) {
  const messages = getMessages(item.messages);
  const targetTurn = asRecord(item.targetTurn);
  return <div className="space-y-5">
    <section className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div><h3 className="font-bold">Case 基础信息</h3><p className="text-xs text-slate-500">sample_id、原始文本、模型输出结果。</p></div>
      </div>
      <div className="grid gap-3 text-sm md:grid-cols-4">
        <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-bold text-slate-500">sample_id</div><div className="mt-1 font-mono font-bold">{item.caseId}</div></div>
        <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-bold text-slate-500">原始文本</div><div className="mt-1 font-bold">{snippet(item.originalText, 60)}</div></div>
        <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-bold text-slate-500">模型生成</div><div className="mt-1 font-bold">{snippet(item.predictedLabel, 60)}</div></div>
        <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-bold text-slate-500">结果</div><div className="mt-1">{item.matched === true ? <Badge tone="green">匹配</Badge> : item.matched === false ? <Badge tone="red">不匹配</Badge> : <Badge tone="slate">未判定</Badge>}{item.matchedBy ? <div className="mt-1 text-[10px] font-medium text-slate-400">{item.matchedBy === 'judge' ? '评审结论判定' : '文本精确比对（评审未给出结论）'}</div> : null}</div></div>
      </div>
      {item.labelComment && <div className="mt-3 rounded-xl bg-amber-50 p-3 text-sm"><div className="mb-1 text-xs font-bold text-amber-700">问题描述</div><div className="whitespace-pre-wrap text-slate-800">{item.labelComment}</div></div>}
      {item.expectedBehavior && <div className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm"><div className="mb-1 text-xs font-bold text-emerald-700">期望行为</div><div className="whitespace-pre-wrap text-slate-800">{item.expectedBehavior}</div></div>}
    </section>

    <section className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="mb-3 font-bold">对话上下文</h3>
      <div className="space-y-3">
        {messages.length === 0 && <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">这个 case 没有对话消息。</div>}
        {messages.map((message, index) => {
          const meta = roleMeta(message, 'input');
          return <article key={`msg-${index}`} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="mb-2 flex flex-wrap items-center gap-2"><Badge tone={meta.tone}>{meta.label}</Badge><span className="font-mono text-xs font-bold text-slate-400">#{index + 1}</span></div>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-sm leading-6 text-slate-800">{messageText(message.content)}</pre>
          </article>;
        })}
      </div>
    </section>

    {targetTurn && (
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h3 className="mb-3 font-bold">目标轮次（target_turn）</h3>
        <div className="grid gap-3 text-sm md:grid-cols-2">
          <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-bold text-slate-500">轮次</div><div className="mt-1 font-bold">{String(targetTurn.turn ?? '-')}</div></div>
          <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-bold text-slate-500">角色</div><div className="mt-1 font-bold">{String(targetTurn.role ?? '-')}</div></div>
        </div>
        {targetTurn.user_prompt ? <div className="mt-3 rounded-xl bg-blue-50 p-3 text-sm"><div className="mb-1 text-xs font-bold text-blue-700">用户提示（user_prompt）</div><div className="whitespace-pre-wrap text-slate-800">{String(targetTurn.user_prompt)}</div></div> : null}
        {targetTurn.original_text ? <div className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm"><div className="mb-1 text-xs font-bold text-emerald-700">原始回复（original_text）</div><div className="whitespace-pre-wrap text-slate-800">{String(targetTurn.original_text)}</div></div> : null}
        {targetTurn.note ? <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm"><div className="mb-1 text-xs font-bold text-slate-500">备注（note）</div><div className="whitespace-pre-wrap text-slate-700">{String(targetTurn.note)}</div></div> : null}
      </section>
    )}

    <section className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="mb-3 font-bold">{useGenerator ? '两步评测：模型生成与评审' : '直接评测：case 错误输出（未经过生成模型）'}</h3>
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 text-sm shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="text-xs font-bold uppercase tracking-wide text-blue-700">{useGenerator ? '第一步 · 生成模型输出' : '生成模型（已跳过）'}</div>
            <Badge tone="blue">Generator</Badge>
          </div>
          <div className="max-h-80 overflow-auto rounded-lg border border-blue-100 bg-white p-3 leading-6 text-slate-800">
            <pre className="whitespace-pre-wrap break-words font-sans">{useGenerator ? (item.generatorOutput || item.rawModelOutput || item.errorMessage || '-') : '（未经过生成模型；本次直接用 case 错误轮次输出 original_text 作为唯一评判对象）'}</pre>
          </div>
          {useGenerator && item.generatorMatched !== null && item.generatorMatched !== undefined && (
            <div className="mt-2 text-xs text-slate-500">与 original_text 文本比对：{item.generatorMatched ? '一致' : '不一致'}</div>
          )}
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-sm shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="text-xs font-bold uppercase tracking-wide text-emerald-700">原始文本（original_text）{!useGenerator && <span className="ml-1 rounded bg-emerald-100 px-1 text-[9px] text-emerald-700">本次评判对象</span>}</div>
            <Badge tone="green">Original</Badge>
          </div>
          <div className="max-h-80 overflow-auto rounded-lg border border-emerald-100 bg-white p-3 leading-6 text-slate-800">
            <pre className="whitespace-pre-wrap break-words font-sans">{item.originalText || '-'}</pre>
          </div>
        </div>
      </div>
      <div className="mt-4 rounded-xl border border-violet-200 bg-violet-50/40 p-4 text-sm shadow-sm">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="text-xs font-bold uppercase tracking-wide text-violet-700">第二步 · Prompt + 评测模型评审（只评输出，输入仅参考）</div>
          <div className="flex items-center gap-2">
            {typeof item.judgeScore === 'number' && <Badge tone="purple">score {item.judgeScore}</Badge>}
            {item.matchedBy === 'text_match' && <Badge tone="amber">评审未给出结论 · 回退文本比对</Badge>}
            <Badge tone="purple">Judge</Badge>
          </div>
        </div>
        {item.judgeOutput && (
          <div className="mb-3 rounded-lg border border-violet-100 bg-white p-3 text-xs leading-5">
            <div>
              <span className="font-bold text-violet-700">评测结论：</span>
              <span className="font-semibold text-slate-800">
                {item.matchedBy === 'judge' ? (item.matched ? '通过' : '不通过') : '评审未给出结论'}
              </span>
              {typeof item.judgeScore === 'number' && <span className="ml-2 text-slate-600">score {item.judgeScore}</span>}
            </div>
            {item.judgeReason && (
              <div className="mt-1.5 text-slate-700">
                <span className="font-bold text-violet-700">原因：</span>
                <span className="whitespace-pre-wrap">{item.judgeReason}</span>
              </div>
            )}
          </div>
        )}
        {item.judgeInput && (
          <div className="mb-3">
            <div className="mb-1.5 text-xs font-bold text-violet-700">评测模型输入（第二步收到的用户消息）</div>
            <div className="max-h-64 overflow-auto rounded-lg border border-violet-100 bg-white p-3 leading-6 text-slate-800">
              <pre className="whitespace-pre-wrap break-words font-sans">{item.judgeInput}</pre>
            </div>
          </div>
        )}
        <div>
          <div className="mb-1.5 text-xs font-bold text-violet-700">评测模型输出</div>
          <div className="max-h-72 overflow-auto rounded-lg border border-violet-100 bg-white p-3 leading-6 text-slate-800">
            <pre className="whitespace-pre-wrap break-words font-sans">{item.judgeOutput || '（本次运行无第二步评审输出，匹配结果取第一步文本比对）'}</pre>
          </div>
        </div>
      </div>
      <details className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs" open={false}>
        <summary className="flex cursor-pointer items-center justify-between gap-3 font-bold text-slate-700">
          <span>查看 / 复制完整 case（YAML，与 evalset.yaml 同构）</span>
          <CopyButton text={buildSampleYaml(item)} label="复制 YAML" />
        </summary>
        <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words text-slate-700">{buildSampleYaml(item)}</pre>
      </details>
    </section>
  </div>;
}

function RetestPanel({ caseId, run }: { caseId: string; run: Run }) {
  const [prompts, setPrompts] = useState<PromptOption[]>([]);
  /** 选中的评测 Prompt 版本条目 id（提交时拆成 单元 id + 版本 id） */
  const [promptId, setPromptId] = useState(run.promptVersionId || '');
  const [model, setModel] = useState(run.model);
  const [generatorModel, setGeneratorModel] = useState(run.generatorModel || '');
  /** 第一步生成 Prompt（可选，空 = zero-shot）；存版本条目 id */
  const [generatorPromptId, setGeneratorPromptId] = useState(run.generatorPromptVersionId || '');
  const [availableModels, setAvailableModels] = useState<Array<{ id: string; name: string; category?: 'generator' | 'eval' | 'both' }>>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [phase, setPhase] = useState<'idle' | 'running' | 'done'>('idle');
  const [result, setResult] = useState<RunItem | null>(null);
  const [resultModel, setResultModel] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/prompts')
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        const units: Array<{ id: string; name: string; versions?: Array<{ id: string; versionName: string }> }> = data.prompts || [];
        const list: PromptOption[] = units.flatMap((unit) =>
          (unit.versions || []).map((version) => ({ id: version.id, unitId: unit.id, unitName: unit.name, versionName: version.versionName }))
        );
        setPrompts(list);
        // 默认选中原 Run 钉住的版本；找不到则同单元第一个版本，再回退列表首个
        setPromptId((current) => {
          if (current && list.some((item) => item.id === current)) return current;
          if (run.promptVersionId && list.some((item) => item.id === run.promptVersionId)) return run.promptVersionId;
          const byUnit = run.promptId ? list.find((item) => item.unitId === run.promptId) : undefined;
          return byUnit?.id || list[0]?.id || '';
        });
        setGeneratorPromptId((current) => {
          if (current && list.some((item) => item.id === current)) return current;
          if (run.generatorPromptVersionId && list.some((item) => item.id === run.generatorPromptVersionId)) return run.generatorPromptVersionId;
          const byUnit = run.generatorPromptId ? list.find((item) => item.unitId === run.generatorPromptId) : undefined;
          return byUnit?.id || '';
        });
      })
      .catch(() => { if (active) setError('加载 Prompt 列表失败'); });
    return () => { active = false; };
  }, [run.promptId, run.promptVersionId, run.generatorPromptId, run.generatorPromptVersionId]);

  // 重测可选模型来自模型平台 /models（按生成/测试分类筛选）
  useEffect(() => {
    let active = true;
    fetch('/api/models')
      .then((res) => res.json())
      .then((data) => {
        if (!active || data.error) return;
        const list: Array<{ id: string; name: string; category?: 'generator' | 'eval' | 'both' }> = Array.isArray(data.models) ? data.models : [];
        setAvailableModels(list);
        const generatorList = list.filter((item) => (item.category || 'both') === 'both' || item.category === 'generator');
        setGeneratorModel((current) => (current && generatorList.some((item) => item.id === current) ? current : (generatorList[0]?.id || '')));
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  // reset inline result when switching to a different case
  useEffect(() => { setPhase('idle'); setResult(null); setResultModel(''); setError(''); }, [caseId]);

  async function submit() {
    setError('');
    const finalModel = model.trim();
    const finalGenerator = generatorModel.trim();
    if (!run.datasetId) { setError('缺少 dataset 信息，无法重测'); return; }
    if (!promptId) { setError('请选择 Prompt'); return; }
    if (!finalModel) { setError('请选择或输入评测模型名'); return; }
    if (run.useGenerator !== false && !finalGenerator) { setError('请选择第一步生成模型'); return; }
    setSubmitting(true);
    setPhase('running');
    setResult(null);
    setResultModel('');
    try {
      // 版本条目拆成 单元 id + 版本 id 提交（钉版）
      const promptEntry = prompts.find((item) => item.id === promptId) || null;
      const generatorEntry = generatorPromptId ? prompts.find((item) => item.id === generatorPromptId) || null : null;
      const response = await fetch('/api/runs/single-case-eval', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          datasetId: run.datasetId,
          promptId: promptEntry?.unitId || promptId,
          promptVersionId: promptEntry?.id || null,
          caseId,
          model: finalModel,
          generatorModel: finalGenerator,
          // 第一步生成 Prompt 可选：空 = zero-shot（不带 system prompt）；选了按 单元 + 版本 钉版
          generatorPromptId: generatorEntry?.unitId || null,
          generatorPromptVersionId: generatorEntry?.id || null,
          // 重测沿用本次 Run 的生成可见性配置
          generatorFieldVisibility: run.generatorFieldVisibility || null,
          // 重测沿用本次 Run 的评测输入配置（可见字段 + 长度限制）
          judgeFieldVisibility: run.judgeFieldVisibility || null,
          judgeInputMaxChars: run.judgeInputMaxChars ?? null,
          // 重测沿用本次 Run 的流程开关（是否经过生成模型）
          useGenerator: run.useGenerator !== false,
          retryCount: run.retryCount ?? 1,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '重测失败');
      const r = data.result;
      if (!r) throw new Error('重测未返回结果');
      const item: RunItem = {
        id: `single-${Date.now()}`,
        caseId,
        originalText: r.originalText ?? null,
        expectedLabel: r.originalText ?? null,
        predictedLabel: r.generatedText ?? null,
        rawModelOutput: r.rawModelOutput ?? null,
        generatorOutput: r.generatorOutput ?? null,
        generatorMatched: r.generatorMatched ?? null,
        judgeOutput: r.judgeOutput ?? null,
        judgeScore: r.judgeScore ?? null,
        judgeReason: r.judgeReason ?? null,
        judgeInput: r.judgeInput ?? null,
        matched: r.matched ?? null,
        matchedBy: r.matchedBy ?? null,
        status: r.status,
        latencyMs: r.latencyMs ?? null,
        errorMessage: r.errorMessage ?? null,
        retryAttempts: r.retryAttempts ?? 0,
      };
      setResult(item);
      setResultModel(finalModel);
      setPhase('done');
    } catch (err) {
      setError(err instanceof Error ? err.message : '重测失败');
      setPhase('idle');
    } finally {
      setSubmitting(false);
    }
  }

  const selectCls = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 focus:border-blue-400 focus:outline-none';

  return <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
    <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3.5">
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-blue-600"><Sparkles className="h-4 w-4" /></span>
      <div>
        <h3 className="text-sm font-semibold text-slate-900">重新测试此 case</h3>
        <p className="text-xs text-slate-400">选择 Prompt 与模型，结果直接展示在下方。</p>
      </div>
    </div>
    <div className="grid gap-3 px-5 py-4 sm:grid-cols-2 xl:grid-cols-4">
      <div>
        <label className="mb-1.5 block text-xs font-medium text-slate-400">生成模型的 Prompt（可选）</label>
        <select value={generatorPromptId} onChange={(e) => setGeneratorPromptId(e.target.value)} className={selectCls}>
          <option value="">不使用（zero-shot）</option>
          {prompts.map((p) => <option key={p.id} value={p.id}>{p.unitName} / {p.versionName}</option>)}
        </select>
      </div>
      <div>
        <label className="mb-1.5 block text-xs font-medium text-slate-400">评测模型的 Prompt（第二步评审用）</label>
        <select value={promptId} onChange={(e) => setPromptId(e.target.value)} className={selectCls}>
          {prompts.length === 0 && <option value="">加载中...</option>}
          {prompts.map((p) => <option key={p.id} value={p.id}>{p.unitName} / {p.versionName}</option>)}
        </select>
      </div>
      <div>
        <label className="mb-1.5 block text-xs font-medium text-slate-400">第一步生成模型</label>
        <select value={generatorModel} onChange={(e) => setGeneratorModel(e.target.value)} className={selectCls}>
          {availableModels.length === 0 && <option value={generatorModel}>{generatorModel || '加载中...'}</option>}
          {availableModels
            .filter((item) => (item.category || 'both') === 'both' || item.category === 'generator')
            .map((item) => <option key={item.id} value={item.id}>{item.name}（{item.id}）</option>)}
        </select>
      </div>
      <div>
        <label className="mb-1.5 block text-xs font-medium text-slate-400">第二步评测模型</label>
        <select value={model} onChange={(e) => setModel(e.target.value)} className={selectCls}>
          {availableModels.length === 0 && <option value={model}>{model || '加载中...'}</option>}
          {availableModels
            .filter((item) => (item.category || 'both') === 'both' || item.category === 'eval')
            .map((item) => <option key={item.id} value={item.id}>{item.name}（{item.id}）</option>)}
        </select>
      </div>
    </div>
    {error && <div className="mx-5 mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">{error}</div>}
    <div className="flex items-center gap-3 border-t border-slate-100 px-5 py-3.5">
      <button onClick={submit} disabled={submitting} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60">
        {submitting ? <><RefreshCcw className="h-4 w-4 animate-spin" />正在测试...</> : <><Play className="h-4 w-4" />开始测试</>}
      </button>
      <span className="text-xs text-slate-400">仅对 case {caseId} 单独发起一次评测。</span>
    </div>
    {phase === 'running' && <RetestRunning />}
    {phase === 'done' && result && <RetestResult item={result} model={resultModel} baseline={run} />}
  </section>;
}

function RetestRunning() {
  return <div className="border-t border-slate-100 px-5 py-6 text-center">
    <div className="inline-flex items-center gap-2 text-sm font-medium text-slate-500"><RefreshCcw className="h-4 w-4 animate-spin text-blue-500" />模型正在生成结果，请稍候...</div>
  </div>;
}

function RetestResult({ item, model, baseline }: { item: RunItem; model: string; baseline: Run }) {
  const matched = item.matched === true;
  return <div className="border-t border-slate-100 bg-slate-50/60 px-5 py-4">
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">本次结果</span>
      {matched ? <Badge tone="green"><CheckCircle2 className="mr-1 h-3 w-3" />正确</Badge> : <Badge tone="red"><XCircle className="mr-1 h-3 w-3" />错误</Badge>}
      {item.matchedBy ? <Badge tone={item.matchedBy === 'judge' ? 'blue' : 'amber'}>{item.matchedBy === 'judge' ? '评审结论判定' : '文本精确比对（评审未给出结论）'}</Badge> : null}
      <span className="ml-auto text-xs font-medium text-slate-400">临时测试，不保存</span>
    </div>
    <div className="grid gap-3 sm:grid-cols-4">
      <div className="rounded-xl border border-slate-200 bg-white p-3"><div className="text-xs font-medium text-slate-400">原始文本</div><div className="mt-1 text-sm font-semibold text-slate-800">{snippet(item.originalText, 60)}</div></div>
      <div className="rounded-xl border border-slate-200 bg-white p-3"><div className="text-xs font-medium text-slate-400">模型生成</div><div className="mt-1 text-sm font-semibold text-slate-800">{snippet(item.predictedLabel, 60)}</div></div>
      <div className="rounded-xl border border-slate-200 bg-white p-3"><div className="text-xs font-medium text-slate-400">模型</div><div className="mt-1 truncate font-mono text-xs font-semibold text-slate-800" title={model || baseline.model}>{model || baseline.model}</div></div>
      <div className="rounded-xl border border-slate-200 bg-white p-3"><div className="text-xs font-medium text-slate-400">耗时 / 重试</div><div className="mt-1 text-sm font-semibold text-slate-800">{item.latencyMs ? `${item.latencyMs}ms` : '-'} / {item.retryAttempts}</div></div>
    </div>
    <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3">
      <div className="mb-1.5 text-xs font-medium text-slate-400">{baseline.useGenerator === false ? '生成模型（已跳过，直接评测 case 错误输出）' : '第一步生成输出'}</div>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words font-sans text-sm leading-6 text-slate-800">{baseline.useGenerator === false ? (item.originalText || '-') : (item.generatorOutput || item.rawModelOutput || item.errorMessage || '-')}</pre>
      {(item.judgeOutput || item.judgeInput) && <div className="mt-3 border-t border-slate-100 pt-3">
        <div className="mb-1.5 flex items-center gap-2 text-xs font-medium text-slate-400">第二步评审输出{typeof item.judgeScore === 'number' ? `（score ${item.judgeScore}）` : ''}</div>
        {item.judgeReason && <div className="mb-2 rounded-lg bg-violet-50 px-2.5 py-2 text-xs leading-5 text-slate-700"><span className="font-bold text-violet-700">原因：</span>{item.judgeReason}</div>}
        {item.judgeInput && <details className="mb-2 rounded-lg border border-slate-100 bg-slate-50 p-2 text-xs">
          <summary className="cursor-pointer font-semibold text-slate-500">评测模型输入</summary>
          <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words font-sans text-slate-700">{item.judgeInput}</pre>
        </details>}
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words font-sans text-sm leading-6 text-slate-800">{item.judgeOutput}</pre>
      </div>}
    </div>
  </div>;
}

export default function RunDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const [runId, setRunId] = useState('');
  const [run, setRun] = useState<Run | null>(null);
  const [items, setItems] = useState<RunItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [severityFilter, setSeverityFilter] = useState('');
  const [selectedItem, setSelectedItem] = useState<RunItem | null>(null);
  const [pageSize, setPageSize] = useState(20);
  const [page, setPage] = useState(1);
  /** 深链参数 ?case=：加载完成后自动打开该 case 详情（来自结果汇总「按 Case」视图的跳转） */
  const [deepLinkCase, setDeepLinkCase] = useState('');
  const deepLinkApplied = useRef(false);

  useEffect(() => { params.then(({ id }) => setRunId(id)); }, [params]);

  // 读取深链 ?case=（只读一次；不参与筛选/分页，避免改变列表视图）
  useEffect(() => {
    const target = new URLSearchParams(window.location.search).get('case');
    if (target) setDeepLinkCase(target);
  }, []);

  async function loadDetail(id = runId) {
    if (!id) return;
    setLoading(true);
    setMessage('');
    try {
      const response = await fetch(`/api/runs/${id}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '加载运行详情失败');
      setRun(data.run);
      setItems(data.items || []);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '加载运行详情失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadDetail(); }, [runId]);

  // 深链 ?case=：明细加载完成后自动打开该 case 的详情弹窗（只应用一次）
  useEffect(() => {
    if (deepLinkApplied.current || !deepLinkCase || items.length === 0) return;
    const target = items.find((item) => item.caseId === deepLinkCase);
    if (target) {
      setSelectedItem(target);
      deepLinkApplied.current = true;
    }
  }, [items, deepLinkCase]);

  const filteredItems = useMemo(() => items.filter((item) => {
    if (statusFilter === 'matched' && item.matched !== true) return false;
    if (statusFilter === 'mismatched' && item.matched !== false) return false;
    if (statusFilter && statusFilter !== 'matched' && statusFilter !== 'mismatched' && item.status !== statusFilter) return false;
    if (severityFilter && item.expectedLabel !== severityFilter && item.predictedLabel !== severityFilter) return false;
    return true;
  }), [items, statusFilter, severityFilter]);

  useEffect(() => { setPage(1); }, [statusFilter, severityFilter, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pagedItems = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredItems.slice(start, start + pageSize);
  }, [filteredItems, currentPage, pageSize]);

  const ms = durationMs(run);
  const textMatchFallbackCount = items.filter((item) => item.matchedBy === 'text_match').length;
  const visibilityInfo = describeGeneratorFieldVisibility(normalizeGeneratorFieldVisibility(run?.generatorFieldVisibility));
  const judgeVisibilityInfo = describeJudgeFieldVisibility(normalizeJudgeFieldVisibility(run?.judgeFieldVisibility));
  const judgeMaxChars = normalizeJudgeInputMaxChars(run?.judgeInputMaxChars);

  return <main className="flex min-h-screen bg-slate-100 text-slate-950"><Sidebar /><section className="min-w-0 flex-1"><header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8"><div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between"><div><Link href="/analytics" prefetch className="mb-3 inline-flex items-center gap-2 text-sm font-bold text-slate-500 hover:text-slate-900"><ArrowLeft className="h-4 w-4" />返回结果汇总</Link><div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><BarChart3 className="h-4 w-4" />Run Detail</div><h1 className="text-2xl font-bold tracking-tight">运行详情</h1><p className="mt-1 text-sm text-slate-500">列表展示关键 case 结果；点击任意 case 查看 AI/用户对话格式化详情。</p></div><div className="flex flex-wrap gap-2"><button onClick={() => loadDetail()} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white"><RefreshCcw className="h-4 w-4" />刷新</button></div></div></header><div className="px-5 py-5 md:px-8">{message && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{message}</div>}{loading && <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">加载中...</div>}{run && <><section className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-5"><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">准确率</div><div className="mt-2 text-3xl font-bold">{formatAccuracy(run.accuracy)}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">正确 / 实跑</div><div className="mt-2 text-3xl font-bold">{run.matchedCases}/{run.actualRunCases}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">失败</div><div className="mt-2 text-3xl font-bold">{run.mismatchedCases + run.parseFailedCases + run.apiFailedCases}</div><div className="text-xs text-slate-500">错误 {run.mismatchedCases} / 解析 {run.parseFailedCases} / API {run.apiFailedCases}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">未参与</div><div className="mt-2 text-3xl font-bold">{run.skippedCases}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">耗时</div><div className="mt-2 text-3xl font-bold">{ms === null ? '-' : `${Math.round(ms / 100) / 10}s`}</div></div></section>{items.length > 0 && textMatchFallbackCount > 0 && <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-800"><b>评审未给出结论：</b>{textMatchFallbackCount} 个 case 的第二步评审输出里解析不到判定（JSON score/pass 或 通过/不通过、正确/错误、goodcase/badcase），已回退与 original_text 的文本精确比对。请把「评测模型的 Prompt」换成评审类指令（如「通用｜评审模板」的版本「评审模板（输出结论）」），否则正确率只反映文本复读一致度，通常长期为 0%。</div>}<section className="mb-5 grid gap-5 xl:grid-cols-[1fr_1fr]"><div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-4 font-bold">运行模型与配置</h2><div className="grid gap-3 text-sm sm:grid-cols-2"><div><div className="text-xs font-bold text-slate-500">第一步生成模型</div><div className="mt-1 font-mono font-semibold">{run.useGenerator === false ? '（已跳过：不经过生成模型）' : (run.generatorModel || '-')}</div><div className="mt-0.5 text-xs text-slate-400">{run.useGenerator === false ? '直接用 case 错误轮次输出 original_text 作为唯一评判对象，单独测试评测模型 + 评测 Prompt' : `跑 case 生成回复 · Prompt：${run.generatorPromptName ? `${run.generatorPromptName}${run.generatorPromptVersionName ? `（版本 ${run.generatorPromptVersionName}）` : ''}` : 'zero-shot（不带 system prompt）'}`}</div><div className="mt-1.5 flex flex-wrap items-center gap-1"><span className="text-[10px] font-bold text-slate-400">生成可见：</span>{visibilityInfo.visible.map((name) => <span key={name} className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200">{name}</span>)}{visibilityInfo.hidden.map((name) => <span key={name} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-400" title="未发给生成模型">{name}（隐藏）</span>)}</div></div><div><div className="text-xs font-bold text-slate-500">第二步评测模型</div><div className="mt-1 font-mono font-semibold">{run.model}</div><div className="mt-0.5 text-xs text-slate-400">配 Prompt 评审输出 · 输入长度上限：{judgeMaxChars === null ? '不限制' : `${judgeMaxChars} 字符`}</div><div className="mt-1.5 flex flex-wrap items-center gap-1"><span className="text-[10px] font-bold text-slate-400">评测输入可见：</span>{judgeVisibilityInfo.visible.map((name) => <span key={name} className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200">{name}</span>)}{judgeVisibilityInfo.hidden.map((name) => <span key={name} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-400" title="未发给评测模型">{name}（隐藏）</span>)}<span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 ring-1 ring-blue-200" title="待评输出为唯一评判对象，恒定包含">{run.useGenerator === false ? 'case 错误输出（恒可见）' : '生成模型输出（恒可见）'}</span></div></div><div><div className="text-xs font-bold text-slate-500">范围</div><div className="mt-1 font-semibold">{run.runScope}</div></div><div><div className="text-xs font-bold text-slate-500">并发 / 重试</div><div className="mt-1 font-semibold">{run.concurrency} / {run.retryCount}</div></div><div><div className="text-xs font-bold text-slate-500">开始时间</div><div className="mt-1 font-semibold">{formatDate(run.startedAt)}</div></div><div><div className="text-xs font-bold text-slate-500">结束时间</div><div className="mt-1 font-semibold">{formatDate(run.finishedAt)}</div></div></div></div><div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-4 font-bold">Prompt / Dataset</h2><div className="space-y-3 text-sm"><div><div className="text-xs font-bold text-slate-500">Prompt</div><div className="font-semibold">{run.promptName || '-'}</div><div className="mt-1 text-xs text-slate-500">以 Prompt 为单位，内置版本即对比维度。</div>{run.promptDescription && <div className="text-slate-500">{run.promptDescription}</div>}</div><div><div className="text-xs font-bold text-slate-500">Prompt 版本</div><div className="font-semibold">{run.versionName || '（未钉版，用最新草稿）'} <Badge>{run.versionType === 'run_snapshot' ? 'run_snapshot' : 'manual'}</Badge></div>{run.versionNote && <div className="text-slate-500">{run.versionNote}</div>}</div><div><div className="text-xs font-bold text-slate-500">Dataset</div><div className="font-semibold">{run.datasetName || '-'}</div>{run.datasetDescription && <div className="text-slate-500">{run.datasetDescription}</div>}</div></div></div></section><section className="mb-5 rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 xl:flex-row xl:items-center xl:justify-between"><div><h2 className="text-base font-semibold text-slate-900">Case 结果列表</h2><p className="mt-0.5 text-xs text-slate-500">点击任意一行查看完整 case 对话、参考输出和原始 JSON。</p></div><div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">共 {filteredItems.length} 条</span><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 focus:border-blue-400 focus:outline-none"><option value="">全部结果</option><option value="matched">正确</option><option value="mismatched">错误</option><option value="parse_failed">解析失败</option><option value="failed">API 失败</option></select><select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 focus:border-blue-400 focus:outline-none"><option value="">全部严重度</option><option value="高">高</option><option value="中">中</option><option value="低">低</option></select></div></div><div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead><tr className="border-b border-slate-100 bg-slate-50/60 text-xs font-semibold uppercase tracking-wide text-slate-500"><th className="px-5 py-3">case_id</th><th className="px-3 py-3">结果</th><th className="px-3 py-3">原始文本 / 模型生成</th><th className="px-3 py-3">问题描述摘要</th><th className="px-3 py-3">模型输出摘要</th><th className="px-3 py-3 whitespace-nowrap">耗时</th><th className="sticky right-0 z-10 bg-slate-50/60 px-5 py-3 text-right shadow-[-8px_0_8px_-6px_rgba(15,23,42,0.08)]">操作</th></tr></thead><tbody className="divide-y divide-slate-100">{pagedItems.map((item) => <tr key={item.id} className="group cursor-pointer bg-white transition-colors hover:bg-blue-50/40" onClick={() => setSelectedItem(item)}><td className="px-5 py-3 align-top"><div className="font-mono text-sm font-semibold text-slate-900">{item.caseId}</div><div className="mt-1 text-xs text-slate-400">{item.status}</div></td><td className="px-3 py-3 align-top">{item.matched === true ? <Badge tone="green"><CheckCircle2 className="mr-1 h-3 w-3" />正确</Badge> : <Badge tone="red"><XCircle className="mr-1 h-3 w-3" />错误</Badge>}{item.matchedBy && <div className="mt-1 text-[10px] font-medium text-slate-400">{item.matchedBy === 'judge' ? '评审判定' : '文本比对'}</div>}</td><td className="px-3 py-3 align-top text-xs"><div className="flex items-center gap-1.5"><span className="w-14 shrink-0 text-slate-400">原始</span><span className="font-medium text-slate-700">{snippet(item.originalText, 60) || '-'}</span></div><div className="mt-1 flex items-center gap-1.5"><span className="w-14 shrink-0 text-slate-400">生成</span><span className="font-medium text-slate-700">{snippet(item.predictedLabel, 60) || '-'}</span></div></td><td className="max-w-xs px-3 py-3 align-top text-xs leading-relaxed text-slate-500">{snippet(item.labelComment, 140) || '-'}</td><td className="max-w-xs px-3 py-3 align-top text-xs leading-relaxed text-slate-500">{snippet(item.rawModelOutput || item.errorMessage, 140) || '-'}</td><td className="px-3 py-3 align-top whitespace-nowrap text-xs"><div className="font-medium text-slate-700">{item.latencyMs ? `${item.latencyMs}ms` : '-'}</div><div className="mt-1 text-slate-400">重试 {item.retryAttempts}</div></td><td className="sticky right-0 z-10 bg-white px-5 py-3 text-right align-top shadow-[-8px_0_8px_-6px_rgba(15,23,42,0.08)] group-hover:bg-blue-50/40"><button onClick={(event) => { event.stopPropagation(); setSelectedItem(item); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700">查看详情</button></td></tr>)}</tbody></table>{filteredItems.length === 0 && <div className="p-12 text-center text-sm text-slate-400">没有符合筛选条件的 case 明细。</div>}</div>{filteredItems.length > 0 && <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-3 text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-center gap-2"><span>每页</span><select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm text-slate-700 focus:border-blue-400 focus:outline-none"><option value={20}>20</option><option value={50}>50</option><option value={100}>100</option></select><span>条</span></div><div className="flex items-center gap-3"><span>第 {currentPage} / {totalPages} 页</span><div className="flex items-center gap-1"><button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={currentPage <= 1} className="rounded-lg border border-slate-200 px-3 py-1 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">上一页</button><button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={currentPage >= totalPages} className="rounded-lg border border-slate-200 px-3 py-1 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">下一页</button></div></div></div>}</section><section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-3 font-bold">未参与测试统计</h2><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Object.entries(run.skippedSummary || {}).map(([key, count]) => <div key={key} className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-bold text-slate-500">{key}</div><div className="text-2xl font-bold">{count}</div></div>)}{Object.keys(run.skippedSummary || {}).length === 0 && <p className="text-sm text-slate-500">本次没有因数据不完整而跳过的 case。</p>}</div></section></>}</div></section>{selectedItem && <div className="fixed inset-0 z-50 flex bg-slate-950/50 p-4" onClick={() => setSelectedItem(null)}><div className="ml-auto h-full w-full max-w-5xl overflow-hidden rounded-2xl bg-slate-100 shadow-2xl" onClick={(event) => event.stopPropagation()}><div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4"><div><div className="text-xs font-bold uppercase tracking-wide text-blue-700">Case Detail</div><h2 className="text-xl font-black">{selectedItem.caseId}</h2></div><button onClick={() => setSelectedItem(null)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold">关闭</button></div><div className="h-[calc(100%-73px)] space-y-5 overflow-auto p-5">{run && <RetestPanel caseId={selectedItem.caseId} run={run} />}<CaseConversation item={selectedItem} useGenerator={run?.useGenerator !== false} /></div></div></div>}</main>;
}
