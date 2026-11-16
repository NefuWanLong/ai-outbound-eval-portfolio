// 自测模型配置写入层的合并语义（防止「新加模型覆盖掉旧模型」回归）。
// ⚠️ 会临时改写 model_settings，开始前先快照真实配置，结束（含失败）后严格还原快照，绝不硬编码清空。
import { queryOne } from '../lib/db';
import { upsertModelSettings } from '../lib/model-settings-store';

type Snapshot = { customModels: unknown; disabledModels: unknown; modelCategories: unknown };

async function loadSnapshot(): Promise<Snapshot> {
  const row = await queryOne<Record<string, unknown>>(
    `select custom_models, disabled_models, model_categories from jotl97ayswo1_model_settings where key = 'default'`
  );
  return {
    customModels: row?.custom_models ?? '[]',
    disabledModels: row?.disabled_models ?? '[]',
    modelCategories: row?.model_categories ?? '{}',
  };
}

async function restoreSnapshot(snap: Snapshot) {
  await queryOne(
    `update jotl97ayswo1_model_settings
     set custom_models = coalesce($1::jsonb, '[]'::jsonb),
         disabled_models = coalesce($2::jsonb, '[]'::jsonb),
         model_categories = coalesce($3::jsonb, '{}'::jsonb),
         updated_at = now()
     where key = 'default'`,
    [
      snap.customModels == null ? null : JSON.stringify(snap.customModels),
      snap.disabledModels == null ? null : JSON.stringify(snap.disabledModels),
      snap.modelCategories == null ? null : JSON.stringify(snap.modelCategories),
    ]
  );
}

async function readModels(): Promise<{ id: string; name?: string; baseUrl?: string; apiKey?: string }[]> {
  const row = await queryOne<Record<string, unknown>>(
    `select custom_models from jotl97ayswo1_model_settings where key = 'default'`
  );
  return (row?.custom_models as { id: string; name?: string; baseUrl?: string; apiKey?: string }[]) ?? [];
}

let failed = 0;
function check(label: string, ok: boolean) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${label}`);
  if (!ok) failed += 1;
}

async function main() {
  const snap = await loadSnapshot();
  console.log('快照（真实配置）models:', JSON.stringify((snap.customModels as unknown[] | null) ?? []));
  try {
    // 基线：写入两个已知模型（merge-a 带独立 API 地址 / Key，验证字段级合并不丢配置）
    await upsertModelSettings({
      customModels: [
        { id: 'merge-a', name: 'A', baseUrl: 'https://a.example/v1', apiKey: 'sk-a' },
        { id: 'merge-b', name: 'B' },
      ],
      customModelsReplace: true,
      modelCategories: { 'merge-a': 'generator', 'merge-b': 'eval' },
    });

    // 1. 只传新数组（模拟直连 API / 脚本导入）→ 旧模型必须保留
    await upsertModelSettings({ customModels: [{ id: 'merge-c', name: 'C' }] });
    let models = await readModels();
    let ids = models.map((m) => m.id);
    console.log('1. 只传新模型合并后:', ids.join(','));
    check('旧模型 merge-a / merge-b 保留', ids.includes('merge-a') && ids.includes('merge-b'));
    check('新模型 merge-c 追加', ids.includes('merge-c'));
    check('旧模型顺序在前', ids[0] === 'merge-a' && ids[1] === 'merge-b' && ids[2] === 'merge-c');

    // 2. 同 id 更新展示名 → 不丢其他模型，且不丢该模型的独立 URL / Key（字段级合并）
    await upsertModelSettings({ customModels: [{ id: 'merge-a', name: 'A改名' }] });
    models = await readModels();
    const mergeA = models.find((m) => m.id === 'merge-a');
    check('同 id 更新展示名', mergeA?.name === 'A改名');
    check('改名不丢其他模型', models.length === 3);
    check('改名不丢独立 API 地址', mergeA?.baseUrl === 'https://a.example/v1');
    check('改名不丢独立 API Key', mergeA?.apiKey === 'sk-a');

    // 2b. 只更新独立 URL → Key 与展示名保持不变
    await upsertModelSettings({ customModels: [{ id: 'merge-a', baseUrl: 'https://b.example/v1' }] });
    const mergeA2 = (await readModels()).find((m) => m.id === 'merge-a');
    check('独立 API 地址更新生效', mergeA2?.baseUrl === 'https://b.example/v1');
    check('改 URL 不丢独立 API Key', mergeA2?.apiKey === 'sk-a');
    check('改 URL 不丢展示名', mergeA2?.name === 'A改名');

    // 2c. 空串 = 清除该字段：清掉独立 Key（回退全局），URL 仍在
    await upsertModelSettings({ customModels: [{ id: 'merge-a', apiKey: '' }] });
    const mergeA3 = (await readModels()).find((m) => m.id === 'merge-a');
    check('空串清除独立 API Key', mergeA3?.apiKey == null || mergeA3?.apiKey === '');
    check('清 Key 不丢独立 API 地址', mergeA3?.baseUrl === 'https://b.example/v1');

    // 3. 按 id 删除 → 只删目标
    await upsertModelSettings({ customModelsRemove: ['merge-c'] });
    ids = (await readModels()).map((m) => m.id);
    console.log('3. 删除 merge-c 后:', ids.join(','));
    check('删除生效', !ids.includes('merge-c'));
    check('其余保留', ids.includes('merge-a') && ids.includes('merge-b'));

    // 4. 分类合并 + unset
    await upsertModelSettings({ modelCategories: { 'merge-a': 'eval' }, modelCategoriesUnset: ['merge-b'] });
    const row = await queryOne<Record<string, unknown>>(
      `select model_categories from jotl97ayswo1_model_settings where key = 'default'`
    );
    const cats = (row?.model_categories ?? {}) as Record<string, string>;
    console.log('4. 分类:', JSON.stringify(cats));
    check('分类更新生效', cats['merge-a'] === 'eval');
    check('分类 unset 生效', !('merge-b' in cats));

    // 5. customModelsReplace 整包替换
    await upsertModelSettings({ customModels: [{ id: 'only' }], customModelsReplace: true });
    ids = (await readModels()).map((m) => m.id);
    check('整包替换生效', ids.length === 1 && ids[0] === 'only');

    // 6. 不传 customModels 时不动 custom_models（「不传保持不变」）
    await upsertModelSettings({
      customModels: [{ id: 'keep-1' }, { id: 'keep-2' }],
      customModelsReplace: true,
    });
    await upsertModelSettings({ disabledModels: ['keep-2'] });
    ids = (await readModels()).map((m) => m.id);
    check('只改 disabledModels 时自定义模型不变', ids.includes('keep-1') && ids.includes('keep-2'));

    console.log(failed === 0 ? 'PASS（全部通过）' : `FAIL（${failed} 项未通过）`);
  } finally {
    await restoreSnapshot(snap);
    const after = await readModels();
    console.log('已还原真实配置, models:', JSON.stringify(after.map((m) => m.id)));
  }
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('ERR', e instanceof Error ? e.message : e);
  process.exit(1);
});
