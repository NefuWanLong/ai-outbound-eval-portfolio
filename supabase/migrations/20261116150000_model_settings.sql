-- Phase 13: 模型配置（API 地址 / API Key / 自定义模型列表）
-- 「单次调试」改为「模型配置」：模型网关配置从纯环境变量升级为 DB 可配置（env 作兜底）

create table if not exists jotl97ayswo1_model_settings (
  key text primary key default 'default',
  -- OpenAI 兼容网关地址（默认公司模型网关）
  base_url text not null default 'https://model.zhenguanyu.com/v1',
  -- 网关 API Key（空 = 回退使用环境变量 MODEL_API_KEY）
  api_key text not null default '',
  -- 自定义模型：[{ "id": "model-xxx", "name": "展示名" }]，网关 /models 未列出也可手动加入
  custom_models jsonb not null default '[]'::jsonb,
  -- 隐藏模型：["model-xxx"]，不出现在任何模型下拉里
  disabled_models jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into jotl97ayswo1_model_settings (key) values ('default')
on conflict (key) do nothing;
