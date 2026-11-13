import type { CaseStatus, DialogueMessage, TargetTurn, CaseMeta, Severity } from './prompt-eval-types';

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

export function computeCaseState(input: {
  hasMessages: boolean;
  hasTargetTurn: boolean;
}): { status: CaseStatus; testable: boolean } {
  let status: CaseStatus = 'ready';
  if (!input.hasMessages || !input.hasTargetTurn) status = 'missing_json';
  return { status, testable: status === 'ready' };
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

/** 解析 YAML 对话标注数据集，支持单 sample 和多 sample（--- 分隔） */
export function parseYamlDataset(text: string): { samples: YamlSample[]; errors: string[] } {
  const samples: YamlSample[] = [];
  const errors: string[] = [];

  // 按 --- 分隔多个 sample（YAML 文档分隔符）
  const documents = text.split(/^---\s*$/m).filter((doc) => doc.trim());

  for (let i = 0; i < documents.length; i++) {
    try {
      const sample = parseYamlSample(documents[i]);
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
  let currentIndent = 0;
  let inBlock = false;
  let blockLines: string[] = [];
  let blockKey = '';

  const flushBlock = () => {
    if (!inBlock) return;
    const blockContent = blockLines.join('\n');
    if (blockKey === 'messages') {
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
    if (!trimmed || trimmed.startsWith('#')) continue;

    // 检测顶层 key
    const topMatch = line.match(/^([a-z_]+):\s*(.*)/);
    if (topMatch && !line.startsWith(' ') && !line.startsWith('\t')) {
      flushBlock();
      currentKey = topMatch[1];
      const inlineVal = topMatch[2].trim();
      if (inlineVal) {
        result[currentKey] = parseScalar(inlineVal);
      } else {
        // 可能是块级
        inBlock = true;
        blockKey = currentKey;
        blockLines = [];
        currentIndent = 0;
      }
      continue;
    }

    if (inBlock) {
      blockLines.push(line);
    } else if (currentKey && line.match(/^\s+/)) {
      // 简单的 key: value 在顶层 key 下面
      const kv = trimmed.match(/^([a-z_]+):\s*(.*)/);
      if (kv && typeof result[currentKey] === 'object' && result[currentKey] !== null && !Array.isArray(result[currentKey])) {
        (result[currentKey] as Record<string, unknown>)[kv[1]] = parseScalar(kv[2].trim());
      }
    }
  }
  flushBlock();

  if (!result.sample_id) return null;

  return result as unknown as YamlSample;
}

function parseScalar(val: string): unknown {
  if (val === '""' || val === "''") return '';
  if (val.startsWith('"') && val.endsWith('"')) return val.slice(1, -1);
  if (val.startsWith("'") && val.endsWith("'")) return val.slice(1, -1);
  if (/^\d+$/.test(val)) return Number(val);
  return val;
}

function parseMessages(block: string): DialogueMessage[] {
  const messages: DialogueMessage[] = [];
  let currentRole = '';
  let currentContent: string[] = [];
  let inContent = false;

  for (const line of block.split('\n')) {
    const roleMatch = line.match(/^\s*-?\s*role:\s*(.+)/);
    if (roleMatch) {
      if (currentRole) {
        messages.push({ role: currentRole as DialogueMessage['role'], content: currentContent.join('\n').trim() });
      }
      currentRole = roleMatch[1].trim().replace(/^["']|["']$/g, '');
      currentContent = [];
      inContent = false;
      continue;
    }
    const contentMatch = line.match(/^\s*content:\s*(.*)/);
    if (contentMatch) {
      const inline = contentMatch[1].trim();
      if (inline) {
        currentContent.push(inline.replace(/^["']|["']$/g, ''));
      } else {
        inContent = true;
      }
      continue;
    }
    if (inContent) {
      currentContent.push(line.replace(/^\s+/, ''));
    }
  }
  if (currentRole) {
    messages.push({ role: currentRole as DialogueMessage['role'], content: currentContent.join('\n').trim() });
  }
  return messages;
}

function parseTargetTurn(block: string): TargetTurn {
  const result: Record<string, unknown> = {};
  for (const line of block.split('\n')) {
    const m = line.match(/^\s*([a-z_]+):\s*(.*)/);
    if (m) {
      const val = m[2].trim();
      if (val) {
        result[m[1]] = parseScalar(val);
      } else {
        result[m[1]] = '';
      }
    }
  }
  return {
    turn: Number(result.turn || 0),
    role: String(result.role || 'assistant'),
    original_text: String(result.original_text || ''),
    user_prompt: String(result.user_prompt || ''),
    note: String(result.note || ''),
  };
}

function parseLabel(block: string): { problem_types: string[]; severity: string | null; comment: string; expected_behavior: string } {
  const result: Record<string, unknown> = {};
  let inArray = false;
  let arrayKey = '';
  let arrayItems: string[] = [];

  for (const line of block.split('\n')) {
    const arrayItemMatch = line.match(/^\s+-\s+(.*)/);
    if (arrayItemMatch && inArray) {
      arrayItems.push(arrayItemMatch[1].trim().replace(/^["']|["']$/g, ''));
      continue;
    }

    const kv = line.match(/^\s*([a-z_]+):\s*(.*)/);
    if (kv) {
      if (inArray && arrayKey) {
        result[arrayKey] = arrayItems;
        inArray = false;
        arrayItems = [];
      }
      const key = kv[1];
      const val = kv[2].trim();
      if (!val) {
        inArray = true;
        arrayKey = key;
      } else {
        result[key] = parseScalar(val);
      }
    }
  }
  if (inArray && arrayKey) {
    result[arrayKey] = arrayItems;
  }

  return {
    problem_types: Array.isArray(result.problem_types) ? result.problem_types as string[] : [],
    severity: result.severity ? String(result.severity) : null,
    comment: String(result.comment || ''),
    expected_behavior: String(result.expected_behavior || ''),
  };
}

function parseMeta(block: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const line of block.split('\n')) {
    const m = line.match(/^\s*([a-z_]+):\s*(.*)/);
    if (m) {
      result[m[1]] = parseScalar(m[2].trim());
    }
  }
  return result;
}

function parseContextRange(block: string): { mode: string } {
  for (const line of block.split('\n')) {
    const m = line.match(/^\s*mode:\s*(.*)/);
    if (m) return { mode: m[1].trim().replace(/^["']|["']$/g, '') };
  }
  return { mode: 'full' };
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
