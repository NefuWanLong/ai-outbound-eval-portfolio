'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Activity, BarChart3, GitCompareArrows, Play, RefreshCcw, Search, X } from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import { cachedGet, invalidateCache } from '@/lib/client-cache';
import {
  findModelMeta,
  isProviderValue,
  providerLabel,
  readModelCatalog,
  saveModelCatalog,
  type ModelCatalog,
  type Provider,
} from '@/lib/model-catalog';

type PromptGroup = { id: string; name: string; description: string | null; promptCount?: number };
type Prompt = { id: string; groupId: string | null; groupName?: string | null; name: string; draftSystemPrompt: string; latestVersionName?: string | null; latestVersionSystemPrompt?: string | null };
type Dataset = { id: string; name: string; totalCases: number; readyCases: number; missingJsonCases: number; missingLabelCases: number; invalidCases: number };
type CaseItem = { id: string; caseId: string; csvLabel: string | null; csvDescription: string | null; status: string; testable: boolean };
type RunItem = { id: string; caseId: string; expectedLabel: string | null; predictedLabel: string | null; matched: boolean | null; status: string; latencyMs: number | null; errorMessage: string | null; rawModelOutput?: string | null; correctAnswer?: string | null };
type Run = { id: string; matrixBatchId?: string | null; batchKey?: string; accuracy: number | null; actualRunCases: number; matchedCases: number; mismatchedCases?: number; parseFailedCases: number; apiFailedCases: number; skippedCases: number; status: string };
type RunMeta = { id: string; promptId?: string; promptName?: string; provider?: string; model?: string };
type RunningMeta = { scope: 'single' | 'selected' | 'filtered' | 'all'; total: number; startedAt: number; provider: Provider; model: string; totalRuns?: number; runIds?: string[]; runs?: RunMeta[]; completedCases?: number; runningCases?: number; pendingCases?: number; matchedCases?: number; failedCases?: number; parseFailedCases?: number; completedRuns?: number };
type PromptProgress = { key: string; promptName: string; model?: string; matched: number; mismatched: number; parseFailed: number; failed: number; completed: number; total: number };
type FinishedResult = {
  finishedAt: number;
  datasetId: string;
  datasetName?: string;
  totalRuns: number;
  total: number;
  matched: number;
  mismatched: number;
  parseFailed: number;
  failed: number;
  firstRunId?: string;
  promptProgress: PromptProgress[];
};

const defaultSystemPrompt = '你是一个 prompt 评测器。请阅读用户提供的完整 case JSON，判断其中 output_messages 是否符合教学规则。只输出 goodcase 或 badcase。';

// 内置模型配置已清空：模型列表由用户在「模型配置」里自行添加（localStorage 持久化）。
const EMPTY_MODEL_CATALOG: ModelCatalog = { codex: [], claude: [] };

type ReasoningEffort = 'default' | 'minimal' | 'low' | 'medium' | 'high';

const REASONING_EFFORT_OPTIONS: Array<{ id: ReasoningEffort; label: string; note: string }> = [
  { id: 'default', label: '默认（不指定）', note: '沿用模型网关默认思考程度' },
  { id: 'minimal', label: 'Minimal', note: '几乎不思考，最快最省' },
  { id: 'low', label: 'Low', note: '轻量思考' },
  { id: 'medium', label: 'Medium', note: '平衡（推荐）' },
  { id: 'high', label: 'High', note: '深度思考，最慢最贵' },
];

const WORKBENCH_PREFS_KEY = 'prompteval.workbench.prefs.v2';

type WorkbenchPrefs = {
  promptId?: string;
  datasetId?: string;
  provider?: Provider;
  modelByProvider?: Record<Provider, string>;
  selectedPromptIds?: string[];
  selectedModels?: Array<{ provider: Provider; model: string }>;
  search?: string;
  statusFilter?: string;
  labelFilter?: string;
  concurrency?: number;
  retryCount?: number;
  reasoningEffort?: ReasoningEffort;
  systemPrompt?: string;
};

function readWorkbenchPrefs(): WorkbenchPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(WORKBENCH_PREFS_KEY);
    return raw ? (JSON.parse(raw) as WorkbenchPrefs) : {};
  } catch {
    return {};
  }
}

function saveWorkbenchPrefs(prefs: WorkbenchPrefs) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WORKBENCH_PREFS_KEY, JSON.stringify(prefs));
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

