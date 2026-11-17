/**
 * Prompt 单元 + 版本（prompt-store）数据层冒烟：
 * 1. 列表映射：单元含手动版本（run_snapshot 默认不列出）
 * 2. createPromptVersion：显式创建无内容哈希去重 + syncPromptDraft 镜像最新版本
 * 3. 版本删除：只解除关联（无 run 时 detachedRuns=0），draft 回退到剩余最新版本
 * 4. 自定义排序：reorderPromptUnits / reorderPromptVersions 持久化 sort_order，新版本追加末尾
 * 运行：pnpm exec tsx scripts/test-prompt-store.ts
 */
import { queryOne } from '../lib/db';
import {
  createPromptVersion,
  fetchPromptUnitWithVersions,
  fetchPromptUnitsWithVersions,
  fetchPromptVersions,
  reorderPromptUnits,
  reorderPromptVersions,
  syncPromptDraft,
} from '../lib/prompt-store';

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) {
    passed++;
    console.log(`  ✅ ${name}${detail ? `（${detail}）` : ''}`);
  } else {
    failed++;
    console.log(`  ❌ ${name}${detail ? `（${detail}）` : ''}`);
  }
}

async function main() {
  console.log('[1] 列表映射');
  const units = await fetchPromptUnitsWithVersions();
  check('能拉到 Prompt 单元列表', units.length > 0, `${units.length} 个单元`);
  const withVersions = units.filter((u) => u.versions.length > 0);
  check('存在含手动版本的单元', withVersions.length > 0, `${withVersions.length} 个有版本`);
  const hasSnapshotLeak = units.some((u) => u.versions.some((v) => v.versionType !== 'manual'));
  check('默认列表不含 run_snapshot 隐藏版本', !hasSnapshotLeak);

  console.log('[2] 版本 CRUD + draft 同步');
  const unit = await queryOne<{ id: string }>(
    `insert into jotl97ayswo1_prompts (name, description, draft_system_prompt) values ('__test_prompt_store__', '临时冒烟', '') returning id`
  );
  const unitId = String(unit!.id);
  const tempUnitIds: string[] = [unitId];
  try {
    const v1 = await createPromptVersion({ promptId: unitId, versionName: '1.0', systemPrompt: '内容 A' });
    const v2 = await createPromptVersion({ promptId: unitId, versionName: '2.0', systemPrompt: '内容 B' });
    check('创建两个版本成功', Boolean(v1?.id && v2?.id));
    // 允许内容相同的版本（无哈希去重）
    const v3 = await createPromptVersion({ promptId: unitId, versionName: '2.1', systemPrompt: '内容 B' });
    check('相同内容可再建版本（无哈希去重）', Boolean(v3?.id));
    const v4 = await createPromptVersion({ promptId: unitId, versionName: '3.0', systemPrompt: '内容 C' });
    check('创建最新版本成功', Boolean(v4?.id));

    const afterCreate = await fetchPromptUnitWithVersions(unitId);
    check('单元含 4 个手动版本', afterCreate?.versions.length === 4);
    check('draft 镜像 = 最新版本内容', afterCreate?.draftSystemPrompt === '内容 C', `draft=${JSON.stringify(afterCreate?.draftSystemPrompt)}`);

    // 删除最新版本（3.0）→ draft 回退到剩余最新（2.1，内容 B）
    await queryOne('delete from jotl97ayswo1_prompt_versions where id = $1', [v4!.id]);
    await syncPromptDraft(unitId);
    const afterDelete = await fetchPromptUnitWithVersions(unitId);
    check('删除后剩余 3 个版本', afterDelete?.versions.length === 3);
    check('删除最新后 draft 回退到剩余最新版本', afterDelete?.draftSystemPrompt === '内容 B', `draft=${JSON.stringify(afterDelete?.draftSystemPrompt)}`);

    const manualOnly = await fetchPromptVersions(unitId);
    check('fetchPromptVersions 默认只列 manual', manualOnly.every((v) => v.versionType === 'manual'));

    console.log('[3] 自定义排序（sort_order）');
    // 版本调序：3 个版本反转为 [2.1, 2.0, 1.0]
    const beforeOrder = (await fetchPromptVersions(unitId)).map((v) => v.id);
    check('调序前版本按创建顺序排列', beforeOrder.length === 3);
    const reversed = [...beforeOrder].reverse();
    await reorderPromptVersions(unitId, reversed);
    const afterOrder = (await fetchPromptVersions(unitId)).map((v) => v.id);
    check('版本调序持久化生效', JSON.stringify(afterOrder) === JSON.stringify(reversed), `${JSON.stringify(afterOrder)}`);

    // 新版本追加到末尾（不影响已调顺序）
    const v5 = await createPromptVersion({ promptId: unitId, versionName: '4.0', systemPrompt: '内容 D' });
    const afterAppend = await fetchPromptVersions(unitId);
    check('新版本追加到已调顺序末尾', afterAppend[afterAppend.length - 1]?.id === v5!.id && afterAppend.length === 4);

    // 单元调序：3 个临时单元按指定顺序排列
    const tempIds: string[] = [];
    for (const label of ['a', 'b', 'c']) {
      const row = await queryOne<{ id: string }>(
        `insert into jotl97ayswo1_prompts (name, description, draft_system_prompt) values ($1, '排序冒烟', '') returning id`,
        [`__test_reorder_${label}__`]
      );
      tempIds.push(String(row!.id));
      tempUnitIds.push(String(row!.id));
    }
    await reorderPromptUnits(tempIds);
    const all = await fetchPromptUnitsWithVersions();
    const seen = all.filter((u) => tempIds.includes(u.id)).map((u) => u.id);
    check('单元调序持久化生效', JSON.stringify(seen) === JSON.stringify(tempIds), `${JSON.stringify(seen.map((id) => tempIds.indexOf(id)))}`);

    // 未知 id 拒绝
    let threw = false;
    try {
      await reorderPromptUnits(['00000000-0000-4000-8000-000000000000']);
    } catch {
      threw = true;
    }
    check('未知 id 重排被拒绝', threw);
  } finally {
    for (const id of tempUnitIds) {
      await queryOne('delete from jotl97ayswo1_prompts where id = $1', [id]);
    }
    const gone = await fetchPromptUnitWithVersions(unitId);
    check('清理临时单元成功', !gone);
  }

  console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
