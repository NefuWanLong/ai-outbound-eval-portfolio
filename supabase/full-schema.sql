create extension if not exists pgcrypto;
CREATE TABLE IF NOT EXISTS jotl97ayswo1_scenarios (
 id uuid primary key default gen_random_uuid(),
 family uuid not null,
 version integer not null,
 script jsonb not null,
 created_at timestamptz not null default now(),
 unique(family,version)
);
CREATE TABLE IF NOT EXISTS jotl97ayswo1_scenario_runs (
 id uuid primary key default gen_random_uuid(),
 scenario uuid not null references jotl97ayswo1_scenarios(id),
 config jsonb not null,
 state jsonb not null,
 revision integer not null default 0,
 locked_until timestamptz,
 review text,
 created_at timestamptz not null default now()
);

-- 迁移幂等标记表
create table if not exists jotl97ayswo1_schema_flags (
  key text primary key,
  applied_at timestamptz not null default now()
);

-- 旧「分组」表：新语义下每个分组就是一个 Prompt（已升格为 jotl97ayswo1_prompts 单元行），
-- 表结构保留仅为兼容历史 join，不再写入数据。
create table if not exists jotl97ayswo1_prompt_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Prompt 单元（以 prompt 为单位，内置不同版本）
create table if not exists jotl97ayswo1_prompts (
  id uuid primary key default gen_random_uuid(),
  -- 旧字段：新语义下恒为 null，保留仅为兼容历史 join
  group_id uuid references jotl97ayswo1_prompt_groups(id) on delete set null,
  name text not null,
  description text,
  tags text[] not null default '{}',
  -- 最近编辑版本内容的镜像（兼容旧读取路径；权威内容在 prompt_versions.system_prompt）
  draft_system_prompt text not null default '',
  -- 自定义展示顺序（管理页 ↑↓ / ←→ 调序持久化；越小越靠前）
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Prompt 版本（显式管理：可新增/删除；run_snapshot 为运行内容追溯的隐藏版本，UI 不展示）
create table if not exists jotl97ayswo1_prompt_versions (
  id uuid primary key default gen_random_uuid(),
  prompt_id uuid not null references jotl97ayswo1_prompts(id) on delete cascade,
  version_name text not null,
  system_prompt text not null,
  note text,
  version_type text not null default 'manual' check (version_type in ('manual', 'run_snapshot')),
  content_hash text not null,
  -- 自定义展示顺序（版本 tag 顺序；越小越靠前）
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists jotl97ayswo1_datasets (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists jotl97ayswo1_cases (
  id uuid primary key default gen_random_uuid(),
  dataset_id uuid not null references jotl97ayswo1_datasets(id) on delete cascade,
  sample_id text not null,
  messages jsonb not null default '[]'::jsonb,
  target_turn jsonb not null default '{}'::jsonb,
  problem_types text[] not null default '{}',
  severity text check (severity in ('高','中','低')),
  label_comment text,
  expected_behavior text,
  context_mode text default 'full',
  meta jsonb not null default '{}'::jsonb,
  session_id text,
  annotator text,
  review_status text,
  status text not null default 'ready' check (status in ('ready', 'missing_json', 'missing_label', 'invalid_json', 'invalid_label', 'duplicate_pending')),
  testable boolean not null default true,
  version_no integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (dataset_id, sample_id, version_no)
);

create table if not exists jotl97ayswo1_problem_type_dict (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  display text not null,
  sort_order integer default 0,
  enabled boolean default true,
  created_at timestamptz not null default now()
);

insert into jotl97ayswo1_problem_type_dict (code, name, display, sort_order) values
  ('05', '死循环', '05｜死循环', 5),
  ('06', '家长提问后答非所问', '06｜家长提问后答非所问', 6),
  ('07', '操作进度未对齐/过早推进', '07｜操作进度未对齐/过早推进', 7),
  ('08', '未针对家长的问题进行有效回应', '08｜未针对家长的问题进行有效回应', 8),
  ('09', '操作故障定位不足', '09｜操作故障定位不足', 9),
  ('10', '说明与指引不清晰/不完整', '10｜说明与指引不清晰/不完整', 10),
  ('13', '无效方法重复/故障恢复不当', '13｜无效方法重复/故障恢复不当', 13),
  ('16', '应暂停、转接或结束时，仍继续推进', '16｜应暂停、转接或结束时，仍继续推进', 16),
  ('18', '被打断后重复原话', '18｜被打断后重复原话', 18),
  ('19', '自身身份前后不一致', '19｜自身身份前后不一致', 19),
  ('20', '品牌知识错误', '20｜品牌知识错误', 20),
  ('21', '用户纠正年级后仍说错', '21｜用户纠正年级后仍说错', 21),
  ('22', '读出思考过程', '22｜读出思考过程', 22),
  ('99', '其他', '其他', 99)
on conflict (code) do nothing;

-- 按问题类型建 Prompt 单元（一个类型一个 Prompt，版本在 prompt_versions 中管理）
insert into jotl97ayswo1_prompts (name, description)
select display, '问题类型「' || display || '」的 Prompt'
from jotl97ayswo1_problem_type_dict
where not exists (select 1 from jotl97ayswo1_prompts p where p.name = display);

-- 评审 Prompt 模板（第二步评测模型用）：让模型只输出四态判定码 + 理由，
-- 1 没问题 / 0 有问题 / -1 无法判断 / / 无法评测，系统只做精确匹配，不做关键词判定。
-- 与 supabase/migrations/20261118190000_judge_prompt_verdict_code.sql 及 lib/prompt-templates.ts 的 JUDGE_PROMPT_TEMPLATE 保持一致。
-- 命名与迁移映射保持一致：单元名 = 原分组名「通用｜评审模板」，版本名 = 原 Prompt 名「评审模板（输出结论）」。
insert into jotl97ayswo1_prompts (name, description, draft_system_prompt)
select '通用｜评审模板',
       '第二步评测模型使用的评审 Prompt（版本「评审模板（输出结论）」）',
       '你是严格的评测评审员。请评判「模型输出」的质量，「输入」仅供参考，不作为评判对象。

评判要点：
1. 模型输出是否正确、合理，符合辅导对话场景的要求；
2. 是否存在知识错误、幻觉、答非所问、重复啰嗦等问题；
3. 只评判「模型输出」本身，不要评判输入内容。

请从下面 4 个判定码中选且只选 1 个：
- 1：没问题（good case）
- 0：有问题（bad case）
- -1：无法判断（输入信息不足，无法判断对错）
- /：无法评测（没有可评判的模型输出）

只输出如下 JSON（不要输出其他任何内容）：
{"verdict": 1, "reason": "简短理由"}

说明：verdict 只能是 1、0、-1 或 "/" 之一，不要输出其他值；reason 用一两句话说明判定依据。'
where not exists (select 1 from jotl97ayswo1_prompts where name = '通用｜评审模板');

insert into jotl97ayswo1_prompt_versions (prompt_id, version_name, system_prompt, note, version_type, content_hash)
select p.id,
       '评审模板（输出结论）',
       p.draft_system_prompt,
       '通用评审 Prompt 模板：只输出 {"verdict": 1|0|-1|"/", "reason": "…"}，系统按判定码归类。',
       'manual',
       encode(sha256((p.id::text || p.draft_system_prompt)::bytea), 'hex')
from jotl97ayswo1_prompts p
where p.name = '通用｜评审模板'
  and not exists (
    select 1 from jotl97ayswo1_prompt_versions v
    where v.prompt_id = p.id and v.version_name = '评审模板（输出结论）'
  );

create table if not exists jotl97ayswo1_import_batches (
  id uuid primary key default gen_random_uuid(),
  dataset_id uuid not null references jotl97ayswo1_datasets(id) on delete cascade,
  import_type text not null check (import_type in ('json', 'json_folder', 'csv', 'manual_json', 'yaml', 'yaml_text')),
  duplicate_strategy text not null default 'overwrite' check (duplicate_strategy in ('overwrite', 'skip', 'version')),
  total_count integer not null default 0,
  success_count integer not null default 0,
  error_count integer not null default 0,
  report jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Durable evidence for temporary single-case requests; server service-role only.
create table if not exists jotl97ayswo1_generation_evidence (
  id uuid primary key default gen_random_uuid(),
  case_db_id uuid not null references jotl97ayswo1_cases(id) on delete cascade,
  snapshot jsonb not null,
  generator_output text,
  created_at timestamptz not null default now()
);
alter table jotl97ayswo1_generation_evidence enable row level security;
revoke all on jotl97ayswo1_generation_evidence from anon, authenticated;

create table if not exists jotl97ayswo1_evaluation_runs (
  id uuid primary key default gen_random_uuid(),
  prompt_id uuid not null references jotl97ayswo1_prompts(id) on delete cascade,
  prompt_version_id uuid references jotl97ayswo1_prompt_versions(id) on delete set null,
  matrix_batch_id uuid,
  name text,
  dataset_id uuid not null references jotl97ayswo1_datasets(id) on delete cascade,
  -- provider 仅作历史兼容，不再区分 Codex / Claude；所有模型统一走 OpenAI 兼容接口。
  provider text not null default 'model',
  -- 第二步评测模型（judge，配 Prompt 评第一步输出）
  model text not null,
  -- 第一步生成模型（跑 case 生成 assistant 回复）
  generator_model text,
  -- 第一步生成模型 Prompt（可空：空 = zero-shot 不带 system prompt）
  generator_prompt_id uuid references jotl97ayswo1_prompts(id) on delete set null,
  -- 第一步生成模型 Prompt 的版本（可空）
  generator_prompt_version_id uuid references jotl97ayswo1_prompt_versions(id) on delete set null,
  -- 生成模型可见字段开关（case 各模块对第一步生成模型可见/隐藏；默认只给 messages + user_prompt）
  generator_field_visibility jsonb,
  -- 评测模型（第二步 judge）输入可见字段开关 + 输入长度限制（模型输出 = 评判对象恒可见）
  judge_field_visibility jsonb,
  judge_input_max_chars integer,
  -- 是否经过生成模型（false = 跳过第一步生成，直接评 case 错误轮次输出）
  use_generator boolean not null default true,
  -- 发起运行的登录名（members.user_id 同口径；历史 run 为空）
  created_by text,
  -- 用户点击「停止运行」后置 true；worker 每个 case 前检查，命中则不再发起新调用
  cancel_requested boolean not null default false,
  run_scope text not null default 'single' check (run_scope in ('single', 'all', 'filtered', 'selected')),
  concurrency integer not null default 3,
  retry_count integer not null default 1,
  reasoning_effort text check (reasoning_effort is null or reasoning_effort in ('minimal', 'low', 'medium', 'high')),
  status text not null default 'pending' check (status in ('pending', 'running', 'completed', 'failed', 'cancelled')),
  total_cases integer not null default 0,
  testable_cases integer not null default 0,
  actual_run_cases integer not null default 0,
  matched_cases integer not null default 0,
  mismatched_cases integer not null default 0,
  -- 无法判断（-1）的 case 数；无法评测 = parse_failed_cases + api_failed_cases
  undecided_cases integer not null default 0,
  parse_failed_cases integer not null default 0,
  api_failed_cases integer not null default 0,
  skipped_cases integer not null default 0,
  accuracy numeric,
  manual_matched_cases integer not null default 0,
  manual_mismatched_cases integer not null default 0,
  manual_accuracy numeric,
  skipped_summary jsonb not null default '{}'::jsonb,
  -- baseline run of the batch: append-evaluation clones generator outputs and manual verdicts from it
  is_baseline boolean not null default false,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table if not exists jotl97ayswo1_evaluation_run_items (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references jotl97ayswo1_evaluation_runs(id) on delete cascade,
  case_db_id uuid references jotl97ayswo1_cases(id) on delete set null,
  case_id text not null,
  expected_label text,
  -- 第一步生成模型输出（与 generator_output 一致，历史兼容）
  raw_model_output text,
  generator_output text,
  generation_snapshot jsonb,
  generator_matched boolean,
  -- 第二步评测模型的评审输出
  judge_output text,
  judge_score numeric,
  -- 五态判定码：1 没问题 / 0 有问题 / -1 无法判断 / / 无法评测 / ! 运行失败（系统态，评审模型不输出 !）
  judge_verdict text check (judge_verdict is null or judge_verdict in ('1', '0', '-1', '/', '!')),
  predicted_label text,
  -- 最终判定：优先第二步评审结论，未判定时回退第一步文本匹配
  matched boolean,
  manual_verdict text,
  manual_comment text,
  status text not null default 'pending' check (status in ('pending', 'running', 'retrying', 'completed', 'failed', 'parse_failed', 'skipped')),
  latency_ms integer,
  error_message text,
  retry_attempts integer not null default 0,
  created_at timestamptz not null default now()
);

-- 按用户隔离的置顶结果集（结果汇总页批次卡片置顶，个人偏好互不冲突）
-- 与 supabase/migrations/20261204140000_batch_pins.sql 一致
-- batch_key = coalesce(matrix_batch_id, run id)，与前端批次卡片身份一致；
-- 早期的按单条 run 置顶表（evaluation_run_pins）已由该迁移退场
create table if not exists jotl97ayswo1_evaluation_batch_pins (
  batch_key text not null,
  user_id text not null,
  created_at timestamptz not null default now(),
  primary key (batch_key, user_id)
);

create index if not exists idx_jotl97ayswo1_batch_pins_user
  on jotl97ayswo1_evaluation_batch_pins (user_id);

-- 幂等升级：两步评测模型拆分（已有库补列；新库上为 no-op）
alter table jotl97ayswo1_evaluation_runs add column if not exists generator_model text;
alter table jotl97ayswo1_evaluation_runs add column if not exists generator_prompt_id uuid references jotl97ayswo1_prompts(id) on delete set null;
alter table jotl97ayswo1_evaluation_run_items add column if not exists generator_output text;
alter table jotl97ayswo1_evaluation_run_items add column if not exists generation_snapshot jsonb;
comment on column jotl97ayswo1_evaluation_run_items.generation_snapshot is 'Allowlisted generation request attempts and original run/item provenance; no headers or endpoint credentials. NULL means unavailable.';
alter table jotl97ayswo1_evaluation_run_items add column if not exists generator_matched boolean;
alter table jotl97ayswo1_evaluation_run_items add column if not exists judge_output text;
alter table jotl97ayswo1_evaluation_run_items add column if not exists judge_score numeric;
-- 幂等升级：四态判定码 + 无法判断计数（与 supabase/migrations/20261118190000_judge_prompt_verdict_code.sql 一致）
alter table jotl97ayswo1_evaluation_run_items add column if not exists judge_verdict text;
-- 幂等升级：判定码新增系统态「!」运行失败（与 supabase/migrations/20261126090000_judge_verdict_run_failed.sql 一致）
alter table jotl97ayswo1_evaluation_run_items drop constraint if exists jotl97ayswo1_run_items_judge_verdict_check;
alter table jotl97ayswo1_evaluation_run_items add constraint jotl97ayswo1_run_items_judge_verdict_check check (judge_verdict is null or judge_verdict in ('1', '0', '-1', '/', '!'));
alter table jotl97ayswo1_evaluation_runs add column if not exists undecided_cases integer not null default 0;
-- 幂等升级：生成模型可见字段开关（与 supabase/migrations/20261116210000_generator_field_visibility.sql 一致）
alter table jotl97ayswo1_evaluation_runs add column if not exists generator_field_visibility jsonb;
-- 幂等升级：评测模型输入可见字段开关 + 输入长度限制（与 supabase/migrations/20261116220000_judge_field_visibility.sql 一致）
alter table jotl97ayswo1_evaluation_runs add column if not exists judge_field_visibility jsonb;
alter table jotl97ayswo1_evaluation_runs add column if not exists judge_input_max_chars integer;
-- 幂等升级：是否经过生成模型（与 supabase/migrations/20261117090000_use_generator_flag.sql 一致）
alter table jotl97ayswo1_evaluation_runs add column if not exists use_generator boolean not null default true;
-- 幂等升级：运行发起人（与 supabase/migrations/20261119120000_run_creator.sql 一致）
alter table jotl97ayswo1_evaluation_runs add column if not exists created_by text;
-- 幂等升级：停止运行标记（与 supabase/migrations/20261119150000_run_cancel.sql 一致）
alter table jotl97ayswo1_evaluation_runs add column if not exists cancel_requested boolean not null default false;
-- 幂等升级：Prompt 单元/版本重构（与 supabase/migrations/20261117150000_prompt_unit_version_refactor.sql 一致）
alter table jotl97ayswo1_evaluation_runs add column if not exists generator_prompt_version_id uuid references jotl97ayswo1_prompt_versions(id) on delete set null;
alter table jotl97ayswo1_prompt_versions drop constraint if exists jotl97ayswo1_prompt_versions_prompt_id_content_hash_key;
-- 幂等标记：全新库直接建好新结构（无需数据重排）；旧库若仍有分组/挂组 prompt 则不打标记，留待迁移脚本重排
insert into jotl97ayswo1_schema_flags (key)
select 'prompt_unit_version_refactor'
where not exists (select 1 from jotl97ayswo1_schema_flags where key = 'prompt_unit_version_refactor')
  and not exists (select 1 from jotl97ayswo1_prompt_groups)
  and not exists (select 1 from jotl97ayswo1_prompts where group_id is not null);
-- 幂等升级：Prompt 自定义排序（与 supabase/migrations/20261117180000_prompt_sort_order.sql 一致）
alter table jotl97ayswo1_prompts add column if not exists sort_order integer not null default 0;
alter table jotl97ayswo1_prompt_versions add column if not exists sort_order integer not null default 0;

create index if not exists jotl97ayswo1_prompt_versions_prompt_idx on jotl97ayswo1_prompt_versions(prompt_id, created_at desc);
create index if not exists jotl97ayswo1_prompts_group_idx on jotl97ayswo1_prompts(group_id, updated_at desc);
create index if not exists jotl97ayswo1_cases_dataset_idx on jotl97ayswo1_cases(dataset_id, status, sample_id);
create index if not exists jotl97ayswo1_cases_session_idx on jotl97ayswo1_cases(session_id);
create index if not exists jotl97ayswo1_cases_severity_idx on jotl97ayswo1_cases(severity);
create index if not exists jotl97ayswo1_cases_annotator_idx on jotl97ayswo1_cases(annotator);
create index if not exists jotl97ayswo1_runs_lookup_idx on jotl97ayswo1_evaluation_runs(prompt_id, dataset_id, model, started_at desc);
create index if not exists jotl97ayswo1_runs_matrix_batch_idx on jotl97ayswo1_evaluation_runs(matrix_batch_id, started_at desc, id desc);
create index if not exists jotl97ayswo1_run_items_run_idx on jotl97ayswo1_evaluation_run_items(run_id, case_id);

-- 应用级权限：成员表（userid + 角色）
create table if not exists jotl97ayswo1_members (
  id uuid primary key default gen_random_uuid(),
  user_id text not null unique,
  display_name text,
  role text not null default 'visitor' check (role in ('admin', 'visitor')),
  added_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_jotl97ayswo1_members_role on jotl97ayswo1_members(role);

-- 模型配置：模型网关 API 地址 / Key / 自定义模型（「模型配置」页管理，env 作兜底）
create table if not exists jotl97ayswo1_model_settings (
  key text primary key default 'default',
  -- OpenAI 兼容网关地址（默认公司模型网关）
  base_url text not null default 'https://model.zhenguanyu.com/v1',
  -- 网关 API Key（空 = 回退使用环境变量 MODEL_API_KEY）
  api_key text not null default '',
  -- 自定义模型：[{ "id": "model-xxx", "name": "展示名" }]
  custom_models jsonb not null default '[]'::jsonb,
  -- 隐藏模型：["model-xxx"]，不出现在任何模型下拉里
  disabled_models jsonb not null default '[]'::jsonb,
  -- 模型分类：{ "model-xxx": "generator" | "eval" | "both" }，缺省 both（生成与测试均可用）
  model_categories jsonb not null default '{}'::jsonb,
  -- 自动发现模型的展示名覆盖：{ "model-xxx": "自定义展示名" }，缺省按模型 ID 推断
  model_display_names jsonb not null default '{}'::jsonb,
  -- 已移除的自动发现模型排除清单：{ "model-xxx": true }，合并模型列表时跳过（手动清单不受影响）
  discovered_models_removed jsonb not null default '{}'::jsonb,
  -- API 接入点：[{ id, name, baseUrl, apiKey, models: [{ id, name? }], isDefault?, rateLimitTier?, autoCreated? }]
  -- '[]' = 尚未配置，应用层由 base_url / api_key / custom_models 投影。
  -- models = 该接入点的手动模型清单；可用模型 = 手动清单 ∪ GET /models 自动发现（手动同 id 优先）
  api_endpoints jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into jotl97ayswo1_model_settings (key) values ('default')
on conflict (key) do nothing;

-- 既有库升级：模型分类列（generator/eval/both）
alter table jotl97ayswo1_model_settings add column if not exists model_categories jsonb not null default '{}'::jsonb;

-- 既有库升级：自动发现模型的展示名覆盖列
alter table jotl97ayswo1_model_settings add column if not exists model_display_names jsonb not null default '{}'::jsonb;

-- 既有库升级：已移除的自动发现模型排除清单列
alter table jotl97ayswo1_model_settings add column if not exists discovered_models_removed jsonb not null default '{}'::jsonb;

-- 既有库升级：API 接入点列（只加列不搬数据，旧列保留）
alter table jotl97ayswo1_model_settings add column if not exists api_endpoints jsonb not null default '[]'::jsonb;

-- 既有库升级：人工核验与纠偏统计
alter table jotl97ayswo1_evaluation_run_items add column if not exists manual_verdict text;
alter table jotl97ayswo1_evaluation_run_items add column if not exists manual_comment text;
alter table jotl97ayswo1_evaluation_runs add column if not exists manual_matched_cases integer not null default 0;
alter table jotl97ayswo1_evaluation_runs add column if not exists manual_mismatched_cases integer not null default 0;
alter table jotl97ayswo1_evaluation_runs add column if not exists manual_accuracy numeric;
