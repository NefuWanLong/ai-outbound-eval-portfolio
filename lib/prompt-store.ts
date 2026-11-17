import crypto from 'node:crypto';
import { queryOne, queryRows } from './db';

/**
 * Prompt 单元 + 版本管理（新数据模型）：
 * - jotl97ayswo1_prompts = Prompt 单元（原「分组」语义）
 * - jotl97ayswo1_prompt_versions = 显式版本（原组下「1.0」「2.0」）；run_snapshot 为运行内容追溯的隐藏版本
 */

export type PromptVersionRecord = {
  id: string;
  promptId: string;
  versionName: string;
  systemPrompt: string;
  note: string | null;
  versionType: 'manual' | 'run_snapshot';
  contentHash: string;
  sortOrder: number;
  createdAt: string;
};

export type PromptUnitRecord = {
  id: string;
  name: string;
  description: string | null;
  tags: string[];
  draftSystemPrompt: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  versions: PromptVersionRecord[];
};

export function hashPromptContent(systemPrompt: string) {
  return crypto.createHash('sha256').update(systemPrompt).digest('hex');
}

export function mapPromptVersion(row: Record<string, unknown>): PromptVersionRecord {
  return {
    id: String(row.id),
    promptId: String(row.prompt_id),
    versionName: String(row.version_name || ''),
    systemPrompt: String(row.system_prompt || ''),
    note: row.note ? String(row.note) : null,
    versionType: row.version_type === 'run_snapshot' ? 'run_snapshot' : 'manual',
    contentHash: String(row.content_hash || ''),
    sortOrder: Number(row.sort_order || 0),
    createdAt: String(row.created_at || ''),
  };
}

export function mapPromptUnit(row: Record<string, unknown>, versions: PromptVersionRecord[] = []): PromptUnitRecord {
  return {
    id: String(row.id),
    name: String(row.name || ''),
    description: row.description ? String(row.description) : null,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    draftSystemPrompt: String(row.draft_system_prompt || ''),
    sortOrder: Number(row.sort_order || 0),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
    versions,
  };
}

/** 版本列表（默认只列显式版本；includeSnapshots 时含 run_snapshot 隐藏版本） */
export async function fetchPromptVersions(promptId: string, opts?: { includeSnapshots?: boolean }) {
  const where = opts?.includeSnapshots
    ? 'prompt_id = $1'
    : "prompt_id = $1 and version_type = 'manual'";
  const rows = await queryRows<Record<string, unknown>>(
    `select * from jotl97ayswo1_prompt_versions where ${where} order by sort_order asc, created_at asc, version_name asc`,
    [promptId]
  );
  return rows.map(mapPromptVersion);
}

/** 全部 Prompt 单元（含各自的手动版本，按自定义 sort_order 排序） */
export async function fetchPromptUnitsWithVersions(): Promise<PromptUnitRecord[]> {
  const units = await queryRows<Record<string, unknown>>(
    'select * from jotl97ayswo1_prompts order by sort_order asc, created_at desc'
  );
  const versions = await queryRows<Record<string, unknown>>(
    "select * from jotl97ayswo1_prompt_versions where version_type = 'manual' order by sort_order asc, created_at asc, version_name asc"
  );
  const byPrompt = new Map<string, PromptVersionRecord[]>();
  for (const row of versions) {
    const list = byPrompt.get(String(row.prompt_id)) || [];
    list.push(mapPromptVersion(row));
    byPrompt.set(String(row.prompt_id), list);
  }
  return units.map((row) => mapPromptUnit(row, byPrompt.get(String(row.id)) || []));
}

export async function fetchPromptUnitWithVersions(id: string): Promise<PromptUnitRecord | null> {
  const unit = await queryOne<Record<string, unknown>>('select * from jotl97ayswo1_prompts where id = $1', [id]);
  if (!unit) return null;
  return mapPromptUnit(unit, await fetchPromptVersions(id));
}

/**
 * 新增显式版本（不做内容哈希去重：版本是用户管理的实体，允许内容相同）。
 * 创建后同步单元 draft 镜像为最新版本内容。
 */
export async function createPromptVersion(input: {
  promptId: string;
  versionName: string;
  systemPrompt: string;
  note?: string | null;
}) {
  const versionName = input.versionName.trim();
  if (!versionName) throw new Error('versionName is required');
  const row = await queryOne<Record<string, unknown>>(
    `insert into jotl97ayswo1_prompt_versions (prompt_id, version_name, system_prompt, note, version_type, content_hash, sort_order)
     values ($1, $2, $3, $4, 'manual', $5,
       coalesce((select max(sort_order) + 1 from jotl97ayswo1_prompt_versions where prompt_id = $1), 0))
     returning *`,
    [input.promptId, versionName, input.systemPrompt, input.note || null, hashPromptContent(input.systemPrompt)]
  );
  if (!row) throw new Error('Failed to create prompt version');
  await syncPromptDraft(input.promptId);
  return mapPromptVersion(row);
}

/**
 * 同步单元 draft_system_prompt 镜像 = 最新手动版本的内容（兼容旧读取路径）。
 * 版本创建/编辑/删除后调用。
 * 「最新」按创建时间判断，与展示顺序（sort_order）无关。
 */
export async function syncPromptDraft(promptId: string) {
  await queryOne(
    `update jotl97ayswo1_prompts set
       draft_system_prompt = coalesce((
         select system_prompt from jotl97ayswo1_prompt_versions
         where prompt_id = $1 and version_type = 'manual'
         order by created_at desc, version_name desc limit 1), ''),
       updated_at = now()
     where id = $1
     returning id`,
    [promptId]
  );
}

/** 校验 ids 集合与库中一致（去重后全量匹配），否则抛错 */
async function assertReorderIds(table: 'jotl97ayswo1_prompts' | 'jotl97ayswo1_prompt_versions', ids: string[], extraWhere = '', extraParams: unknown[] = []) {
  const unique = Array.from(new Set(ids));
  if (unique.length === 0) throw new Error('ids is required');
  if (unique.length !== ids.length) throw new Error('ids contains duplicates');
  const row = await queryOne<{ count: string }>(
    `select count(*)::text as count from ${table} where id = any($1)${extraWhere}`,
    [unique, ...extraParams]
  );
  if (Number(row?.count || 0) !== unique.length) throw new Error('ids contains unknown items');
}

/** 整体重排 Prompt 单元顺序（ids = 目标顺序全量列表） */
export async function reorderPromptUnits(orderedIds: string[]) {
  await assertReorderIds('jotl97ayswo1_prompts', orderedIds);
  await queryOne(
    `update jotl97ayswo1_prompts p set sort_order = x.ord
     from unnest($1::uuid[]) with ordinality as x(id, ord)
     where p.id = x.id
     returning p.id`,
    [orderedIds]
  );
}

/** 整体重排某 Prompt 下版本顺序（ids = 目标顺序全量列表，须全部属于 promptId） */
export async function reorderPromptVersions(promptId: string, orderedIds: string[]) {
  await assertReorderIds('jotl97ayswo1_prompt_versions', orderedIds, ' and prompt_id = $2', [promptId]);
  await queryOne(
    `update jotl97ayswo1_prompt_versions v set sort_order = x.ord
     from unnest($1::uuid[]) with ordinality as x(id, ord)
     where v.id = x.id
     returning v.id`,
    [orderedIds]
  );
}
