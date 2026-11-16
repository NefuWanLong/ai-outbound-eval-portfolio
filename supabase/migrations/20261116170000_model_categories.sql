-- Phase 14: 模型分类（生成模型 / 测试模型）
-- 两步评测：第一步用生成模型跑 Case，第二步用测试模型 + Prompt 评审输出。
-- 每个模型可归类为 generator（仅生成）/ eval（仅测试）/ both（两者皆可，缺省值）。
-- 「模型配置」页按生成/测试分组展示，工作台与重测面板按下拉分类筛选。

alter table jotl97ayswo1_model_settings
  add column if not exists model_categories jsonb not null default '{}'::jsonb;

comment on column jotl97ayswo1_model_settings.model_categories is
  '模型分类：{ "model-xxx": "generator" | "eval" | "both" }，缺省 both（生成与测试均可用）';
