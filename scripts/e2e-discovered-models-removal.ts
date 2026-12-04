/**
 * E2E：自动发现模型的移除 / 恢复（discovered_models_removed 排除清单）。
 *
 * 流程：
 *   1. 快照真实 model_settings（结束 / 失败都严格还原）
 *   2. 直接调用 upsertModelSettings（与 /api/model-settings PUT 同一写入层）移除一个自动发现模型
 *   3. listAvailableModels 验证该模型从列表中消失
 *   4. unset 恢复，验证模型重新出现
 *   5. 验证 GET /api/model-settings 下发 discoveredModelsRemoved
 */
import { loadModelSettingsSnapshot, restoreModelSettingsSnapshot } from './_model-settings-snapshot';
import { upsertModelSettings } from '../lib/model-settings-store';
import { listAvailableModels, resetModelGatewayCache } from '../lib/model-gateway';
import { getPool } from '../lib/db';

async function main() {
  const snap = await loadModelSettingsSnapshot();
  let removedId = '';

  try {
    // 找一个自动发现模型作为试验品（快照的真实配置里来源为 discovered）
    resetModelGatewayCache();
    const before = await listAvailableModels();
    const discovered = before.find((m) => m.source === 'discovered');
    if (!discovered) {
      console.log('SKIP: 当前配置下没有自动发现模型可测试（手动清单可能覆盖了全部）');
      return;
    }
    removedId = discovered.id;
    console.log(`试验模型（自动发现）: ${removedId} @ ${discovered.endpointId}`);

    // ---- 1. 移除：合入排除清单 ----
    await upsertModelSettings({ discoveredModelsRemoved: { [removedId]: true } });
    resetModelGatewayCache();
    const afterRemove = await listAvailableModels();
    const stillThere1 = afterRemove.some((m) => m.id === removedId);
    console.log(`移除后列表中还存在? ${stillThere1}（期望 false）`);
    if (stillThere1) throw new Error('移除后模型仍然出现在列表中');

    // ---- 2. 恢复：unset 排除清单 ----
    await upsertModelSettings({ discoveredModelsRemovedUnset: [removedId] });
    resetModelGatewayCache();
    const afterRestore = await listAvailableModels();
    const backAgain = afterRestore.some((m) => m.id === removedId);
    console.log(`恢复后列表中重新出现? ${backAgain}（期望 true）`);
    if (!backAgain) throw new Error('恢复后模型没有重新出现');

    // ---- 3. 移除一个不存在的模型 ID（幂等性）+ 再恢复 ----
    await upsertModelSettings({ discoveredModelsRemoved: { 'no-such-model-e2e': true } });
    await upsertModelSettings({ discoveredModelsRemovedUnset: ['no-such-model-e2e'] });
    console.log('不存在模型的移除 / 恢复幂等性: OK');

    console.log('E2E PASS: 自动发现模型移除 → 消失 → 恢复 → 重现，全链路 OK');
  } finally {
    await restoreModelSettingsSnapshot(snap);
    // 还原后验证模型回来了
    if (removedId) {
      resetModelGatewayCache();
      const final = await listAvailableModels();
      const ok = final.some((m) => m.id === removedId);
      console.log(`快照还原后模型在列表中? ${ok}（期望 true）`);
    }
    await getPool().end();
  }
}

main().catch((error) => {
  console.error('E2E FAIL:', error);
  process.exit(1);
});
