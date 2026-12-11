'use client';

/**
 * 运行详情 · 单 case 完整视图（共享组件）
 *
 * 从 /runs/[id] 页面抽出，供两处复用：
 * 1. 运行详情页的 case 详情抽屉（数据已整页加载）
 * 2. 结果汇总「按 Case」抽屉的内嵌运行详情（按需 fetch 单个 case，见 /api/runs/[id]/case/[caseId]）
 */

import { useEffect, useState } from 'react';
import { Ban, Check, CheckCircle2, CircleHelp, Copy, FileJson, Info, MessagesSquare, Play, RefreshCcw, ServerCrash, Sparkles, Target, Upload, XCircle } from 'lucide-react';
import { serializeYamlSample } from '@/lib/case-utils';
import { JUDGE_VERDICT_CODES, RUN_FAILED_REASON_META, UNSCORABLE_REASON_META, VERDICT_META, matchedToCode, isDecisiveCode, type RunFailedReason, type UnscorableReason, type VerdictCode } from '@/lib/verdict';
import { Select } from '@/components/Select';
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

export type RunSummary = {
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
  generatorFieldVisibility?: GeneratorFieldVisibility | null;
  judgeFieldVisibility?: JudgeFieldVisibility | null;
  judgeInputMaxChars?: number | null;
  useGenerator?: boolean;
  /** 运行人登录名（历史 run 为空） */
  createdBy?: string | null;
  runScope: string;
  concurrency: number;
  retryCount: number;
  status: string;
  startedAt: string;
  finishedAt: string | null;
};

export type RunItemDetailData = {
  generationEvidenceId?: string | null;
  generationSnapshot?: import('@/lib/generation-snapshot').GenerationSnapshot | null;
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
  /** 五态判定码：1 通过 / 0 不通过 / -1 无法判断 / / 无法评测 / ! 运行失败 */
  judgeVerdictCode?: VerdictCode | null;
  /** AI 模型的原始判定码（100% 原始，不受人工核验覆盖） */
  aiVerdictCode?: VerdictCode | null;
  /** 判定为 `/` 时的原因：judge 评审判定无法评测 / no_eval_target 无可评对象 */
  unscorableReason?: UnscorableReason | null;
  /** 判定为 `!` 时的原因：generator_api_failed / judge_api_failed 调用失败 / judge_empty_output 评审无输出 / parse_failed 解析失败 */
  runFailedReason?: RunFailedReason | null;
  judgeReason?: string | null;
  judgeInput?: string | null;
  matched: boolean | null;
  matchedBy?: 'judge' | 'manual' | null;
  /** 人工核验判定码 */
  manualVerdictCode?: VerdictCode | null;
  /** 人工纠偏备注 */
  manualComment?: string | null;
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

type ChatMessage = { role?: string; content?: unknown };

type PromptOption = { id: string; unitId: string; unitName: string; versionName: string };

function Badge({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'purple' }) {
  const cls = { slate: 'bg-slate-100 text-slate-600', green: 'bg-emerald-50 text-emerald-700', red: 'bg-rose-50 text-rose-600', amber: 'bg-amber-50 text-amber-700', blue: 'bg-blue-50 text-blue-700', purple: 'bg-violet-50 text-violet-700' }[tone];
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold ${cls}`}>{children}</span>;
}

/** 判定码对应的图标（1 通过 / 0 不通过 / -1 无法判断 / / 无法评测 / ! 运行失败） */
export function VerdictIcon({ code, className = 'h-3 w-3' }: { code: VerdictCode; className?: string }) {
  if (code === '1') return <CheckCircle2 className={className} />;
  if (code === '0') return <XCircle className={className} />;
  if (code === '-1') return <CircleHelp className={className} />;
  if (code === '!') return <ServerCrash className={className} />;
  return <Ban className={className} />;
}

/**
 * 五态判定徽标：`通过` / `不通过` / `无法判断` / `无法评测` / `运行失败`
 * （判定码语义保留在悬浮提示与 icon 中，展示上不再带符号前缀，保持页面干净）
 * 统一从 lib/verdict.ts 取文案与配色，避免各处各写一套标签。
 */
export function VerdictBadge({ code, withCode = true }: { code: VerdictCode | null | undefined; withCode?: boolean }) {
  const resolved: VerdictCode = code ?? '-1';
  const meta = VERDICT_META[resolved];
  return (
    <span
      title={meta.hint}
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ${meta.badge}`}
    >
      <VerdictIcon code={resolved} />
      {meta.label}
    </span>
  );
}

/** 停止运行后未执行的 case：没有判定码，也不属于「/ 无法评测」 */
export function SkippedBadge() {
  return (
    <span
      title="用户停止运行，该 case 未发起模型调用；不计入任何判定码，也不计入通过率"
      className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-500 ring-1 ring-slate-200"
    >
      停止未执行
    </span>
  );
}

/** 明细是否还在排队 / 执行中（没有结论，不能当成「运行失败」） */
export function isItemInFlight(item: { status?: string | null }): boolean {
  const status = String(item.status ?? '');
  return status === 'pending' || status === 'running' || status === 'retrying';
}

/**
 * in-flight 徽标：待运行 / 运行中 / 重试中。
 * 历史问题：pending / running 的明细没有任何评审输出，后端曾把它们算成 `!`，
 * 列表里一排「运行失败」其实都还在排队——用户被误导去点重跑。
 */
