-- Phase 10: Case 存储结构改造 —— 从 goodcase/badcase 二分类改为 YAML 对话标注格式
-- 参考：.planning/findings.md 2026-11-13 决策

-- 1) 新建问题类型字典表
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
  ('10', '说明与指引不清晰/不完整', '10｜说明与指引不清晰/不完整', 10),
  ('13', '无效方法重复/故障恢复不当', '13｜无效方法重复/故障恢复不当', 13),
  ('99', '其他', '其他', 99)
on conflict (code) do nothing;

-- 2) 重建 cases 表（全新替换旧结构）
-- 旧结构字段：case_id / case_json / case_json_file_name / csv_label / csv_description /
--             csv_ground_truth / csv_source_trace_url / csv_case_category_raw
-- 新结构字段：sample_id / messages / target_turn / problem_types / severity /
--             label_comment / expected_behavior / context_mode / meta + 提取列

alter table jotl97ayswo1_cases drop column if exists case_json;
alter table jotl97ayswo1_cases drop column if exists case_json_file_name;
alter table jotl97ayswo1_cases drop column if exists csv_label;
alter table jotl97ayswo1_cases drop column if exists csv_description;
alter table jotl97ayswo1_cases drop column if exists csv_ground_truth;
alter table jotl97ayswo1_cases drop column if exists csv_source_trace_url;
alter table jotl97ayswo1_cases drop column if exists csv_case_category_raw;

-- 重命名 case_id -> sample_id
alter table jotl97ayswo1_cases rename column case_id to sample_id;

-- 新增列
alter table jotl97ayswo1_cases add column if not exists messages jsonb not null default '[]'::jsonb;
alter table jotl97ayswo1_cases add column if not exists target_turn jsonb not null default '{}'::jsonb;
alter table jotl97ayswo1_cases add column if not exists problem_types text[] not null default '{}';
alter table jotl97ayswo1_cases add column if not exists severity text check (severity in ('高','中','低'));
alter table jotl97ayswo1_cases add column if not exists label_comment text;
alter table jotl97ayswo1_cases add column if not exists expected_behavior text;
alter table jotl97ayswo1_cases add column if not exists context_mode text default 'full';
alter table jotl97ayswo1_cases add column if not exists meta jsonb not null default '{}'::jsonb;
alter table jotl97ayswo1_cases add column if not exists session_id text;
alter table jotl97ayswo1_cases add column if not exists annotator text;
alter table jotl97ayswo1_cases add column if not exists review_status text;

-- 更新 status 默认值和约束
alter table jotl97ayswo1_cases alter column status set default 'ready';
alter table jotl97ayswo1_cases alter column testable set default true;

-- 更新唯一约束（case_id -> sample_id）
alter table jotl97ayswo1_cases drop constraint if exists jotl97ayswo1_cases_dataset_id_case_id_version_no_key;
alter table jotl97ayswo1_cases add constraint jotl97ayswo1_cases_dataset_id_sample_id_version_no_key unique (dataset_id, sample_id, version_no);

-- 更新索引
drop index if exists jotl97ayswo1_cases_dataset_idx;
create index if not exists jotl97ayswo1_cases_dataset_idx on jotl97ayswo1_cases(dataset_id, status, sample_id);
create index if not exists jotl97ayswo1_cases_session_idx on jotl97ayswo1_cases(session_id);
create index if not exists jotl97ayswo1_cases_severity_idx on jotl97ayswo1_cases(severity);
create index if not exists jotl97ayswo1_cases_annotator_idx on jotl97ayswo1_cases(annotator);

-- 3) import_batches 增加 yaml 导入类型
alter table jotl97ayswo1_import_batches drop constraint if exists jotl97ayswo1_import_batches_import_type_check;
alter table jotl97ayswo1_import_batches add constraint jotl97ayswo1_import_batches_import_type_check
  check (import_type in ('json', 'json_folder', 'csv', 'manual_json', 'yaml', 'yaml_text'));
