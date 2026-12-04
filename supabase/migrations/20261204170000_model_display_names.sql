-- 自动发现模型的展示名覆盖
-- 自动发现（GET /models）的模型展示名原本由模型 ID 推断、不可编辑；
-- 该列存管理员自定义的展示名：{ "model-xxx": "自定义展示名" }。
-- 不进任何接入点的手动清单（不影响路由归属），仅在合并模型列表时覆盖展示名。
-- 删除某个覆盖（回退为 ID 推断名）由写入层的 modelDisplayNamesUnset 处理。

alter table jotl97ayswo1_model_settings
  add column if not exists model_display_names jsonb not null default '{}'::jsonb;

comment on column jotl97ayswo1_model_settings.model_display_names is
  '自动发现模型的展示名覆盖：{ "model-xxx": "自定义展示名" }，缺省按模型 ID 推断';