export function InFlightBadge({ status, withCode = true }: { status: string | null | undefined; withCode?: boolean }) {
  const label = status === 'running' ? '运行中' : status === 'retrying' ? '重试中' : '待运行';
  const hint = status === 'running'
    ? '模型正在处理该 case，还没有结论'
    : status === 'retrying'
      ? '模型调用失败，正在自动重试，还没有结论'
      : '排队中，等待前面的 case 跑完；还没有结论，不是失败';
  return (
    <span
      title={hint}
      className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-700 ring-1 ring-sky-200"
    >
      {status !== 'pending' && <RefreshCcw className="h-3 w-3 animate-spin" />}
      {withCode ? label : label}
    </span>
  );
}

/**
 * 明细「结果」徽标的唯一出口：skipped → 停止未执行；in-flight → 待运行 / 运行中；否则 → 判定码徽标。
 * 页面各处统一用它，避免再出现「pending 被渲染成 ! 运行失败」。
 */
export function ItemResultBadge({ item, withCode = true }: { item: RunItemDetailData; withCode?: boolean }) {
  if (item.status === 'skipped') return <SkippedBadge />;
  if (isItemInFlight(item)) return <InFlightBadge status={item.status} />;
  return <VerdictBadge code={itemVerdictCode(item)} withCode={withCode} />;
}

/** 从 run item 取判定码（新数据优先取 aiVerdictCode 保证模型原始，老数据 fallback） */
export function itemVerdictCode(item: { judgeVerdictCode?: VerdictCode | null; matched?: boolean | null; aiVerdictCode?: VerdictCode | null }): VerdictCode {
  if (item.aiVerdictCode) return item.aiVerdictCode;
  if (item.judgeVerdictCode) return item.judgeVerdictCode;
  return matchedToCode(item.matched);
}

/**
 * `/` 无法评测的原因徽标：评审明确判「不可评测」是正式结论；无可评对象是按标准没法评。
 * 「运行失败」（调用失败 / 评审无输出 / 解析失败）不是 `/`，用 RunFailedReasonBadge 单独展示。
 */
