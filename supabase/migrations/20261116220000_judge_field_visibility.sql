-- 评测模型（第二步 judge）输入可见字段开关 + 输入长度限制。
-- judge_field_visibility：case 各模块对评测模型输入是否可见（模型输出 = 评判对象恒可见、不进开关）。
-- judge_input_max_chars：评测模型用户消息总长度上限（字符；null = 不限制）。
alter table jotl97ayswo1_evaluation_runs add column if not exists judge_field_visibility jsonb;
alter table jotl97ayswo1_evaluation_runs add column if not exists judge_input_max_chars integer;
