/**
 * 判定码（客户端安全，无服务端依赖）
 *
 * 评测模型只输出 4 个判定码之一，系统不再靠自然语言关键词强行匹配：
 *
 *   1   通过     输出正确、合理，符合要求
 *   0   不通过   输出存在知识错误 / 幻觉 / 答非所问 / 重复啰嗦等问题
 *  -1   无法判断  输入信息不足，评审模型无法判断对错
 *   /   无法评测  评审模型明确判定「不可评测」，或没有可评判的输出，或 API 失败 / 解析失败
 *
 * 这 4 个码同时是「存储值 + 展示标签」的唯一来源：解析器、统计、所有 UI 标签都从这里取，
 * 避免各处各写一套文案导致口径漂移。
 *
 * 与 `lib/prompt-templates.ts` 的 JUDGE_PROMPT_TEMPLATE 保持一致（模型被告知只输出这 4 个值）。
 */

export type VerdictCode = '1' | '0' | '-1' | '/';

/** 展示顺序：通过 → 不通过 → 无法判断 → 无法评测 */
export const VERDICT_CODES: VerdictCode[] = ['1', '0', '-1', '/'];

export type VerdictTone = 'green' | 'red' | 'amber' | 'slate';

export type VerdictMeta = {
  code: VerdictCode;
  /** 短标签（表格 / 徽标） */
  label: string;
  /** 完整说明（图例 / 悬浮提示） */
  hint: string;
  tone: VerdictTone;
  /** 徽标样式 */
  badge: string;
  /** 文本色 */
  text: string;
  /** 圆点 / 进度条色 */
  dot: string;
  /** 矩阵单元格样式 */
  cell: string;
};

export const VERDICT_META: Record<VerdictCode, VerdictMeta> = {
  '1': {
    code: '1',
    label: '通过',
    hint: '1 = 通过：输出正确、合理，符合要求',
    tone: 'green',
    badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    text: 'text-emerald-700',
    dot: 'bg-emerald-500',
    cell: 'bg-emerald-50 hover:bg-emerald-100 ring-emerald-200',
  },
  '0': {
    code: '0',
    label: '不通过',
    hint: '0 = 不通过：输出存在知识错误、幻觉、答非所问等问题',
    tone: 'red',
    badge: 'bg-rose-50 text-rose-700 ring-rose-200',
    text: 'text-rose-700',
    dot: 'bg-rose-500',
    cell: 'bg-rose-50 hover:bg-rose-100 ring-rose-200',
  },
  '-1': {
    code: '-1',
    label: '无法判断',
    hint: '-1 = 无法判断：输入信息不足，评审模型无法判断对错（不计入通过率）',
    tone: 'amber',
    badge: 'bg-amber-50 text-amber-700 ring-amber-200',
    text: 'text-amber-700',
    dot: 'bg-amber-400',
    cell: 'bg-amber-50 hover:bg-amber-100 ring-amber-200',
  },
  '/': {
    code: '/',
    label: '无法评测',
    hint: '/ = 无法评测：评审模型明确判定「不可评测」，或没有可评审的输出，或 API 失败 / 解析失败（不计入通过率）',
    tone: 'slate',
    badge: 'bg-slate-100 text-slate-600 ring-slate-200',
    text: 'text-slate-600',
    dot: 'bg-slate-400',
    cell: 'bg-slate-100 hover:bg-slate-200 ring-slate-300',
  },
};

export function isVerdictCode(value: unknown): value is VerdictCode {
  return value === '1' || value === '0' || value === '-1' || value === '/';
}

/** 「无法判断」和「无法评测」都不计入通过率分母 */
export function isDecisiveCode(code: VerdictCode | null | undefined): boolean {
  return code === '1' || code === '0';
}

/**
 * `/` 无法评测的原因。判定码只说明「不计入通过率」，原因决定了它是评审批次的问题
 * 还是评测 Prompt / 被测模型的问题，必须分开统计、分开展示：
 *
 *   judge        评审判定无法评测：评审模型跑通并明确输出「不可评测 / 无法评测 / /」——
 *                这是评审的正式结论，不是失败
 *   empty_output 无评审输出：评审没有返回任何内容（常见于评判对象为空：生成模型无输出 / case 原始回复为空）
 *   parse_failed 解析失败：评审有输出，但里面找不到四态判定码（评测 Prompt 需要调整）
 *   api_failed   API 失败：生成或评审调用本身失败（status = failed）
 */