export function UnscorableReasonBadge({ reason }: { reason: RunItemDetailData['unscorableReason'] }) {
  if (!reason) return null;
  const meta = UNSCORABLE_REASON_META[reason];
  return (
    <span
      title={meta.hint}
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ${reason === 'judge' ? 'bg-blue-50 text-blue-700 ring-blue-200' : 'bg-amber-50 text-amber-700 ring-amber-200'}`}
    >
      {reason === 'judge' ? '评审判定 · 无法评测' : meta.label}
    </span>
  );
}

/**
 * `!` 运行失败的原因徽标：生成 / 评测模型调用失败、评审无输出、解析失败。
 * 这些是评测没有跑通的外部原因，不是评审对输出的结论。
 */
export function RunFailedReasonBadge({ reason }: { reason: RunItemDetailData['runFailedReason'] }) {
  if (!reason) return null;
  const meta = RUN_FAILED_REASON_META[reason];
  return (
    <span
      title={meta.hint}
      className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-700 ring-1 ring-violet-200"
    >
      {meta.label} · ! 运行失败
    </span>
  );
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

function getMessages(messages: unknown) {
  const list = Array.isArray(messages) ? messages as ChatMessage[] : [];
  return list;
}

/** 把 run item 的 case 数据序列化成 evalset.yaml 同构 YAML（用于复制） */
function buildSampleYaml(item: RunItemDetailData) {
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

/** 区块头：图标 + 标题 + 右侧徽标区（Case 详情内各 section 统一用，保持视觉一致） */
function CaseSectionHeader({ icon, title, subtitle, right }: { icon: React.ReactNode; title: string; subtitle?: string; right?: React.ReactNode }) {
  return <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
    <div className="flex min-w-0 items-center gap-2">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">{icon}</span>
      <div className="min-w-0">
        <h3 className="text-sm font-bold leading-tight text-slate-900">{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs leading-tight text-slate-400">{subtitle}</p>}
      </div>
    </div>
    {right && <div className="flex flex-wrap items-center justify-end gap-1.5">{right}</div>}
  </div>;
}

/** 内容块（灰底卡片）：label + 正文，Case 详情里的信息块统一用它 */
function CaseInfoBlock({ label, tone = 'slate', children }: { label: string; tone?: 'slate' | 'violet' | 'emerald' | 'blue' | 'rose'; children: React.ReactNode }) {
  const toneCls = tone === 'violet' ? 'bg-violet-50/70'
    : tone === 'emerald' ? 'bg-emerald-50/70'
    : tone === 'blue' ? 'bg-blue-50/70'
    : tone === 'rose' ? 'bg-rose-50/70'
    : 'bg-slate-50';
  const labelCls = tone === 'violet' ? 'text-violet-700'
    : tone === 'emerald' ? 'text-emerald-700'
    : tone === 'blue' ? 'text-blue-700'
    : tone === 'rose' ? 'text-rose-700'
    : 'text-slate-500';
  return <div className={`rounded-lg ${toneCls} px-3 py-2 text-sm`}>
    <div className={`mb-1 text-[11px] font-bold ${labelCls}`}>{label}</div>
    <div className="whitespace-pre-wrap break-words leading-5 text-slate-800">{children}</div>
  </div>;
}

/** 单 case 的完整详情：基础信息 + 评测内容 + 目标轮次 + 对话上下文 + YAML */
export function CaseConversation({ item, useGenerator = true }: { item: RunItemDetailData; useGenerator?: boolean }) {
  const messages = getMessages(item.messages);
  const targetTurn = asRecord(item.targetTurn);
  // 最后一轮输入：messages 里最后一条非 assistant 消息；没有则回退 target_turn.user_prompt
  let lastUserInput = '';
  for (let i = messages.length - 1; i >= 0; i--) {
    if (String(messages[i].role || 'user').toLowerCase() !== 'assistant') { lastUserInput = messageText(messages[i].content).trim(); break; }
  }
  if (!lastUserInput && targetTurn?.user_prompt) lastUserInput = String(targetTurn.user_prompt).trim();
  const inFlight = isItemInFlight(item);
  const verdictCode = itemVerdictCode(item);
  const manualCode = item.manualVerdictCode;
  return <div className="space-y-3">
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <CaseSectionHeader
        icon={<Info className="h-4 w-4" />}
        title="Case 基础信息"
        subtitle="标注问题与评测结论"
        right={<ItemResultBadge item={item} />}
      />
      <div className="grid gap-2 text-sm md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-[11px] font-bold text-slate-500">标注问题类型</div><div className="mt-1 whitespace-pre-wrap break-words font-bold leading-5">{item.problemTypes && item.problemTypes.length > 0 ? item.problemTypes.join('、') : '-'}</div></div>
        <div className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-[11px] font-bold text-slate-500">id</div><div className="mt-1 flex items-center gap-1.5 font-mono font-bold leading-5"><span className="truncate" title={item.caseId}>{item.caseId}</span><CopyButton text={item.caseId} label="复制" className="!px-1.5 !py-0.5" /></div></div>
      </div>
      <div className="mt-2"><CaseInfoBlock label="标注问题描述" tone="violet">{item.labelComment || '-'}</CaseInfoBlock></div>
      {item.expectedBehavior && <div className="mt-2"><CaseInfoBlock label="期望行为" tone="emerald">{item.expectedBehavior}</CaseInfoBlock></div>}
    </section>

    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <CaseSectionHeader
        icon={<Target className="h-4 w-4" />}
        title={useGenerator ? '两步评测：模型生成与评审' : '直接评测：case 错误输出（未经过生成模型）'}
        subtitle={useGenerator ? '第一步生成 → 第二步评审，判定原因在评审输出末尾' : '未经过生成模型，直接以 case 错误轮次输出为评判对象'}
        right={
          <>
            {typeof item.judgeScore === 'number' && <Badge tone="purple">score {item.judgeScore}</Badge>}
            {item.matchedBy === 'judge' && <Badge tone="blue">评审结论判定</Badge>}
            {item.matchedBy === 'manual' && <Badge tone="green">人工核验纠偏</Badge>}
            {!inFlight && item.status !== 'skipped' && item.matchedBy !== 'manual' && verdictCode === '/' && <UnscorableReasonBadge reason={item.unscorableReason} />}
            {!inFlight && item.status !== 'skipped' && verdictCode === '!' && <RunFailedReasonBadge reason={item.runFailedReason} />}
          </>
        }
      />
      {lastUserInput && (
        <div className="mb-2"><CaseInfoBlock label="最后一轮输入（模型要回应的用户话术）">{lastUserInput}</CaseInfoBlock></div>
      )}
      <div className="grid gap-2 xl:grid-cols-2">
        <div className="rounded-lg border border-blue-100 bg-blue-50/40 p-3 text-sm">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="text-[11px] font-bold uppercase tracking-wide text-blue-700">{useGenerator ? '第一步 · 生成模型输出' : '生成模型（已跳过）'}</div>
            <Badge tone="blue">Generator</Badge>
          </div>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-blue-100/70 bg-white p-2.5 text-[13px] leading-5 text-slate-800">{useGenerator ? (item.generatorOutput || item.rawModelOutput || item.errorMessage || '-') : '（未经过生成模型；本次直接用 case 错误轮次输出 original_text 作为唯一评判对象）'}</pre>
          {useGenerator && item.generatorMatched !== null && item.generatorMatched !== undefined && (
            <div className="mt-1.5 text-[11px] text-slate-500">与 original_text 文本比对：{item.generatorMatched ? '一致' : '不一致'}（仅参考，不参与判定）</div>
          )}
        </div>
        <div className="rounded-lg border border-emerald-100 bg-emerald-50/50 p-3 text-sm">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-700">原始文本（original_text）{!useGenerator && <span className="ml-1 rounded bg-emerald-100 px-1 text-[9px] text-emerald-700">本次评判对象</span>}</div>
            <Badge tone="green">Original</Badge>
          </div>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-emerald-100/70 bg-white p-2.5 text-[13px] leading-5 text-slate-800">{item.originalText || '-'}</pre>
        </div>
      </div>
      <div className="mt-2 rounded-lg border border-violet-100 bg-violet-50/40 p-3 text-sm">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="text-[11px] font-bold uppercase tracking-wide text-violet-700">第二步 · Prompt + 评测模型评审</div>
          <Badge tone="purple">Judge</Badge>
        </div>
        {item.judgeInput && (
          <details className="mb-2 rounded-md border border-violet-100/70 bg-white p-2 text-xs">
            <summary className="cursor-pointer select-none font-semibold text-slate-500">评测模型输入（当前配置预览，非历史请求）</summary>
            <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words font-sans leading-5 text-slate-700">{item.judgeInput}</pre>
          </details>
        )}
        <div>
          <div className="mb-1.5 text-[11px] font-bold text-violet-700">评测模型输出{item.judgeReason && <span className="ml-1 font-normal text-slate-400">（判定原因见输出末尾摘要）</span>}</div>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-violet-100/70 bg-white p-2.5 text-[13px] leading-5 text-slate-800">{
            item.judgeOutput ||
            (inFlight
              ? (item.status === 'pending' ? '（排队中：该 case 还未开始评测，没有评审输出）' : '（运行中：模型正在处理该 case，评审输出尚未返回）')
              : item.status === 'skipped'
              ? '（停止运行：该 case 未执行，没有判定）'
              : verdictCode === '!'
                ? `（评测没有跑通 · ! 运行失败：${RUN_FAILED_REASON_META[item.runFailedReason ?? 'parse_failed'].label}${item.errorMessage ? `｜${item.errorMessage}` : ''}）`
                : verdictCode === '/'
                  ? '（评审模型没有返回任何内容；评判对象为空，没有可评的内容，判定为「/ 无法评测 · 无可评对象」）'
                  : '（本次无第二步评审输出）')
          }</pre>
        </div>
        {item.judgeReason && (
          <div className="mt-2"><CaseInfoBlock label="判定原因（judge_reason）" tone="violet">{item.judgeReason}</CaseInfoBlock></div>
        )}
      </div>
      <details className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs" open={false}>
        <summary className="flex cursor-pointer items-center justify-between gap-3 font-bold text-slate-700">
          <span>查看 / 复制完整 case（YAML，与 evalset.yaml 同构）</span>
          <CopyButton text={buildSampleYaml(item)} label="复制 YAML" />
        </summary>
        <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-slate-700">{buildSampleYaml(item)}</pre>
      </details>
    </section>

    {targetTurn && (
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <CaseSectionHeader
          icon={<Target className="h-4 w-4" />}
          title="目标轮次（target_turn）"
          subtitle="标注时定位的问题轮次与当时的对话内容"
          right={!inFlight && item.status !== 'skipped' && (manualCode !== null && manualCode !== undefined ? (
                manualCode === verdictCode ? (
                  <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200">人工核验：一致</span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-700 ring-1 ring-rose-200">人工核验：不一致</span>
                )
              ) : (
                <Badge tone="blue">仅评审判定</Badge>
              ))}
        />
        <div className="grid gap-2 text-sm md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-[11px] font-bold text-slate-500">轮次</div><div className="mt-1 font-bold leading-5">{String(targetTurn.turn ?? '-')}</div></div>
          <div className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-[11px] font-bold text-slate-500">角色</div><div className="mt-1 font-bold leading-5">{String(targetTurn.role ?? '-')}</div></div>
        </div>
        <div className="mt-2 space-y-2">
          {targetTurn.user_prompt ? <CaseInfoBlock label="用户提示（user_prompt）" tone="blue">{String(targetTurn.user_prompt)}</CaseInfoBlock> : null}
          <CaseInfoBlock label="原始回复（original_text）" tone="emerald">{String(targetTurn.original_text ?? item.originalText ?? '') || '-'}</CaseInfoBlock>
          <CaseInfoBlock
            label={useGenerator ? '新的回复（生成模型输出）' : '新的回复（取 case 错误轮次输出）'}
            tone={verdictCode === '0' ? 'rose' : verdictCode === '1' ? 'emerald' : 'blue'}
          >
            {useGenerator ? (item.generatorOutput || item.rawModelOutput || item.errorMessage || '-') : (item.originalText || '-')}
          </CaseInfoBlock>
          <CaseInfoBlock
            label="判定码与判别原因"
            tone="violet"
          >
            <div className="mb-1 flex flex-wrap items-center gap-1.5">
              <ItemResultBadge item={item} withCode={false} />
              {typeof item.judgeScore === 'number' && <Badge tone="purple">score {item.judgeScore}</Badge>}
            </div>
            <div>{inFlight ? (item.status === 'pending' ? '（排队中：该 case 还未开始评测，没有判定）' : '（运行中：模型正在处理该 case，判定尚未返回）') : item.status === 'skipped' ? '（用户停止运行，该 case 未发起模型调用，没有判定）' : (item.judgeReason || (item.judgeOutput ? '（评审输出里未解析到明确的判别原因，完整输出见上方「两步评测」）' : '（本次无评审输出）'))}</div>
          </CaseInfoBlock>
          {targetTurn.note ? <CaseInfoBlock label="备注（note）">{String(targetTurn.note)}</CaseInfoBlock> : null}
        </div>
      </section>
    )}

    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <CaseSectionHeader
        icon={<MessagesSquare className="h-4 w-4" />}
        title="对话上下文"
        subtitle={`${messages.length} 条消息 · AI 轮次居左 / 用户轮次居右`}
      />
      <div className="space-y-2">
        {messages.length === 0 && <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-500">这个 case 没有对话消息。</div>}
        {messages.map((message, index) => {
          const meta = roleMeta(message, 'input');
          const isAI = String(message.role || 'user').toLowerCase() === 'assistant';
          // 聊天式布局：AI 轮次靠左，用户轮次靠右；气泡收窄内边距与行距，整体更紧凑
          return <div key={`msg-${index}`} className={`flex ${isAI ? 'justify-start' : 'justify-end'}`}>
            <article className={`min-w-0 max-w-[78%] rounded-xl border px-3 py-2 ${isAI ? 'border-blue-200 bg-blue-50/50' : 'border-slate-200 bg-slate-50'}`}>
              <div className={`mb-1 flex flex-wrap items-center gap-1.5 ${isAI ? '' : 'justify-end'}`}><Badge tone={meta.tone}>{meta.label}</Badge><span className="font-mono text-[11px] font-bold text-slate-400">#{index + 1}</span></div>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-[13px] leading-5 text-slate-800">{messageText(message.content)}</pre>
            </article>
          </div>;
        })}
      </div>
    </section>
  </div>;
}

function RetestPanel({ caseId, run, runId, onOverwrite }: { caseId: string; run: RunSummary; runId?: string; onOverwrite?: (item: RunItemDetailData) => void }) {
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
  const [result, setResult] = useState<RunItemDetailData | null>(null);
  const [resultModel, setResultModel] = useState('');
  /** 覆盖落库：进行中 / 已覆盖 / 失败信息 */
  const [overwriting, setOverwriting] = useState(false);
  const [overwritten, setOverwritten] = useState(false);
  const [overwriteError, setOverwriteError] = useState('');

  // 换 case 或重新跑一次后，覆盖状态复位
  useEffect(() => { setOverwritten(false); setOverwriteError(''); }, [caseId, result]);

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
      const item: RunItemDetailData = {
        id: `single-${Date.now()}`,
        generationEvidenceId: r.generationEvidenceId ?? null,
        generationSnapshot: r.generationSnapshot ?? null,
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
        judgeVerdictCode: r.verdictCode ?? null,
        unscorableReason: r.unscorableReason ?? null,
        runFailedReason: r.runFailedReason ?? null,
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

  /** 把临时重测结果写回该 run 的这条 case 明细（覆盖既有结果并重算 run 统计） */
  async function overwrite() {
    if (!runId || !result) return;
    setOverwriting(true);
    setOverwriteError('');
    try {
      const response = await fetch(`/api/runs/${runId}/case/${encodeURIComponent(caseId)}/overwrite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ result }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '覆盖失败');
      setOverwritten(true);
      onOverwrite?.(result);
    } catch (err) {
      setOverwriteError(err instanceof Error ? err.message : '覆盖失败');
    } finally {
      setOverwriting(false);
    }
  }

  return <>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <div>
        <label className="mb-1.5 block text-xs font-medium text-slate-400">生成模型的 Prompt（可选）</label>
        <Select value={generatorPromptId} onChange={setGeneratorPromptId} placeholder="不使用" options={[{ value: '', label: '不使用' }, ...prompts.map((p) => ({ value: p.id, label: `${p.unitName} / ${p.versionName}` }))]} />
      </div>
      <div>
        <label className="mb-1.5 block text-xs font-medium text-slate-400">评测模型的 Prompt</label>
        <Select value={promptId} onChange={setPromptId} placeholder={prompts.length === 0 ? '加载中...' : '请选择'} options={prompts.map((p) => ({ value: p.id, label: `${p.unitName} / ${p.versionName}` }))} />
      </div>
      <div>
        <label className="mb-1.5 block text-xs font-medium text-slate-400">第一步生成模型</label>
        <Select value={generatorModel} onChange={setGeneratorModel} placeholder={generatorModel || '加载中...'} options={availableModels.filter((item) => (item.category || 'both') === 'both' || item.category === 'generator').map((item) => ({ value: item.id, label: `${item.name}（${item.id}）` }))} />
      </div>
      <div>
        <label className="mb-1.5 block text-xs font-medium text-slate-400">第二步评测模型</label>
        <Select value={model} onChange={setModel} placeholder={model || '加载中...'} options={availableModels.filter((item) => (item.category || 'both') === 'both' || item.category === 'eval').map((item) => ({ value: item.id, label: `${item.name}（${item.id}）` }))} />
      </div>
    </div>
    {error && <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">{error}</div>}
    <div className="mt-3 flex items-center gap-3">
      <button onClick={submit} disabled={submitting} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60">
        {submitting ? <><RefreshCcw className="h-4 w-4 animate-spin" />正在测试...</> : <><Play className="h-4 w-4" />开始测试</>}
      </button>
      <span className="text-xs text-slate-400">仅对 case {caseId} 单独发起一次评测。</span>
    </div>
    {phase === 'running' && <RetestRunning />}
    {phase === 'done' && result && (
      <RetestResult
        item={result}
        model={resultModel}
        baseline={run}
        canOverwrite={Boolean(runId)}
        overwriting={overwriting}
        overwritten={overwritten}
        overwriteError={overwriteError}
        onOverwrite={overwrite}
      />
    )}
  </>;
}

