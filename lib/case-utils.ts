import type { CaseStatus, DialogueMessage, TargetTurn, Severity } from './prompt-eval-types';

export function normalizeTags(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value.split(/[，,;；\n]/).map((item) => item.trim()).filter(Boolean);
  }
  return [];
}

export function normalizeSeverity(value: unknown): Severity | null {
  const s = String(value ?? '').trim();
  if (s === '高' || s === '中' || s === '低') return s;
  return null;
}

// ── 问题类型归一化 ──

/**
 * 把 YAML / 用户输入里的问题类型统一成字典 display 格式：
 *   "05｜死循环" / "05|死循环" / "05死循环" -> "05｜死循环"
 *   "其他" / "99｜其他" -> "其他"
 */
export function normalizeProblemType(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (s === '其他') return '其他';
  const m = s.match(/^(\d{1,2})\s*[|｜]?\s*(.+)$/);
  if (m) {
    const code = m[1].padStart(2, '0');
    const name = m[2].trim();
    if (code === '99' || name === '其他') return '其他';
    return `${code}｜${name}`;
  }
  return s;
}

export function normalizeProblemTypes(value: unknown): string[] {
  const items = Array.isArray(value) ? value.map(String) : normalizeTags(value);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const normalized = normalizeProblemType(item);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

/** 从 display（如 "05｜死循环" / "其他"）拆出字典 code / name */
export function parseProblemTypeKey(display: string): { code: string | null; name: string } {
  const s = String(display ?? '').trim();
  if (s === '其他') return { code: '99', name: '其他' };
  const m = s.match(/^(\d{1,2})\s*[|｜]?\s*(.+)$/);
  if (m) return { code: m[1].padStart(2, '0'), name: m[2].trim() };
  return { code: null, name: s };
}

// ── Case 状态 ──

/** target_turn 是否包含可评测内容（original_text 或 user_prompt 至少一个非空） */
export function hasTargetTurnContent(targetTurn: unknown): boolean {
  if (!targetTurn || typeof targetTurn !== 'object') return false;
  const t = targetTurn as Record<string, unknown>;
  return Boolean(String(t.original_text ?? '').trim() || String(t.user_prompt ?? '').trim());
}

export function computeCaseState(input: {
  hasMessages: boolean;
  hasTargetTurn: boolean;
}): { status: CaseStatus; testable: boolean } {
  // messages 允许为空（开场 case 只有 user_prompt），只要 target_turn 有内容即可测
  if (!input.hasTargetTurn) return { status: 'missing_json' as CaseStatus, testable: false };
  return { status: 'ready' as CaseStatus, testable: true };
}

export function safeJsonParse(text: string) {
  try {
    return { ok: true as const, value: JSON.parse(text), error: null };
  } catch (error) {
    return { ok: false as const, value: null, error: error instanceof Error ? error.message : 'JSON parse failed' };
  }
}

export function toJson(value: unknown) {
  return JSON.stringify(value ?? null);
}

// ── YAML 解析 ──

/**
 * 解析 YAML 对话标注数据集。支持：
 * - 单 sample
 * - 多 sample 用 `---` 文档分隔
 * - 多 sample 直接拼接（无 `---`，靠顶层 `sample_id:` 切分，如 evalset.yaml）
 */
export function parseYamlDataset(text: string): { samples: YamlSample[]; errors: string[] } {
  const samples: YamlSample[] = [];
  const errors: string[] = [];

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const chunks: string[] = [];
  let current: string[] = [];

  const hasContent = (buf: string[]) => buf.some((line) => line.trim() && !line.trim().startsWith('#'));

  for (const line of lines) {
    // YAML 文档分隔符
    if (/^---\s*$/.test(line)) {
      if (hasContent(current)) {
        chunks.push(current.join('\n'));
        current = [];
      }
      continue;
    }
    // 新 sample 开始（顶层 sample_id:，无缩进）
    if (/^sample_id:\s*/.test(line) && hasContent(current)) {
      chunks.push(current.join('\n'));
      current = [];
    }
    current.push(line);
  }
  if (hasContent(current)) chunks.push(current.join('\n'));

  for (let i = 0; i < chunks.length; i++) {
    try {
      const sample = parseYamlSample(chunks[i]);
      if (sample) samples.push(sample);
    } catch (error) {
      errors.push(`文档 ${i + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { samples, errors };
}

/** 简单 YAML 解析（针对本数据集的固定结构） */
function parseYamlSample(text: string): YamlSample | null {
  const lines = text.split('\n');
  const result: Record<string, unknown> = {};
  let currentKey = '';
  let inBlock = false;
  let blockLines: string[] = [];
  let blockKey = '';

  const flushBlock = () => {
    if (!inBlock) return;
    const blockContent = blockLines.join('\n');
    if (blockKey === 'user_prompt') {
      result.user_prompt = dedentBlock(blockLines);
    } else if (blockKey === 'messages') {
      result.messages = parseMessages(blockContent);
    } else if (blockKey === 'target_turn') {
      result.target_turn = parseTargetTurn(blockContent);
    } else if (blockKey === 'label') {
      result.label = parseLabel(blockContent);
    } else if (blockKey === 'meta') {
      result.meta = parseMeta(blockContent);
    } else if (blockKey === 'context_range') {
      result.context_range = parseContextRange(blockContent);
    }
    inBlock = false;
    blockLines = [];
    blockKey = '';
  };

  for (const line of lines) {
    const trimmed = line.trim();
    // 顶层 user_prompt 块中的空行和 # 文本也是正文，必须原样保留。
    if (inBlock && blockKey === 'user_prompt' && (!trimmed || /^\s/.test(line))) {
      blockLines.push(line);
      continue;
    }
    if (!trimmed || trimmed.startsWith('#')) continue;

    // 检测顶层 key（无缩进）
    const topMatch = line.match(/^([a-z_][a-z0-9_]*):\s*(.*)/);
    if (topMatch && !line.startsWith(' ') && !line.startsWith('\t')) {
      flushBlock();
      currentKey = topMatch[1];
      const inlineVal = topMatch[2].trim();
      if (inlineVal && !BLOCK_SCALAR_RE.test(inlineVal)) {
        result[currentKey] = parseScalar(inlineVal);
      } else {
        // 空值或块标量（如 messages: |-）
        inBlock = true;
        blockKey = currentKey;
        blockLines = [];
      }
      continue;
    }

    if (inBlock) {
      blockLines.push(line);
    } else if (currentKey && line.match(/^\s+/)) {
      // 简单的 key: value 在顶层 key 下面
      const kv = trimmed.match(/^([a-z_][a-z0-9_]*):\s*(.*)/);
      if (kv && typeof result[currentKey] === 'object' && result[currentKey] !== null && !Array.isArray(result[currentKey])) {
        (result[currentKey] as Record<string, unknown>)[kv[1]] = parseScalar(kv[2].trim());
      }
    }
  }
  flushBlock();

  if (!result.sample_id) return null;

  if (!Array.isArray(result.messages)) result.messages = [];
  if (!result.target_turn || typeof result.target_turn !== 'object') result.target_turn = parseTargetTurn('');
  // 兼容顶层 user_prompt；已有嵌套字段非空时优先保留，避免覆盖。
  const targetTurn = result.target_turn as TargetTurn;
  if (!targetTurn.user_prompt?.trim() && result.user_prompt != null) {
    targetTurn.user_prompt = String(result.user_prompt);
  }
  if (!result.label || typeof result.label !== 'object') result.label = parseLabel('');
  if (!result.meta || typeof result.meta !== 'object') result.meta = {};
  if (!result.context_range || typeof result.context_range !== 'object') result.context_range = { mode: 'full' };

  return result as unknown as YamlSample;
}

/** 解析 YAML 标量值（key: value 里的 value） */
function parseScalar(val: string): unknown {
  const v = val.trim();
  if (v === '""' || v === "''") return '';
  if (v === '[]') return [];
  if (v === '{}') return {};
  if (v === 'null' || v === '~') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
    return v.slice(1, -1).replace(/\\(n|r|t|\\|")/g, (_all, ch: string) => {
      if (ch === 'n') return '\n';
      if (ch === 'r') return '\r';
      if (ch === 't') return '\t';
      return ch;
    });
  }
  if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) return v.slice(1, -1);
  if (/^-?\d+$/.test(v)) return Number(v);
  return v;
}

/** 消息 content 恒为字符串：仅去引号，不做类型推断 */
function parseStringScalar(val: string): string {
  const v = val.trim();
  if (v === '""' || v === "''") return '';
  if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
    return v.slice(1, -1).replace(/\\(n|r|t|\\|")/g, (_all, ch: string) => {
      if (ch === 'n') return '\n';
      if (ch === 'r') return '\r';
      if (ch === 't') return '\t';
      return ch;
    });
  }
  if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) return v.slice(1, -1);
  return v;
}

function dedentBlock(lines: string[]): string {
  const joined = lines.join('\n').replace(/\s+$/, '');
  const arr = joined.split('\n');
  let min = Infinity;
  for (const line of arr) {
    if (!line.trim()) continue;
    min = Math.min(min, line.match(/^\s*/)?.[0].length ?? 0);
  }
  if (!isFinite(min) || min === 0) return joined;
  return arr.map((line) => line.slice(min)).join('\n');
}

const BLOCK_SCALAR_RE = /^[|>][-+]?\d*$/;

function parseMessages(block: string): DialogueMessage[] {
  const messages: DialogueMessage[] = [];
  let currentRole = '';
  let currentContent: string[] = [];
  let inContent = false;
  let contentIndent = 0;

  const flush = () => {
    if (currentRole) {
      messages.push({ role: currentRole as DialogueMessage['role'], content: dedentBlock(currentContent) });
    }
    currentRole = '';
    currentContent = [];
    inContent = false;
  };

  for (const line of block.split('\n')) {
    if (inContent) {
      const indent = line.match(/^\s*/)?.[0].length ?? 0;
      if (line.trim() && indent <= contentIndent) {
        inContent = false; // 块结束，继续按普通行解析
      } else {
        currentContent.push(line);
        continue;
      }
    }
    const trimmed = line.trim();
    if (!trimmed) continue;

    const roleMatch = trimmed.match(/^(?:-\s*)?role:\s*(.*)/);
    if (roleMatch) {
      flush();
      currentRole = roleMatch[1].trim().replace(/^["']|["']$/g, '');
      continue;
    }
    const contentMatch = trimmed.match(/^content:\s*(.*)/);
    if (contentMatch) {
      const inline = contentMatch[1].trim();
      if (inline && !BLOCK_SCALAR_RE.test(inline)) {
        currentContent.push(parseStringScalar(inline));
      } else {
        inContent = true;
        contentIndent = line.match(/^\s*/)?.[0].length ?? 0;
      }
      continue;
    }
  }
  flush();
  return messages;
}

/**
 * 扁平 key: value 块解析，支持：
 * - 单行标量
 * - 块标量（|- / >- / 空值后跟更深缩进行）
 * - 指定 key 的行内数组（- item）
 */
function parseFlatKeyValue(block: string, listKeys: string[] = []): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const lines = block.split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const m = line.match(/^(\s*)([a-z_][a-z0-9_]*):\s*(.*)$/);
    if (!m) {
      i++;
      continue;
    }
    const indent = m[1].length;
    const key = m[2];
    const val = m[3];

    // 数组（如 problem_types:）
    if (listKeys.includes(key) && !val.trim()) {
      const items: string[] = [];
      i++;
      while (i < lines.length) {
        const li = lines[i];
        const itemMatch = li.match(/^(\s*)-\s+(.*)$/);
        if (!itemMatch || itemMatch[1].length <= indent) break;
        items.push(parseStringScalar(itemMatch[2]));
        i++;
      }
      result[key] = items;
      continue;
    }

    // 块标量 / 空值块
    if (!val.trim() || BLOCK_SCALAR_RE.test(val.trim())) {
      const buf: string[] = [];
      i++;
      while (i < lines.length) {
        const li = lines[i];
        if (!li.trim()) {
          buf.push('');
          i++;
          continue;
        }
        const liIndent = li.match(/^\s*/)?.[0].length ?? 0;
        if (liIndent <= indent) break;
        buf.push(li);
        i++;
      }
      result[key] = dedentBlock(buf);
      continue;
    }

    result[key] = parseScalar(val);
    i++;
  }
  return result;
}

function parseTargetTurn(block: string): TargetTurn {
  const raw = parseFlatKeyValue(block);
  return {
    turn: Number(raw.turn || 0),
    role: String(raw.role || 'assistant'),
    original_text: String(raw.original_text ?? ''),
    user_prompt: String(raw.user_prompt ?? ''),
    note: String(raw.note ?? ''),
  };
}

function parseLabel(block: string): YamlSample['label'] {
  const raw = parseFlatKeyValue(block, ['problem_types']);
  return {
    problem_types: normalizeProblemTypes(Array.isArray(raw.problem_types) ? raw.problem_types : []),
    severity: normalizeSeverity(raw.severity),
    comment: String(raw.comment ?? ''),
    expected_behavior: String(raw.expected_behavior ?? ''),
  };
}

function parseMeta(block: string): Record<string, unknown> {
  return parseFlatKeyValue(block);
}

function parseContextRange(block: string): { mode: string } {
  const raw = parseFlatKeyValue(block);
  return { mode: String(raw.mode || 'full') };
}

// ── YAML 序列化（复制 / 导出，与 evalset.yaml 结构对齐）──

/** 标量转 YAML 文本；多行字符串返回 null，由调用方发块标量 */
function yamlScalar(value: unknown): string | null {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const s = String(value);
  if (s === '') return '""';
  if (s.includes('\n')) return null;
  const needsQuote =
    /^[\s]|[\s]$/.test(s) ||
    /:\s/.test(s) ||
    s.includes(' #') ||
    /^[-?:,[\]{}#&*!|>'"%@`]/.test(s) ||
    BLOCK_SCALAR_RE.test(s) ||
    /^(true|false|null|~|yes|no|on|off)$/i.test(s) ||
    /^[-+]?\d+(\.\d+)?$/.test(s) ||
    /["']/.test(s);
  if (needsQuote) {
    return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\t/g, '\\t')}"`;
  }
  return s;
}

/** 将 sample 序列化为 evalset.yaml 同构 YAML 文本 */
export function serializeYamlSample(sample: {
  sample_id: string;
  messages?: DialogueMessage[] | null;
  target_turn?: Partial<TargetTurn> | null;
  label?: { problem_types?: string[]; severity?: string | null; comment?: string; expected_behavior?: string } | null;
  context_range?: { mode?: string } | null;
  meta?: Record<string, unknown> | null;
}): string {
  const out: string[] = [];

  const pushKV = (indent: number, key: string, value: unknown) => {
    const pad = ' '.repeat(indent);
    const scalar = yamlScalar(value ?? '');
    if (scalar === null) {
      out.push(`${pad}${key}: |-`);
      for (const line of String(value ?? '').split('\n')) out.push(`${pad}  ${line}`);
    } else {
      out.push(`${pad}${key}: ${scalar}`);
    }
  };

  out.push(`sample_id: ${yamlScalar(sample.sample_id)}`);

  const messages = Array.isArray(sample.messages) ? sample.messages : [];
  if (messages.length === 0) {
    out.push('messages: []');
  } else {
    out.push('messages:');
    for (const message of messages) {
      out.push(`  - role: ${yamlScalar(message.role)}`);
      pushKV(4, 'content', message.content ?? '');
    }
  }

  const target = sample.target_turn || {};
  out.push('target_turn:');
  out.push(`  turn: ${Number(target.turn || 0)}`);
  out.push(`  role: ${yamlScalar(target.role || 'assistant')}`);
  pushKV(2, 'original_text', target.original_text ?? '');
  pushKV(2, 'user_prompt', target.user_prompt ?? '');
  pushKV(2, 'note', target.note ?? '');

  const label = sample.label || {};
  out.push('label:');
  const problemTypes = (label.problem_types || []).map((item) => normalizeProblemType(item)).filter(Boolean);
  if (problemTypes.length === 0) {
    out.push('  problem_types: []');
  } else {
    out.push('  problem_types:');
    for (const item of problemTypes) out.push(`    - ${yamlScalar(item)}`);
  }
  out.push(`  severity: ${yamlScalar(label.severity || '')}`);
  pushKV(2, 'comment', label.comment ?? '');
  pushKV(2, 'expected_behavior', label.expected_behavior ?? '');

  out.push('context_range:');
  out.push(`  mode: ${yamlScalar(sample.context_range?.mode || 'full')}`);

  const meta = sample.meta || {};
  const metaKeys = Object.keys(meta).filter((key) => meta[key] !== undefined);
  if (metaKeys.length === 0) {
    out.push('meta: {}');
  } else {
    out.push('meta:');
    for (const key of metaKeys) pushKV(2, key, meta[key]);
  }

  return out.join('\n') + '\n';
}

export interface YamlSample {
  sample_id: string;
  messages: DialogueMessage[];
  target_turn: TargetTurn;
  label: {
    problem_types: string[];
    severity: string | null;
    comment: string;
    expected_behavior: string;
  };
  context_range: { mode: string };
  meta: Record<string, unknown>;
}
