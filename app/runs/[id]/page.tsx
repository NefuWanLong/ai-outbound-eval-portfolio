'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, BarChart3, ChevronDown, ChevronRight, RefreshCcw, Pencil, Check, X, Plus, Trash2 } from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import { Select } from '@/components/Select';
import { RunItemDetailView, SkippedBadge, VerdictBadge, InFlightBadge, isItemInFlight, itemVerdictCode, type RunItemDetailData, type RunSummary } from '@/components/RunItemDetail';
import { VERDICT_CODES, VERDICT_META } from '@/lib/verdict';
import AppendModal from '@/components/AppendModal';
import { isLocalMockMode, mockCases, mockModels, mockPrompts, mockRuns } from '@/lib/mock-data';

const SEVERITY_OPTIONS = [
  { value: '', label: '全部严重度' },
  { value: '高', label: '高' },
  { value: '中', label: '中' },
  { value: '低', label: '低' },
];
/** 结果筛选 = 五态判定码（1 通过 / 0 不通过 / -1 无法判断 / / 无法评测 / ! 运行失败）+ 运行中（尚未出结论） */
const IN_FLIGHT_FILTER = '__inflight__';
/** 「未参与本次运行」：数据集里存在、但本次 run 没跑的 case（run 范围限定 / 数据集后来新增） */
const UNPARTICIPATED_FILTER = '__unparticipated__';
const PAGE_SIZES = [20, 50, 100];
/** run item 状态的中文文案（case_id 列下方的小字；原来直接显示英文 pending / completed） */
const ITEM_STATUS_LABEL: Record<string, string> = {
  pending: '待运行',
  running: '运行中',
  retrying: '重试中',
  completed: '已完成',
  failed: '运行失败',
  parse_failed: '解析失败',
  skipped: '未执行',
};

type Run = RunSummary & {
  name?: string | null;
  matrixBatchId?: string | null;
  totalCases: number;
  testableCases: number;
  actualRunCases: number;
  matchedCases: number;
  mismatchedCases: number;
  /** 无法判断（-1）：评审跑通但信息不足，不计入通过率 */
  undecidedCases: number;
  /** 无法评测（/）：评审判定无法评测 + 无可评对象（按评测标准无法评测，不是失败），不计入通过率 */
  unscorableCases: number;
  /** `/` 中评审明确判定「不可评测」的数（正式结论，不是失败） */
  judgeUnscorableCases: number;
  /** `/` 中评判对象为空（生成模型无输出 / case 无原始回复）的数 */
  noEvalTargetCases: number;
  /** 运行失败（!）：模型调用失败 + 评审无输出 + 解析失败，不计入通过率 */
  runFailedCases: number;
  /** `!` 中生成模型调用失败的数 */
  generatorApiFailedCases: number;
  /** `!` 中评测模型调用失败的数 */
  judgeApiFailedCases: number;
  /** `!` 中评审没有任何输出的数 */
  judgeEmptyOutputCases: number;
  /** `!` 中真正的解析失败（评审有输出但解析不出判定码） */
  parseFailedCases: number;
  apiFailedCases: number;
  skippedCases: number;
  /** 停止运行后未执行的 case 数（status='skipped' 的 run item） */
  skippedItems: number;
  skippedSummary: Record<string, number>;
  accuracy: number | null;
  manualMatchedCases: number;
  manualMismatchedCases: number;
  manualAccuracy: number | null;
  /** 运行人姓名（成员表 display_name；无则回退登录名 createdBy） */
  creatorName?: string | null;
  /** 数据集中未参与本次运行的 case（run 范围限定 / 数据集后来新增造成的差集） */
  unparticipatedCases?: UnparticipatedCase[];
  unparticipatedCount?: number;
}

/** 数据集里存在、但本次 run 没跑的 case 的展示结构（后端 mapUnparticipatedCase 输出） */
type UnparticipatedCase = {
  id: string;
  caseId: string;
  severity: string | null;
  problemTypes: string[];
  labelComment: string | null;
  expectedBehavior: string | null;
  originalText: string | null;
  userPrompt: string | null;
  testable: boolean;
  caseStatus: string | null;
};