export default function WorkbenchPage() {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [groups, setGroups] = useState<PromptGroup[]>([]);
  const [selectedPromptIds, setSelectedPromptIds] = useState<string[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [selectedPromptId, setSelectedPromptId] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [selectedDatasetId, setSelectedDatasetId] = useState('');
  const [selectedCaseIds, setSelectedCaseIds] = useState<string[]>([]);
  const [provider, setProvider] = useState<Provider>('codex');
  const [modelByProvider, setModelByProvider] = useState<Record<Provider, string>>({
    codex: '',
    claude: '',
  });
  const [selectedModels, setSelectedModels] = useState<Array<{ provider: Provider; model: string }>>([]);
  const [modelCatalog, setModelCatalog] = useState<ModelCatalog>(EMPTY_MODEL_CATALOG);
  const [newModelName, setNewModelName] = useState('');
  const [showAddModel, setShowAddModel] = useState(false);
  const model = modelByProvider[provider] || '';
  const [systemPrompt, setSystemPrompt] = useState(defaultSystemPrompt);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [labelFilter, setLabelFilter] = useState('');
  const [casePageSize, setCasePageSize] = useState(20);
  const [casePage, setCasePage] = useState(1);
  const [concurrency, setConcurrency] = useState(3);
  const [retryCount, setRetryCount] = useState(1);
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>('default');
  const [running, setRunning] = useState(false);
  const [savingPrompt, setSavingPrompt] = useState(false);
  const [message, setMessage] = useState('');
  const [currentRun, setCurrentRun] = useState<Run | null>(null);
  const [currentBatchId, setCurrentBatchId] = useState<string | null>(null);
  const [runItems, setRunItems] = useState<RunItem[]>([]);
  const [runningMeta, setRunningMeta] = useState<RunningMeta | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [prefsReady, setPrefsReady] = useState(false);
  const [runProgress, setRunProgress] = useState<{
    total: number;
    running: number;
    pending: number;
    completed: number;
    matched: number;
    mismatched: number;
    parseFailed: number;
    failed: number;
  } | null>(null);
  const [promptProgress, setPromptProgress] = useState<PromptProgress[]>([]);
  const [finishedResult, setFinishedResult] = useState<FinishedResult | null>(null);
  const [finishedCollapsed, setFinishedCollapsed] = useState(false);
  const [runSessionReady, setRunSessionReady] = useState(false);

  async function loadBase(force = false) {
    setMessage('');
    try {
      const [groupRes, promptRes, datasetRes] = await Promise.all([
        cachedGet<{ groups?: PromptGroup[]; error?: string }>('/api/prompt-groups', { force }),
        cachedGet<{ prompts?: Prompt[]; error?: string }>('/api/prompts', { force }),
        cachedGet<{ datasets?: Dataset[]; error?: string }>('/api/datasets', { force }),
      ]);
      const groupData = groupRes.data;
      const promptData = promptRes.data;
      const datasetData = datasetRes.data;
      if (!groupRes.ok) throw new Error(groupData?.error || '加载 Prompt 分组失败');
      if (!promptRes.ok) throw new Error(promptData?.error || '加载 Prompt 失败');
      if (!datasetRes.ok) throw new Error(datasetData?.error || '加载 Dataset 失败');
      const groupList: PromptGroup[] = groupData?.groups || [];
      const promptList: Prompt[] = promptData?.prompts || [];
      const datasetList: Dataset[] = datasetData?.datasets || [];
      setGroups(groupList);
      setPrompts(promptList);
      setDatasets(datasetList);

      const savedPrefs = readWorkbenchPrefs();
      const promptId = promptList.some((item) => item.id === (savedPrefs.promptId || '')) ? String(savedPrefs.promptId || '') : selectedPromptId;
      const datasetId = datasetList.some((item) => item.id === (savedPrefs.datasetId || '')) ? String(savedPrefs.datasetId || '') : selectedDatasetId;
      const prompt = promptList.find((item) => item.id === promptId);
      const groupId = prompt?.groupId && groupList.some((item) => item.id === prompt.groupId)
        ? prompt.groupId
        : groupList[0]?.id || '';
      const nextPromptId = prompt?.groupId === groupId
        ? promptId
        : promptList.find((item) => item.groupId === groupId)?.id || promptList[0]?.id || '';
      setSelectedGroupId(groupId);
      setSelectedPromptId(nextPromptId);
      setSelectedPromptIds((current) => {
        const savedIds = Array.isArray(savedPrefs.selectedPromptIds) ? savedPrefs.selectedPromptIds : current;
        const valid = savedIds.filter((id) => promptList.some((item) => item.id === id));
        return valid.length > 0 ? valid : nextPromptId ? [nextPromptId] : [];
      });
      setSelectedDatasetId(datasetId);

      const selected = promptList.find((item) => item.id === nextPromptId);
      const canKeepSavedSystemPrompt = Boolean(savedPrefs.systemPrompt && savedPrefs.promptId && savedPrefs.promptId === nextPromptId);
      if (selected && !canKeepSavedSystemPrompt) {
        setSystemPrompt(selected.draftSystemPrompt || defaultSystemPrompt);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '加载失败');
    }
  }

  async function loadCases(datasetId = selectedDatasetId) {
    if (!datasetId) {
      setCases([]);
      return;
    }
    const params = new URLSearchParams();
    if (statusFilter) params.set('status', statusFilter);
    if (labelFilter) params.set('label', labelFilter);
    if (search) params.set('search', search);
    params.set('includeJson', '1');
    const response = await fetch(`/api/datasets/${datasetId}/cases?${params}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '加载 Case 失败');
    setCases(data.cases || []);
    setSelectedCaseIds([]);
  }

  useEffect(() => {
    // 旧的模型配置缓存已废弃，进入工作台时清理掉
    try {
      window.localStorage.removeItem('prompteval.workbench.prefs.v1');
    } catch {
      // ignore storage errors
    }
    const prefs = readWorkbenchPrefs();
    const catalog = readModelCatalog();
    setModelCatalog(catalog);
    if (prefs.promptId) setSelectedPromptId(prefs.promptId);
    if (prefs.datasetId) setSelectedDatasetId(prefs.datasetId);
    if (isProviderValue(prefs.provider)) setProvider(prefs.provider);
    const savedModels = prefs.modelByProvider;
    if (savedModels) {
      setModelByProvider({
        codex: catalog.codex.some((item) => item.id === savedModels.codex) ? String(savedModels.codex) : '',
        claude: catalog.claude.some((item) => item.id === savedModels.claude) ? String(savedModels.claude) : '',
      });
    }
    if (Array.isArray(prefs.selectedModels)) {
      setSelectedModels(
        prefs.selectedModels.filter(
          (item) => isProviderValue(item.provider) && catalog[item.provider].some((option) => option.id === item.model)
        )
      );
    }
    if (Array.isArray(prefs.selectedPromptIds)) setSelectedPromptIds(prefs.selectedPromptIds);
    if (prefs.search !== undefined) setSearch(prefs.search);
    if (prefs.statusFilter !== undefined) setStatusFilter(prefs.statusFilter);
    if (prefs.labelFilter !== undefined) setLabelFilter(prefs.labelFilter);
    if (prefs.concurrency) setConcurrency(prefs.concurrency);
    if (prefs.retryCount !== undefined) setRetryCount(prefs.retryCount);
    if (prefs.reasoningEffort) setReasoningEffort(prefs.reasoningEffort);
    if (prefs.systemPrompt) setSystemPrompt(prefs.systemPrompt);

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
  }, []);

  useEffect(() => {
    loadBase();
  }, []);

  useEffect(() => {
    if (!prefsReady) return;
    saveWorkbenchPrefs({
      promptId: selectedPromptId,
      datasetId: selectedDatasetId,
      provider,
      modelByProvider,
      selectedPromptIds,
      selectedModels,
      search,
      statusFilter,
      labelFilter,
      concurrency,
      retryCount,
      reasoningEffort,
      systemPrompt,
    });
  }, [prefsReady, selectedPromptId, selectedDatasetId, provider, modelByProvider, selectedPromptIds, selectedModels, search, statusFilter, labelFilter, concurrency, retryCount, reasoningEffort, systemPrompt]);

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
    const pollStartedAt = Date.now();
    const MAX_CONSECUTIVE_ERRORS = 8;
    const MAX_POLL_MS = 30 * 60 * 1000;

    const stopPolling = () => {
      setRunning(false);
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
          if (Date.now() - pollStartedAt > MAX_POLL_MS || consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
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
          const parseFailed = Number(item.parseFailed || 0);
          const failed = Number(item.failed || 0);
          return {
            key: run?.id || meta?.id || String(index),
            promptName: meta?.promptName || '未命名 Prompt',
            model: meta?.model || run?.model,
            matched,
            mismatched,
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
            completed: acc.completed + Number(item.completed || 0) + Number(item.parseFailed || 0) + Number(item.failed || 0),
            matched: acc.matched + Number(item.matched || 0),
            mismatched: acc.mismatched + Number(item.mismatched || 0),
            parseFailed: acc.parseFailed + Number(item.parseFailed || 0),
            failed: acc.failed + Number(item.failed || 0),
          }),
          { total: 0, running: 0, pending: 0, completed: 0, matched: 0, mismatched: 0, parseFailed: 0, failed: 0 }
        );
        const completedCases = aggregateProgress.completed;
        const runningCases = aggregateProgress.running;
        const pendingCases = aggregateProgress.pending;
        const matchedCases = aggregateProgress.matched;
        const failedCases = aggregateProgress.mismatched + aggregateProgress.parseFailed + aggregateProgress.failed;
        const parseFailedCases = aggregateProgress.parseFailed;
        const completedRuns = runs.filter((run) => run.status === 'completed' || run.status === 'failed').length;
        const firstRun = runs[0];

        setRunProgress(aggregateProgress);
        setRunningMeta((current) => current ? {
          ...current,
          total: Math.max(current.total, aggregateProgress.total),
          completedCases,
          runningCases,
          pendingCases,
          matchedCases,
          failedCases,
          parseFailedCases,
          completedRuns,
        } : current);
        if (firstRun) setCurrentRun(firstRun);
        setRunItems([]);

        if (completedRuns >= runs.length && runs.length > 0) {
          const metaSnapshot = runningMeta;
          setFinishedResult({
            finishedAt: Date.now(),
            datasetId: selectedDatasetId,
            datasetName: datasets.find((item) => item.id === selectedDatasetId)?.name,
            totalRuns: runs.length,
            total: aggregateProgress.total,
            matched: aggregateProgress.matched,
            mismatched: aggregateProgress.mismatched,
            parseFailed: aggregateProgress.parseFailed,
            failed: aggregateProgress.failed,
            firstRunId: firstRun?.id || metaSnapshot?.runIds?.[0],
            promptProgress: perPrompt,
          });
          setFinishedCollapsed(false);
          setRunning(false);
          setRunningMeta(null);
          setPromptProgress([]);
          setMessage(`矩阵运行完成：共生成 ${runs.length} 次 Run，可到运行结果页查看全部组合`);
          return;
        }

        if (Date.now() - pollStartedAt > MAX_POLL_MS) {
          stopPolling();
          setMessage('运行超过 30 分钟仍未结束，已停止刷新。请到运行结果页确认最终状态。');
        }
      } catch (error) {
        if (cancelled) return;
        consecutiveErrors += 1;
        if (Date.now() - pollStartedAt > MAX_POLL_MS || consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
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
  }, [selectedDatasetId, statusFilter, labelFilter]);

  const selectedPrompt = prompts.find((item) => item.id === selectedPromptId);
  const selectedDataset = datasets.find((item) => item.id === selectedDatasetId);
  const selectedPromptList = useMemo(
    () => selectedPromptIds
      .map((id) => prompts.find((item) => item.id === id))
      .filter((item): item is Prompt => Boolean(item)),
    [selectedPromptIds, prompts]
  );
  const selectedModelLabels = useMemo(
    () => selectedModels.map((item) => {
      const meta = findModelMeta(modelCatalog, item.provider, item.model);
      return {
        key: `${item.provider}:${item.model}`,
        name: meta?.name || item.model,
        vendor: meta?.vendor || providerLabel(item.provider),
      };
    }),
    [selectedModels, modelCatalog]
  );
  const promptsByGroup = useMemo(() => {
    return groups.map((group) => ({
      ...group,
      prompts: prompts.filter((prompt) => prompt.groupId === group.id),
    }));
  }, [groups, prompts]);
  const selectedPromptGroup = selectedGroupId || selectedPrompt?.groupId || groups[0]?.id || '';
  const selectedGroup = groups.find((group) => group.id === selectedPromptGroup);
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
    const prompt = prompts.find((item) => item.id === promptId);
    if (prompt) {
      if (prompt.groupId) setSelectedGroupId(prompt.groupId);
      setSystemPrompt(prompt.draftSystemPrompt || defaultSystemPrompt);
    }
  }

  async function savePrompt() {
    if (!selectedPromptId) {
      setMessage('请先在左侧选择要编辑的 Prompt');
      return;
    }
    setSavingPrompt(true);
    setMessage('');
    try {
      const res = await fetch(`/api/prompts/${selectedPromptId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftSystemPrompt: systemPrompt }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || '保存失败');
      }
      setPrompts((current) => current.map((item) => item.id === selectedPromptId ? { ...item, draftSystemPrompt: systemPrompt } : item));
      invalidateCache('/api/prompts');
      setMessage(`已保存到 Prompt「${selectedPrompt?.name || ''}」`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSavingPrompt(false);
    }
  }

  function togglePrompt(promptId: string) {
    setSelectedPromptIds((current) => {
      if (current.includes(promptId)) {
        const next = current.filter((id) => id !== promptId);
        if (selectedPromptId === promptId) {
          const fallback = next[0] || prompts.find((item) => item.id !== promptId)?.id || '';
          setSelectedPromptId(fallback);
          const fallbackPrompt = prompts.find((item) => item.id === fallback);
          if (fallbackPrompt) setSystemPrompt(fallbackPrompt.draftSystemPrompt || defaultSystemPrompt);
        }
        return next;
      }
      return [...current, promptId];
    });
  }

  function toggleMatrixModel(providerValue: Provider, modelValue: string) {
    setSelectedModels((current) => {
      const exists = current.some((item) => item.provider === providerValue && item.model === modelValue);
      if (exists) return current.filter((item) => !(item.provider === providerValue && item.model === modelValue));
      return [...current, { provider: providerValue, model: modelValue }];
    });
  }

  function updateCatalog(next: ModelCatalog) {
    setModelCatalog(next);
    saveModelCatalog(next);
  }

  function addModel() {
    const modelId = newModelName.trim();
    if (!modelId) return;
    if (modelCatalog[provider].some((item) => item.id === modelId)) {
      setMessage(`模型 ${modelId} 已存在`);
      return;
    }
    updateCatalog({
      ...modelCatalog,
      [provider]: [...modelCatalog[provider], { id: modelId, name: modelId, vendor: providerLabel(provider) }],
    });
    setNewModelName('');
    setShowAddModel(false);
    setMessage(`已添加模型 ${modelId}`);
  }

  function removeModel(providerValue: Provider, modelId: string) {
    updateCatalog({
      ...modelCatalog,
      [providerValue]: modelCatalog[providerValue].filter((item) => item.id !== modelId),
    });
    setSelectedModels((current) => current.filter((item) => !(item.provider === providerValue && item.model === modelId)));
    setModelByProvider((current) => (current[providerValue] === modelId ? { ...current, [providerValue]: '' } : current));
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
      setMessage('请先选择至少一个 Prompt');
      return;
    }
    const ids = caseId ? [caseId] : selectedCaseIds;
    if ((scope === 'single' || scope === 'selected') && ids.length === 0) {
      setMessage('请先选择可测试 case');
      return;
    }
    const matrixModels = selectedModels.length > 0 ? selectedModels : model ? [{ provider, model }] : [];
    if (matrixModels.length === 0) {
      setMessage('请先在模型配置中选择至少一个模型');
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
    setRunning(true);
    setFinishedResult(null);
    setRunProgress({ total: estimatedTotal * totalRuns, running: 0, pending: estimatedTotal * totalRuns, completed: 0, matched: 0, mismatched: 0, parseFailed: 0, failed: 0 });
    setPromptProgress([]);
    setRunningMeta({ scope, total: estimatedTotal * totalRuns, totalRuns, startedAt: Date.now(), provider: matrixModels[0]?.provider || provider, model: matrixModels[0]?.model || model });
    setMessage(`运行中：${matrixPrompts.length} 个 Prompt × ${matrixModels.length} 个模型，共 ${totalRuns} 组；每组预计 ${estimatedTotal} 个 case`);
    setCurrentRun(null);
    setCurrentBatchId(null);
    setRunItems([]);
    try {
      const response = await fetch('/api/runs/matrix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          datasetId: selectedDatasetId,
          prompts: matrixPrompts.map((promptId) => ({ promptId })),
          models: matrixModels,
          runScope: scope,
          caseIds: ids,
          filters: { status: statusFilter, label: labelFilter, search },
          concurrency,
          retryCount,
          reasoningEffort: reasoningEffort === 'default' ? null : reasoningEffort,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '运行失败');
      const runMetas: RunMeta[] = (data.runs || [])
        .filter((run: Run & { promptName?: string; promptId?: string }) => run.id)
        .map((run: Run & { promptName?: string; promptId?: string; provider?: string; model?: string }) => ({
          id: run.id,
          promptId: run.promptId,
          promptName: run.promptName,
          provider: run.provider,
          model: run.model,
        }));
      const runIds = runMetas.map((item) => item.id);
      setCurrentBatchId(data.matrixBatchId || data.runs?.[0]?.matrixBatchId || data.runs?.[0]?.batchKey || null);
      setRunningMeta((current) => current ? { ...current, runIds, runs: runMetas } : current);
      setMessage(`已启动矩阵运行：${runIds.length} 组 Run，正在实时同步进度...`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '运行失败');
      setRunningMeta(null);
      setRunning(false);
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
  useEffect(() => { setCasePage(1); }, [selectedDatasetId, statusFilter, labelFilter, search, casePageSize, cases.length]);

  function toggleSelectAll() {
    setSelectedCaseIds(allTestableSelected ? [] : testableCaseIds);
  }

  return (
    <main className="flex min-h-screen bg-slate-100 text-slate-950">
      <Sidebar />
      <section className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><Activity className="h-4 w-4" />Prompt Regression</div>
              <h1 className="text-2xl font-bold tracking-tight">评测工作台</h1>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => run('selected')} disabled={running} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60"><Play className="h-4 w-4" />运行选中</button>
              <button onClick={() => run('filtered')} disabled={running} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">运行筛选</button>
              <button onClick={() => run('all')} disabled={running} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">运行全部</button>
              <button onClick={() => loadBase(true)} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700"><RefreshCcw className="h-4 w-4" /></button>
            </div>
          </div>
        </header>

        <div className="px-5 py-5 md:px-8">
          <section className="mb-5 grid gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-slate-500">选中的 Prompt</div>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">{selectedPromptList.length} 个</span>
              </div>
              {selectedPromptList.length === 0 ? (
                <div className="mt-2 text-xl font-black text-slate-950">未选择</div>
              ) : (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {selectedPromptList.map((prompt) => (
                    <span
                      key={prompt.id}
                      title={prompt.name}
                      className={`max-w-full truncate rounded-lg px-2 py-1 text-xs font-bold ${prompt.id === selectedPromptId ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}
                    >
                      {prompt.name}
                    </span>
                  ))}
                </div>
              )}
              <div className="mt-2 text-xs text-slate-500">当前编辑：{selectedPrompt?.name || '未选择'}</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-bold text-slate-500">当前 Dataset</div>
              <div className="mt-2 truncate text-xl font-black text-slate-950">{selectedDataset?.name || '未选择'}</div>
              <div className="mt-1 text-xs text-slate-500">可测试 {stats.ready} / 总计 {stats.total}</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-slate-500">选中的模型</div>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">{selectedModelLabels.length} 个</span>
              </div>
              {selectedModelLabels.length === 0 ? (
                <div className="mt-2 text-xl font-black text-slate-950">未选择</div>
              ) : (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {selectedModelLabels.map((item) => (
                    <span
                      key={item.key}
                      title={`${item.vendor} · ${item.name}`}
                      className="max-w-full truncate rounded-lg bg-slate-100 px-2 py-1 text-xs font-bold text-slate-700"
                    >
                      {item.name}
                    </span>
                  ))}
                </div>
              )}
              <div className="mt-2 text-xs text-slate-500">Prompt {selectedPromptIds.length || 0} 个 × 模型 {selectedModelLabels.length} 个 / 并发 {concurrency} × / 重试 {retryCount} 次 / 思考 {REASONING_EFFORT_OPTIONS.find((item) => item.id === reasoningEffort)?.label}</div>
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
              parseFailed: runningMeta.parseFailedCases || 0,
              failed: 0,
            };
            const done = Math.min(progress.total, progress.completed);
            const percent = progress.total > 0 ? Math.round((done / progress.total) * 100) : 0;
            const failureTotal = progress.mismatched + progress.parseFailed + progress.failed;
            return (
              <div className="mb-5 overflow-hidden rounded-2xl border border-blue-200 bg-white shadow-sm">
                <div className="flex flex-col gap-4 p-4 xl:flex-row xl:items-center xl:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold uppercase tracking-wide text-blue-700">正在运行评测</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">
                      {runningMeta.totalRuns || 1} 组 Run · {progress.total} 个 case 调用 · 已完成 {done} / {progress.total}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">并发 {concurrency} × / 重试 {retryCount} 次 / 已运行 {elapsedSeconds}s</div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center text-xs font-bold text-slate-600 md:grid-cols-6">
                    <div className="rounded-xl bg-slate-50 px-3 py-2"><div className="text-lg text-slate-950">{progress.total}</div><div>总数</div></div>
                    <div className="rounded-xl bg-blue-50 px-3 py-2 text-blue-700"><div className="text-lg">{done}</div><div>完成</div></div>
                    <div className="rounded-xl bg-amber-50 px-3 py-2 text-amber-700"><div className="text-lg">{progress.running}</div><div>运行中</div></div>
                    <div className="rounded-xl bg-slate-50 px-3 py-2"><div className="text-lg text-slate-950">{progress.pending}</div><div>待运行</div></div>
                    <div className="rounded-xl bg-emerald-50 px-3 py-2 text-emerald-700"><div className="text-lg">{progress.matched}</div><div>命中</div></div>
                    <div className="rounded-xl bg-rose-50 px-3 py-2 text-rose-700"><div className="text-lg">{failureTotal}</div><div>失败</div></div>
                  </div>
                </div>
                {promptProgress.length > 1 && (
                  <div className="border-t border-slate-100 bg-white px-4 py-3">
                    <div className="mb-2 text-xs font-bold text-slate-500">各 Prompt 实时准确率</div>
                    <div className="grid gap-2 md:grid-cols-2">
                      {promptProgress.map((item) => {
                        const judged = item.matched + item.mismatched;
                        const acc = judged > 0 ? Math.round((item.matched / judged) * 100) : null;
                        return (
                          <div key={item.key} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0 truncate text-sm font-semibold text-slate-900" title={item.promptName}>{item.promptName}</div>
                              <div className={`shrink-0 text-base font-bold ${acc === null ? 'text-slate-400' : acc >= 60 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                {acc === null ? '—' : `${acc}%`}
                              </div>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-semibold text-slate-500">
                              {item.model && <span className="truncate" title={item.model}>{item.model}</span>}
                              <span className="text-emerald-600">命中 {item.matched}</span>
                              <span className="text-rose-600">不命中 {item.mismatched}</span>
                              {(item.parseFailed + item.failed) > 0 && <span className="text-amber-600">异常 {item.parseFailed + item.failed}（不计权重）</span>}
                              <span>已判定 {judged}{item.total ? ` / ${item.total}` : ''}</span>
                            </div>
                          </div>
                        );
                      })}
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
            const anomalies = finishedResult.parseFailed + finishedResult.failed;
            const resultHref = finishedResult.datasetId ? `/runs?datasetId=${finishedResult.datasetId}` : '/runs';
            if (finishedCollapsed) {
              return (
                <div className="mb-5 flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-white px-4 py-2.5 shadow-sm">
                  <div className="flex min-w-0 items-center gap-2 text-sm">
                    <span className="inline-flex h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                    <span className="font-semibold text-slate-900">本次评测已完成</span>
                    <span className="truncate text-slate-500">整体准确率 {overallAcc === null ? '—' : `${overallAcc}%`}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Link href={resultHref} prefetch className="text-sm font-bold text-blue-600 transition hover:text-blue-700">查看结果</Link>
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
              <div className="mb-5 overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-sm">
                <div className="flex flex-col gap-4 p-4 xl:flex-row xl:items-center xl:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold uppercase tracking-wide text-emerald-700">本次评测已完成</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">
                      {finishedResult.totalRuns} 组 Run · {finishedResult.total} 个 case 调用 · 整体准确率 {overallAcc === null ? '—' : `${overallAcc}%`}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {finishedResult.datasetName ? `${finishedResult.datasetName} · ` : ''}命中 {finishedResult.matched} · 不命中 {finishedResult.mismatched}{anomalies > 0 ? ` · 异常 ${anomalies}（不计权重）` : ''}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Link href={resultHref} prefetch className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-blue-700">
                      <BarChart3 className="h-4 w-4" />查看运行结果
                    </Link>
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
                    <div className="mb-2 text-xs font-bold text-slate-500">各 Prompt 准确率</div>
                    <div className="grid gap-2 md:grid-cols-2">
                      {finishedResult.promptProgress.map((item) => {
                        const judged = item.matched + item.mismatched;
                        const acc = judged > 0 ? Math.round((item.matched / judged) * 100) : null;
                        return (
                          <div key={item.key} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0 truncate text-sm font-semibold text-slate-900" title={item.promptName}>{item.promptName}</div>
                              <div className={`shrink-0 text-base font-bold ${acc === null ? 'text-slate-400' : acc >= 60 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                {acc === null ? '—' : `${acc}%`}
                              </div>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-semibold text-slate-500">
                              {item.model && <span className="truncate" title={item.model}>{item.model}</span>}
                              <span className="text-emerald-600">命中 {item.matched}</span>
                              <span className="text-rose-600">不命中 {item.mismatched}</span>
                              {(item.parseFailed + item.failed) > 0 && <span className="text-amber-600">异常 {item.parseFailed + item.failed}（不计权重）</span>}
                              <span>已判定 {judged}{item.total ? ` / ${item.total}` : ''}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          <section className="grid gap-5 xl:grid-cols-[360px_minmax(0,1fr)]">
            <aside className="space-y-4 pb-6 xl:pr-1">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h2 className="mb-4 font-bold">运行配置</h2>
                <div className="space-y-4">
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Prompt</div>
                      <Badge tone="blue">{selectedPrompt ? selectedGroup?.name || selectedPrompt.groupName || '未分组' : '未选择'}</Badge>
                    </div>
                    {groups.length === 0 ? (
                      <div className="rounded-lg bg-slate-100 px-2 py-2 text-xs text-slate-500">暂无 Prompt 分组，请先到 Prompt 管理中新建分组。</div>
                    ) : (
                      <select
                        value={selectedPromptGroup}
                        onChange={(e) => {
                          const groupId = e.target.value;
                          setSelectedGroupId(groupId);
                          const firstPrompt = promptsByGroup.find((item) => item.id === groupId)?.prompts[0];
                          if (firstPrompt) selectPrompt(firstPrompt.id);
                        }}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold"
                      >
                        {groups.map((group) => {
                          const count = promptsByGroup.find((item) => item.id === group.id)?.prompts.length || 0;
                          return (
                            <option key={group.id} value={group.id}>
                              {group.name}（{count} 个 Prompt）
                            </option>
                          );
                        })}
                      </select>
                    )}
                    {selectedGroup?.description && (
                      <div className="mt-1.5 truncate text-[11px] text-slate-400" title={selectedGroup.description}>{selectedGroup.description}</div>
                    )}

                    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-2.5 py-2">
                        <div>
                          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">选择 Prompt</div>
                          <div className="mt-0.5 text-[11px] text-slate-400">每个 Prompt 就是一个版本，可多选做矩阵对比。</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const groupPrompts = promptsByGroup.find((group) => group.id === selectedPromptGroup)?.prompts || [];
                            const allChecked = groupPrompts.length > 0 && groupPrompts.every((prompt) => selectedPromptIds.includes(prompt.id));
                            setSelectedPromptIds((current) => allChecked
                              ? current.filter((id) => !groupPrompts.some((prompt) => prompt.id === id))
                              : Array.from(new Set([...current, ...groupPrompts.map((prompt) => prompt.id)])));
                          }}
                          className="rounded-md border border-blue-100 bg-blue-50 px-2 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-100"
                        >
                          切换全选
                        </button>
                      </div>
                      <div className="max-h-40 overflow-auto p-2">
                        {promptsByGroup.find((group) => group.id === selectedPromptGroup)?.prompts.map((prompt) => {
                          const checked = selectedPromptIds.includes(prompt.id);
                          const active = selectedPromptId === prompt.id;
                          return (
                            <div key={prompt.id} className={`flex min-h-9 items-center gap-2 rounded-md px-2 py-1.5 text-xs ${checked ? 'bg-white ring-1 ring-blue-100' : 'hover:bg-white'}`}>
                              <input
                                type="checkbox"
                                className="h-3.5 w-3.5"
                                checked={checked}
                                onChange={() => togglePrompt(prompt.id)}
                                aria-label={`选择 ${prompt.name} 参与评测`}
                              />
                              <button type="button" onClick={() => selectPrompt(prompt.id)} className="min-w-0 flex-1 text-left">
                                <span className="block truncate font-semibold text-slate-800">{prompt.name}</span>
                                <span className="block truncate text-[10px] text-slate-400">{active ? '当前编辑' : '点击切换到编辑区'}</span>
                              </button>
                            </div>
                          );
                        })}
                        {(promptsByGroup.find((group) => group.id === selectedPromptGroup)?.prompts.length || 0) === 0 && (
                          <div className="rounded-lg border border-dashed border-slate-200 bg-white p-3 text-xs text-slate-500">该分组暂无 Prompt。</div>
                        )}
                      </div>
                    </div>
                  </div>

                  <label className="block text-xs font-bold text-slate-500">
                    Dataset
                    <select
                      value={selectedDatasetId}
                      onChange={(e) => setSelectedDatasetId(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold"
                    >
                      <option value="">请选择 Dataset</option>
                      {datasets.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                  </label>

                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div className="text-xs font-bold text-slate-500">模型配置</div>
                      <Badge tone="blue">{selectedModels.length} 已选</Badge>
                    </div>
                    <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
                      {(['codex', 'claude'] as Provider[]).map((item) => (
                        <button
                          key={item}
                          type="button"
                          onClick={() => {
                            setProvider(item);
                          }}
                          className={`rounded-md px-3 py-1.5 text-xs font-bold transition ${provider === item ? 'bg-white text-slate-950 shadow-sm ring-1 ring-slate-200' : 'text-slate-500 hover:text-slate-900'}`}
                        >
                          {providerLabel(item)}
                        </button>
                      ))}
                    </div>

                    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-2.5 py-2">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">参与评测模型</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setShowAddModel((v) => !v)}
                            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-50"
                          >
                            {showAddModel ? '取消' : '+ 添加模型'}
                          </button>
                          {modelCatalog[provider].length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const providerModels = modelCatalog[provider].map((item) => item.id);
                                const allChecked = providerModels.every((id) => selectedModels.some((selected) => selected.provider === provider && selected.model === id));
                                setSelectedModels((current) => allChecked
                                  ? current.filter((selected) => selected.provider !== provider)
                                  : [
                                      ...current.filter((selected) => selected.provider !== provider),
                                      ...providerModels.map((id) => ({ provider, model: id })),
                                    ]);
                              }}
                              className="rounded-md border border-blue-100 bg-blue-50 px-2 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-100"
                            >
                              切换全选
                            </button>
                          )}
                        </div>
                      </div>

                      {showAddModel && (
                        <div className="flex items-center gap-1.5 border-b border-slate-200 bg-white px-2.5 py-2">
                          <input
                            value={newModelName}
                            onChange={(e) => setNewModelName(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addModel(); } }}
                            placeholder={`${providerLabel(provider)} 模型 ID，如 openai-gpt-5.5`}
                            className="h-8 min-w-0 flex-1 rounded-md border border-slate-200 px-2 font-mono text-xs outline-none focus:border-blue-500"
                          />
                          <button type="button" onClick={addModel} disabled={!newModelName.trim()} className="h-8 shrink-0 rounded-md bg-slate-900 px-2.5 text-[11px] font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">添加</button>
                        </div>
                      )}

                      <div className="max-h-36 overflow-auto p-2">
                        {modelCatalog[provider].length === 0 ? (
                          <div className="rounded-md border border-dashed border-slate-200 bg-white px-3 py-4 text-center text-[11px] leading-5 text-slate-400">
                            暂无模型配置
                            <br />
                            点击上方「+ 添加模型」填写模型 ID
                          </div>
                        ) : modelCatalog[provider].map((item) => {
                          const checked = selectedModels.some((selected) => selected.provider === provider && selected.model === item.id);
                          return (
                            <div key={item.id} className={`group flex min-h-8 items-center gap-2 rounded-md px-2 py-1.5 text-xs ${checked ? 'bg-white ring-1 ring-blue-100' : 'hover:bg-white'}`}>
                              <input type="checkbox" className="h-3.5 w-3.5" checked={checked} onChange={() => toggleMatrixModel(provider, item.id)} />
                              <span className="min-w-0 flex-1 truncate font-mono font-medium text-slate-700" title={item.id}>{item.name}</span>
                              <button
                                type="button"
                                onClick={() => removeModel(provider, item.id)}
                                className="shrink-0 rounded px-1 text-[11px] font-bold text-slate-300 opacity-0 transition hover:text-rose-600 group-hover:opacity-100"
                                title="删除该模型配置"
                              >
                                删除
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    <div className="mt-2 text-[11px] leading-4 text-slate-500">
                      {selectedModels.length === 0
                        ? '尚未选择模型，请先添加并勾选要参与评测的模型。'
                        : '将按 Prompt × 模型生成多次 Run。'}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="text-xs font-bold text-slate-500">
                      并发
                      <select value={concurrency} onChange={(e) => setConcurrency(Number(e.target.value))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5">
                        <option>1</option>
                        <option>3</option>
                        <option>5</option>
                        <option>10</option>
                      </select>
                    </label>
                    <label className="text-xs font-bold text-slate-500">
                      重试
                      <select value={retryCount} onChange={(e) => setRetryCount(Number(e.target.value))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5">
                        <option>0</option>
                        <option>1</option>
                        <option>2</option>
                      </select>
                    </label>
                  </div>

                  <label className="mt-3 block text-xs font-bold text-slate-500">
                    思考程度
                    <select
                      value={reasoningEffort}
                      onChange={(e) => setReasoningEffort(e.target.value as ReasoningEffort)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-medium text-slate-700"
                    >
                      {REASONING_EFFORT_OPTIONS.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                    <span className="mt-1 block text-[11px] font-medium leading-4 text-slate-400">
                      {REASONING_EFFORT_OPTIONS.find((item) => item.id === reasoningEffort)?.note}
                      {reasoningEffort !== 'default' ? '；已自动放宽输出 token 上限，避免思考挤占最终答案' : ''}
                    </span>
                  </label>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="font-bold">System Prompt</h2>
                  <div className="flex items-center gap-2">
                    {selectedPrompt && systemPrompt !== (selectedPrompt.draftSystemPrompt || defaultSystemPrompt) && <Badge tone="amber">未保存</Badge>}
                    <Badge tone="blue">{selectedPrompt ? selectedPrompt.name : '未选择'}</Badge>
                    <span className="rounded-lg bg-slate-100 px-2 py-1 font-mono text-xs font-bold text-slate-500">{systemPrompt.length.toLocaleString()} 字符</span>
                  </div>
                </div>
                <textarea value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} className="h-56 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-5 outline-none focus:border-blue-500" />
                <div className="mt-3 flex items-center justify-between gap-2">
                  <a href={selectedPromptId ? `/prompts?promptId=${selectedPromptId}` : '/prompts'} className="text-xs font-bold text-blue-600 hover:text-blue-700">在 Prompt 管理中编辑 →</a>
                  <button
                    onClick={() => savePrompt()}
                    disabled={!selectedPromptId || savingPrompt}
                    className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {savingPrompt ? '保存中…' : '保存到该 Prompt'}
                  </button>
                </div>
              </div>
            </aside>

            <section className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div>
                    <h2 className="font-bold">筛选 Case</h2>
                    <p className="text-xs text-slate-500">筛选条件会用于“运行筛选”和 Case List 展示。</p>
                  </div>
                  <button onClick={() => loadCases().catch((err) => setMessage(err.message))} className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white">应用筛选</button>
                </div>
                <div className="grid gap-3 lg:grid-cols-[1fr_180px_180px]">
                  <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5"><Search className="h-4 w-4 text-slate-400" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索 case_id / 描述" className="w-full bg-transparent text-sm outline-none" /></div>
                  <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold"><option value="">全部状态</option><option value="ready">可测试</option><option value="missing_label">缺答案</option><option value="missing_json">缺 JSON</option><option value="invalid_json">JSON 异常</option><option value="invalid_label">标签异常</option></select>
                  <select value={labelFilter} onChange={(e) => setLabelFilter(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold"><option value="">全部标签</option><option value="goodcase">goodcase</option><option value="badcase">badcase</option></select>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-bold">Case List</h2>
                    <p className="text-sm text-slate-500">只有可测试且有 JSON + CSV 答案的 case 会参与评测。</p>
                  </div>
                  <div className="flex flex-shrink-0 items-center gap-2">
                    <button onClick={toggleSelectAll} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">{allTestableSelected ? '清空' : '全选'}</button>
                    <Badge>{selectedCaseIds.length} 已选</Badge>
                  </div>
                </div>
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="whitespace-nowrap px-3 py-3">选择</th>
                        <th className="whitespace-nowrap px-3 py-3">case_id</th>
                        <th className="whitespace-nowrap px-3 py-3">标签</th>
                        <th className="whitespace-nowrap px-3 py-3">状态</th>
                        <th className="px-3 py-3">说明</th>
                        <th className="whitespace-nowrap px-3 py-3">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedCases.map((item) => {
                        const statusMeta = getCaseStatusMeta(item.status);
                        return (
                          <tr key={item.id} className="border-t border-slate-200">
                            <td className="px-3 py-3"><input type="checkbox" disabled={!item.testable} checked={selectedCaseIds.includes(item.id)} onChange={() => toggleCase(item.id)} /></td>
                            <td className="whitespace-nowrap px-3 py-3 font-mono font-semibold">{item.caseId}</td>
                            <td className="whitespace-nowrap px-3 py-3">{item.csvLabel ? <Badge tone={item.csvLabel === 'goodcase' ? 'green' : 'red'}>{item.csvLabel}</Badge> : '-'}</td>
                            <td className="whitespace-nowrap px-3 py-3"><Badge tone={statusMeta.tone}>{statusMeta.label}</Badge></td>
                            <td className="max-w-xs truncate px-3 py-3 text-slate-500">{item.csvDescription || '-'}</td>
                            <td className="whitespace-nowrap px-3 py-3"><button disabled={!item.testable || running} onClick={() => run('single', item.id)} className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-bold disabled:opacity-40">运行</button></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {cases.length === 0 && <div className="p-8 text-center text-sm text-slate-500">暂无 case，请先到 Dataset 管理页导入 JSON 和 CSV。</div>}
                </div>
                {cases.length > 0 && (
                  <div className="mt-3 flex flex-col gap-3 border-t border-slate-100 pt-3 text-sm text-slate-600 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-500">每页</span>
                      <select
                        value={casePageSize}
                        onChange={(e) => setCasePageSize(Number(e.target.value))}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm font-bold text-slate-700"
                      >
                        <option value={20}>20</option>
                        <option value={50}>50</option>
                        <option value={100}>100</option>
                      </select>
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
