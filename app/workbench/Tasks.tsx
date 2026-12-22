'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Activity, BarChart3, Check, ChevronDown, ChevronRight, Compass, GitCompareArrows, Play, Search, Square, X } from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import { Select, type SelectEntry } from '@/components/Select';
import { cachedGet } from '@/lib/client-cache';
import { useCurrentUser } from '@/lib/use-current-user';
import { downloadCaseIdsCsv } from '@/lib/download-case-ids';
import {
  DEFAULT_GENERATOR_FIELD_VISIBILITY,
  DEFAULT_JUDGE_FIELD_VISIBILITY,
  DEFAULT_JUDGE_INPUT_MAX_CHARS,
  DEFAULT_USE_GENERATOR,
  GENERATOR_FIELD_VISIBILITY_META,
  JUDGE_FIELD_VISIBILITY_META,
  enforceJudgeRequiredFields,
  normalizeGeneratorFieldVisibility,
  normalizeJudgeFieldVisibility,
  normalizeJudgeInputMaxChars,
  normalizeUseGenerator,
  upgradeLegacyJudgeVisibility,
  type GeneratorFieldVisibility,
  type JudgeFieldVisibility,
} from '@/lib/prompt-eval-types';

/** 工作台 Prompt 选择条目 = 版本条目：id=版本 id，groupId=Prompt 单元 id，groupName=Prompt 名（大类），name=版本名（如 1.0） */
type Prompt = { id: string; groupId: string | null; groupName?: string | null; name: string; draftSystemPrompt: string };

/** 严重度下拉的公共选项 */
const SEVERITY_OPTIONS = [
  { value: '', label: '全部严重度' },
  { value: '高', label: '高' },
  { value: '中', label: '中' },
  { value: '低', label: '低' },
];
/** 分页大小可选项 */
const PAGE_SIZES = [20, 50, 100];
/** GET /api/prompts 返回的 Prompt 单元（含版本列表），工作台展开成版本条目使用 */
type PromptUnitRes = { id: string; name: string; description?: string | null; versions?: Array<{ id: string; versionName: string; systemPrompt: string }> };
type Dataset = { id: string; name: string; totalCases: number; readyCases: number; missingJsonCases: number; missingLabelCases: number; invalidCases: number };
type CaseItem = { id: string; sampleId: string; problemTypes: string[]; severity: string | null; labelComment: string | null; status: string; testable: boolean };

/** 问题类型字典（下拉筛选用，display 如 “05｜死循环”） */
type ProblemTypeDict = {
  id: string;
  code: string;
  name: string;
  display: string;
  sortOrder: number;
  enabled: boolean;
};
type RunItem = { id: string; caseId: string; expectedLabel: string | null; predictedLabel: string | null; matched: boolean | null; judgeVerdictCode?: '1' | '0' | '-1' | '/' | '!' | null; status: string; latencyMs: number | null; errorMessage: string | null; rawModelOutput?: string | null; originalText?: string | null };
type Run = { id: string; matrixBatchId?: string | null; batchKey?: string; accuracy: number | null; actualRunCases: number; matchedCases: number; mismatchedCases?: number; undecidedCases?: number; parseFailedCases: number; apiFailedCases: number; skippedCases: number; status: string };
type RunMeta = { id: string; promptId?: string; promptName?: string; model?: string };
type RunningMeta = { scope: 'single' | 'selected' | 'filtered' | 'all'; total: number; startedAt: number; model: string; totalRuns?: number; runIds?: string[]; runs?: RunMeta[]; completedCases?: number; runningCases?: number; pendingCases?: number; matchedCases?: number; failedCases?: number; undecidedCases?: number; parseFailedCases?: number; completedRuns?: number };
type PromptProgress = { key: string; promptName: string; model?: string; matched: number; mismatched: number; undecided: number; unscorable: number; runFailed: number; parseFailed: number; failed: number; completed: number; total: number };
type FinishedResult = {
  finishedAt: number;
  datasetId: string;
  datasetName?: string;
  totalRuns: number;
  total: number;
  matched: number;
  mismatched: number;
  undecided: number;
  /** 无法评测（/）：评审按标准无法评测 / 无可评对象 */
  unscorable: number;
  /** 运行失败（!）：调用失败 / 评审无输出 / 解析失败 */
  runFailed: number;
  parseFailed: number;
  failed: number;
  firstRunId?: string;
  promptProgress: PromptProgress[];
  /** 用户中途「停止运行」，只跑了部分 case */
  cancelled?: boolean;
};

const WORKBENCH_PREFS_KEY = 'prompteval.workbench.prefs.v3';

/** 左列配置卡手风琴分组键（dataset 为第一条：先定跑哪批数据，再配 Prompt / 模型 / 输入 / 参数） */
type SectionKey = 'dataset' | 'prompt' | 'model' | 'input' | 'params';
/**
 * 引导落点：dataset / prompt / model / input / params = 左列可折叠抽箱（section-<key>）
 * cases -> Case List 卡；run -> 页头运行按钮组
 */
type GuideTarget = 'prompt' | 'model' | 'input' | 'params' | 'dataset' | 'cases' | 'run';
/** 使用流程步骤：done 由当前配置状态推导，点击可跳到对应区块；optional = 非刚需步骤，不阻塞下一步 */
type GuideStep = { key: string; label: string; detail: string; done: boolean; target: GuideTarget; optional?: boolean };

/** 按使用者分键：不同登录用户各自记录偏好（含手风琴开关状态） */
function workbenchPrefsKey(userId?: string | null): string {
  return userId ? `${WORKBENCH_PREFS_KEY}.u:${userId}` : WORKBENCH_PREFS_KEY;
}

type AvailableModel = {
  id: string;
  name: string;
  ownedBy?: string;
  contextWindow?: number | null;
  maxOutputTokens?: number | null;
  /** 模型分类：generator（仅生成）/ eval（仅测试）/ both（缺省） */
  category?: 'generator' | 'eval' | 'both';
};

type ReasoningEffort = 'default' | 'minimal' | 'low' | 'medium' | 'high';

const REASONING_EFFORT_OPTIONS: Array<{ id: ReasoningEffort; label: string; note: string }> = [
  { id: 'default', label: '默认（不指定）', note: '沿用模型网关默认思考程度' },
  { id: 'minimal', label: 'Minimal', note: '几乎不思考，最快最省' },
  { id: 'low', label: 'Low', note: '轻量思考' },
  { id: 'medium', label: 'Medium', note: '平衡（推荐）' },
  { id: 'high', label: 'High', note: '深度思考，最慢最贵' },
];

/** 第二步评测模型默认值（多选时的默认勾选项） */
const DEFAULT_JUDGE_MODEL = 'model-deepseek-v4.1-flash';
/** 一次运行最多 Prompt × 模型 组合数（与 /api/runs/matrix 的限制保持一致） */
const MAX_MATRIX_RUNS = 24;

type WorkbenchPrefs = {
  promptId?: string;
  datasetId?: string;
  selectedPromptIds?: string[];
  /** 第二步评测模型（可多选，每个模型各跑一组 Run） */
  judgeModels?: string[];
  /** 旧版单选评测模型（兼容读取后迁移到 judgeModels） */
  judgeModel?: string;
  /** 更旧版多选评测模型（兼容读取后迁移到 judgeModels） */
  selectedModels?: string[];
  generatorModel?: string;
  /** 第一步生成模型 Prompt（可选，空 = zero-shot） */
  generatorPromptId?: string;
  /** 生成模型可见字段开关（case 各模块对生成模型可见/隐藏） */
  generatorFieldVisibility?: Partial<GeneratorFieldVisibility>;
  /** 评测模型（第二步）输入可见字段开关（模型输出恒可见） */
  judgeFieldVisibility?: Partial<JudgeFieldVisibility>;
  /** 评测模型输入长度上限（字符；空 = 不限制） */
  judgeInputMaxChars?: number | null;
  /** 是否经过生成模型（false = 跳过第一步生成，直接评 case 错误轮次输出） */
  useGenerator?: boolean;
  search?: string;
  problemTypeFilter?: string;
  severityFilter?: string;
  concurrency?: number;
  retryCount?: number;
  reasoningEffort?: ReasoningEffort;
  /** 左列手风琴展开状态（按使用者记录各自的开关习惯） */
  openSections?: Partial<Record<SectionKey, boolean>>;
};

function normalizeOpenSections(raw: Partial<Record<SectionKey, boolean>> | undefined): Record<SectionKey, boolean> {
  return {
    dataset: raw?.dataset === true,
    prompt: raw?.prompt === true,
    model: raw?.model === true,
    input: raw?.input === true,
    params: raw?.params === true,
  };
}

function readWorkbenchPrefs(userId?: string | null): WorkbenchPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(workbenchPrefsKey(userId));
    if (raw) return JSON.parse(raw) as WorkbenchPrefs;
    // 按使用者分键首次读取：回退共享键，兼容旧数据（一次性认领）
    if (userId) {
      const legacy = window.localStorage.getItem(WORKBENCH_PREFS_KEY);
      if (legacy) return JSON.parse(legacy) as WorkbenchPrefs;
    }
    return {};
  } catch {
    return {};
  }
}

function saveWorkbenchPrefs(prefs: WorkbenchPrefs, userId?: string | null) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(workbenchPrefsKey(userId), JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

const WORKBENCH_RUN_KEY = 'prompteval.workbench.run.v1';
// 过期时间：超过 6 小时的运行会话视为失效，避免恢复陈旧状态
const WORKBENCH_RUN_TTL_MS = 6 * 60 * 60 * 1000;

type RunProgressState = {
  total: number;
  running: number;
  pending: number;
  completed: number;
  matched: number;
  mismatched: number;
  undecided: number;
  /** 无法评测（/） */
  unscorable: number;
  /** 运行失败（!） */
  runFailed: number;
  parseFailed: number;
  failed: number;
};

type ProgressDetail = {
  run?: Run & { promptId?: string; model?: string };
  progress?: Record<string, number>;
};

type WorkbenchRunState = {
  running: boolean;
  runningMeta: RunningMeta | null;
  currentBatchId: string | null;
  selectedDatasetId: string;
  runProgress: RunProgressState | null;
  promptProgress: PromptProgress[];
  finishedResult: FinishedResult | null;
  finishedCollapsed: boolean;
};

function readWorkbenchRun(): WorkbenchRunState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(WORKBENCH_RUN_KEY);
    if (!raw) return null;
    const state = JSON.parse(raw) as WorkbenchRunState;
    const anchor = state.runningMeta?.startedAt || state.finishedResult?.finishedAt || 0;
    if (anchor && Date.now() - anchor > WORKBENCH_RUN_TTL_MS) {
      window.localStorage.removeItem(WORKBENCH_RUN_KEY);
      return null;
    }
    // 兼容五态判定码之前的本地会话：没有 unscorable / runFailed 字段时，parseFailed + failed 都归 ! 运行失败
    const legacyRunFailed = (p: { parseFailed?: number; failed?: number; runFailed?: number; unscorable?: number }) => ({
      unscorable: Number(p.unscorable || 0),
      runFailed: Number(p.runFailed ?? ((Number(p.parseFailed || 0)) + Number(p.failed || 0))),
    });
    if (state.runProgress) state.runProgress = { ...state.runProgress, ...legacyRunFailed(state.runProgress) };
    if (state.finishedResult) state.finishedResult = { ...state.finishedResult, ...legacyRunFailed(state.finishedResult) };
    if (state.promptProgress) state.promptProgress = state.promptProgress.map((item) => ({ ...item, ...legacyRunFailed(item) }));
    return state;
  } catch {
    return null;
  }
}

function saveWorkbenchRun(state: WorkbenchRunState) {
  if (typeof window === 'undefined') return;
  try {
    // 没有进行中的运行也没有已完成结果时，清空存储
    if (!state.running && !state.runningMeta && !state.finishedResult) {
      window.localStorage.removeItem(WORKBENCH_RUN_KEY);
      return;
    }
    window.localStorage.setItem(WORKBENCH_RUN_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

function Sidebar() {
  return <AppSidebar />;
}

function Badge({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' }) {
  const cls = {
    slate: 'bg-slate-100 text-slate-700',
    green: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
    red: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
    amber: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
    blue: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200',
  }[tone];
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${cls}`}>{children}</span>;
}

/** 生成可见性开关（对生成模型可见 / 隐藏） */
function VisibilitySwitch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? 'bg-blue-600' : 'bg-slate-300'} ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? 'left-4' : 'left-0.5'}`} />
    </button>
  );
}

/**
 * 引导落点提示：覆盖在目标元素上的扩散光圈（+ 可选悬浮小标签）。
 * token 变化时重新挂载，重复点同一个步骤也能再播一次动画；pointer-events-none 不挡交互。
 */
function GuidePulse({ active, token, badge }: { active: boolean; token: number; badge?: string }) {
  if (!active) return null;
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0 z-20">
      <span key={token} className="guide-target-pulse absolute -inset-1 rounded-xl border-2 border-blue-500" />
      {badge && (
        <span
          key={`badge-${token}`}
          className="guide-target-badge absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white shadow-md shadow-blue-600/30"
        >
          ↓ {badge}
        </span>
      )}
    </span>
  );
}

/** 左列配置卡可折叠分组：标题 + 折叠态摘要行 + 展开内容 */
function ConfigSection({ id, title, summary, open, onToggle, highlight, highlightToken, children }: { id?: string; title: string; summary: string; open: boolean; onToggle: () => void; highlight?: boolean; highlightToken?: number; children: React.ReactNode }) {
  return (
    // 外层不加 overflow-hidden：脉冲光圈/标签要溢出到卡片外才看得见；内层保留裁剪给折叠内容用
    <div id={id} className="relative scroll-mt-4">
      <GuidePulse active={Boolean(highlight)} token={highlightToken ?? 0} />
      <div
        className={[
          'overflow-hidden rounded-xl border bg-white transition-shadow',
          highlight ? 'border-blue-400 ring-2 ring-blue-200 shadow-md shadow-blue-500/10' : 'border-slate-200',
        ].join(' ')}
      >
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition hover:bg-slate-50">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold text-slate-700">{title}</div>
            <div className="mt-0.5 truncate text-[11px] font-medium text-slate-400" title={summary}>{summary}</div>
          </div>
          <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        {open && <div className="space-y-3 border-t border-slate-100 px-3 py-3">{children}</div>}
      </div>
    </div>
  );
}

/** 长篇规则说明：默认折叠为「规则说明 ▸」一行 */
function RuleHint({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)} className="inline-flex items-center gap-0.5 text-[10px] font-bold text-slate-400 transition hover:text-slate-600">
        <ChevronRight className={`h-3 w-3 transition-transform ${open ? 'rotate-90' : ''}`} />
        规则说明
      </button>
      {open && <div className="mt-1 rounded-md bg-slate-50 px-2 py-1.5 text-[10px] leading-4 text-slate-400">{children}</div>}
    </div>
  );
}

