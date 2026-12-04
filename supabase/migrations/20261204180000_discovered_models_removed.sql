-- 自动发现模型的移除排除清单
-- 自动发现（GET /models）的模型是读取时从网关聚合的，不落库——直接删掉后，
-- 下次拉取又会重新出现。该列存管理员主动移除的自动发现模型 ID 集合：
-- { "model-xxx": true }。合并模型列表时跳过这些模型（仅自动发现路径，手动清单不受影响）。
-- 手动清单里的同名模型不排除（管理员显式添加视为恢复使用）。

alter table jotl97ayswo1_model_settings
  add column if not exists discovered_models_removed jsonb not null default '{}'::jsonb;

comment on column jotl97ayswo1_model_settings.discovered_models_removed is
  '已移除的自动发现模型排除清单：{ "model-xxx": true }，合并模型列表时跳过';