export type UnscorableReason = 'judge' | 'empty_output' | 'parse_failed' | 'api_failed';

export const UNSCORABLE_REASONS: UnscorableReason[] = ['judge', 'empty_output', 'parse_failed', 'api_failed'];

export const UNSCORABLE_REASON_META: Record<UnscorableReason, { label: string; hint: string }> = {
  judge: { label: '评审判定无法评测', hint: '评审模型明确给出「不可评测 / 无法评测」结论，是评审的正式判定，不是失败' },
  empty_output: { label: '无评审输出', hint: '评审模型没有返回任何内容（常见于评判对象为空：生成模型无输出，或 case 原始回复为空）' },
  parse_failed: { label: '解析失败', hint: '评审有输出，但里面找不到 1 / 0 / -1 / / 四态判定码（检查评测 Prompt 是否要求输出判定码）' },
  api_failed: { label: 'API 失败', hint: '生成或评审的模型调用失败' },
};

/** 判定码 → 通过 / 不通过 / 无结论（沿用旧的 matched 三态语义） */
export function codeToMatched(code: VerdictCode | null | undefined): boolean | null {
  if (code === '1') return true;
  if (code === '0') return false;
  return null;
}

/**
 * 把各种来源的值归一成判定码：
 * - 数字：1 / 0 / -1
 * - 布尔：true → 1，false → 0
 * - 字符串：'1'、'0'、'-1'、'/'（兼容全角 ／）、以及「没问题 / 有问题 / 无法判断 / 无法评测」等字面量
 *
 * 注意：只有精确匹配才认，避免把分数（如 7）误当成判定码。
 */
export function coerceVerdictCode(value: unknown): VerdictCode | null {
  if (typeof value === 'number') {
    if (value === 1) return '1';
    if (value === 0) return '0';
    if (value === -1) return '-1';
    return null;
  }
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value !== 'string') return null;
  const s = value
    .trim()
    .replace(/[。.!！，,；;：:]+$/, '')
    .replace(/／/g, '/')
    // 去掉判定码后面的括号注解（如「1（没问题）」「0（答非所问）」），只保留判定码本身
    .replace(/\s*[（(【\[][^）)】\]]*[）)】\]]\s*$/, '')
    .toLowerCase();
  if (!s) return null;
  if (s === '1' || s === '+1') return '1';
  if (s === '0') return '0';
  if (s === '-1' || s === '－1' || s === '—1') return '-1';
  if (s === '/' || s === '无' || s === 'n/a' || s === 'na' || s === 'null' || s === 'none') return '/';
  if (['没问题', '没有问题', '无问题', '通过', '正确', 'goodcase', 'good case', 'pass', 'passed', 'true', 'yes'].includes(s)) return '1';
  if (['有问题', '存在问题', '不通过', '未通过', '错误', '不正确', 'badcase', 'bad case', 'fail', 'failed', 'false', 'no'].includes(s)) return '0';
  if (['无法判断', '不能判断', '难以判断', '不确定', '无法确定', '信息不足', 'unknown', 'undecided'].includes(s)) return '-1';
  if (['无法评测', '不可评测', '无法评判', '不能评测', '无法评估', '无法评价', '不可评估', '空输出', '无输出'].includes(s)) return '/';
  return null;
}

/** matched（三态）→ 判定码：true=1 / false=0 / null=-1（无结论即无法判断） */
export function matchedToCode(matched: boolean | null | undefined): VerdictCode {
  if (matched === true) return '1';
  if (matched === false) return '0';
  return '-1';
}

/** 展示文案：`1 通过` / `0 不通过` / `-1 无法判断` / `/ 无法评测` */
export function verdictCodeLabel(code: VerdictCode | null | undefined): string {
  if (!code) return '未运行';
  return VERDICT_META[code].label;
}

/** 带判定码前缀的完整标签：`1 · 通过` */
export function verdictCodeFullLabel(code: VerdictCode | null | undefined): string {
  if (!code) return '未运行';
  return `${code} · ${VERDICT_META[code].label}`;
}