function Badge({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'purple' }) {
  const cls = { slate: 'bg-slate-100 text-slate-600', green: 'bg-emerald-50 text-emerald-700', red: 'bg-rose-50 text-rose-600', amber: 'bg-amber-50 text-amber-700', blue: 'bg-blue-50 text-blue-700', purple: 'bg-violet-50 text-violet-700' }[tone];
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold ${cls}`}>{children}</span>;
}

function formatPassRate(value: number | null) {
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

function snippet(value: string | null | undefined, max = 120) {
  if (!value) return '-';
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length > max ? `${normalized.slice(0, max)}...` : normalized;
}

function lastTurnInput(item: RunItemDetailData): string {
  const messages = Array.isArray(item.messages) ? item.messages as { role?: unknown; content?: unknown }[] : [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (String(message?.role || 'user').toLowerCase() === 'assistant') continue;
    const content = typeof message?.content === 'string'
      ? message.content
      : Array.isArray(message?.content)
        ? message.content.map((part) => typeof part === 'string' ? part : String((part as { text?: unknown })?.text || '')).join(' ')
        : '';
    if (content.trim()) return content.trim();
  }
  const targetTurn = item.targetTurn && typeof item.targetTurn === 'object' ? item.targetTurn as Record<string, unknown> : null;
  return typeof targetTurn?.user_prompt === 'string' ? targetTurn.user_prompt.trim() : '';
}

export default function RunDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const [runId, setRunId] = useState('');
  const [run, setRun] = useState<Run | null>(null);
  const [items, setItems] = useState<RunItemDetailData[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [severityFilter, setSeverityFilter] = useState('');
  const [manualFilter, setManualFilter] = useState('');
  const [problemTypeFilter, setProblemTypeFilter] = useState('');
  const [caseIdFilter, setCaseIdFilter] = useState('');
  const [problemTypesDict, setProblemTypesDict] = useState<{ value: string; label: string }[]>([]);

  const [isEditing, setIsEditing] = useState(false);
  const [newName, setNewName] = useState('');
  const [updatingName, setUpdatingName] = useState(false);
  const [showAppendModal, setShowAppendModal] = useState(false);
  /** 批量重跑失败用例进行中（按 run 记，避免重复点击） */
  const [rerunningFailed, setRerunningFailed] = useState(false);
  /** 整批重跑进行中（重新跑当前批次全部 case） */
  const [rerunningAll, setRerunningAll] = useState(false);
  /** 单行重跑进行中的 case id 集合 */
  const [rerunningCaseIds, setRerunningCaseIds] = useState<Set<string>>(new Set());
  const [deletingCaseIds, setDeletingCaseIds] = useState<Set<string>>(new Set());
  /** 批量重跑已发起、后台还在跑：期间自动轮询刷新（run 变回非 running 时停止） */
  const [watchingRerun, setWatchingRerun] = useState(false);
  /** 重跑结果的非阻塞行内提示（替代逐个 alert）：成功不打断，只提示警告/错误，6 秒自动消失 */
  const [rerunNotice, setRerunNotice] = useState<{ tone: 'success' | 'warn' | 'error'; text: string } | null>(null);
  useEffect(() => {
    if (!rerunNotice) return;
    const timer = window.setTimeout(() => setRerunNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [rerunNotice]);

  // 「运行所有失败 case」是后台异步执行的：发起后每 3s 刷一次详情，直到 run 不再是 running。
  // 这也是用户看到「pending → 运行中 → 出结果」实时变化的来源。
  // sawRunningRef：刚发起时 run 还是旧的 completed，必须先观察到一次 running，
  // 之后变回非 running 才算「整批完成」，避免一发起就误报完成。
  const sawRunningRef = useRef(false);
  const runIsRunning = run?.status === 'running' || run?.status === 'pending';
  useEffect(() => {
    if (!watchingRerun || !runId) return;
    if (runIsRunning) {
      sawRunningRef.current = true;
      const timer = window.setInterval(() => { loadDetail(runId, true); }, 3000);
      return () => window.clearInterval(timer);
    }
    if (sawRunningRef.current) {
      sawRunningRef.current = false;
      setWatchingRerun(false);
      setRerunNotice({ tone: 'success', text: '批量重新运行完成，列表结果已刷新。仍失败/不可修复的 case 可在列表里按原因排查。' });
    }
  }, [watchingRerun, runIsRunning, runId]);

  useEffect(() => {
    if (run) {
      setNewName(run.name || '');
    }
  }, [run]);

  const handleSaveName = async () => {
    if (!run) return;
    setUpdatingName(true);
    try {
      const batchKey = run.matrixBatchId || run.id;
      const res = await fetch(`/api/run-batches/${batchKey}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName })
      });
      if (!res.ok) throw new Error('重命名失败');
      setIsEditing(false);
      loadDetail();
    } catch (err) {
      alert(err instanceof Error ? err.message : '重命名失败');
    } finally {
      setUpdatingName(false);
    }
  };

  // 获取全局问题分类字典
  useEffect(() => {
    fetch('/api/problem-types')
      .then((r) => r.json())
      .then((d) => {
        if (d && Array.isArray(d.problemTypes)) {
          const options = d.problemTypes.map((pt: any) => ({
            value: pt.display || pt.code,
            label: pt.display || `${pt.code}｜${pt.name}`
          }));
          setProblemTypesDict(options);
        }
      })
      .catch(() => {});
  }, []);

  const [selectedItem, setSelectedItem] = useState<RunItemDetailData | null>(null);
  // Esc 关闭 Case 详情抽屉（核验时单手操作更顺手）
  useEffect(() => {
    if (!selectedItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedItem(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedItem]);
  const [pageSize, setPageSize] = useState(20);
  const [page, setPage] = useState(1);
  /** 深链参数 ?case=：加载完成后自动打开该 case 详情（来自结果汇总「按 Case」视图的跳转） */
  const [deepLinkCase, setDeepLinkCase] = useState('');
  const deepLinkApplied = useRef(false);
  /** 「运行模型与配置」「Prompt / Dataset」两张说明卡默认收起，点击标题展开 */
  const [metaOpen, setMetaOpen] = useState<{ models: boolean; promptDataset: boolean }>({ models: false, promptDataset: false });

  useEffect(() => { params.then(({ id }) => setRunId(id)); }, [params]);

  // 读取深链 ?case=（只读一次；不参与筛选/分页，避免改变列表视图）
  useEffect(() => {
    const target = new URLSearchParams(window.location.search).get('case');
    if (target) setDeepLinkCase(target);
  }, []);

  async function loadDetail(id = runId, silent = false) {
    if (!id) return;
    // silent：轮询刷新用，不显示整页「加载中」，避免每 3 秒闪一次
    if (!silent) setLoading(true);
    setMessage('');
    try {
      if (isLocalMockMode() && id.startsWith('mock-run-')) {
        const source = mockRuns.find((item) => item.id === id) || mockRuns[0];
        const sourceCases = mockCases(source.dataset_id);
        const localRun = {
          id: source.id,
          name: source.name,
          matrixBatchId: source.batch_key,
          datasetId: source.dataset_id,
          datasetName: source.dataset_name,
          promptId: source.prompt_id,
          promptName: source.prompt_name,
          versionName: source.version_name,
          model: source.model,
          status: source.status,
          totalCases: source.actual_run_cases,
          testableCases: source.actual_run_cases,
          actualRunCases: source.actual_run_cases,
          matchedCases: source.matched_cases,
          mismatchedCases: source.mismatched_cases,
          undecidedCases: 3,
          unscorableCases: 0,
          judgeUnscorableCases: 0,
          noEvalTargetCases: 0,
          runFailedCases: source.parse_failed_cases + source.api_failed_cases,
          generatorApiFailedCases: 1,
          judgeApiFailedCases: 0,
          judgeEmptyOutputCases: 0,
          parseFailedCases: source.parse_failed_cases,
          apiFailedCases: source.api_failed_cases,
          skippedCases: 0,
          skippedItems: 0,
          skippedSummary: {},
          accuracy: source.matched_cases / (source.matched_cases + source.mismatched_cases),
          manualMatchedCases: source.matched_cases,
          manualMismatchedCases: source.mismatched_cases,
          manualAccuracy: source.matched_cases / (source.matched_cases + source.mismatched_cases),
          startedAt: source.started_at,
          finishedAt: source.finished_at,
          creatorName: source.creator_display_name,
          unparticipatedCases: [],
          unparticipatedCount: 0,
        } as unknown as Run;
        const localItems = sourceCases.map((item, index) => ({
          id: `mock-item-${source.id}-${index + 1}`,
          caseId: item.sampleId,
          sampleId: item.sampleId,
          messages: item.messages,
          targetTurn: item.targetTurn,
          problemTypes: item.problemTypes,
          severity: item.severity,
          labelComment: item.labelComment,
          expectedBehavior: item.expectedBehavior,
          status: index > 15 ? 'failed' : 'completed',
          matched: index % 11 !== 0,
          judgeVerdict: index % 11 === 0 ? '0' : '1',
          judgeVerdictCode: index % 11 === 0 ? '0' : '1',
          judgeOutput: index % 11 === 0 ? '0：未通过。AI 未回答用户当前问题。' : '1：通过。',
          rawModelOutput: index % 11 === 0 ? '用户明确询问联系方式，但回答转向课程介绍。' : '回答符合当前问题。',
          generatorOutput: item.targetTurn.original_text,
          originalText: item.targetTurn.original_text,
          errorMessage: index > 15 ? '本地模拟：评测模型返回超时后重试失败' : null,
          latencyMs: 680 + index * 13,
          manualVerdictCode: null,
          manualComment: null,
          expectedLabel: '1',
          predictedLabel: index % 11 === 0 ? '0' : '1',
          retryAttempts: 0,
        }));
        setRun(localRun);
        setItems(localItems as unknown as RunItemDetailData[]);
        return;
      }
      const response = await fetch(`/api/runs/${id}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '加载运行详情失败');
      setRun(data.run);
      setItems(data.items || []);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '加载运行详情失败');
    } finally {
      if (!silent) setLoading(false);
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

  // 重测覆盖后 loadDetail() 重建了 items，同步更新抽屉里打开的 case，避免显示旧结果
  useEffect(() => {
    if (!selectedItem) return;
    const fresh = items.find((item) => item.id === selectedItem.id || item.caseId === selectedItem.caseId);
    if (fresh && fresh !== selectedItem) setSelectedItem(fresh);
  }, [items, selectedItem]);

  const problemTypeOptions = useMemo(() => {
    const options = [...problemTypesDict];
    const existingValues = new Set(options.map((o) => o.value));
    const uniqueInItems = new Set<string>();
    items.forEach((item) => {
      if (item.problemTypes && Array.isArray(item.problemTypes)) {
        item.problemTypes.forEach((pt) => {
          if (pt && !existingValues.has(pt)) {
            uniqueInItems.add(pt);
          }
        });
      }
    });
    uniqueInItems.forEach((pt) => {
      options.push({ value: pt, label: pt });
    });
    return [{ value: '', label: '全部问题类型' }, ...options];
  }, [problemTypesDict, items]);

  // 未参与本次运行的 case（数据集差集）；支持严重度 / 问题类型 / case_id 筛选
  const unparticipatedCases = useMemo(() => run?.unparticipatedCases ?? [], [run]);
  const normalizedCaseIdFilter = caseIdFilter.trim().toLowerCase();
  const filteredUnparticipated = useMemo(() => unparticipatedCases.filter((c) => {
    if (normalizedCaseIdFilter && !c.caseId.toLowerCase().includes(normalizedCaseIdFilter)) return false;
    if (severityFilter && c.severity !== severityFilter) return false;
    if (problemTypeFilter) {
      if (!c.problemTypes.some((pt) => pt === problemTypeFilter)) return false;
    }
    return true;
  }), [unparticipatedCases, severityFilter, problemTypeFilter, normalizedCaseIdFilter]);

  // 「运行中」筛选的条数（含排队）：给筛选项实时计数
  const inFlightTotal = items.filter((item) => isItemInFlight(item)).length;

  // 人工核验「一致 / 不一致」的实时计数（口径与行内徽标一致：已核验且与评审判定码比较）
  const manualMatchTotal = useMemo(
    () => items.filter((item) => item.manualVerdictCode !== null && item.manualVerdictCode !== undefined && item.manualVerdictCode === itemVerdictCode(item)).length,
    [items]
  );
  const manualMismatchTotal = useMemo(
    () => items.filter((item) => item.manualVerdictCode !== null && item.manualVerdictCode !== undefined && item.manualVerdictCode !== itemVerdictCode(item)).length,
    [items]
  );

  // 人工核验筛选下拉：带实时数量，与「结果」下拉风格一致
  const manualFilterOptions = useMemo(() => [
    { value: '', label: '全部核验状态' },
    { value: 'verified', label: `已人工核验（${manualMatchTotal + manualMismatchTotal}）` },
    { value: 'match', label: `核验一致（${manualMatchTotal}）` },
    { value: 'mismatch', label: `核验不一致（${manualMismatchTotal}）` },
    { value: 'unverified', label: '未人工核验' },
  ], [manualMatchTotal, manualMismatchTotal]);

  // 结果筛选下拉：五态判定码 + 运行中 + 未参与本次运行（带实时数量，方便用户判断差异规模）
  const statusOptions = useMemo(() => [
    { value: '', label: '全部结果' },
    ...VERDICT_CODES.map((code) => ({ value: code, label: VERDICT_META[code].label })),
    { value: IN_FLIGHT_FILTER, label: `运行中 · 待运行/运行中/重试中${inFlightTotal > 0 ? `（${inFlightTotal}）` : ''}` },
    { value: UNPARTICIPATED_FILTER, label: `未参与本次运行${unparticipatedCases.length > 0 ? `（${unparticipatedCases.length}）` : ''}` },
  ], [inFlightTotal, unparticipatedCases.length]);

  const filteredItems = useMemo(() => items.filter((item) => {
    if (normalizedCaseIdFilter && !item.caseId.toLowerCase().includes(normalizedCaseIdFilter)) return false;
    // 「运行中」筛选：排队 / 运行中 / 重试中的明细（它们没有判定码，不属于任何结果桶）
    if (statusFilter === IN_FLIGHT_FILTER) return isItemInFlight(item);
    // 停止后未执行的 case 不是判定结果，只在「全部结果」里展示（带「停止未执行」标记）
    if (statusFilter && (item.status === 'skipped' || isItemInFlight(item) || itemVerdictCode(item) !== statusFilter)) return false;
    if (severityFilter && item.expectedLabel !== severityFilter && item.predictedLabel !== severityFilter) return false;

    // 人工核验状态筛选（match/mismatch 口径与列表行「人工核验：一致/不一致」徽标一致：
    // 已核验 = manualVerdictCode 非空；一致 = 核验结论与评审判定码相同）
    if (manualFilter === 'verified') {
      if (item.manualVerdictCode === null || item.manualVerdictCode === undefined) return false;
    } else if (manualFilter === 'unverified') {
      if (item.manualVerdictCode !== null && item.manualVerdictCode !== undefined) return false;
    } else if (manualFilter === 'match' || manualFilter === 'mismatch') {
      if (item.manualVerdictCode === null || item.manualVerdictCode === undefined) return false;
      const isMatch = item.manualVerdictCode === itemVerdictCode(item);
      if (manualFilter === 'match' && !isMatch) return false;
      if (manualFilter === 'mismatch' && isMatch) return false;
    }

    // 问题类型筛选
    if (problemTypeFilter) {
      if (!item.problemTypes || !Array.isArray(item.problemTypes)) return false;
      const matches = item.problemTypes.some((pt) => pt === problemTypeFilter);
      if (!matches) return false;
    }

    return true;
  }), [items, statusFilter, severityFilter, manualFilter, problemTypeFilter, normalizedCaseIdFilter]);

  useEffect(() => { setPage(1); }, [statusFilter, severityFilter, manualFilter, problemTypeFilter, caseIdFilter, pageSize]);

  // 「未参与本次运行」视图：同一张表渲染数据集差集，分页与明细列表独立互不影响
  const showUnparticipated = statusFilter === UNPARTICIPATED_FILTER;
  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pagedItems = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredItems.slice(start, start + pageSize);
  }, [filteredItems, currentPage, pageSize]);
  const unparticipatedTotalPages = Math.max(1, Math.ceil(filteredUnparticipated.length / pageSize));
  const unparticipatedPage = Math.min(page, unparticipatedTotalPages);
  const pagedUnparticipated = useMemo(() => {
    const start = (unparticipatedPage - 1) * pageSize;
    return filteredUnparticipated.slice(start, start + pageSize);
  }, [filteredUnparticipated, unparticipatedPage, pageSize]);

  // 「保存并打开下一条」：保存当前核验后，直接打开下一条待人工核验的 case。
  // 待核验 = 未人工核验 + 不是运行中/未执行（这两类没有结论，无法核验）。
  // 查找范围优先当前筛选视图（filteredItems，尊重用户正在看的队列），从当前 case 之后向后找并绕一圈；
  // 视图里没有了再退回全部 items 找一遍；都没有则给非阻塞提示。
  function openNextUnverifiedCase() {
    if (!selectedItem) return;
    const isEligible = (it: RunItemDetailData) =>
      (it.manualVerdictCode === null || it.manualVerdictCode === undefined) &&
      it.status !== 'skipped' &&
      !isItemInFlight(it);
    const pick = (list: RunItemDetailData[]) => {
      const idx = list.findIndex((it) => it.id === selectedItem.id || it.caseId === selectedItem.caseId);
      const start = idx >= 0 ? idx + 1 : 0;
      // 当前这条刚保存完，不再算待核验：从它的下一位开始向后找，末尾绕回开头
      return [...list.slice(start), ...list.slice(0, start)].find(isEligible);
    };
    const next = pick(filteredItems) ?? pick(items);
    if (next) {
      setSelectedItem(next);
      // 背后列表同步翻到该 case 所在页，关闭抽屉后能直接看到这一行
      const idx = filteredItems.findIndex((it) => it.id === next.id || it.caseId === next.caseId);
      if (idx >= 0) setPage(Math.floor(idx / pageSize) + 1);
    } else {
      setRerunNotice({ tone: 'success', text: '当前运行里已没有其他待人工核验的 case 了 🎉' });
    }
  }

  const ms = durationMs(run);
  /** 没有评审结论（判定为「/ 无法评测」）的 case 数：通常是评测 Prompt 不是评审类指令 */
  // 停止运行后被标为 skipped 的 case 从未发起评测，不能算「没有评审结论」
  const noJudgeVerdictCount = items.filter((item) => item.status !== 'skipped' && !item.matchedBy).length;

  /** `/` 无法评测的构成：只列出 > 0 的原因；全部为 0 时给出占位 */
  function unscorableBreakdownText(r: Run): string {
    const parts: string[] = [];
    if (r.judgeUnscorableCases > 0) parts.push(`评审判定无法评测 ${r.judgeUnscorableCases}`);
    if (r.noEvalTargetCases > 0) parts.push(`无可评对象 ${r.noEvalTargetCases}`);
    return parts.length ? parts.join(' / ') : '不计入通过率';
  }
  /** `!` 运行失败的构成：只列出 > 0 的原因 */
  function runFailedBreakdownText(r: Run): string {
    const parts: string[] = [];
    if (r.generatorApiFailedCases > 0) parts.push(`生成模型调用失败 ${r.generatorApiFailedCases}`);
    if (r.judgeApiFailedCases > 0) parts.push(`评测模型调用失败 ${r.judgeApiFailedCases}`);
    if (r.judgeEmptyOutputCases > 0) parts.push(`评审无输出 ${r.judgeEmptyOutputCases}`);
    if (r.parseFailedCases > 0) parts.push(`解析失败 ${r.parseFailedCases}`);
    return parts.length ? parts.join(' / ') : '不计入通过率';
  }
  /** 「评测没有跑通」提示条：针对评审无输出 / 解析失败（评测 Prompt 问题），调用失败由错误信息自解释 */
  const judgeEmptyOrParseFailedCount = items.filter((item) => item.status !== 'skipped' && (item.runFailedReason === 'judge_empty_output' || item.runFailedReason === 'parse_failed')).length;
  const apiFailedCount = items.filter((item) => item.status !== 'skipped' && (item.runFailedReason === 'generator_api_failed' || item.runFailedReason === 'judge_api_failed')).length;
  /** 还在执行中 / 排队中的明细数：run 处于 running 时显示进度条 */
  const inFlightCount = items.filter((item) => item.status === 'running' || item.status === 'retrying').length;
  const pendingCount = items.filter((item) => item.status === 'pending').length;

  return <main className="flex min-h-screen bg-slate-100 text-slate-950"><Sidebar /><section className="min-w-0 flex-1"><header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8"><div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between"><div><Link href="/analytics" prefetch className="mb-3 inline-flex items-center gap-2 text-sm font-bold text-slate-500 hover:text-slate-900"><ArrowLeft className="h-4 w-4" />返回结果汇总</Link><div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><BarChart3 className="h-4 w-4" />Run Detail</div>{isEditing ? (
  <div className="flex items-center gap-1.5 mt-1">
    <input
      type="text"
      value={newName}
      onChange={(e) => setNewName(e.target.value)}
      className="rounded-lg border border-slate-300 px-2.5 py-1 text-sm bg-white text-slate-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
      placeholder="命名该批次..."
      autoFocus
      onKeyDown={(e) => {
        if (e.key === 'Enter') handleSaveName();
        if (e.key === 'Escape') { setIsEditing(false); setNewName(run?.name || ''); }
      }}
    />
    <button
      onClick={handleSaveName}
      disabled={updatingName}
      className="rounded-lg border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50 transition"
    >
      <Check className="h-3.5 w-3.5" />
    </button>
    <button
      onClick={() => { setIsEditing(false); setNewName(run?.name || ''); }}
      className="rounded-lg border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50 transition"
    >
      <X className="h-3.5 w-3.5" />
    </button>
  </div>
) : (
  <div className="flex items-center gap-2 group/title mt-1">
    <h1 className="text-2xl font-bold tracking-tight">{run?.name || '运行详情'}</h1>
    <button
      onClick={() => setIsEditing(true)}
      title="重命名"
      className="opacity-0 group-hover/title:opacity-100 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
    >
      <Pencil className="h-3.5 w-3.5" />
    </button>
  </div>
)}<p className="mt-1 text-sm text-slate-500">列表展示关键 case 结果；点击任意 case 查看 AI/用户对话格式化详情。</p></div><div className="flex flex-wrap gap-2">
  {run && (
    <button
      onClick={() => setShowAppendModal(true)}
      className="inline-flex items-center gap-2 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 transition"
    >
      <Plus className="h-4 w-4 shrink-0" />追加评测
    </button>
  )}
  {run && !runIsRunning && (
    <button
      onClick={async () => {
        if (rerunningAll || watchingRerun) return;
        const total = items.length;
        const skippedCount = items.filter((i) => i.status === 'skipped').length;
        if (!confirm(`确定要重新运行当前批次的全部 ${total} 个 case 吗？\n\n会按本次运行的模型 / Prompt 配置重新评测并覆盖原结果（人工核验记录保留），在后台并发执行，页面会自动刷新进度。\n中途可随时点「强制停止」；${skippedCount > 0 ? `其中 ${skippedCount} 个「停止未执行」的 case 也会一起补跑。` : '数据不完整无法评测的 case 会保持原状态。'}\n整批耗时与正常跑批相当，请确认后继续。`)) return;
        setRerunningAll(true);
        try {
          const res = await fetch(`/api/runs/${runId}/rerun-all`, { method: 'POST' });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || '整批重新运行失败');
          // 接口是异步的：立即返回，后台继续跑；这里进入轮询模式
          sawRunningRef.current = false;
          setWatchingRerun(true);
          loadDetail();
        } catch (err) {
          alert(err instanceof Error ? err.message : '整批重新运行失败');
        } finally {
          setRerunningAll(false);
        }
      }}
      disabled={rerunningAll || watchingRerun}
      title="把当前批次全部 case 按原配置重新评测并覆盖结果（人工核验保留；后台执行，页面自动刷新）"
      className="inline-flex items-center gap-2 whitespace-nowrap rounded-xl border border-violet-200 bg-violet-50 px-4 py-2.5 text-sm font-bold text-violet-700 hover:bg-violet-100 transition disabled:cursor-not-allowed disabled:opacity-60"
    >
      <RefreshCcw className={`h-4 w-4 shrink-0 ${rerunningAll || watchingRerun ? 'animate-spin' : ''}`} />
      {rerunningAll ? '正在发起…' : watchingRerun ? '批量重跑中…' : `重新跑当前批次（${items.length}）`}
    </button>
  )}
  {run && run.runFailedCases > 0 && (
    <button
      onClick={async () => {
        if (rerunningFailed || watchingRerun) return;
        if (!confirm(`确定要运行所有 ${run.runFailedCases} 个失败（!）的 case 吗？\n\n会按本次运行的模型 / Prompt 配置重新评测并覆盖原结果，在后台并发执行，页面会自动刷新进度。\n注意：因 case 数据本身导致失败（如开场白 case 无生成输入）的，重跑仍会失败。`)) return;
        setRerunningFailed(true);
        try {
          const res = await fetch(`/api/runs/${runId}/rerun-failed`, { method: 'POST' });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || '运行失败用例失败');
          // 接口是异步的：立即返回，后台继续跑；这里进入轮询模式
          sawRunningRef.current = false;
          setWatchingRerun(true);
          loadDetail();
        } catch (err) {
          alert(err instanceof Error ? err.message : '运行失败用例失败');
        } finally {
          setRerunningFailed(false);
        }
      }}
      disabled={rerunningFailed || watchingRerun}
      title="把本次运行里所有「! 运行失败」的 case 按原配置重新评测并覆盖结果（后台执行，页面自动刷新）"
      className="inline-flex items-center gap-2 whitespace-nowrap rounded-xl border border-violet-200 bg-violet-50 px-4 py-2.5 text-sm font-bold text-violet-700 hover:bg-violet-100 transition disabled:cursor-not-allowed disabled:opacity-60"
    >
      <RefreshCcw className={`h-4 w-4 shrink-0 ${rerunningFailed || watchingRerun ? 'animate-spin' : ''}`} />
      {rerunningFailed ? '正在发起…' : watchingRerun ? '运行失败用例中…' : `运行所有失败 case（${run.runFailedCases}）`}
    </button>
  )}
  {runIsRunning && run && (
    <button
      onClick={async () => {
        if (!confirm('确定要强制停止吗？\n如果进程重启导致任务卡死，此操作将收尾该任务，使你能够重新运行未完成的 case。')) return;
        try {
          const res = await fetch(`/api/runs/${runId}/cancel`, { method: 'POST' });
          if (!res.ok) throw new Error('停止失败');
          loadDetail();
        } catch (err) {
          alert(err instanceof Error ? err.message : '停止失败');
        }
      }}
      title="强制停止运行或收尾卡死的僵尸任务"
      className="inline-flex items-center gap-2 whitespace-nowrap rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-bold text-rose-700 hover:bg-rose-100 transition"
    >
      <X className="h-4 w-4 shrink-0" />强制停止
    </button>
  )}
  <button onClick={() => loadDetail()} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white"><RefreshCcw className="h-4 w-4" />刷新</button>
</div></div></header><div className="px-5 py-5 md:px-8">{message && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{message}</div>}{rerunNotice && <div className={`mb-4 flex items-start gap-2 rounded-xl border px-4 py-3 text-sm font-semibold ${rerunNotice.tone === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : rerunNotice.tone === 'warn' ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-rose-200 bg-rose-50 text-rose-700'}`}><span className="min-w-0 flex-1">{rerunNotice.text}</span><button onClick={() => setRerunNotice(null)} className="ml-2 shrink-0 rounded-md px-1 text-xs font-bold opacity-60 hover:opacity-100"><X className="h-4 w-4" /></button></div>}{runIsRunning && run && (() => { const finishedCount = Math.max(0, items.length - inFlightCount - pendingCount); const progressPct = items.length > 0 ? Math.round((finishedCount / items.length) * 100) : 0; return (<div className="mb-5 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-800"><div className="flex items-center gap-3"><RefreshCcw className="h-4 w-4 shrink-0 animate-spin text-sky-600" /><div className="min-w-0 flex-1"><b>{watchingRerun ? '批量重新运行进行中' : '运行进行中'}</b>：已完成 {finishedCount} / {items.length} 个 case（{progressPct}%）{inFlightCount > 0 ? `，${inFlightCount} 个正在评测` : ''}{pendingCount > 0 ? `，${pendingCount} 个排队中` : ''}。页面每 3 秒自动刷新，结束后自动停止，<b>不再逐个弹窗提醒</b>。</div></div><div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-sky-200/70"><div className="h-full rounded-full bg-sky-500 transition-all duration-500" style={{ width: `${progressPct}%` }} /></div></div>); })()}{loading && <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">加载中...</div>}{run && <><section className="mb-5 grid gap-4 sm:grid-cols-3 xl:grid-cols-5"><div className="rounded-xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">通过率（仅 1/0 参与）</div><div className="mt-2 text-3xl font-bold">{formatPassRate(run.accuracy)}</div><div className="text-xs text-slate-500 mt-1">{run.matchedCases} / {run.matchedCases + run.mismatchedCases} 个已判定 case</div></div><div className="rounded-xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500" title="人工核验结果与 AI 评审判定的一致率，衡量评测 Prompt 的准确度">评测模型准确率</div><div className="mt-2 text-3xl font-bold">{run.manualAccuracy !== null ? formatPassRate(run.manualAccuracy) : '-'}</div><div className="text-xs text-slate-500 mt-1">{run.manualAccuracy !== null ? `一致 ${run.manualMatchedCases} / 已核验 ${run.manualMatchedCases + run.manualMismatchedCases} 个 case` : '暂无人工核验数据'}</div></div><div className="rounded-xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-emerald-700">通过</div><div className="mt-2 text-3xl font-bold">{run.matchedCases}</div><div className="text-xs text-slate-500 mt-1">实跑 {run.actualRunCases} 个</div></div><div className="rounded-xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-rose-700">不通过</div><div className="mt-2 text-3xl font-bold">{run.mismatchedCases}</div><div className="text-xs text-slate-500 mt-1">实跑 {run.actualRunCases} 个</div></div><div className="rounded-xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-amber-700">无法判断</div><div className="mt-2 text-3xl font-bold">{run.undecidedCases}</div><div className="text-xs text-slate-500">信息不足，不计入通过率</div></div><div className="rounded-xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-600" title={VERDICT_META['/'].hint}>无法评测</div><div className="mt-2 text-3xl font-bold">{run.unscorableCases}</div><div className="text-xs text-slate-500">{unscorableBreakdownText(run)}</div></div><div className="rounded-xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-violet-700" title={VERDICT_META['!'].hint}>运行失败</div><div className="mt-2 text-3xl font-bold">{run.runFailedCases || 0}</div><div className="text-xs text-slate-500">{runFailedBreakdownText(run)}</div></div><div className="rounded-xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">未参与</div><div className="mt-2 text-3xl font-bold">{run.skippedCases + (run.skippedItems || 0)}</div><div className="text-xs text-slate-500">{run.skippedItems > 0 ? `数据不完整 ${run.skippedCases} / 停止未执行 ${run.skippedItems}` : '数据不完整，未发起调用'}</div></div><div className="rounded-xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">耗时</div><div className="mt-2 text-3xl font-bold">{ms === null ? '-' : `${Math.round(ms / 100) / 10}s`}</div></div></section>{items.length > 0 && apiFailedCount > 0 && <div className="mb-5 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm leading-relaxed text-violet-800"><b>运行失败（模型调用失败）：</b>{apiFailedCount} 个 case 的生成或评测模型调用失败（限流 429 / 超时 / 鉴权 / 参数错误等），评测没有跑通，不计入通过率。可稍后在 case 详情里「重新测试此 case」，或调整并发后重跑。</div>}{items.length > 0 && judgeEmptyOrParseFailedCount > 0 && <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-800"><b>运行失败（评审无输出 / 解析失败）：</b>{judgeEmptyOrParseFailedCount} 个 case 的第二步评审输出为空，或输出里解析不到 1 / 0 / -1 / / 四态判定码（支持 JSON 的 {'{"verdict": 1}'} / verdict / label / code / 结论，也支持整段只输出一个判定码，以及「结论：X」标签行）。这些 case 判定为「! 运行失败」，<b>不会</b>用第一步文本比对兜底，也不计入通过率。请在「评测模型的 Prompt」里明确要求只输出判定码（如「最后一行只输出 {'{"verdict": 1, "reason": "…"}'}」）。</div>}<section className="mb-5 grid gap-5 xl:grid-cols-[1fr_1fr]"><div className="rounded-xl border border-slate-200 bg-white shadow-sm"><button type="button" onClick={() => setMetaOpen((s) => ({ ...s, models: !s.models }))} className="flex w-full items-center justify-between gap-2 px-5 py-4 text-left" aria-expanded={metaOpen.models}><h2 className="font-bold">运行模型与配置</h2>{metaOpen.models ? <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" /> : <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />}</button>{metaOpen.models && <div className="grid gap-3 p-5 pt-0 text-sm sm:grid-cols-2"><div><div className="text-xs font-bold text-slate-500">第一步生成模型</div><div className="mt-1 font-mono font-semibold">{run.useGenerator === false ? '（已跳过：不经过生成模型）' : (run.generatorModel || '-')}</div><div className="mt-0.5 text-xs text-slate-400">{run.useGenerator === false ? '直接用 case 错误轮次输出 original_text 作为唯一评判对象，单独测试评测模型 + 评测 Prompt' : `跑 case 生成回复 · Prompt：${run.generatorPromptName ? `${run.generatorPromptName}${run.generatorPromptVersionName ? `（版本 ${run.generatorPromptVersionName}）` : ''}` : '不使用System Prompt'}`}</div></div><div><div className="text-xs font-bold text-slate-500">第二步评测模型</div><div className="mt-1 font-mono font-semibold">{run.model}</div><div className="mt-0.5 text-xs text-slate-400">配 Prompt 评审输出</div></div><div><div className="text-xs font-bold text-slate-500">范围</div><div className="mt-1 font-semibold">{run.runScope}</div></div><div><div className="text-xs font-bold text-slate-500">运行人</div><div className="mt-1 font-semibold">{run.createdBy ? (run.creatorName || run.createdBy) : '-'}</div>{run.createdBy && run.creatorName ? <div className="mt-0.5 text-xs text-slate-400">{run.createdBy}</div> : null}</div><div><div className="text-xs font-bold text-slate-500">并发 / 重试</div><div className="mt-1 font-semibold">{run.concurrency} / {run.retryCount}</div></div><div><div className="text-xs font-bold text-slate-500">开始时间</div><div className="mt-1 font-semibold">{formatDate(run.startedAt)}</div></div><div><div className="text-xs font-bold text-slate-500">结束时间</div><div className="mt-1 font-semibold">{formatDate(run.finishedAt)}</div></div></div>}</div><div className="rounded-xl border border-slate-200 bg-white shadow-sm"><button type="button" onClick={() => setMetaOpen((s) => ({ ...s, promptDataset: !s.promptDataset }))} className="flex w-full items-center justify-between gap-2 px-5 py-4 text-left" aria-expanded={metaOpen.promptDataset}><h2 className="font-bold">Prompt / Dataset</h2>{metaOpen.promptDataset ? <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" /> : <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />}</button>{metaOpen.promptDataset && <div className="space-y-3 p-5 pt-0 text-sm"><div><div className="text-xs font-bold text-slate-500">Prompt</div><div className="font-semibold">{run.promptName || '-'}</div><div className="mt-1 text-xs text-slate-500">以 Prompt 为单位，内置版本即对比维度。</div>{run.promptDescription && <div className="text-slate-500">{run.promptDescription}</div>}</div><div><div className="text-xs font-bold text-slate-500">Prompt 版本</div><div className="font-semibold">{run.versionName || '（未钉版，用最新草稿）'} <Badge>{run.versionType === 'run_snapshot' ? 'run_snapshot' : 'manual'}</Badge></div>{run.versionNote && <div className="text-slate-500">{run.versionNote}</div>}</div><div><div className="text-xs font-bold text-slate-500">Dataset</div><div className="font-semibold">{run.datasetName || '-'}</div>{run.datasetDescription && <div className="text-slate-500">{run.datasetDescription}</div>}</div></div>}</div></section><section className="mb-5 rounded-xl border border-slate-200 bg-white shadow-sm"><div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 xl:flex-row xl:items-center xl:justify-between"><div><h2 className="text-base font-semibold text-slate-900">Case 结果列表</h2><p className="mt-0.5 text-xs text-slate-500">点击任意一行查看完整 case 对话、参考输出和原始 JSON。</p></div>          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">共 {showUnparticipated ? filteredUnparticipated.length : filteredItems.length} 条</span>
            <Select value={statusFilter} onChange={setStatusFilter} size="sm" className="w-44" placeholder="全部结果" options={statusOptions} />
            <Select value={severityFilter} onChange={setSeverityFilter} size="sm" className="w-32" placeholder="全部严重度" options={SEVERITY_OPTIONS} />
            <Select value={manualFilter} onChange={setManualFilter} size="sm" className="w-36" placeholder="全部核验状态" options={manualFilterOptions} />
            <Select value={problemTypeFilter} onChange={setProblemTypeFilter} size="sm" className="w-48" placeholder="全部问题类型" options={problemTypeOptions} />
            <input
              type="search"
              value={caseIdFilter}
              onChange={(event) => setCaseIdFilter(event.target.value)}
              placeholder="筛选 case_id"
              aria-label="按 case_id 筛选"
              className="w-40 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 placeholder:text-slate-400 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
          </div></div>{showUnparticipated ? <>
          {/* 未参与本次运行视图：数据集差集列表，只读展示（这些 case 没有 run 明细，无结果/耗时/操作） */}
          <div className="thin-scrollbar overflow-x-auto"><table className="w-full min-w-[820px] text-left text-sm"><thead><tr className="border-b border-slate-100 bg-slate-50/60 text-xs font-semibold uppercase tracking-wide text-slate-500"><th className="px-4 py-3">case_id</th><th className="px-2.5 py-3">状态</th><th className="px-2.5 py-3">原始文本</th><th className="px-2.5 py-3">标注问题</th></tr></thead><tbody className="divide-y divide-slate-100">{pagedUnparticipated.map((c) => <tr key={c.id} className="bg-white transition-colors hover:bg-blue-50/40"><td className="px-4 py-3 align-top"><div className="font-mono text-sm font-semibold text-slate-900">{c.caseId}</div><div className="mt-1 text-xs text-slate-400">{c.testable ? '可评测' : '不可评测'}</div></td><td className="px-3 py-3 align-top"><span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-500 ring-1 ring-slate-200">未参与本次运行</span></td><td className="px-3 py-3 align-top text-xs"><div className="thin-scrollbar max-h-24 max-w-md overflow-y-auto whitespace-pre-wrap break-words font-medium leading-5 text-slate-700">{c.originalText || '-'}</div></td><td className="max-w-xs px-3 py-3 align-top text-xs leading-relaxed text-slate-500">{snippet(c.labelComment, 140) || '-'}</td></tr>)}</tbody></table>{filteredUnparticipated.length === 0 && <div className="p-12 text-center text-sm text-slate-400">数据集里所有 case 都参与了本次运行。</div>}</div>{filteredUnparticipated.length > 0 && <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-3 text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-center gap-2"><span>每页</span><Select value={String(pageSize)} onChange={(v) => setPageSize(Number(v))} size="sm" className="w-20" options={PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) }))} /><span>条</span></div><div className="flex items-center gap-3"><span>第 {unparticipatedPage} / {unparticipatedTotalPages} 页</span><div className="flex items-center gap-1"><button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={unparticipatedPage <= 1} className="rounded-lg border border-slate-200 px-3 py-1 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">上一页</button><button onClick={() => setPage((p) => Math.min(unparticipatedTotalPages, p + 1))} disabled={unparticipatedPage >= unparticipatedTotalPages} className="rounded-lg border border-slate-200 px-3 py-1 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">下一页</button></div></div></div>}
          </> : <><div className="thin-scrollbar overflow-x-auto"><table className="w-full min-w-[820px] text-left text-sm"><thead><tr className="border-b border-slate-100 bg-slate-50/60 text-xs font-semibold uppercase tracking-wide text-slate-500"><th className="px-4 py-3">case_id</th><th className="px-2.5 py-3">结果</th><th className="px-2.5 py-3">原始文本 / 模型生成</th><th className="px-2.5 py-3">最后一轮输入</th><th className="px-2.5 py-3">标注问题</th><th className="px-2.5 py-3 whitespace-nowrap">耗时</th><th className="min-w-[92px] px-4 py-3 text-right">操作</th></tr></thead><tbody className="divide-y divide-slate-100">{pagedItems.map((item) => <tr key={item.id} className="group cursor-pointer bg-white transition-colors hover:bg-blue-50/40" onClick={() => setSelectedItem(item)}><td className="px-4 py-3 align-top"><div className="font-mono text-sm font-semibold text-slate-900">{item.caseId}</div><div className="mt-1 text-xs text-slate-400">{ITEM_STATUS_LABEL[item.status] || item.status}</div>
  {run.useGenerator !== false && (() => {
    const attempt = item.generationSnapshot?.attempts.at(-1);
    const system = attempt?.body.messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
    return <div className="mt-2 text-xs" onClick={event => event.stopPropagation()}>
      {system ? <>
        <button type="button" className="whitespace-nowrap font-medium text-blue-600 hover:underline" onClick={event => event.currentTarget.parentElement?.querySelector('dialog')?.showModal()}>注入后的系统 Prompt</button>
        <div><dialog aria-label="注入后的系统 Prompt" className="m-auto w-[min(90vw,880px)] cursor-default rounded-xl bg-white p-0 shadow-xl backdrop:bg-slate-900/40">
          <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4 text-sm font-semibold">
            <span>{item.caseId} · 注入后的系统 Prompt</span>
            <form method="dialog"><button aria-label="关闭" className="rounded p-1 hover:bg-slate-100"><X className="h-4 w-4" /></button></form>
          </header>
          <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words p-5 font-sans text-sm leading-6 text-slate-800">{system}</pre>
        </dialog></div>
      </> : <span className="text-slate-400">{attempt ? '无系统 Prompt' : '暂无生成快照'}</span>}
    </div>;
  })()}</td><td className="px-3 py-3 align-top">
  {item.status === 'skipped' ? (
    <SkippedBadge />
  ) : isItemInFlight(item) ? (
    // 排队 / 运行中 / 重试中：还没有结论，显示状态徽标而不是「! 运行失败」
    <div className="space-y-1">
      <InFlightBadge status={item.status} />
      <div className="text-[10px] font-medium text-slate-400">{item.status === 'pending' ? '尚未开始' : '评测进行中'}</div>
    </div>
  ) : (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        <VerdictBadge code={itemVerdictCode(item)} />
      </div>
      {item.manualVerdictCode !== null && item.manualVerdictCode !== undefined ? (
        item.manualVerdictCode === itemVerdictCode(item) ? (
          <div className="text-[10px] font-bold text-emerald-600 flex items-center gap-0.5">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
            人工核验：一致
          </div>
        ) : (
          <div className="text-[10px] font-bold text-rose-600 flex items-center gap-0.5">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-rose-500"></span>
            人工核验：不一致
          </div>
        )
      ) : (
        <div className="text-[10px] font-medium text-slate-400">仅评审判定</div>
      )}
    </div>
  )}
</td><td className="px-3 py-3 align-top text-xs"><div className="flex items-start gap-2"><span className="mt-0.5 inline-block shrink-0 rounded-md bg-slate-200/80 px-1.5 py-0.5 text-[11px] font-bold text-slate-600 ring-1 ring-slate-300">原始</span><span className="thin-scrollbar min-w-0 max-w-md flex-1 overflow-y-auto whitespace-pre-wrap break-words font-medium leading-5 text-slate-700">{item.originalText || '-'}</span></div><div className="mt-2 flex items-start gap-2"><span className="mt-0.5 inline-block shrink-0 rounded-md bg-blue-100 px-1.5 py-0.5 text-[11px] font-bold text-blue-700 ring-1 ring-blue-300">生成</span><span className="thin-scrollbar min-w-0 max-w-md flex-1 overflow-y-auto whitespace-pre-wrap break-words font-medium leading-5 text-slate-700">{run.useGenerator === false ? (item.originalText || '-') : (item.generatorOutput || item.rawModelOutput || item.errorMessage || '-')}</span></div></td><td className="max-w-sm px-3 py-3 align-top text-xs leading-relaxed text-slate-700"><div className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words">{snippet(lastTurnInput(item), 300)}</div></td><td className="max-w-xs px-3 py-3 align-top text-xs leading-relaxed text-slate-500">{snippet(item.labelComment, 140) || '-'}</td><td className="px-3 py-3 align-top whitespace-nowrap text-xs"><div className="font-medium text-slate-700">{item.latencyMs ? `${item.latencyMs}ms` : '-'}</div><div className="mt-1 text-slate-400">重试 {item.retryAttempts}</div></td><td className="min-w-[92px] px-4 py-3 text-right align-top"><div className="flex flex-col gap-1">
  <button onClick={(event) => { event.stopPropagation(); setSelectedItem(item); }} className="whitespace-nowrap rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700">查看详情</button>
  <button onClick={async (event) => {
    event.stopPropagation();
    const key = item.caseId;
    if (rerunningCaseIds.has(key) || isItemInFlight(item)) return;
    setRerunningCaseIds((prev) => new Set(prev).add(key));
    try {
      const res = await fetch(`/api/runs/${runId}/case/${item.caseId}/rerun`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '重新运行失败');
      // 不再逐个 alert 打断：结果直接体现在列表里；只有异常情形（仍是运行失败 / 出错）给行内提示
      loadDetail();
      if (data.warning) {
        setRerunNotice({ tone: 'warn', text: `${item.caseId} 已重新运行，但结果仍是「运行失败」：${data.warning}` });
      }
    } catch (err) {
      setRerunNotice({ tone: 'error', text: `${item.caseId} 重新运行失败：${err instanceof Error ? err.message : '未知错误'}` });
    } finally {
      setRerunningCaseIds((prev) => { const next = new Set(prev); next.delete(key); return next; });
    }
  }} disabled={rerunningCaseIds.has(item.caseId) || isItemInFlight(item)} title={isItemInFlight(item) ? '该 case 正在运行中，等出结果后才能重跑' : '按本次运行的模型 / Prompt 配置重新评测该 case，覆盖原结果'} className="whitespace-nowrap rounded-lg border border-violet-200 px-3 py-1.5 text-xs font-semibold text-violet-700 transition-colors hover:bg-violet-50 disabled:cursor-not-allowed disabled:opacity-60">
    {rerunningCaseIds.has(item.caseId) ? <><RefreshCcw className="mr-1 inline h-3 w-3 animate-spin" />重跑中…</> : isItemInFlight(item) ? '运行中' : '重新运行'}
  </button>
  <button onClick={async (event) => {
    event.stopPropagation();
    if (!confirm(`确定要从当前运行结果中删除 ${item.caseId} 吗？\n删除后上方统计指标将自动更新。`)) return;
    const key = item.caseId;
    if (deletingCaseIds.has(key)) return;
    setDeletingCaseIds((prev) => new Set(prev).add(key));
    try {
      const res = await fetch(`/api/runs/${runId}/case/${item.caseId}`, { method: 'DELETE' });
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
  </button>
</div></td></tr>)}</tbody></table>{filteredItems.length === 0 && <div className="p-12 text-center text-sm text-slate-400">没有符合筛选条件的 case 明细。</div>}</div>{filteredItems.length > 0 && <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-3 text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-center gap-2"><span>每页</span><Select value={String(pageSize)} onChange={(v) => setPageSize(Number(v))} size="sm" className="w-20" options={PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) }))} /><span>条</span></div><div className="flex items-center gap-3"><span>第 {currentPage} / {totalPages} 页</span><div className="flex items-center gap-1"><button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={currentPage <= 1} className="rounded-lg border border-slate-200 px-3 py-1 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">上一页</button><button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={currentPage >= totalPages} className="rounded-lg border border-slate-200 px-3 py-1 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">下一页</button></div></div></div>}</>}</section><section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-3 font-bold">未参与测试统计</h2><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Object.entries(run.skippedSummary || {}).map(([key, count]) => <div key={key} className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-bold text-slate-500">{key}</div><div className="text-2xl font-bold">{count}</div></div>)}{Object.keys(run.skippedSummary || {}).length === 0 && <p className="text-sm text-slate-500">本次没有因数据不完整而跳过的 case。</p>}</div></section></>}</div></section>{selectedItem && <div className="fixed inset-0 z-50 flex bg-slate-950/60 p-4 backdrop-blur-[1px]" onClick={() => setSelectedItem(null)}><div className="ml-auto flex h-full w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-slate-100 shadow-2xl" onClick={(event) => event.stopPropagation()}><div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3.5"><div className="flex min-w-0 items-center gap-3"><div className="shrink-0"><div className="text-[11px] font-bold uppercase tracking-wide text-blue-700">Case Detail</div><h2 className="truncate font-mono text-lg font-black leading-tight">{selectedItem.caseId}</h2></div><div className="flex min-w-0 flex-wrap items-center gap-1.5 border-l border-slate-200 pl-3"><VerdictBadge code={itemVerdictCode(selectedItem)} />{!isItemInFlight(selectedItem) && selectedItem.status !== 'skipped' && (selectedItem.manualVerdictCode !== null && selectedItem.manualVerdictCode !== undefined ? (selectedItem.manualVerdictCode === itemVerdictCode(selectedItem) ? <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200">人工核验：一致</span> : <span className="inline-flex items-center gap-1 rounded bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-700 ring-1 ring-rose-200">人工核验：不一致</span>) : <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-500">待人工核验</span>)}</div></div><button onClick={() => setSelectedItem(null)} className="shrink-0 rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold hover:bg-slate-50">关闭</button></div><div className="flex-1 space-y-3 overflow-auto p-4">{run && <RunItemDetailView item={selectedItem} run={run} runId={runId} onOverwrite={() => { loadDetail(); }} onSaveAndNext={openNextUnverifiedCase} />}</div></div></div>}
      {run && (
        <AppendModal
          open={showAppendModal}
          onClose={() => setShowAppendModal(false)}
          batchKey={run.matrixBatchId || run.id}
          datasetId={run.datasetId || ''}
          onSuccess={() => loadDetail()}
        />
      )}
    </main>;
}

function Sidebar() {
  return <AppSidebar />;
}