function RetestRunning() {
  return <div className="mt-3 rounded-lg bg-slate-50 px-4 py-5 text-center">
    <div className="inline-flex items-center gap-2 text-sm font-medium text-slate-500"><RefreshCcw className="h-4 w-4 animate-spin text-blue-500" />模型正在生成结果，请稍候...</div>
  </div>;
}

function RetestResult({ item, model, baseline, canOverwrite, overwriting, overwritten, overwriteError, onOverwrite }: {
  item: RunItemDetailData;
  model: string;
  baseline: RunSummary;
  canOverwrite?: boolean;
  overwriting?: boolean;
  overwritten?: boolean;
  overwriteError?: string;
  onOverwrite?: () => void;
}) {
  return <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">本次结果</span>
      <VerdictBadge code={itemVerdictCode(item)} />
      {item.status === 'skipped' ? null : (itemVerdictCode(item) === '!'
        ? <RunFailedReasonBadge reason={item.runFailedReason} />
        : item.matchedBy === 'judge'
          ? <>{itemVerdictCode(item) === '/' && <UnscorableReasonBadge reason={item.unscorableReason} />}<Badge tone="blue">评审结论判定</Badge></>
          : <Badge tone="amber">无评审结论 · / 无法评测</Badge>)}
      <span className="ml-auto flex items-center gap-2">
        {canOverwrite && !overwritten && (
          <button
            type="button"
            onClick={onOverwrite}
            disabled={overwriting}
            title="用本次重测结果替换该 run 里这个 case 的既有结果，并重算整次运行的统计"
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-bold text-blue-700 transition-colors hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {overwriting ? <RefreshCcw className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            {overwriting ? '正在覆盖...' : '覆盖本次结果'}
          </button>
        )}
        {overwritten && <Badge tone="green"><CheckCircle2 className="h-3 w-3" />已覆盖本次运行结果</Badge>}
        {!canOverwrite && <span className="text-xs font-medium text-slate-400">临时测试，不保存</span>}
      </span>
    </div>
    {overwriteError && <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">{overwriteError}</div>}
    <div className="grid gap-3 sm:grid-cols-4">
      <div className="rounded-xl border border-slate-200 bg-white p-3"><div className="text-xs font-medium text-slate-400">原始文本</div><div className="mt-1 text-sm font-semibold text-slate-800">{snippet(item.originalText, 60)}</div></div>
      <div className="rounded-xl border border-slate-200 bg-white p-3"><div className="text-xs font-medium text-slate-400">模型生成</div><div className="mt-1 text-sm font-semibold text-slate-800">{snippet(baseline.useGenerator === false ? item.originalText : (item.generatorOutput || item.rawModelOutput || item.errorMessage), 60)}</div></div>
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

export function ManualVerdictPanel({ item, runId, onUpdate, onSaveAndNext }: { item: RunItemDetailData; runId?: string; onUpdate?: (item: RunItemDetailData) => void; onSaveAndNext?: () => void }) {
  const [verdict, setVerdict] = useState<VerdictCode | null>(null);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    setVerdict(item.manualVerdictCode || null);
    setComment(item.manualComment || '');
    setError('');
    setSuccess(false);
  }, [item.id, item.manualVerdictCode, item.manualComment]);

  if (!runId) return null;
  if (item.status === 'skipped') return null;

  const aiCode = item.aiVerdictCode || itemVerdictCode(item);
  const isCorrectSelected = verdict !== null && verdict === aiCode;
  const isIncorrectSelected = verdict !== null && verdict === (aiCode === '1' ? '0' : '1');

  const hasChanges = verdict !== (item.manualVerdictCode || null) || comment !== (item.manualComment || '');

  async function handleSave(andNext = false) {
    setSubmitting(true);
    setError('');
    setSuccess(false);
    try {
      const res = await fetch(`/api/runs/${runId}/case/${item.caseId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          manualVerdict: verdict,
          manualComment: comment.trim() || null,
        }),
      });
      let data: any = null;
      try {
        data = await res.json();
      } catch {
        // body is not valid JSON
      }
      if (!res.ok) throw new Error(data?.error || '保存失败');
      setSuccess(true);
      if (onUpdate && data.item) {
        onUpdate(data.item);
      }
      // 「保存并打开下一条」：保存成功后由调用方切换抽屉到下一条待人工核验的 case
      if (andNext) onSaveAndNext?.();
    } catch (err: any) {
      setError(err.message || '保存失败');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleClear() {
    setSubmitting(true);
    setError('');
    setSuccess(false);
    try {
      const res = await fetch(`/api/runs/${runId}/case/${item.caseId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          manualVerdict: null,
          manualComment: null,
        }),
      });
      let data: any = null;
      try {
        data = await res.json();
      } catch {
        // body is not valid JSON
      }
      if (!res.ok) throw new Error(data?.error || '清除失败');
      setVerdict(null);
      setComment('');
      setSuccess(true);
      if (onUpdate && data.item) {
        onUpdate(data.item);
      }
    } catch (err: any) {
      setError(err.message || '清除失败');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="rounded-xl border border-blue-200 bg-blue-50/20 p-4">
      <CaseSectionHeader
        icon={<Sparkles className="h-4 w-4 text-blue-500" />}
        title="人工核验与纠偏"
        subtitle="人工结论将作为黄金标准同步给批次内全部模型，用于纠偏通过率与评测准确率"
        right={item.matchedBy === 'manual' && (
          <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-600/10">
            已人工核验
          </span>
        )}
      />
      <div className="mb-3 rounded-lg bg-white/70 px-3 py-2 text-xs text-slate-600">
        <span className="font-bold text-slate-500">核查模型评测结论是否正确</span>
        <span className="ml-2">AI 评审判定：{aiCode === '1' ? '通过' : aiCode === '0' ? '不通过' : aiCode === '/' ? '无法评测' : aiCode === '!' ? '运行失败' : '待定'}</span>
      </div>

      <div className="space-y-3">
        <div>
          <div className="grid grid-cols-2 gap-2">
            {isDecisiveCode(aiCode) ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setVerdict(aiCode);
                    setSuccess(false);
                  }}
                  className={`flex flex-col items-center justify-center p-3 rounded-xl border text-center transition-all ${
                    isCorrectSelected
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700 ring-2 ring-emerald-600/10 ring-offset-1 font-bold shadow-sm'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <CheckCircle2 className={`h-5 w-5 mb-1 ${isCorrectSelected ? 'text-emerald-600' : 'text-slate-400'}`} />
                  <span className="text-sm font-bold">正确</span>
                  <span className="text-[10px] text-slate-400 mt-0.5">模型判定正确</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setVerdict(aiCode === '1' ? '0' : '1');
                    setSuccess(false);
                  }}
                  className={`flex flex-col items-center justify-center p-3 rounded-xl border text-center transition-all ${
                    isIncorrectSelected
                      ? 'bg-rose-50 border-rose-200 text-rose-600 ring-2 ring-rose-500/10 ring-offset-1 font-bold shadow-sm'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <XCircle className={`h-5 w-5 mb-1 ${isIncorrectSelected ? 'text-rose-500' : 'text-slate-400'}`} />
                  <span className="text-sm font-bold">错误</span>
                  <span className="text-[10px] text-slate-400 mt-0.5">模型判定错误并纠偏</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setVerdict('1');
                    setSuccess(false);
                  }}
                  className={`flex flex-col items-center justify-center p-3 rounded-xl border text-center transition-all ${
                    verdict === '1'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700 ring-2 ring-emerald-600/10 ring-offset-1 font-bold shadow-sm'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <CheckCircle2 className={`h-5 w-5 mb-1 ${verdict === '1' ? 'text-emerald-600' : 'text-slate-400'}`} />
                  <span className="text-sm font-bold">应该是「通过」</span>
                  <span className="text-[10px] text-slate-400 mt-0.5">人工纠偏为通过</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVerdict('0');
                    setSuccess(false);
                  }}
                  className={`flex flex-col items-center justify-center p-3 rounded-xl border text-center transition-all ${
                    verdict === '0'
                      ? 'bg-rose-50 border-rose-200 text-rose-600 ring-2 ring-rose-500/10 ring-offset-1 font-bold shadow-sm'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <XCircle className={`h-5 w-5 mb-1 ${verdict === '0' ? 'text-rose-500' : 'text-slate-400'}`} />
                  <span className="text-sm font-bold">应该是「不通过」</span>
                  <span className="text-[10px] text-slate-400 mt-0.5">人工纠偏为不通过</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-500 mb-1.5">纠偏备注</label>
          <textarea
            value={comment}
            onChange={(e) => {
              setComment(e.target.value);
              setSuccess(false);
            }}
            placeholder="填写人工核验的理由或说明（可选）..."
            rows={2}
            className="w-full rounded-xl border border-slate-200 p-2.5 text-sm outline-none transition focus:border-blue-500 focus:ring-1 focus:ring-blue-500 bg-white"
          />
        </div>

        <div className="flex items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-2">
            {error && (
              <span className="text-xs font-semibold text-rose-600">
                {error}
              </span>
            )}
            {success && (
              <span className="text-xs font-semibold text-emerald-600 flex items-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5" />
                核验结果已同步并重算评测准确率
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {item.matchedBy === 'manual' && (
              <button
                type="button"
                onClick={handleClear}
                disabled={submitting}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              >
                撤销核验
              </button>
            )}
            {onSaveAndNext && (
              <button
                type="button"
                onClick={() => handleSave(true)}
                disabled={submitting || !verdict || !hasChanges}
                title="保存当前核验结果，并直接打开列表中下一条待人工核验的 case（按当前筛选与列表顺序向后查找，跳过运行中/未执行的）"
                className="rounded-lg px-4 py-1.5 text-xs font-bold text-white transition disabled:opacity-50 disabled:cursor-not-allowed bg-emerald-600 hover:bg-emerald-700"
              >
                {submitting ? '正在保存...' : '保存并打开下一条'}
              </button>
            )}
            <button
              type="button"
              onClick={() => handleSave(false)}
              disabled={submitting || !verdict || !hasChanges}
              className={`rounded-lg px-4 py-1.5 text-xs font-bold text-white transition disabled:opacity-50 disabled:cursor-not-allowed ${
                hasChanges ? 'bg-blue-600 hover:bg-blue-700' : 'bg-slate-400'
              }`}
            >
              {submitting ? '正在保存...' : '保存核验结果'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * 运行详情 · 单 case 完整视图（重测面板 + case 详情）。
 * run 由调用方提供（整页已加载，或按需 fetch 单 case API 后传入）。
 * runId + onOverwrite：重测完成后可把结果覆盖回该 run 的这条 case（覆盖后由调用方刷新数据）。
 */
export function RunItemDetailView({ item, run, runId, onOverwrite, onSaveAndNext }: { item: RunItemDetailData; run: RunSummary; runId?: string; onOverwrite?: (item: RunItemDetailData) => void; onSaveAndNext?: () => void }) {
  const [forceRegenerate, setForceRegenerate] = useState(false);
  const [rerunning, setRerunning] = useState(false);
  const [rerunError, setRerunError] = useState('');
  async function rerunSavedItem() {
    if (!runId) return;
    setRerunning(true);
    setRerunError('');
    try {
      const response = await fetch(`/api/runs/${runId}/case/${encodeURIComponent(item.caseId)}/rerun`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceRegenerate }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '重新运行失败');
      if (data.item) onOverwrite?.({ ...item, ...data.item });
      if (data.warning) setRerunError(data.warning);
    } catch (error) { setRerunError(error instanceof Error ? error.message : '重新运行失败'); }
    finally { setRerunning(false); }
  }
  const inFlight = isItemInFlight(item);
  // 阅读动线：先看标注与结论（基础信息）→ 直接核验（人工核验面板）→ 再看评测过程细节（两步评测/目标轮次/对话上下文）；
  // 「第一步实际生成请求」快照与「重新测试」都是低频排查工具，统一样式折叠到底部，不干扰核验主流程。
  return <div className="space-y-3">
    {!inFlight && <ManualVerdictPanel item={item} runId={runId} onUpdate={onOverwrite} onSaveAndNext={onSaveAndNext} />}
    <CaseConversation item={item} useGenerator={run.useGenerator !== false} />
    <details className="group rounded-xl border border-slate-200 bg-white">
      <summary className="flex cursor-pointer select-none items-center gap-2 px-4 py-3 text-sm font-semibold text-slate-600 hover:bg-slate-50">
        <FileJson className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-open:rotate-90" />
        第一步实际生成请求
      </summary>
      <div className="space-y-3 border-t border-slate-100 p-4">
        {!item.generationSnapshot?.attempts.length ? <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500">历史运行未记录实际请求快照，无法追溯。当前配置预览不代表历史请求。</p> : <>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="rounded bg-blue-50 px-1.5 py-0.5 font-semibold text-blue-700">{item.generationSnapshot.reused ? '复用原始调用' : '实际调用'}</span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-600">来源 run {item.generationSnapshot.sourceRunId || '临时测试'}</span>
            <span className="truncate rounded bg-slate-50 px-1.5 py-0.5 font-mono text-slate-400" title={item.generationSnapshot.sourceCaseId || item.caseId}>case {item.generationSnapshot.sourceCaseId || item.caseId}</span>
          </div>
          {item.generationSnapshot.attempts.map((attempt) => <section key={attempt.id} className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs font-bold text-slate-700">
              <span>{attempt.recordedAt}</span>
              <span className="rounded bg-white px-1.5 py-0.5 ring-1 ring-slate-200">{attempt.body.model}</span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-500">{attempt.status} {attempt.httpStatus ?? ''}</span>
            </div>
            <p className="text-xs leading-5 text-slate-400">prepared 仅表示发送前已保存；transport_uncertain 无法确认服务端收到；response_received 表示收到 HTTP 响应，不保证模型成功处理。</p>
            <div className="space-y-2">
              {attempt.body.messages.map((message, index) => <div key={index} className="rounded-lg bg-white p-2.5 ring-1 ring-slate-100">
                <div className="mb-1 text-[11px] font-bold text-slate-500">{message.role === 'system' ? 'System' : index === attempt.body.messages.length - 1 && message.role === 'user' ? '末尾 User' : '历史对话'} · {message.role}</div>
                <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words text-[13px] leading-5 text-slate-800">{message.content}</pre>
              </div>)}
            </div>
            <details className="rounded-md bg-white px-2.5 py-2 text-xs ring-1 ring-slate-100"><summary className="cursor-pointer font-semibold text-slate-500">原始 JSON（请求体及状态）</summary><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-slate-700">{JSON.stringify(attempt, null, 2)}</pre></details>
          </section>)}
        </>}
      </div>
    </details>
    {!inFlight && (
      <details className="group rounded-xl border border-slate-200 bg-white">
        <summary className="flex cursor-pointer select-none items-center gap-2 px-4 py-3 text-sm font-semibold text-slate-600 hover:bg-slate-50">
          <RefreshCcw className="h-4 w-4 text-slate-400 transition-transform group-open:rotate-180" />
          重新测试此 case（低频工具：单独跑一次生成 + 评测，不影响当前结果）
        </summary>
        <div className="border-t border-slate-100 p-4">
          {runId && <div className="mb-4 space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
            <p className="text-sm text-slate-700">按已保存配置重测并覆盖此条结果；默认复用已有生成输出，仅重新评测。</p>
            {run.useGenerator !== false && <label className="flex items-start gap-2 text-sm text-slate-700"><input type="checkbox" className="mt-1" checked={forceRegenerate} onChange={(event) => setForceRegenerate(event.target.checked)} disabled={rerunning} />强制重新生成（不复用）：会调用生成模型并产生费用，覆盖原结果</label>}
            <button type="button" disabled={rerunning} onClick={rerunSavedItem} className="rounded-lg border border-violet-200 bg-white px-3 py-2 text-xs font-bold text-violet-700 transition-colors hover:bg-violet-50 disabled:cursor-not-allowed disabled:opacity-60">{rerunning ? '运行中…' : '按保存配置重测并覆盖'}</button>
            {rerunError && <p role="alert" className="text-sm font-medium text-rose-700">{rerunError}</p>}
          </div>}
          <RetestPanel caseId={item.caseId} run={run} runId={runId} onOverwrite={onOverwrite} />
        </div>
      </details>
    )}
  </div>;
}

/** 运行配置摘要（抽屉内嵌时展示在顶部，替代整页的五卡统计区） */
export function RunConfigChips({ run }: { run: RunSummary }) {
  const visibilityInfo = describeGeneratorFieldVisibility(normalizeGeneratorFieldVisibility(run.generatorFieldVisibility));
  const judgeVisibilityInfo = describeJudgeFieldVisibility(normalizeJudgeFieldVisibility(run.judgeFieldVisibility));
  const judgeMaxChars = normalizeJudgeInputMaxChars(run.judgeInputMaxChars);
  return <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-600" title="第二步评测模型">{run.model}</span>
    {run.useGenerator === false ? (
      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-500" title="跳过第一步生成，直接评 case 错误轮次输出">跳过生成</span>
    ) : (
      <span className="rounded bg-blue-50 px-1.5 py-0.5 font-semibold text-blue-700" title="第一步生成模型">{run.generatorModel || '生成模型未记录'}</span>
    )}
    <span className="rounded bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-500" title="评测 Prompt">{run.promptName || '-'}{run.versionName ? ` · ${run.versionName}` : ''}</span>
    <span className="rounded bg-slate-50 px-1.5 py-0.5 font-medium text-slate-400" title="评测输入可见字段">评输入：{judgeVisibilityInfo.visible.join('/') || '-'}</span>
    <span className="rounded bg-slate-50 px-1.5 py-0.5 font-medium text-slate-400" title="生成输入可见字段">生成输入：{visibilityInfo.visible.join('/') || '-'}</span>
    <span className="rounded bg-slate-50 px-1.5 py-0.5 font-medium text-slate-400" title="评测输入长度上限">上限：{judgeMaxChars === null ? '不限' : `${judgeMaxChars} 字`}</span>
  </div>;
}