function getCaseStatusMeta(status: string) {
  const map: Record<string, { label: string; tone: 'slate' | 'green' | 'red' | 'amber' | 'blue' }> = {
    ready: { label: '可测试', tone: 'green' },
    missing_label: { label: '缺答案', tone: 'amber' },
    missing_json: { label: '缺 JSON', tone: 'blue' },
    invalid_json: { label: 'JSON 异常', tone: 'red' },
    invalid_label: { label: '标签异常', tone: 'red' },
    duplicate_pending: { label: '重复待处理', tone: 'amber' },
  };
  return map[status] || { label: status || '未知', tone: 'slate' };
}

/** 版本条目展示名：Prompt 名 + 版本名（如「05｜死循环 1.0」） */
function promptEntryLabel(entry?: Prompt) {
  return entry ? `${entry.groupName || ''} ${entry.name}`.trim() : '已选';
}

type PreviewResult = {
  cases: { id: string; title: string }[];
  caseId: string;
  system: string;
  messages: { role: string; content: string }[];
  warnings: string[];
};

function GeneratorPreview({ request }: { request: string }) {
  const [result, setResult] = useState<PreviewResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function preview(caseId?: string) {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const response = await fetch('/api/generator-preview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...JSON.parse(request), caseId }), signal: current.signal,
      });
      const data: PreviewResult | { error: string } = await response.json();
      if ('error' in data) throw new Error(data.error);
      if (!response.ok) throw new Error('预览失败');
      if (!current.signal.aborted) setResult(data);
    } catch (e) {
      if (!current.signal.aborted) setError(e instanceof Error ? e.message : '预览失败');
    } finally {
      if (!current.signal.aborted) setLoading(false);
    }
  }

  return (
    <div className="mt-3 space-y-2 border-t border-slate-200 pt-2 text-xs text-slate-600">
      <button type="button" className="rounded border border-blue-200 bg-white px-2 py-1 text-blue-700 disabled:opacity-50" disabled={!request || loading} onClick={() => preview(result?.caseId)}>
        {loading ? '预览中…' : result ? '刷新预览' : '按 case 预览生成输入'}
      </button>
      {!request && <span className="ml-2">请先选择数据集和生成模型</span>}
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {result && <>
        <Select value={result.caseId} onChange={preview} options={result.cases.map(c => ({ value: c.id, label: c.title || c.id }))} placeholder="选择 case" />
        {result.warnings.map((warning, i) => <p key={i} className="text-amber-700">{warning}</p>)}
        <div className="max-h-80 space-y-2 overflow-auto rounded border border-slate-200 bg-white p-2">
          {[{ role: 'system', content: result.system || '（无）' }, ...result.messages].map((message, i) => (
            <div key={i}><b>{message.role}</b><pre className="whitespace-pre-wrap break-all font-sans">{message.content}</pre></div>
          ))}
        </div>
      </>}
    </div>
  );
}

