-- Phase 11: 按问题类型建 Prompt 分组 + 两步评测模型拆分
-- 参考：evalset.yaml 标注格式（2026-11-13）

-- 1) 补充问题类型字典（evalset.yaml 中出现的新类型）
insert into jotl97ayswo1_problem_type_dict (code, name, display, sort_order) values
  ('16', '应暂停、转接或结束时，仍继续推进', '16｜应暂停、转接或结束时，仍继续推进', 16),
  ('20', '品牌知识错误', '20｜品牌知识错误', 20)
on conflict (code) do nothing;

-- 2) 按问题类型建 Prompt 分组（一个类型一个分组）
insert into jotl97ayswo1_prompt_groups (name, description)
select display, '问题类型「' || display || '」的 Prompt 分组'
from jotl97ayswo1_problem_type_dict
on conflict (name) do nothing;

-- 3) 两步评测模型拆分
-- 第一步：generator_model 用被测模型跑 case 生成回复
-- 第二步：model（评测模型）+ Prompt 只评上一步输出（输入仅作参考）
alter table jotl97ayswo1_evaluation_runs add column if not exists generator_model text;
comment on column jotl97ayswo1_evaluation_runs.model is '第二步评测模型（judge，配 Prompt 评第一步输出）';
comment on column jotl97ayswo1_evaluation_runs.generator_model is '第一步生成模型（跑 case 生成 assistant 回复）';

alter table jotl97ayswo1_evaluation_run_items add column if not exists generator_output text;
alter table jotl97ayswo1_evaluation_run_items add column if not exists generator_matched boolean;
alter table jotl97ayswo1_evaluation_run_items add column if not exists judge_output text;
alter table jotl97ayswo1_evaluation_run_items add column if not exists judge_score numeric;
comment on column jotl97ayswo1_evaluation_run_items.raw_model_output is '第一步生成模型输出（与 generator_output 一致，历史兼容）';
comment on column jotl97ayswo1_evaluation_run_items.generator_matched is '第一步输出与 original_text 的文本匹配';
comment on column jotl97ayswo1_evaluation_run_items.judge_output is '第二步评测模型的评审输出';
comment on column jotl97ayswo1_evaluation_run_items.matched is '最终判定：优先第二步评审结论，未判定时回退第一步文本匹配';