export default function WorkbenchPage() {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [selectedPromptIds, setSelectedPromptIds] = useState<string[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [selectedPromptId, setSelectedPromptId] = useState('');
  const [selectedDatasetId, setSelectedDatasetId] = useState('');
  const [selectedCaseIds, setSelectedCaseIds] = useState<string[]>([]);
  /** 第二步评测模型（可多选，默认 DeepSeek-V4.1-Flash；每个模型各跑一组 Run） */
  const [judgeModels, setJudgeModels] = useState<string[]>([DEFAULT_JUDGE_MODEL]);
  const [generatorModel, setGeneratorModel] = useState('');
  /** 第一步生成模型 Prompt（空 = zero-shot 不带 system prompt） */
  const [generatorPromptId, setGeneratorPromptId] = useState('');
  /** 生成模型可见字段开关（默认：只给历史对话 + 用户输入，敏感字段全隐藏） */
  const [generatorFieldVisibility, setGeneratorFieldVisibility] = useState<GeneratorFieldVisibility>(DEFAULT_GENERATOR_FIELD_VISIBILITY);
  /** 评测模型（第二步）输入可见字段开关（默认：只给历史对话 + 用户输入作参考，模型输出恒可见） */
  const [judgeFieldVisibility, setJudgeFieldVisibility] = useState<JudgeFieldVisibility>(DEFAULT_JUDGE_FIELD_VISIBILITY);
  /** 评测模型输入长度上限（字符；null = 不限制） */
  const [judgeInputMaxChars, setJudgeInputMaxChars] = useState<number | null>(DEFAULT_JUDGE_INPUT_MAX_CHARS);
  /** 是否经过生成模型（false = 跳过第一步生成，直接评 case 错误轮次输出） */
  const [historyConfig, setHistoryConfig] = useState({ enabled: false, maxSamples: 3, maxChars: 2000, signals: ['FP', 'FN', 'TP'] });
  const generationFields = { ...generatorFieldVisibility, historyConfig };
  const previewRequest = selectedDatasetId && generatorModel ? JSON.stringify({
    datasetId: selectedDatasetId, generatorPromptId: generatorPromptId || null,
    model: generatorModel, generatorFieldVisibility: generationFields,
  }) : '';
  const [useGenerator, setUseGenerator] = useState<boolean>(DEFAULT_USE_GENERATOR);
  const [availableModels, setAvailableModels] = useState<AvailableModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelsError, setModelsError] = useState('');
  const [search, setSearch] = useState('');
  const [problemTypeFilter, setProblemTypeFilter] = useState('');
  const [problemTypesDict, setProblemTypesDict] = useState<ProblemTypeDict[]>([]);
  /** 当前数据集内 case 实际出现的问题类型 → 数量（筛选下拉以此为准，字典可能滞后于标注数据） */
  const [problemTypeCounts, setProblemTypeCounts] = useState<Record<string, number>>({});
  const [severityFilter, setSeverityFilter] = useState('');
  const [casePageSize, setCasePageSize] = useState(20);
  const [casePage, setCasePage] = useState(1);
  const [concurrency, setConcurrency] = useState(5);
  const [retryCount, setRetryCount] = useState(1);
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>('default');
  const [running, setRunning] = useState(false);
  /** 已点击「停止运行」，正在等待在途调用结算 */
  const [stopping, setStopping] = useState(false);
  const [message, setMessage] = useState('');
  const [currentRun, setCurrentRun] = useState<Run | null>(null);
  const [currentBatchId, setCurrentBatchId] = useState<string | null>(null);
  const [runItems, setRunItems] = useState<RunItem[]>([]);
  const [runningMeta, setRunningMeta] = useState<RunningMeta | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [prefsReady, setPrefsReady] = useState(false);
  const [runProgress, setRunProgress] = useState<RunProgressState | null>(null);
  const [promptProgress, setPromptProgress] = useState<PromptProgress[]>([]);
  const [finishedResult, setFinishedResult] = useState<FinishedResult | null>(null);
  const [finishedCollapsed, setFinishedCollapsed] = useState(false);
  const [runSessionReady, setRunSessionReady] = useState(false);
  /** 左列配置卡 4 组手风琴展开状态（默认全部收起；按使用者记录各自的开关习惯） */
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    dataset: false,
    prompt: false,
    model: false,
    input: false,
    params: false,
  });
  function toggleSection(key: SectionKey) {
    setOpenSections((current) => ({ ...current, [key]: !current[key] }));
  }
  /** 引导跳转后短暂高亮落点：抽箱描边 + 页面元素脉冲，让用户一眼看到该点哪里（Dataset 下拉最容易找不到） */
  const [guideHighlight, setGuideHighlight] = useState<GuideTarget | null>(null);
  // 每次跳转自增，作为脉冲动画的 React key：重复点同一个步骤也能重新触发动画
  const [guideHighlightToken, setGuideHighlightToken] = useState(0);
  const guideHighlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (guideHighlightTimerRef.current) clearTimeout(guideHighlightTimerRef.current); }, []);
  /**
   * 本次矩阵运行的 runId 快照。
   * runIds 要等 /api/runs/matrix 返回才有，用户可能在返回前就点「停止运行」；
   * 同时用 ref 保存一份，POST 返回后立刻回填，停止按钮就不会因为「还没拿到 runIds」而静默失效。
   */
  const runIdsRef = useRef<string[]>([]);
  /** 用户是否已点过停止（POST 返回前点的，返回后立即补发 cancel） */
  const stopRequestedRef = useRef(false);
  /** 使用流程引导条是否收起（记住状态） */
  const [guideCollapsed, setGuideCollapsed] = useState(false);

  /** 当前登录使用者（偏好按使用者分键记录，互不串扰） */
  const { member: currentUser, loading: userLoading } = useCurrentUser();
  const prefsUserId = currentUser?.userId ?? null;
  /** 最新 userId 快照，供异步回调（如 loadBase）读取，避免闭包过期 */
  const prefsUserIdRef = useRef<string | null>(null);
  prefsUserIdRef.current = prefsUserId;
  /** 偏好只恢复一次（等身份就绪后），避免身份二次解析时重复覆盖用户已改的配置 */
  const prefsRestoredRef = useRef(false);

  async function loadBase(force = false) {
    setMessage('');
    try {
      const [promptRes, datasetRes] = await Promise.all([
        cachedGet<{ prompts?: PromptUnitRes[]; error?: string }>('/api/prompts', { force }),
        cachedGet<{ datasets?: Dataset[]; error?: string }>('/api/datasets', { force }),
      ]);
      const promptData = promptRes.data;
      const datasetData = datasetRes.data;
      if (!promptRes.ok) throw new Error(promptData?.error || '加载 Prompt 失败');
      if (!datasetRes.ok) throw new Error(datasetData?.error || '加载 Dataset 失败');
      // Prompt 单元展开成「版本条目」（选择粒度 = 版本；无版本的单元不可评测，跳过）
      const unitList: PromptUnitRes[] = promptData?.prompts || [];
      const promptList: Prompt[] = unitList.flatMap((unit) =>
        (unit.versions || []).map((version) => ({
          id: version.id,
          groupId: unit.id,
          groupName: unit.name,
          name: version.versionName,
          draftSystemPrompt: version.systemPrompt || '',
        }))
      );
      const datasetList: Dataset[] = datasetData?.datasets || [];
      setPrompts(promptList);
      setDatasets(datasetList);

      const savedPrefs = readWorkbenchPrefs(prefsUserIdRef.current);
      const promptId = promptList.some((item) => item.id === (savedPrefs.promptId || '')) ? String(savedPrefs.promptId || '') : selectedPromptId;
      const datasetId = datasetList.some((item) => item.id === (savedPrefs.datasetId || '')) ? String(savedPrefs.datasetId || '') : selectedDatasetId;
      const nextPromptId = promptList.some((item) => item.id === promptId)
        ? promptId
        : promptList[0]?.id || '';
      setSelectedPromptId(nextPromptId);
      setSelectedPromptIds((current) => {
        const savedIds = Array.isArray(savedPrefs.selectedPromptIds) ? savedPrefs.selectedPromptIds : current;
        const valid = savedIds.filter((id) => promptList.some((item) => item.id === id));
        return valid.length > 0 ? valid : nextPromptId ? [nextPromptId] : [];
      });
      setSelectedDatasetId(datasetId);

      // 第一步生成 Prompt：可选（空 = zero-shot），仅在仍有效时恢复
      setGeneratorPromptId((current) => {
        const savedId = String(savedPrefs.generatorPromptId || current || '');
        return savedId && promptList.some((item) => item.id === savedId) ? savedId : '';
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '加载失败');
    }
  }

  function downloadCaseIds() {
    downloadCaseIdsCsv(cases.map((item) => item.sampleId), selectedDataset?.name || 'cases');
  }

  async function loadCases(datasetId = selectedDatasetId) {
    if (!datasetId) {
      setCases([]);
      return;
    }
    const params = new URLSearchParams();
    if (problemTypeFilter) params.set('problemType', problemTypeFilter);
    if (severityFilter) params.set('severity', severityFilter);
    if (search) params.set('search', search);
    params.set('includeDetail', '1');
    const response = await fetch(`/api/datasets/${datasetId}/cases?${params}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '加载 Case 失败');
    setCases(data.cases || []);
    // 问题类型去重全集 + 数量（后端基于该数据集全部 case 统计，不受当前筛选影响）→ 供筛选下拉使用
    setProblemTypeCounts((data.problemTypeCounts || {}) as Record<string, number>);
    setSelectedCaseIds([]);
  }

  useEffect(() => {
    // 等登录身份解析完成后再恢复偏好，确保按使用者分键读取
    if (userLoading) return;
    if (prefsRestoredRef.current) return;
    prefsRestoredRef.current = true;
    // 旧版 prefs / 模型配置缓存已废弃，进入工作台时清理掉
    try {
      window.localStorage.removeItem('prompteval.workbench.prefs.v1');
      window.localStorage.removeItem('prompteval.workbench.prefs.v2');
      window.localStorage.removeItem('prompteval.models.v1');
    } catch {
      // ignore storage errors
    }
    const prefs = readWorkbenchPrefs(prefsUserId);
    if (prefs.promptId) setSelectedPromptId(prefs.promptId);
    if (prefs.datasetId) setSelectedDatasetId(prefs.datasetId);
    // 评测模型多选：优先新键 judgeModels；旧版单键 judgeModel / 更旧多选 selectedModels 迁移成数组
    const savedJudgeModels = Array.isArray(prefs.judgeModels)
      ? prefs.judgeModels.filter((item): item is string => typeof item === 'string' && Boolean(item))
      : prefs.judgeModel
        ? [prefs.judgeModel]
        : Array.isArray(prefs.selectedModels)
          ? prefs.selectedModels.filter((item): item is string => typeof item === 'string' && Boolean(item))
          : [];
    if (savedJudgeModels.length > 0) setJudgeModels(Array.from(new Set(savedJudgeModels)));
    if (prefs.generatorModel) setGeneratorModel(prefs.generatorModel);
    if (prefs.generatorPromptId) setGeneratorPromptId(prefs.generatorPromptId);
    if (prefs.generatorFieldVisibility) setGeneratorFieldVisibility(normalizeGeneratorFieldVisibility(prefs.generatorFieldVisibility));
    // 必选材料（生成模型输入/输出）归真 + 旧默认（标注参考全关）识别升级为新默认；
    // 用户主动定制过的偏好原样保留
    if (prefs.judgeFieldVisibility) setJudgeFieldVisibility(enforceJudgeRequiredFields(upgradeLegacyJudgeVisibility(normalizeJudgeFieldVisibility(prefs.judgeFieldVisibility))));
    if (prefs.judgeInputMaxChars !== undefined) setJudgeInputMaxChars(normalizeJudgeInputMaxChars(prefs.judgeInputMaxChars));
    if (prefs.useGenerator !== undefined) setUseGenerator(normalizeUseGenerator(prefs.useGenerator));
    if (Array.isArray(prefs.selectedPromptIds)) setSelectedPromptIds(prefs.selectedPromptIds);
    if (prefs.search !== undefined) setSearch(prefs.search);
    if (prefs.problemTypeFilter !== undefined) setProblemTypeFilter(prefs.problemTypeFilter);
    if (prefs.severityFilter !== undefined) setSeverityFilter(prefs.severityFilter);
    // 并发 1–10 / 重试 1–5（历史偏好里可能有 0 等越界值，恢复时收敛到区间内）
    if (prefs.concurrency) setConcurrency(Math.min(10, Math.max(1, prefs.concurrency)));
    if (prefs.retryCount !== undefined) setRetryCount(Math.min(5, Math.max(1, prefs.retryCount)));
    if (prefs.reasoningEffort) setReasoningEffort(prefs.reasoningEffort);
    // 手风琴开关状态：默认全部收起，按使用者记录各自的展开习惯
    setOpenSections(normalizeOpenSections(prefs.openSections));

    // 恢复上一次未结束的运行进度（切换页面返回后继续轮询）
    const runState = readWorkbenchRun();
    if (runState) {
      if (runState.selectedDatasetId) setSelectedDatasetId(runState.selectedDatasetId);
      if (runState.currentBatchId) setCurrentBatchId(runState.currentBatchId);
      if (runState.runProgress) setRunProgress(runState.runProgress);
      if (Array.isArray(runState.promptProgress)) setPromptProgress(runState.promptProgress);
      if (runState.finishedResult) setFinishedResult(runState.finishedResult);
      setFinishedCollapsed(Boolean(runState.finishedCollapsed));
      if (runState.running && runState.runningMeta?.runIds?.length) {
        setRunningMeta(runState.runningMeta);
        setRunning(true);
        setMessage('检测到进行中的运行，正在恢复实时进度...');
      }
    }

    setRunSessionReady(true);
    setPrefsReady(true);
  }, [userLoading, prefsUserId]);

  useEffect(() => {
    loadBase();
  }, []);

  // 模型列表来自模型平台 /models（服务端带 key 查询）
  async function loadModels(force = false) {
    setModelsLoading(true);
    setModelsError('');
    try {
      const response = await fetch(`/api/models${force ? '?refresh=1' : ''}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '加载模型列表失败');
      const list: AvailableModel[] = Array.isArray(data.models) ? data.models : [];
      setAvailableModels(list);
      const evalList = list.filter((item) => (item.category || 'both') === 'both' || item.category === 'eval');
      const generatorList = list.filter((item) => (item.category || 'both') === 'both' || item.category === 'generator');
      // 评测模型多选：保留仍可用的勾选；一个都不剩时默认 DeepSeek-V4.1-Flash，其次第一个可评测模型
      setJudgeModels((current) => {
        const valid = current.filter((id) => evalList.some((item) => item.id === id));
        if (valid.length > 0) return valid;
        if (evalList.some((item) => item.id === DEFAULT_JUDGE_MODEL)) return [DEFAULT_JUDGE_MODEL];
        return evalList[0] ? [evalList[0].id] : [];
      });
      // 第一步生成模型：保留仍可用（且归类为生成）的选择，否则默认第一个可生成模型
      setGeneratorModel((current) =>
        current && generatorList.some((item) => item.id === current) ? current : (generatorList[0]?.id || '')
      );
    } catch (error) {
      setModelsError(error instanceof Error ? error.message : '加载模型列表失败');
    } finally {
      setModelsLoading(false);
    }
  }

  useEffect(() => {
    loadModels();
  }, []);

  // 模型列表到位后再校对勾选：偏好恢复与模型加载并发，可能恢复出已下线的模型
  useEffect(() => {
    if (availableModels.length === 0) return;
    const usable = availableModels.filter((item) => (item.category || 'both') === 'both' || item.category === 'eval');
    setJudgeModels((current) => {
      const valid = current.filter((id) => usable.some((item) => item.id === id));
      return valid.length === current.length ? current : valid;
    });
  }, [availableModels]);

  // 问题类型字典（筛选下拉用）
  useEffect(() => {
    fetch('/api/problem-types')
      .then((r) => r.json())
      .then((d) => setProblemTypesDict(Array.isArray(d.problemTypes) ? d.problemTypes : []))
      .catch(() => {});
  }, []);

  // 问题类型筛选下拉：以当前数据集 case 实际出现的问题类型去重全集为准（带数量），
  // 字典可能滞后于标注数据（case 里存在字典外的自由文本类型，如「模型幻觉」），
  // 只按字典渲染会漏掉这部分 case 导致筛不出来。
  // 排序：字典内的按 sortOrder，字典外的追加在后面（label 加「(未入字典)」提示）。
  const problemTypeFilterOptions = useMemo(() => {
    const dictOrder = new Map(problemTypesDict.map((pt) => [pt.display, pt.sortOrder]));
    const entries = Object.entries(problemTypeCounts);
    const inDict = entries
      .filter(([t]) => dictOrder.has(t))
      .sort((a, b) => (dictOrder.get(a[0]) ?? 0) - (dictOrder.get(b[0]) ?? 0));
    const extra = entries
      .filter(([t]) => !dictOrder.has(t))
      .sort((a, b) => a[0].localeCompare(b[0], 'zh'));
    const toOption = ([t, n]: [string, number]) => ({ value: t, label: `${t}（${n}）` });
    return [
      { value: '', label: '全部问题类型' },
      ...inDict.map(toOption),
      ...extra.map(([t, n]) => ({ value: t, label: `${t}（${n}·未入字典）` })),
    ];
  }, [problemTypesDict, problemTypeCounts]);

  useEffect(() => {
    if (!prefsReady) return;
    saveWorkbenchPrefs({
      promptId: selectedPromptId,
      datasetId: selectedDatasetId,
      selectedPromptIds,
      judgeModels,
      generatorModel,
      generatorPromptId,
      generatorFieldVisibility,
      judgeFieldVisibility,
      judgeInputMaxChars,
      useGenerator,
      search,
      problemTypeFilter,
      severityFilter,
      concurrency,
      retryCount,
      reasoningEffort,
      openSections,
    }, prefsUserId);
  }, [prefsReady, prefsUserId, selectedPromptId, selectedDatasetId, selectedPromptIds, judgeModels, generatorModel, generatorPromptId, generatorFieldVisibility, judgeFieldVisibility, judgeInputMaxChars, useGenerator, search, problemTypeFilter, severityFilter, concurrency, retryCount, reasoningEffort, openSections]);

  // 持久化运行会话，切换模块返回后可恢复进度与结果
  useEffect(() => {
    if (!runSessionReady) return;
    saveWorkbenchRun({
      running,
      runningMeta,
      currentBatchId,
      selectedDatasetId,
      runProgress,
      promptProgress,
      finishedResult,
      finishedCollapsed,
    });
  }, [runSessionReady, running, runningMeta, currentBatchId, selectedDatasetId, runProgress, promptProgress, finishedResult, finishedCollapsed]);

  useEffect(() => {
    if (!runningMeta) {
      setElapsedSeconds(0);
      return;
    }
    const updateElapsed = () => setElapsedSeconds(Math.max(0, Math.floor((Date.now() - runningMeta.startedAt) / 1000)));
    updateElapsed();
    const timer = window.setInterval(updateElapsed, 1000);
    return () => window.clearInterval(timer);
  }, [runningMeta]);

  useEffect(() => {
    if (!running || !runningMeta?.runIds?.length) return;

    let cancelled = false;
    let consecutiveErrors = 0;
    const MAX_CONSECUTIVE_ERRORS = 8;
    // 运行不设时间上限：只要还在跑就持续轮询，用户可随时点「停止运行」。
    // 停止后仍要轮询到在途调用结算完（统计才准确）；但如果长时间没有任何变化
    // （例如 worker 所在进程已重启、状态不会再更新），兜底收尾，避免界面永远卡在「正在停止」。
    let lastProgressSignature = '';
    let lastProgressAt = Date.now();
    const STOP_STALL_MS = 90_000;

    const stopPolling = () => {
      setRunning(false);
      setStopping(false);
      setRunningMeta(null);
      setPromptProgress([]);
    };

    async function pollProgress() {
      try {
        const settled = await Promise.allSettled(
          (runningMeta?.runIds || []).map(async (runId) => {
            const response = await fetch(`/api/runs/${runId}/progress`);
            if (!response.ok) throw new Error('加载运行进度失败');
            return response.json();
          })
        );
        if (cancelled) return;

        const details = settled
          .filter((entry) => entry.status === 'fulfilled')
          .map((entry) => (entry as PromiseFulfilledResult<ProgressDetail>).value);
        const failedFetches = settled.length - details.length;

        if (details.length === 0) {
          consecutiveErrors += 1;
          if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
            stopPolling();
            setMessage('运行进度长时间无法获取，已停止刷新。请到运行结果页确认最终状态。');
          } else {
            setMessage('加载运行进度失败，正在重试…');
          }
          return;
        }
        consecutiveErrors = 0;
        if (failedFetches > 0) {
          setMessage(`部分运行进度暂时获取失败（${failedFetches} 项），正在重试…`);
        }

        const runs = details.map((detail) => detail.run as Run).filter(Boolean);
        const progressItems = details.map((detail) => detail.progress || {});

        const runMetaList = runningMeta?.runs || [];
        const multiplePrompts = new Set(runMetaList.map((item) => item.promptName || item.promptId)).size > 1
          || new Set(runMetaList.map((item) => item.model)).size > 1;
        const perPrompt: PromptProgress[] = details.map((detail, index) => {
          const run = detail.run as (Run & { promptId?: string; model?: string }) | undefined;
          const item = detail.progress || {};
          const meta = runMetaList.find((entry) => entry.id === run?.id) || runMetaList[index];
          const matched = Number(item.matched || 0);
          const mismatched = Number(item.mismatched || 0);
          const undecided = Number(item.undecided || 0);
          const parseFailed = Number(item.parseFailed || 0);
          const failed = Number(item.failed || 0);
          // 五态口径：/ 无法评测 与 ! 运行失败分开（老版本接口没有这两个字段时退回 parseFailed + failed 都算 !）
          const unscorable = Number(item.unscorable || 0);
          const runFailed = Number(item.runFailed ?? (parseFailed + failed));
          return {
            key: run?.id || meta?.id || String(index),
            promptName: meta?.promptName || '未命名 Prompt',
            model: meta?.model || run?.model,
            matched,
            mismatched,
            undecided,
            unscorable,
            runFailed,
            parseFailed,
            failed,
            completed: Number(item.completed || 0) + parseFailed + failed,
            total: Number(item.total || 0),
          };
        });
        setPromptProgress(multiplePrompts ? perPrompt : []);

        const aggregateProgress: RunProgressState = progressItems.reduce<RunProgressState>(
          (acc, item) => ({
            total: acc.total + Number(item.total || 0),
            running: acc.running + Number(item.running || 0),
            pending: acc.pending + Number(item.pending || 0),
            // skipped = 点了「停止运行」后未执行的 case：也算「已结算」，
            // 否则停止后进度条会因为 pending 归零但 completed 不涨而永远到不了 100%
            completed: acc.completed + Number(item.completed || 0) + Number(item.parseFailed || 0) + Number(item.failed || 0) + Number(item.skipped || 0),
            matched: acc.matched + Number(item.matched || 0),
            mismatched: acc.mismatched + Number(item.mismatched || 0),
            undecided: acc.undecided + Number(item.undecided || 0),
            unscorable: acc.unscorable + Number(item.unscorable || 0),
            runFailed: acc.runFailed + Number(item.runFailed ?? (Number(item.parseFailed || 0) + Number(item.failed || 0))),
            parseFailed: acc.parseFailed + Number(item.parseFailed || 0),
            failed: acc.failed + Number(item.failed || 0),
          }),
          { total: 0, running: 0, pending: 0, completed: 0, matched: 0, mismatched: 0, undecided: 0, unscorable: 0, runFailed: 0, parseFailed: 0, failed: 0 }
        );
        const completedCases = aggregateProgress.completed;
        const runningCases = aggregateProgress.running;
        const pendingCases = aggregateProgress.pending;
        const matchedCases = aggregateProgress.matched;
        const undecidedCases = aggregateProgress.undecided;
        // 失败 = 0 不通过 + 运行失败（调用失败 / 评审无输出 / 解析失败）；-1 无法判断、/ 无法评测单列，不计入失败
        const failedCases = aggregateProgress.mismatched + aggregateProgress.runFailed;
        const parseFailedCases = aggregateProgress.parseFailed;
        // 「已收尾」的 run：
        // - completed / failed 即结束；
        // - cancelled 只是「停止请求已落库」，在途调用还在结算，必须等 running/pending 归零才算收尾，
        //   否则会立刻弹出「已停止」面板，看起来像停止后统计是残缺的。
        const settledRuns = details.filter((detail) => {
          const status = String((detail.run as Run | undefined)?.status || '');
          if (status === 'completed' || status === 'failed') return true;
          if (status === 'cancelled') {
            const progress = detail.progress || {};
            return Number(progress.running || 0) === 0 && Number(progress.pending || 0) === 0;
          }
          return false;
        }).length;
        const completedRuns = settledRuns;
        const firstRun = runs[0];

        // 停止后进度长时间不变化 → 兜底收尾（否则界面可能永远停在「正在停止」）
        const signature = `${aggregateProgress.running}|${aggregateProgress.pending}|${aggregateProgress.completed}|${aggregateProgress.matched}|${aggregateProgress.mismatched}`;
        if (signature !== lastProgressSignature) {
          lastProgressSignature = signature;
          lastProgressAt = Date.now();
        }
        const allStopRequested = runs.length > 0 && runs.every((run) => run.status === 'cancelled');
        if (allStopRequested && Date.now() - lastProgressAt > STOP_STALL_MS) {
          const stalled = runs.some((run) => run.status === 'cancelled');
          setFinishedResult({
            finishedAt: Date.now(),
            datasetId: selectedDatasetId,
            datasetName: datasets.find((item) => item.id === selectedDatasetId)?.name,
            totalRuns: runs.length,
            total: aggregateProgress.total,
            matched: aggregateProgress.matched,
            mismatched: aggregateProgress.mismatched,
            undecided: aggregateProgress.undecided,
            unscorable: aggregateProgress.unscorable,
            runFailed: aggregateProgress.runFailed,
            parseFailed: aggregateProgress.parseFailed,
            failed: aggregateProgress.failed,
            firstRunId: firstRun?.id || runningMeta?.runIds?.[0],
            promptProgress: perPrompt,
            cancelled: stalled,
          });
          setFinishedCollapsed(false);
          setRunning(false);
          setStopping(false);
          setRunningMeta(null);
          setPromptProgress([]);
          setMessage('已停止运行：在途调用长时间无进展，已按当前进度收尾，可到运行结果页查看已完成部分');
          return;
        }

        setRunProgress(aggregateProgress);
        setRunningMeta((current) => current ? {
          ...current,
          total: Math.max(current.total, aggregateProgress.total),
          completedCases,
          runningCases,
          pendingCases,
          matchedCases,
          failedCases,
          undecidedCases,
          parseFailedCases,
          completedRuns,
        } : current);
        if (firstRun) setCurrentRun(firstRun);
        setRunItems([]);

        if (completedRuns >= runs.length && runs.length > 0) {
          const metaSnapshot = runningMeta;
          const wasCancelled = runs.some((run) => run.status === 'cancelled');
          setFinishedResult({
            finishedAt: Date.now(),
            datasetId: selectedDatasetId,
            datasetName: datasets.find((item) => item.id === selectedDatasetId)?.name,
            totalRuns: runs.length,
            total: aggregateProgress.total,
            matched: aggregateProgress.matched,
            mismatched: aggregateProgress.mismatched,
            undecided: aggregateProgress.undecided,
            unscorable: aggregateProgress.unscorable,
            runFailed: aggregateProgress.runFailed,
            parseFailed: aggregateProgress.parseFailed,
            failed: aggregateProgress.failed,
            firstRunId: firstRun?.id || metaSnapshot?.runIds?.[0],
            promptProgress: perPrompt,
            cancelled: wasCancelled,
          });
          setFinishedCollapsed(false);
          setRunning(false);
          setStopping(false);
          setRunningMeta(null);
          setPromptProgress([]);
          setMessage(
            wasCancelled
              ? `已停止运行：共 ${runs.length} 次 Run，未跑完的 case 已跳过，可到运行结果页查看已完成部分`
              : `矩阵运行完成：共生成 ${runs.length} 次 Run，可到运行结果页查看全部组合`
          );
          return;
        }

      } catch (error) {
        if (cancelled) return;
        consecutiveErrors += 1;
        if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
          stopPolling();
          setMessage('运行进度长时间无法获取，已停止刷新。请到运行结果页确认最终状态。');
        } else {
          setMessage(error instanceof Error ? error.message : '加载运行进度失败');
        }
      }
    }

    pollProgress();
    const timer = window.setInterval(pollProgress, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [running, runningMeta?.runIds?.join(',')]);

  useEffect(() => {
    loadCases().catch((error) => setMessage(error.message));
  }, [selectedDatasetId, problemTypeFilter, severityFilter]);

  const selectedPrompt = prompts.find((item) => item.id === selectedPromptId);
  const selectedDataset = datasets.find((item) => item.id === selectedDatasetId);
  const selectedPromptList = useMemo(
    () => selectedPromptIds
      .map((id) => prompts.find((item) => item.id === id))
      .filter((item): item is Prompt => Boolean(item)),
    [selectedPromptIds, prompts]
  );
  const selectedModelLabels = useMemo(
    () => judgeModels.map((id) => {
      const meta = availableModels.find((item) => item.id === id);
      return { key: id, name: meta?.name || id, vendor: meta?.ownedBy || '' };
    }),
    [judgeModels, availableModels]
  );
  // 两步评测分类筛选：生成下拉只列 generator/both，评测下拉只列 eval/both
  const generatorModelOptions = useMemo(
    () => availableModels.filter((item) => (item.category || 'both') === 'both' || item.category === 'generator'),
    [availableModels]
  );
  const evalModelOptions = useMemo(
    () => availableModels.filter((item) => (item.category || 'both') === 'both' || item.category === 'eval'),
    [availableModels]
  );
  // 按 Prompt 单元分组（左 = Prompt 大类，右 = 版本 tag）
  const promptsByGroup = useMemo(() => {
    const map = new Map<string, { id: string; name: string; description: string | null; prompts: Prompt[] }>();
    for (const prompt of prompts) {
      const key = prompt.groupId || '';
      const entry = map.get(key) || { id: key, name: prompt.groupName || '未命名 Prompt', description: null, prompts: [] };
      entry.prompts.push(prompt);
      map.set(key, entry);
    }
    return Array.from(map.values());
  }, [prompts]);
  const allPromptsChecked = prompts.length > 0 && prompts.every((item) => selectedPromptIds.includes(item.id));
  const stats = useMemo(
    () => ({
      total: selectedDataset?.totalCases || cases.length,
      ready: selectedDataset?.readyCases || cases.filter((item) => item.testable).length,
    }),
    [selectedDataset, cases]
  );

  function selectPrompt(promptId: string) {
    setSelectedPromptId(promptId);
    setSelectedPromptIds((current) => current.includes(promptId) ? current : [...current, promptId]);
  }

  function togglePrompt(promptId: string) {
    setSelectedPromptIds((current) => {
      if (current.includes(promptId)) {
        const next = current.filter((id) => id !== promptId);
        if (selectedPromptId === promptId) {
          const fallback = next[0] || prompts.find((item) => item.id !== promptId)?.id || '';
          setSelectedPromptId(fallback);
        }
        return next;
      }
      return [...current, promptId];
    });
  }

  /** 全维度勾选/清空（分组 = 维度） */
  function toggleAllPrompts() {
    const allIds = prompts.map((item) => item.id);
    setSelectedPromptIds(allPromptsChecked ? [] : allIds);
    if (allPromptsChecked) {
      setSelectedPromptId('');
    } else if (allIds.length > 0 && !allIds.includes(selectedPromptId)) {
      setSelectedPromptId(allIds[0]);
    }
  }

  async function run(scope: 'single' | 'selected' | 'filtered' | 'all', caseId?: string) {
    if (!selectedDatasetId) {
      setMessage('请先选择 Dataset');
      return;
    }
    const matrixPrompts = selectedPromptIds.length > 0
      ? selectedPromptIds.filter((id) => prompts.some((item) => item.id === id))
      : selectedPromptId ? [selectedPromptId] : [];
    if (matrixPrompts.length === 0) {
      setMessage('请先选择至少一个评测 Prompt');
      return;
    }
    // 生成 Prompt 选中的版本条目（提交时拆成 单元 id + 版本 id）
    const generatorEntry = generatorPromptId ? prompts.find((item) => item.id === generatorPromptId) || null : null;
    const ids = caseId ? [caseId] : selectedCaseIds;
    if ((scope === 'single' || scope === 'selected') && ids.length === 0) {
      setMessage('请先选择可测试 case');
      return;
    }
    // 只保留仍可用（且归类为可评测）的勾选模型，多个模型各跑一组 Run
    const matrixModels = judgeModels.filter((id) => evalModelOptions.some((item) => item.id === id));
    if (matrixModels.length === 0) {
      setMessage('请先在模型配置中选择第二步评测模型');
      return;
    }
    if (useGenerator && !generatorModel) {
      setMessage('请先在模型配置中选择第一步生成模型（或关闭「是否经过生成模型」直接评 case 错误输出）');
      return;
    }
    if (matrixPrompts.length * matrixModels.length > MAX_MATRIX_RUNS) {
      setMessage(`Prompt × 模型 = ${matrixPrompts.length} × ${matrixModels.length} = ${matrixPrompts.length * matrixModels.length} 组，超过单次上限 ${MAX_MATRIX_RUNS} 组，请减少 Prompt 或评测模型数量`);
      return;
    }
    const estimatedTotal = scope === 'single'
      ? ids.length
      : scope === 'selected'
        ? ids.length
        : scope === 'filtered'
          ? cases.filter((item) => item.testable).length
          : stats.ready;
    const totalRuns = matrixPrompts.length * matrixModels.length;
    runIdsRef.current = [];
    stopRequestedRef.current = false;
    setRunning(true);
    setStopping(false);
    setFinishedResult(null);
    setRunProgress({ total: estimatedTotal * totalRuns, running: 0, pending: estimatedTotal * totalRuns, completed: 0, matched: 0, mismatched: 0, undecided: 0, unscorable: 0, runFailed: 0, parseFailed: 0, failed: 0 });
    setPromptProgress([]);
    setRunningMeta({ scope, total: estimatedTotal * totalRuns, totalRuns, startedAt: Date.now(), model: matrixModels.join(', ') });
    setMessage(
      matrixModels.length > 1
        ? `运行中：${matrixPrompts.length} 个 Prompt × ${matrixModels.length} 个评测模型（${matrixModels.join(' / ')}），共 ${totalRuns} 组；每组预计 ${estimatedTotal} 个 case`
        : `运行中：${matrixPrompts.length} 个 Prompt × 评测模型 ${matrixModels[0]}，共 ${totalRuns} 组；每组预计 ${estimatedTotal} 个 case`
    );
    setCurrentRun(null);
    setCurrentBatchId(null);
    setRunItems([]);
    try {
      const response = await fetch('/api/runs/matrix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          datasetId: selectedDatasetId,
          // 选择粒度 = 版本：提交 单元 id + 版本 id 钉版
          prompts: matrixPrompts.flatMap((versionId) => {
            const entry = prompts.find((item) => item.id === versionId);
            return entry?.groupId ? [{ promptId: entry.groupId, promptVersionId: entry.id }] : [];
          }),
          models: matrixModels.map((id) => ({ model: id })),
          generatorModel,
          // 第一步生成 Prompt 可选：不选 = zero-shot（不带 system prompt）；选了按 单元 + 版本 钉版
          generatorPromptId: generatorEntry?.groupId || null,
          generatorPromptVersionId: generatorEntry?.id || null,
          // 生成模型可见字段开关（默认只给 messages + user_prompt，防泄漏）
          generatorFieldVisibility: generationFields,
          // 评测模型（第二步）输入可见字段开关 + 长度限制（模型输出恒可见）
          judgeFieldVisibility,
          judgeInputMaxChars,
          // 是否经过生成模型（false = 跳过第一步生成，直接评 case 错误轮次输出）
          useGenerator,
          runScope: scope,
          caseIds: ids,
          filters: { problemType: problemTypeFilter, severity: severityFilter, search },
          concurrency,
          retryCount,
          reasoningEffort: reasoningEffort === 'default' ? null : reasoningEffort,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '运行失败');
      const runMetas: RunMeta[] = (data.runs || [])
        .filter((run: Run & { promptName?: string; promptId?: string }) => run.id)
        .map((run: Run & { promptName?: string; promptId?: string; model?: string }) => ({
          id: run.id,
          promptId: run.promptId,
          promptName: run.promptName,
          model: run.model,
        }));
      const runIds = runMetas.map((item) => item.id);
      runIdsRef.current = runIds;
      setCurrentBatchId(data.matrixBatchId || data.runs?.[0]?.matrixBatchId || data.runs?.[0]?.batchKey || null);
      setRunningMeta((current) => current ? { ...current, runIds, runs: runMetas } : current);
      // 用户在 POST 返回前就点了停止：runIds 一拿到立即补发 cancel，避免漏停
      if (stopRequestedRef.current) {
        await Promise.allSettled(runIds.map((runId) => fetch(`/api/runs/${runId}/cancel`, { method: 'POST' })));
      }
      setMessage(`已启动矩阵运行：${runIds.length} 组 Run，正在实时同步进度...`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '运行失败');
      setRunningMeta(null);
      setRunning(false);
      setStopping(false);
    }
  }

  /** 停止运行：通知服务端不再发起新 case 调用，随后进度轮询直到全部 cancelled 后收尾 */
  async function stopRun() {
    if (stopping) return;
    const runIds = runningMeta?.runIds?.length ? runningMeta.runIds : runIdsRef.current;
    // 还没拿到 runIds（矩阵 POST 仍在返回中）：先记下意图，返回后立即补发 cancel
    if (!runIds.length) {
      stopRequestedRef.current = true;
      setStopping(true);
      setMessage('已记录停止请求，正在等待运行创建完成后立即停止…');
      return;
    }
    setStopping(true);
    setMessage('正在停止：不再发起新的 case，等待在途调用结算…');
    try {
      const results = await Promise.allSettled(
        runIds.map((runId) => fetch(`/api/runs/${runId}/cancel`, { method: 'POST' }))
      );
      const failed = results.filter((item) => item.status === 'rejected').length;
      if (failed > 0) {
        setMessage(`停止请求部分失败（${failed}/${runIds.length}），正在重试，请稍候…`);
      }
    } catch {
      // 忽略：即便请求失败，进度轮询也会在服务端结算后结束
    }
  }

  function toggleCase(id: string) {
    setSelectedCaseIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  const testableCaseIds = cases.filter((item) => item.testable).map((item) => item.id);
  const allTestableSelected = testableCaseIds.length > 0 && testableCaseIds.every((id) => selectedCaseIds.includes(id));

  const caseTotalPages = Math.max(1, Math.ceil(cases.length / casePageSize));
  const caseCurrentPage = Math.min(casePage, caseTotalPages);
  const pagedCases = useMemo(
    () => cases.slice((caseCurrentPage - 1) * casePageSize, caseCurrentPage * casePageSize),
    [cases, caseCurrentPage, casePageSize]
  );

  // 数据集切换、筛选、每页条数变化时回到第 1 页
  useEffect(() => { setCasePage(1); }, [selectedDatasetId, problemTypeFilter, severityFilter, search, casePageSize, cases.length]);

  function toggleSelectAll() {
    setSelectedCaseIds(allTestableSelected ? [] : testableCaseIds);
  }

  /** 评测模型多选：勾选 / 取消（每个模型各跑一组 Run） */
  function toggleJudgeModel(id: string) {
    setJudgeModels((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  /** 评测模型全选 / 清空（清空时回落到默认模型，避免出现零选择无法运行） */
  function toggleAllJudgeModels() {
    setJudgeModels((current) => {
      const allSelected = evalModelOptions.length > 0 && current.length === evalModelOptions.length;
      if (!allSelected) return evalModelOptions.map((item) => item.id);
      const fallback = evalModelOptions.find((item) => item.id === DEFAULT_JUDGE_MODEL) || evalModelOptions[0];
      return fallback ? [fallback.id] : [];
    });
  }

  // ---- 使用流程引导：完成度由当前配置状态推导；勾选 Case 是可选项（不选就直接跑全部） ----
  const guideSteps: GuideStep[] = [
    {
      key: 'dataset',
      label: '选择 Dataset',
      detail: selectedDataset ? `${selectedDataset.name} · 可测 ${stats.ready}` : '先选数据集',
      done: Boolean(selectedDatasetId),
      target: 'dataset',
    },
    {
      key: 'prompt',
      label: '选择评测 Prompt',
      detail: selectedPromptIds.length ? `${selectedPromptIds.length} 个维度` : '至少 1 个',
      done: selectedPromptIds.length > 0,
      target: 'prompt',
    },
    {
      key: 'model',
      label: '确认模型与流程',
      detail: useGenerator
        ? `${generatorModel ? '生成已选' : '生成未选'} · 评测${judgeModels.length ? `${judgeModels.length} 个` : '未选'}`
        : `直接评测 · 评测${judgeModels.length ? `${judgeModels.length} 个` : '未选'}`,
      done: judgeModels.length > 0 && (!useGenerator || Boolean(generatorModel)),
      target: 'model',
    },
    {
      key: 'cases',
      label: '勾选 Case',
      detail: selectedCaseIds.length ? `已选 ${selectedCaseIds.length} 个` : '可选：不勾选就直接跑全部',
      done: selectedCaseIds.length > 0,
      target: 'cases',
      optional: true,
    },
    {
      key: 'run',
      label: '开始运行',
      detail: running
        ? '运行中…'
        : selectedCaseIds.length
          ? '运行选中 / 全部'
          : '运行全部（也可先勾选 Case）',
      // 不把"跑完一次"算作完成：查看结果后状态回归，随时可以再跑一轮
      done: false,
      target: 'run',
    },
  ];
  // 引导就绪只看前 3 项必选配置（Dataset / Prompt / 模型）；「开始运行」是动作不是配置，
  // 不标记 done（跑完回归初始态可再跑），也不阻塞 ready / 下一步推导
  const configGuideSteps = guideSteps.filter((step) => step.key !== 'run');
  const requiredGuideSteps = configGuideSteps.filter((step) => !step.optional);
  const optionalGuideSteps = configGuideSteps.filter((step) => step.optional);
  const guideNextKey = requiredGuideSteps.find((step) => !step.done)?.key ?? 'run';
  const guideDoneCount = requiredGuideSteps.filter((step) => step.done).length;
  const optionalDoneCount = optionalGuideSteps.filter((step) => step.done).length;

  /**
   * 跳到运行结果页：跳转即清掉本次完成的运行状态（finishedResult），
   * 让「开始运行」步骤回归初始态、绿色结果横幅消失；结果本身已在运行结果页持久化，不受影响。
   */
  function gotoFinishedResult() {
    const href = finishedResult?.datasetId ? `/runs?datasetId=${finishedResult.datasetId}` : '/runs';
    setFinishedResult(null);
    setFinishedCollapsed(false);
    setMessage('');
    // 整页跳转不会等 React effect 跑完，这里同步清掉运行会话，避免浏览器返回时横幅又被恢复出来
    try {
      if (typeof window !== 'undefined') window.localStorage.removeItem(WORKBENCH_RUN_KEY);
    } catch {
      // ignore storage errors
    }
    window.location.href = href;
  }

  function gotoGuideStep(step: GuideStep) {
    const target = step.target;
    // Dataset 已是左列运行配置的第一组抽箱；勾选 Case 落在 Case List；抽箱滚到 section-<key>
    const anchorId = target === 'cases' ? 'case-list' : target === 'run' ? 'run-actions' : `section-${target}`;
    // 目标短暂高亮：抽箱描边、下拉/按钮扩散光圈；2.2s 后移除，与脉冲动画（0.25s 起播、播 2 次）对齐
    setGuideHighlight(target);
    // 每次跳转自增 token，作为动画元素的 key：连点同一步骤也能重播提示
    setGuideHighlightToken((n) => n + 1);
    if (guideHighlightTimerRef.current) clearTimeout(guideHighlightTimerRef.current);
    guideHighlightTimerRef.current = setTimeout(() => setGuideHighlight(null), 2200);

    if (target === 'run') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    // 抽箱互斥：只展开目标分组并收起其余分组，避免上方已展开的分组把目标顶走下去
    if (target === 'dataset' || target === 'prompt' || target === 'model' || target === 'input' || target === 'params') {
      setOpenSections({ dataset: target === 'dataset', prompt: target === 'prompt', model: target === 'model', input: target === 'input', params: target === 'params' });
    }
    // 等 React 提交完 DOM、布局稳定后再滚动，否则拿到的是收起/展开前的旧位置
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = document.getElementById(anchorId);
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        // 滚动动画结束后再校正一次：展开/收起的布局抖动会让首次定位偏上或偏下（偏差小就不动，避免抖动）
        window.setTimeout(() => {
          if (Math.abs(el.getBoundingClientRect().top - 16) > 40) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 420);
      });
    });
  }

  return (
    <main className="flex min-h-screen bg-slate-100 text-slate-950">
      <Sidebar />
      <section className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <div className="mb-1 flex items-center gap-2 text-xs font-bold tracking-wide text-blue-700"><Activity className="h-4 w-4" />AI 外呼模型评测平台</div>
              <h1 className="text-2xl font-bold tracking-tight">单论评测</h1>
              <nav className="mt-3 flex gap-5 text-sm font-semibold"><span className="text-blue-700">评测任务</span><Link className="text-slate-500 hover:text-blue-700" href="/workbench?tab=results">结果汇总</Link></nav>
            </div>
            <div id="run-actions" className="relative flex flex-wrap gap-2 scroll-mt-4">
              <GuidePulse active={guideHighlight === 'run'} token={guideHighlightToken} badge="点这里运行" />
              <button
                onClick={() => run('selected')}
                disabled={running}
                title={selectedCaseIds.length === 0 ? '还没勾选 case；不想勾选可直接点「运行全部」' : `运行已勾选的 ${selectedCaseIds.length} 个 case`}
                className={[
                  'inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-60',
                  selectedCaseIds.length > 0
                    ? 'bg-blue-600 text-white'
                    : 'border border-slate-200 bg-white text-slate-500',
                ].join(' ')}
              >
                <Play className="h-4 w-4" />运行选中{selectedCaseIds.length > 0 ? ` ${selectedCaseIds.length}` : ''}
              </button>
              <button
                onClick={() => run('all')}
                disabled={running}
                title="不勾选 case，直接跑全部可测试 case"
                className={[
                  'inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-60',
                  selectedCaseIds.length === 0
                    ? 'bg-blue-600 text-white'
                    : 'border border-slate-200 bg-white text-slate-700',
                ].join(' ')}
              >
                <Play className="h-4 w-4" />运行全部
              </button>
            </div>
          </div>
        </header>

        <div className="px-5 py-5 md:px-8">
          {(() => {
            const nextStep = guideSteps.find((step) => step.key === guideNextKey);
            return (
              <section className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Compass className="h-4 w-4 shrink-0 text-blue-600" />
                    <span className="text-xs font-bold text-slate-700">使用流程</span>
                    <span className="text-[11px] font-semibold text-slate-400">
                      {guideDoneCount}/{requiredGuideSteps.length} 必选已完成
                      {optionalGuideSteps.length > 0 && ` · 可选 ${optionalDoneCount}/${optionalGuideSteps.length}`}
                    </span>
                    {nextStep && (
                      <span className="truncate text-[11px] font-semibold text-blue-700" title={nextStep.detail}>
                        下一步：{nextStep.label}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setGuideCollapsed((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-400 transition hover:text-slate-600"
                    >
                      {guideCollapsed ? '展开' : '收起'}
                      <ChevronDown className={`h-3.5 w-3.5 transition-transform ${guideCollapsed ? '' : 'rotate-180'}`} />
                    </button>
                  </div>
                </div>
                {!guideCollapsed && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {guideSteps.map((step, index) => {
                      const isNext = step.key === guideNextKey;
                      return (
                        <div key={step.key} className="flex items-center gap-1.5">
                          {index > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-300" />}
                          <button
                            type="button"
                            onClick={() => gotoGuideStep(step)}
                            title={step.optional ? `${step.detail}（可跳过）` : step.detail}
                            className={[
                              'inline-flex max-w-[220px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-xs transition',
                              step.done
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                : isNext
                                  ? 'border-blue-300 bg-blue-50 text-blue-700 ring-1 ring-blue-200 hover:bg-blue-100'
                                  : step.optional
                                    ? 'border-dashed border-slate-300 bg-white text-slate-500 hover:bg-slate-50'
                                    : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50',
                            ].join(' ')}
                          >
                            <span
                              className={[
                                'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold',
                                step.done ? 'bg-emerald-500 text-white' : isNext ? 'bg-blue-600 text-white' : step.optional ? 'border border-dashed border-slate-300 bg-white text-slate-400' : 'bg-slate-200 text-slate-500',
                              ].join(' ')}
                            >
                              {step.done ? <Check className="h-2.5 w-2.5" /> : index + 1}
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate font-bold">
                                {step.label}
                                {step.optional && <span className="ml-1 font-medium text-slate-400">可选</span>}
                              </span>
                              <span className="block truncate text-[10px] font-medium opacity-80">{step.detail}</span>
                            </span>
                          </button>
                        </div>
                      );
                    })}
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-300" />
                    {finishedResult ? (
                      <button
                        type="button"
                        onClick={gotoFinishedResult}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100"
                      >
                        查看结果
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-400">
                        查看结果
                      </span>
                    )}
                  </div>
                )}
              </section>
            );
          })()}
          <section className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 font-bold text-slate-400">Dataset</span>
              <span className="max-w-[200px] truncate font-semibold text-slate-700" title={selectedDataset?.name || undefined}>{selectedDataset?.name || '未选择'}</span>
              <span className="shrink-0 text-slate-400">可测试 {stats.ready}/{stats.total}</span>
            </div>
            <div className="hidden h-4 w-px bg-slate-200" />
            {useGenerator && (
              <>
                <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span className="shrink-0 font-bold text-slate-400">生成</span>
                  <span title="第一步生成 Prompt"><span className="text-slate-400">Prompt</span> <b className="text-slate-700">{generatorPromptId ? promptEntryLabel(prompts.find((item) => item.id === generatorPromptId)) : 'zero-shot'}</b></span>
                  <span title="第一步生成模型"><span className="text-slate-400">模型</span> <b className="text-slate-700">{availableModels.find((item) => item.id === generatorModel)?.name || generatorModel || '未选'}</b></span>
                  <span><span className="text-slate-400">并发</span> <b className="text-slate-700">{concurrency}</b></span>
                  <span><span className="text-slate-400">重试</span> <b className="text-slate-700">{retryCount}</b></span>
                  <span><span className="text-slate-400">思考</span> <b className="text-slate-700">{REASONING_EFFORT_OPTIONS.find((item) => item.id === reasoningEffort)?.label}</b></span>
                </div>
                <div className="hidden h-4 w-px bg-slate-200" />
              </>
            )}
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
              <span className="shrink-0 font-bold text-slate-400">评测</span>
              <span className="shrink-0 text-slate-400">Prompt</span>
              {selectedPromptList.length === 0 ? (
                <span className="font-semibold text-slate-500">未选择</span>
              ) : (
                selectedPromptList.map((prompt) => {
                  const categoryLabel = prompt.groupName || prompt.name;
                  return (
                    <span
                      key={prompt.id}
                      title={`${prompt.groupName ? `${prompt.groupName} · ` : ''}${prompt.name}`}
                      className="max-w-[160px] truncate rounded-md bg-slate-100 px-1.5 py-0.5 font-bold text-slate-700"
                    >
                      {categoryLabel}
                      {prompt.groupName && (
                        <span className="ml-1 font-medium text-slate-400">· {prompt.name}</span>
                      )}
                    </span>
                  );
                })
              )}
              <span className="shrink-0 text-slate-400">模型</span>
              {selectedModelLabels.length === 0 ? (
                <span className="font-semibold text-slate-500">未选择</span>
              ) : (
                selectedModelLabels.map((item) => (
                  <span
                    key={item.key}
                    title={`${item.vendor} · ${item.name}`}
                    className="max-w-[140px] truncate rounded-md bg-slate-100 px-1.5 py-0.5 font-bold text-slate-700"
                  >
                    {item.name}
                  </span>
                ))
              )}
            </div>
          </section>

          {message && <div className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700">{message}</div>}

          {running && runningMeta && (() => {
            const progress = runProgress || {
              total: runningMeta.total,
              running: runningMeta.runningCases || 0,
              pending: runningMeta.pendingCases ?? runningMeta.total,
              completed: runningMeta.completedCases || 0,
              matched: runningMeta.matchedCases || 0,
              mismatched: 0,
              undecided: runningMeta.undecidedCases || 0,
              unscorable: 0,
              runFailed: runningMeta.parseFailedCases || 0,
              parseFailed: runningMeta.parseFailedCases || 0,
              failed: 0,
            };
            const done = Math.min(progress.total, progress.completed);
            const percent = progress.total > 0 ? Math.round((done / progress.total) * 100) : 0;
            return (
              <div className="mb-5 overflow-hidden rounded-xl border border-blue-200 bg-white shadow-sm">
                <div className="flex flex-col gap-4 p-4 xl:flex-row xl:items-center xl:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold uppercase tracking-wide text-blue-700">{stopping ? '正在停止评测' : '正在运行评测'}</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">
                      {runningMeta.totalRuns || 1} 组 Run · {progress.total} 个 case 调用 · 已完成 {done} / {progress.total}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {stopping ? '正在等待在途调用结算…' : `并发 ${concurrency} × / 重试 ${retryCount} 次 / 已运行 ${elapsedSeconds}s`}
                    </div>
                    <button
                      type="button"
                      onClick={stopRun}
                      disabled={stopping}
                      className="mt-3 inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-bold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <Square className="h-4 w-4 fill-current" />
                      {stopping ? '停止中…' : '停止运行'}
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center text-xs font-bold text-slate-600 md:grid-cols-9">
                    <div className="rounded-xl bg-slate-50 px-3 py-2"><div className="text-lg text-slate-950">{progress.total}</div><div>总数</div></div>
                    <div className="rounded-xl bg-blue-50 px-3 py-2 text-blue-700"><div className="text-lg">{done}</div><div>完成</div></div>
                    <div className="rounded-xl bg-amber-50 px-3 py-2 text-amber-700"><div className="text-lg">{progress.running}</div><div>运行中</div></div>
                    <div className="rounded-xl bg-slate-50 px-3 py-2"><div className="text-lg text-slate-950">{progress.pending}</div><div>待运行</div></div>
                    <div className="rounded-xl bg-emerald-50 px-3 py-2 text-emerald-700" title="判定码 1"><div className="text-lg">{progress.matched}</div><div>通过</div></div>
                    <div className="rounded-xl bg-rose-50 px-3 py-2 text-rose-700" title="判定码 0"><div className="text-lg">{progress.mismatched}</div><div>不通过</div></div>
                    <div className="rounded-xl bg-amber-50 px-3 py-2 text-amber-700" title="判定码 -1：信息不足，不计入通过率"><div className="text-lg">{progress.undecided}</div><div>无法判断</div></div>
                    <div className="rounded-xl bg-slate-100 px-3 py-2 text-slate-600" title="判定码 /：评审按标准判定不可评测 / 无可评对象，不计入通过率"><div className="text-lg">{progress.unscorable}</div><div>无法评测</div></div>
                    <div className="rounded-xl bg-violet-50 px-3 py-2 text-violet-700" title="判定码 !：模型调用失败 / 评审无输出 / 解析失败，评测没有跑通，不计入通过率"><div className="text-lg">{progress.runFailed}</div><div>运行失败</div></div>
                  </div>
                </div>
                {promptProgress.length > 1 && (
                  <div className="border-t border-slate-100 bg-white px-4 py-3">
                    <div className="mb-2 text-xs font-bold text-slate-500">各 Prompt × 模型 实时通过率</div>
                    <div className="grid gap-2 md:grid-cols-2">
                      {(() => {
                        // 多模型对比：主标签带模型名（模型 Prompt · 版本），同 Prompt × 不同模型一眼可分
                        const multiModel = new Set(promptProgress.map((item) => item.model).filter(Boolean)).size > 1;
                        return promptProgress.map((item) => {
                        const judged = item.matched + item.mismatched;
                        const acc = judged > 0 ? Math.round((item.matched / judged) * 100) : null;
                        const mainLabel = item.model && multiModel ? `${item.model} ${item.promptName}` : item.promptName;
                        return (
                          <div key={item.key} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0 truncate text-sm font-semibold text-slate-900" title={mainLabel}>{mainLabel}</div>
                              <div className={`shrink-0 text-base font-bold ${acc === null ? 'text-slate-400' : acc >= 60 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                {acc === null ? '—' : `${acc}%`}
                              </div>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-semibold text-slate-500">
                              {item.model && <span className="truncate" title={item.model}>{item.model}</span>}
                              <span className="text-emerald-600">通过 {item.matched}</span>
                              <span className="text-rose-600">不通过 {item.mismatched}</span>
                              {item.undecided > 0 && <span className="text-amber-600">无法判断 {item.undecided}</span>}
                              {item.unscorable > 0 && <span className="text-slate-500">无法评测 {item.unscorable}</span>}
                              {item.runFailed > 0 && <span className="text-violet-600">运行失败 {item.runFailed}</span>}
                              <span>已判定 {judged}{item.total ? ` / ${item.total}` : ''}</span>
                            </div>
                          </div>
                        );
                        });
                      })()}
                    </div>
                  </div>
                )}
                <div className="border-t border-slate-100 bg-slate-50 px-4 py-3">
                  <div className="mb-1 flex items-center justify-between text-xs font-bold text-slate-500">
                    <span>实时进度</span>
                    <span>{percent}%</span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                    <div className="h-full rounded-full bg-blue-600 transition-all duration-500" style={{ width: `${percent}%` }} />
                  </div>
                </div>
              </div>
            );
          })()}

          {!running && finishedResult && (() => {
            const judgedTotal = finishedResult.matched + finishedResult.mismatched;
            const overallAcc = judgedTotal > 0 ? Math.round((finishedResult.matched / judgedTotal) * 100) : null;
            const unscorable = finishedResult.unscorable ?? 0;
            const runFailed = finishedResult.runFailed ?? (finishedResult.parseFailed + finishedResult.failed);
            const wasStopped = finishedResult.cancelled === true;
            if (finishedCollapsed) {
              return (
                <div className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-white px-4 py-2.5 shadow-sm">
                  <div className="flex min-w-0 items-center gap-2 text-sm">
                    <span className={`inline-flex h-2 w-2 shrink-0 rounded-full ${wasStopped ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                    <span className="font-semibold text-slate-900">{wasStopped ? '本次评测已停止' : '本次评测已完成'}</span>
                    <span className="truncate text-slate-500">整体通过率 {overallAcc === null ? '—' : `${overallAcc}%`}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button type="button" onClick={gotoFinishedResult} className="text-sm font-bold text-blue-600 transition hover:text-blue-700">查看结果</button>
                    <button type="button" onClick={() => setFinishedCollapsed(false)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-bold text-slate-500 transition hover:text-slate-900">
                      展开
                    </button>
                    <button type="button" onClick={() => setFinishedResult(null)} className="rounded-lg px-1.5 py-1.5 text-sm font-bold text-slate-400 transition hover:text-slate-700" title="关闭">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            }
            return (
              <div className={`mb-5 overflow-hidden rounded-xl border bg-white shadow-sm ${wasStopped ? 'border-amber-200' : 'border-emerald-200'}`}>
                <div className="flex flex-col gap-4 p-4 xl:flex-row xl:items-center xl:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className={`text-xs font-bold uppercase tracking-wide ${wasStopped ? 'text-amber-700' : 'text-emerald-700'}`}>{wasStopped ? '本次评测已停止' : '本次评测已完成'}</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">
                      {finishedResult.totalRuns} 组 Run · {finishedResult.total} 个 case 调用 · 整体通过率 {overallAcc === null ? '—' : `${overallAcc}%`}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {finishedResult.datasetName ? `${finishedResult.datasetName} · ` : ''}通过 {finishedResult.matched} · 不通过 {finishedResult.mismatched}{finishedResult.undecided > 0 ? ` · 无法判断 ${finishedResult.undecided}` : ''}{unscorable > 0 ? ` · 无法评测 ${unscorable}` : ''}{runFailed > 0 ? ` · 运行失败 ${runFailed}` : ''}（无法判断、无法评测与运行失败不计入通过率）
                    </div>
                    {overallAcc === 0 && judgedTotal > 0 && (
                      <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] leading-4 text-amber-800">
                        通过率为 0% 时，最常见原因是「评测模型的 Prompt」是生成指令、输出里没有可解析的判定码（<code className="rounded bg-slate-100 px-1">1 / 0 / -1 / /</code>），这些 case 会被判为 <code className="rounded bg-slate-100 px-1">! 运行失败 · 解析失败</code> 且不计入通过率。请改用评审类 Prompt（如「通用｜评审模板」的版本「评审模板（输出结论）」，要求只输出 <code className="rounded bg-slate-100 px-1">{'{"verdict": 1}'}</code>），再到运行详情页确认判定来源。
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button type="button" onClick={gotoFinishedResult} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-blue-700">
                      <BarChart3 className="h-4 w-4" />查看运行结果
                    </button>
                    <button type="button" onClick={() => setFinishedCollapsed(true)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-bold text-slate-500 transition hover:text-slate-900">
                      收起
                    </button>
                    <button type="button" onClick={() => setFinishedResult(null)} className="rounded-xl px-2 py-2.5 text-sm font-bold text-slate-400 transition hover:text-slate-700" title="关闭">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                {finishedResult.promptProgress.length > 1 && (
                  <div className="border-t border-slate-100 bg-white px-4 py-3">
                    <div className="mb-2 text-xs font-bold text-slate-500">各 Prompt × 模型 通过率</div>
                    <div className="grid gap-2 md:grid-cols-2">
                      {(() => {
                        // 多模型对比：主标签带模型名（模型 Prompt · 版本），同 Prompt × 不同模型一眼可分
                        const multiModel = new Set(finishedResult.promptProgress.map((item) => item.model).filter(Boolean)).size > 1;
                        return finishedResult.promptProgress.map((item) => {
                        const judged = item.matched + item.mismatched;
                        const acc = judged > 0 ? Math.round((item.matched / judged) * 100) : null;
                        const mainLabel = item.model && multiModel ? `${item.model} ${item.promptName}` : item.promptName;
                        return (
                          <div key={item.key} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0 truncate text-sm font-semibold text-slate-900" title={mainLabel}>{mainLabel}</div>
                              <div className={`shrink-0 text-base font-bold ${acc === null ? 'text-slate-400' : acc >= 60 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                {acc === null ? '—' : `${acc}%`}
                              </div>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-semibold text-slate-500">
                              {item.model && <span className="truncate" title={item.model}>{item.model}</span>}
                              <span className="text-emerald-600">通过 {item.matched}</span>
                              <span className="text-rose-600">不通过 {item.mismatched}</span>
                              {item.undecided > 0 && <span className="text-amber-600">无法判断 {item.undecided}</span>}
                              {item.unscorable > 0 && <span className="text-slate-500">无法评测 {item.unscorable}</span>}
                              {item.runFailed > 0 && <span className="text-violet-600">运行失败 {item.runFailed}</span>}
                              <span>已判定 {judged}{item.total ? ` / ${item.total}` : ''}</span>
                            </div>
                          </div>
                        );
                        });
                      })()}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          <section className="grid gap-5 xl:grid-cols-[360px_minmax(0,1fr)]">
            <aside id="run-config" className="scroll-mt-4 space-y-4 pb-6 xl:pr-1">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <h2 className="mb-2 px-0.5 font-bold">运行配置</h2>
                <div className="space-y-2">
                  <ConfigSection
                    id="section-dataset"
                    title="① Dataset"
                    summary={
                      selectedDataset
                        ? `${selectedDataset.name} · 共 ${selectedDataset.totalCases} 条 · 可测 ${selectedDataset.readyCases}${selectedDataset.totalCases > selectedDataset.readyCases ? ` · 不可测 ${selectedDataset.totalCases - selectedDataset.readyCases}` : ''}`
                        : '先选数据集：决定这一轮跑哪批 case'
                    }
                    open={openSections.dataset}
                    onToggle={() => toggleSection('dataset')}
                    highlight={guideHighlight === 'dataset'}
                    highlightToken={guideHighlightToken}
                  >
                    {/* 高亮由外层 ConfigSection 负责（描边 + ring + 光圈），这里只留锚点 */}
                    <div id="dataset-select" className="relative rounded-xl">
                      <Select
                        value={selectedDatasetId}
                        onChange={setSelectedDatasetId}
                        placeholder="请选择 Dataset"
                        options={[
                          { value: '', label: '请选择 Dataset' },
                          ...datasets.map((d) => ({ value: d.id, label: d.name })),
                        ]}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      {selectedDataset ? (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                          <span>共 <b className="text-slate-700">{selectedDataset.totalCases}</b> 条</span>
                          <span className="text-slate-300">·</span>
                          <span>可测 <b className="text-emerald-600">{selectedDataset.readyCases}</b></span>
                          {selectedDataset.totalCases > selectedDataset.readyCases && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span
                                className="rounded-md bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-700 ring-1 ring-amber-200"
                                title={[
                                  selectedDataset.missingJsonCases ? `缺 JSON ${selectedDataset.missingJsonCases}` : '',
                                  selectedDataset.missingLabelCases ? `缺标注 ${selectedDataset.missingLabelCases}` : '',
                                  selectedDataset.invalidCases ? `异常 ${selectedDataset.invalidCases}` : '',
                                ].filter(Boolean).join(' · ')}
                              >
                                不可测 {selectedDataset.totalCases - selectedDataset.readyCases}
                              </span>
                            </>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] font-semibold text-slate-400">选好后右侧 Case List 会列出这批数据</span>
                      )}
                      <Link href="/datasets" prefetch className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-bold text-slate-700 transition hover:bg-slate-50">
                        Dataset 管理
                      </Link>
                    </div>
                  </ConfigSection>

                  <ConfigSection
                    id="section-prompt"
                    title="② 评测 Prompt"
                    summary={`评测 Prompt ${selectedPromptIds.length} 个 · 生成 ${generatorPromptId ? promptEntryLabel(prompts.find((item) => item.id === generatorPromptId)) : 'zero-shot'}`}
                    open={openSections.prompt}
                    onToggle={() => toggleSection('prompt')}
                    highlight={guideHighlight === 'prompt'}
                    highlightToken={guideHighlightToken}
                  >
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">生成模型的 Prompt（可选）</div>
                      <Badge tone={generatorPromptId ? 'blue' : 'slate'}>{generatorPromptId ? '已选' : 'zero-shot'}</Badge>
                    </div>
                    <Select
                      value={generatorPromptId}
                      onChange={setGeneratorPromptId}
                      placeholder="不使用 Prompt"
                      options={[
                        { value: '', label: '不使用 Prompt' },
                        // 选项 label 带 Prompt 名（版本可能重名，触发器只显示 label，不能光显示版本号）
                        ...prompts.map((prompt) => ({ value: prompt.id, label: promptEntryLabel(prompt) })),
                      ]}
                    />
                  </div>

                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">评测模型的 Prompt</div>
                      <Badge tone="blue">已选 {selectedPromptIds.length} 个</Badge>
                    </div>
                    {promptsByGroup.length === 0 ? (
                      <div className="rounded-lg bg-slate-100 px-2 py-2 text-xs text-slate-500">暂无 Prompt，请先到 Prompt 管理中新建 Prompt（可内置多个版本）。</div>
                    ) : (
                      <div className="rounded-lg border border-slate-200 bg-slate-50">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-2.5 py-2">
                          <div>
                            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">按维度选择 Prompt</div>
                            <div className="mt-0.5 text-[11px] text-slate-400">每个 Prompt = 一个评测维度；左边是 Prompt，右边是它的版本，点击 tag 选中（高亮 = 已选）。</div>
                          </div>
                          <button
                            type="button"
                            onClick={toggleAllPrompts}
                            className="rounded-md border border-blue-100 bg-blue-50 px-2 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-100"
                          >
                            {allPromptsChecked ? '清空选择' : '全选维度'}
                          </button>
                        </div>
                        <div className="max-h-80 overflow-auto p-2">
                          {promptsByGroup.map((group) => (
                            <div key={group.id} className="mb-1.5 last:mb-0">
                              <div className="flex items-start gap-3 px-2 py-1.5" title={group.description || undefined}>
                                <div className="w-[36%] shrink-0 pt-0.5">
                                  <div className="truncate text-[11px] font-bold text-slate-600">{group.name}</div>
                                  <div className="mt-0.5 text-[10px] text-slate-400">{group.prompts.length} 个版本</div>
                                </div>
                                <div className="min-w-0 flex-1">
                                  {group.prompts.length === 0 ? (
                                    <div className="rounded-md border border-dashed border-slate-200 bg-white/60 px-2 py-1.5 text-[11px] text-slate-400">暂无版本</div>
                                  ) : (
                                    <div className="flex flex-wrap gap-1">
                                      {group.prompts.map((prompt) => {
                                        const checked = selectedPromptIds.includes(prompt.id);
                                        return (
                                          <button
                                            key={prompt.id}
                                            type="button"
                                            title={prompt.name}
                                            aria-pressed={checked}
                                            onClick={() => {
                                              const wasChecked = selectedPromptIds.includes(prompt.id);
                                              togglePrompt(prompt.id);
                                              if (!wasChecked) selectPrompt(prompt.id);
                                            }}
                                            className={`max-w-full truncate rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                                              checked
                                                ? 'bg-blue-600 text-white shadow-sm ring-1 ring-blue-600'
                                                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-blue-50 hover:text-blue-700'
                                            }`}
                                          >
                                            {prompt.name}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    <RuleHint>
                      评测 Prompt 推荐让模型<b className="text-slate-500">只输出四态判定码</b>：<code className="rounded bg-slate-100 px-1">1</code> 通过 / <code className="rounded bg-slate-100 px-1">0</code> 不通过 / <code className="rounded bg-slate-100 px-1">-1</code> 无法判断 / <code className="rounded bg-slate-100 px-1">/</code> 无法评测（如 JSON <code className="rounded bg-slate-100 px-1">{'{"verdict":1,"reason":"原因"}'}</code>）。系统按判定码归类，<code className="rounded bg-slate-100 px-1">-1</code> 与 <code className="rounded bg-slate-100 px-1">/</code> 不计入通过率；也兼容整段只输出一个判定码、<code className="rounded bg-slate-100 px-1">结论：1</code> 标签行，以及历史的分数 / 通过不通过写法。输出里的原因/理由（如 <code className="rounded bg-slate-100 px-1">reason</code>、<code className="rounded bg-slate-100 px-1">原因：</code>）会在评测结果里解析展示。判定只取第二步评审结论：评审输出为空或解析不到判定码时一律记为 <code className="rounded bg-slate-100 px-1">! 运行失败</code>（不是评审结论），不会用第一步文本比对兜底。可在 Prompt「通用｜评审模板」选用版本「评审模板（输出结论）」。
                    </RuleHint>
                    {generatorPromptId && (selectedPromptIds.includes(generatorPromptId) || selectedPromptId === generatorPromptId) && (
                      <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] leading-4 text-amber-800">
                        生成 Prompt 与评测 Prompt 选了同一个：第二步会按生成指令继续作答，评不出判定码，这些 case 会被判为「! 运行失败 · 解析失败」。请把评测 Prompt 换成评审类指令。
                      </div>
                    )}
                  </div>
                  </ConfigSection>

                  <ConfigSection
                    title="③ 模型与流程"
                    summary={`流程 ${useGenerator ? '两步（生成→评测）' : '直接评测'} · 生成 ${useGenerator ? (generatorModel || '未选') : '跳过'} · 评测 ${judgeModels.length ? `${judgeModels.length} 个（${judgeModels.join(' / ')}）` : '未选'}`}
                    id="section-model"
                    open={openSections.model}
                    onToggle={() => toggleSection('model')}
                    highlight={guideHighlight === 'model'}
                    highlightToken={guideHighlightToken}
                  >
                    <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <span className="text-[11px] font-semibold text-slate-700">是否经过生成模型</span>
                          <span className="rounded bg-blue-50 px-1 text-[9px] font-bold text-blue-600 ring-1 ring-blue-200">流程开关</span>
                        </div>
                        <div className="truncate text-[10px] leading-3.5 text-slate-400" title="关闭 = 跳过第一步生成，直接用 case 错误轮次输出（original_text）作为唯一评判对象，单独测试评测模型 + 评测 Prompt 的效果；此时生成模型非必填">
                          关闭 = 跳过生成模型，直接评测 case 输出
                        </div>
                      </div>
                      <VisibilitySwitch
                        checked={useGenerator}
                        onChange={setUseGenerator}
                        label={`是否经过生成模型，当前${useGenerator ? '开启（两步：生成 + 评测）' : '关闭（直接评测 case 错误输出）'}`}
                      />
                    </div>

                    <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                      <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">生成模型配置（第一步）{!useGenerator && <span className="ml-1 rounded bg-slate-200 px-1 text-[9px] text-slate-500">已跳过</span>}</div>
                      <label className="block text-[11px] font-bold text-slate-500">
                        生成模型（跑 case 生成回复）
                        <div className="mt-1">
                          <Select
                            value={generatorModel}
                            onChange={setGeneratorModel}
                            disabled={modelsLoading || generatorModelOptions.length === 0}
                            placeholder={modelsLoading ? '加载中…' : generatorModelOptions.length === 0 ? '无可用生成模型（请到模型配置分类）' : '请选择生成模型'}
                            options={generatorModelOptions.map((item) => ({ value: item.id, label: `${item.name}（${item.id}）` }))}
                          />
                        </div>
                      </label>
                      <div className="mt-1.5 text-[11px] leading-4 text-slate-400">
                        Prompt：{generatorPromptId ? promptEntryLabel(prompts.find((item) => item.id === generatorPromptId)) : '不使用System Prompt'}
                      </div>
                      {useGenerator && <>
                        <p className="my-2 text-[11px] leading-5 text-slate-500">{'外呼模板只替换最后一个【本通电话的实际情况】下的参数，例如 {家长称呼} 对应 user_prompt 中的“家长称呼：李女士”。标题下留空可整段填入。无此标题时全文匹配，{user_prompt} 引用全文。'}</p>
                        <div className="space-y-2 text-xs text-slate-600">
                          <label className="flex items-center gap-2 font-semibold">
                            <input type="checkbox" checked={historyConfig.enabled} onChange={e => setHistoryConfig({ ...historyConfig, enabled: e.target.checked })} />追加历史样例
                          </label>
                          {historyConfig.enabled && <div className="flex flex-wrap items-center gap-3">
                            {(['maxSamples', 'maxChars'] as const).map(field => (
                              <label key={field}>{field === 'maxSamples' ? '最多样例数' : '最大字符数'}
                                <input type="number" min={1} className="ml-1 w-20 rounded border border-slate-200 bg-white px-2 py-1" value={historyConfig[field]} onFocus={e => e.target.select()} onChange={e => setHistoryConfig({ ...historyConfig, [field]: Math.max(1, Math.floor(e.target.valueAsNumber || 1)) })} />
                              </label>
                            ))}
                            {['FP', 'FN', 'TP'].map(signal => (
                              <label key={signal} className="flex items-center gap-1">
                                <input type="checkbox" checked={historyConfig.signals.includes(signal)} onChange={e => setHistoryConfig({ ...historyConfig, signals: e.target.checked ? [...historyConfig.signals, signal] : historyConfig.signals.filter(s => s !== signal) })} />{signal}
                              </label>
                            ))}
                          </div>}
                        </div>
                        <GeneratorPreview key={previewRequest} request={previewRequest} />
                      </>}

                    </div>

                    <div className="rounded-lg border border-slate-200 bg-slate-50">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-2.5 py-2">
                        <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                          评测模型（第二步，可多选）
                          {judgeModels.length > 0 && (
                            <span className="rounded bg-blue-50 px-1 text-[9px] font-bold normal-case tracking-normal text-blue-600 ring-1 ring-blue-200">
                              已选 {judgeModels.length}
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={toggleAllJudgeModels}
                            disabled={evalModelOptions.length === 0}
                            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                          >
                            {judgeModels.length === evalModelOptions.length && evalModelOptions.length > 0 ? '清空' : '全选'}
                          </button>
                          <button
                            type="button"
                            onClick={() => loadModels(true)}
                            disabled={modelsLoading}
                            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                          >
                            {modelsLoading ? '刷新中…' : '刷新'}
                          </button>
                        </div>
                      </div>

                      <div className="p-2">
                        {modelsLoading && availableModels.length === 0 ? (
                          <div className="px-3 py-4 text-center text-[11px] text-slate-400">正在从模型平台加载模型…</div>
                        ) : modelsError ? (
                          <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] leading-5 text-rose-700">
                            {modelsError}
                          </div>
                        ) : evalModelOptions.length === 0 ? (
                          <div className="rounded-md border border-dashed border-slate-200 bg-white px-3 py-4 text-center text-[11px] leading-5 text-slate-400">
                            无可用测试模型（请到「模型配置」把模型分类为「仅测试」或「生成+测试」）
                          </div>
                        ) : evalModelOptions.map((item) => {
                          const checked = judgeModels.includes(item.id);
                          return (
                            <label
                              key={item.id}
                              className={`flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs ${checked ? 'bg-white ring-1 ring-blue-100' : 'hover:bg-white'}`}
                            >
                              <input
                                type="checkbox"
                                className="h-3.5 w-3.5 accent-blue-600"
                                checked={checked}
                                onChange={() => toggleJudgeModel(item.id)}
                              />
                              <span className="min-w-0 flex-1 truncate font-medium text-slate-700" title={item.id}>{item.name}</span>
                              <span className="shrink-0 truncate font-mono text-[10px] text-slate-400" title={item.id}>{item.id}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                    {judgeModels.length === 0 ? (
                      <div className="text-[11px] leading-4 text-slate-500">尚未选择评测模型，请选择第二步要参与评测的模型。</div>
                    ) : (
                      <div className="text-[11px] leading-4 text-slate-500">
                        每个评测模型各跑一组 Run：{selectedPromptIds.length || 1} 个 Prompt × {judgeModels.length} 个模型 = {(selectedPromptIds.length || 1) * judgeModels.length} 组（单次上限 {MAX_MATRIX_RUNS} 组）。
                        {(selectedPromptIds.length || 1) * judgeModels.length > MAX_MATRIX_RUNS && (
                          <span className="ml-1 font-bold text-rose-600">已超出上限，请减少 Prompt 或模型数量。</span>
                        )}
                      </div>
                    )}
                  </ConfigSection>

                  <ConfigSection
                    title="④ 输入配置"
                    summary={`生成 ${GENERATOR_FIELD_VISIBILITY_META.filter((m) => generatorFieldVisibility[m.key]).length}/8 开启 · 评测 ${JUDGE_FIELD_VISIBILITY_META.filter((m) => judgeFieldVisibility[m.key]).length}/10${judgeInputMaxChars ? ` · ≤${judgeInputMaxChars} 字` : ' · 不限长'}`}
                    id="section-input"
                    open={openSections.input}
                    onToggle={() => toggleSection('input')}
                    highlight={guideHighlight === 'input'}
                    highlightToken={guideHighlightToken}
                  >
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">生成模型输入配置</div>
                        <button
                          type="button"
                          onClick={() => setGeneratorFieldVisibility(DEFAULT_GENERATOR_FIELD_VISIBILITY)}
                          className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-500 hover:bg-slate-50"
                        >
                          仅核心字段
                        </button>
                      </div>
                      <div className="space-y-1">
                        {GENERATOR_FIELD_VISIBILITY_META.map((meta) => (
                          <div key={meta.key} className="flex items-center gap-2 rounded-md bg-white px-2 py-1">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1">
                                <span className="text-[11px] font-semibold text-slate-700">{meta.label}</span>
                                {meta.sensitive && <span className="rounded bg-amber-50 px-1 text-[9px] font-bold text-amber-600 ring-1 ring-amber-200">敏感</span>}
                              </div>
                              <div className="truncate text-[10px] leading-3.5 text-slate-400" title={meta.hint}>{meta.hint}</div>
                            </div>
                            <VisibilitySwitch
                              checked={generatorFieldVisibility[meta.key]}
                              onChange={(next) => setGeneratorFieldVisibility((current) => ({ ...current, [meta.key]: next }))}
                              label={`${meta.label}对生成模型${generatorFieldVisibility[meta.key] ? '可见' : '隐藏'}`}
                            />
                          </div>
                        ))}
                      </div>
                      <RuleHint>
                        开启 = 该模块作为「case 参考信息」放进生成输入；关闭 = 完全不发给生成模型。默认只给<b className="text-slate-500">历史对话 + 用户输入</b>，当前错的输出 / 期望输出等敏感内容默认隐藏，防止泄漏答案。
                      </RuleHint>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">评测模型输入配置</div>
                        <button
                          type="button"
                          onClick={() => {
                            setJudgeFieldVisibility(DEFAULT_JUDGE_FIELD_VISIBILITY);
                            setJudgeInputMaxChars(DEFAULT_JUDGE_INPUT_MAX_CHARS);
                          }}
                          className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-500 hover:bg-slate-50"
                        >
                          一键重置
                        </button>
                      </div>
                      <div className="space-y-1">
                        {JUDGE_FIELD_VISIBILITY_META.map((meta) => {
                          // 「生成模型输出」= 唯一评判对象、「生成模型输入」= 评审判据：两者必选，恒开不可关
                          const toggleDisabled = meta.key === 'generatorOutput' || meta.key === 'generatorInput';
                          return (
                          <div key={meta.key} className={`flex items-center gap-2 rounded-md bg-white px-2 py-1 ${toggleDisabled ? 'opacity-50' : ''}`}>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1">
                                <span className="text-[11px] font-semibold text-slate-700">{meta.label}</span>
                                {meta.sensitive && <span className="rounded bg-amber-50 px-1 text-[9px] font-bold text-amber-600 ring-1 ring-amber-200">敏感</span>}
                                {meta.key === 'generatorOutput' && <span className="rounded bg-blue-50 px-1 text-[9px] font-bold text-blue-600 ring-1 ring-blue-200">{useGenerator ? '评判对象' : '待评输出'}</span>}
                                {meta.key === 'generatorInput' && <span className="rounded bg-blue-50 px-1 text-[9px] font-bold text-blue-600 ring-1 ring-blue-200">必选</span>}
                              </div>
                              <div className="truncate text-[10px] leading-3.5 text-slate-400" title={meta.hint}>{meta.hint}</div>
                            </div>
                            <VisibilitySwitch
                              checked={toggleDisabled ? true : judgeFieldVisibility[meta.key]}
                              disabled={toggleDisabled}
                              onChange={(next) => setJudgeFieldVisibility((current) => ({ ...current, [meta.key]: next }))}
                              label={`${meta.label}对评测模型${judgeFieldVisibility[meta.key] ? '可见' : '隐藏'}`}
                            />
                          </div>
                          );
                        })}
                      </div>
                      <label className="mt-2 block text-[11px] font-bold text-slate-500">
                        输入长度上限（字符）
                        <input
                          type="number"
                          min={1}
                          step={100}
                          value={judgeInputMaxChars ?? ''}
                          onChange={(e) => setJudgeInputMaxChars(normalizeJudgeInputMaxChars(e.target.value))}
                          placeholder="不限制"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 placeholder:font-normal placeholder:text-slate-400"
                        />
                      </label>
                      <RuleHint>
                        <b className="text-slate-500">待评输出</b>（经过生成模型 = 生成模型输出；不经过 = case 错误轮次输出）为唯一评判对象，恒定包含；开启的模块作为「输入参考」放进评测输入。<b className="text-slate-500">生成模型输入</b>＝第一步生成模型收到的完整输入，与<b className="text-slate-500">生成模型输出</b>同为评测模型必选材料（恒开）；<b className="text-slate-500">标注参考模块</b>（当前错的输出、期望输出、问题类型、严重程度、标注备注、轮次备注）默认开启，「历史对话」「用户输入」默认关闭、按需选配。输入超长时先截参考区、保留评判对象完整，并加截断标记；留空 = 不限制长度。
                      </RuleHint>
                    </div>
                  </ConfigSection>

                  <ConfigSection
                    title="⑤ 运行参数"
                    summary={`并发 ${concurrency} · 重试 ${retryCount} · 思考 ${REASONING_EFFORT_OPTIONS.find((item) => item.id === reasoningEffort)?.label}`}
                    id="section-params"
                    open={openSections.params}
                    onToggle={() => toggleSection('params')}
                    highlight={guideHighlight === 'params'}
                    highlightToken={guideHighlightToken}
                  >
                    <div className="grid grid-cols-2 gap-3">
                      <label className="text-xs font-bold text-slate-500">
                        并发
                        <div className="mt-1"><Select value={String(concurrency)} onChange={(v) => setConcurrency(Number(v))} options={['1', '2', '3', '4', '5', '6', '8', '10'].map((v) => ({ value: v, label: v }))} /></div>
                      </label>
                      <label className="text-xs font-bold text-slate-500">
                        重试
                        <div className="mt-1"><Select value={String(retryCount)} onChange={(v) => setRetryCount(Number(v))} options={['1', '2', '3', '4', '5'].map((v) => ({ value: v, label: v }))} /></div>
                      </label>
                    </div>

                    <label className="block text-xs font-bold text-slate-500">
                      思考程度
                      <div className="mt-1">
                        <Select
                          value={reasoningEffort}
                          onChange={(v) => setReasoningEffort(v as ReasoningEffort)}
                          options={REASONING_EFFORT_OPTIONS.map((item) => ({ value: item.id, label: item.label }))}
                        />
                      </div>
                      <span className="mt-1 block text-[11px] font-medium leading-4 text-slate-400">
                        {REASONING_EFFORT_OPTIONS.find((item) => item.id === reasoningEffort)?.note}
                        {reasoningEffort !== 'default' ? '；已自动放宽输出 token 上限，避免思考挤占最终答案' : ''}
                      </span>
                    </label>

                    <p className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] font-medium leading-4 text-slate-500">
                      模型网关有每分钟请求数配额，同一网关的调用会排队限速，从源头避免成批 429。
                      生成模型与评测模型走不同网关时各自独立配额、互不挤占，因此并发调大可以更快吃满配额。
                      并发超过配额时多余请求会排队等待，不会失败。
                    </p>
                  </ConfigSection>
                </div>
              </div>

            </aside>

            <section className="space-y-5">
              <div
                id="case-list"
                className={[
                  'relative scroll-mt-4 rounded-xl border bg-white p-5 shadow-sm transition-shadow',
                  guideHighlight === 'cases'
                    ? 'border-blue-400 ring-2 ring-blue-200 shadow-md shadow-blue-500/10'
                    : 'border-slate-200',
                ].join(' ')}
              >
                {/* 勾选 Case：高亮整块 Case List（可选步骤，提示"这块不用管也能跑"） */}
                <GuidePulse active={guideHighlight === 'cases'} token={guideHighlightToken} />
                {/* 头部：范围归属（Dataset 在左列运行配置里选） + 勾选/运行操作 */}
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                    <h2 className="shrink-0 font-bold">Case List</h2>
                    <span className="max-w-[260px] truncate text-xs font-semibold text-slate-400" title={selectedDataset?.name || undefined}>
                      {selectedDataset ? `来自 ${selectedDataset.name}` : '未选择 Dataset（在左侧运行配置里选）'}
                    </span>
                  </div>
                  <div className="flex flex-shrink-0 items-center gap-2">
                    <button onClick={downloadCaseIds} disabled={!selectedDatasetId || cases.length === 0} className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40">下载 case_id</button>
                    <button onClick={toggleSelectAll} disabled={!selectedDatasetId} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40">{allTestableSelected ? '清空' : '全选'}</button>
                    <Badge>{selectedCaseIds.length} 已选</Badge>
                  </div>
                </div>
                {/* 筛选栏：只作用于本 Case List，不改变 Dataset 选择 */}
                <div className="mb-4 mt-3 grid gap-2 lg:grid-cols-[1fr_180px_180px]">
                  <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5"><Search className="h-4 w-4 shrink-0 text-slate-400" /><input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') loadCases().catch((err) => setMessage(err.message)); }} placeholder="搜索 sample_id / 描述（回车生效）" className="w-full bg-transparent text-sm outline-none" /></div>
                  <Select value={problemTypeFilter} onChange={setProblemTypeFilter} className="w-full" placeholder="全部问题类型" options={problemTypeFilterOptions} />
                  <Select value={severityFilter} onChange={setSeverityFilter} className="w-full" placeholder="全部严重度" options={SEVERITY_OPTIONS} />
                </div>
                <div className="thin-scrollbar max-h-[70vh] overflow-auto rounded-xl border border-slate-200">
                  <table className="w-full min-w-[480px] table-fixed text-left text-sm">
                    <colgroup>
                      <col className="w-[48px]" />
                      <col />
                      <col />
                      <col className="w-[68px]" />
                      <col className="w-[104px]" />
                      <col className="w-[72px]" />
                    </colgroup>
                    <thead className="sticky top-0 z-10 bg-slate-50 text-xs uppercase text-slate-500 shadow-[inset_0_-1px_0_rgba(226,232,240,1)]">
                      <tr>
                        <th className="px-3 py-3">选择</th>
                        <th className="px-3 py-3">sample_id</th>
                        <th className="px-3 py-3">问题类型</th>
                        <th className="whitespace-nowrap px-2 py-3">严重度</th>
                        <th className="whitespace-nowrap px-2 py-3">状态</th>
                        <th className="whitespace-nowrap px-2 py-3">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedCases.map((item) => {
                        const statusMeta = getCaseStatusMeta(item.status);
                        const selected = selectedCaseIds.includes(item.id);
                        const rowSelectable = item.testable && !running;
                        return (
                          <tr
                            key={item.id}
                            onClick={
                              rowSelectable
                                ? () => {
                                    // 拖选文本（如复制 sample_id）时不触发切换
                                    if (window.getSelection()?.toString()) return;
                                    toggleCase(item.id);
                                  }
                                : undefined
                            }
                            className={[
                              'border-t border-slate-200 transition-colors',
                              rowSelectable ? 'cursor-pointer hover:bg-slate-50' : '',
                              selected ? 'bg-blue-50/60 hover:bg-blue-50' : '',
                            ].join(' ')}
                          >
                            <td className="px-3 py-3">
                              <input
                                type="checkbox"
                                className="h-4 w-4 cursor-pointer accent-blue-600 disabled:cursor-not-allowed"
                                disabled={!item.testable || running}
                                checked={selected}
                                onClick={(e) => e.stopPropagation()}
                                onChange={() => toggleCase(item.id)}
                              />
                            </td>
                            <td className="px-3 py-3">
                              <div className="truncate font-mono font-semibold" title={item.sampleId}>{item.sampleId}</div>
                              <div className="mt-0.5 truncate text-[11px] text-slate-400" title={item.labelComment || undefined}>{item.labelComment || '-'}</div>
                            </td>
                            <td className="px-3 py-3">
                              {item.problemTypes?.length ? (
                                <div className="flex flex-wrap gap-1">
                                  {item.problemTypes.slice(0, 2).map((t, i) => (
                                    <span key={i} className="inline-block max-w-full truncate rounded-md border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700" title={t}>{t}</span>
                                  ))}
                                  {item.problemTypes.length > 2 && <span className="text-[11px] text-slate-400">+{item.problemTypes.length - 2}</span>}
                                </div>
                              ) : (
                                <span className="text-slate-400">-</span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-2 py-3">{item.severity ? <Badge tone={item.severity === '高' ? 'red' : item.severity === '中' ? 'amber' : 'green'}>{item.severity}</Badge> : '-'}</td>
                            <td className="whitespace-nowrap px-2 py-3"><Badge tone={statusMeta.tone}>{statusMeta.label}</Badge></td>
                            <td className="px-3 py-3">
                              <button
                                disabled={!item.testable || running}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  run('single', item.id);
                                }}
                                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold disabled:opacity-40"
                              >
                                运行
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {cases.length === 0 && (
                    <div className="p-8 text-center text-sm text-slate-500">
                      {!selectedDatasetId
                        ? '先在左侧运行配置的「Dataset」里选一个数据集，这里会列出它的 case。'
                        : problemTypeFilter || severityFilter || search
                          ? '当前筛选条件下没有 case，试试清空筛选。'
                          : '该数据集暂无 case，请到 Dataset 管理页导入 YAML 数据。'}
                    </div>
                  )}
                </div>
                {cases.length > 0 && (
                  <div className="mt-3 flex flex-col gap-3 border-t border-slate-100 pt-3 text-sm text-slate-600 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-500">每页</span>
                      <Select
                        value={String(casePageSize)}
                        onChange={(v) => setCasePageSize(Number(v))}
                        className="w-20"
                        size="sm"
                        options={PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) }))}
                      />
                      <span className="text-slate-500">条 · 共 {cases.length} 条</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setCasePage((p) => Math.max(1, p - 1))}
                        disabled={caseCurrentPage <= 1}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                      >
                        上一页
                      </button>
                      <span className="text-xs font-semibold text-slate-500">{caseCurrentPage} / {caseTotalPages}</span>
                      <button
                        onClick={() => setCasePage((p) => Math.min(caseTotalPages, p + 1))}
                        disabled={caseCurrentPage >= caseTotalPages}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                      >
                        下一页
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </section>
        </div>
      </section>
    </main>
  );
}
