-- Phase 12: 问题类型字典补全（对齐全量 13 类 + 其他）+ 生成模型 Prompt（可选 zero-shot）
-- 参考：2026-11-16 完整问题类型清单（05/06/07/08/09/10/13/16/18/19/20/21/22/其他）

-- 1) 补齐缺失的问题类型（07/08/09/18/19/21/22）
insert into jotl97ayswo1_problem_type_dict (code, name, display, sort_order) values
  ('07', '操作进度未对齐/过早推进', '07｜操作进度未对齐/过早推进', 7),
  ('08', '未针对家长的问题进行有效回应', '08｜未针对家长的问题进行有效回应', 8),
  ('09', '操作故障定位不足', '09｜操作故障定位不足', 9),
  ('18', '被打断后重复原话', '18｜被打断后重复原话', 18),
  ('19', '自身身份前后不一致', '19｜自身身份前后不一致', 19),
  ('21', '用户纠正年级后仍说错', '21｜用户纠正年级后仍说错', 21),
  ('22', '读出思考过程', '22｜读出思考过程', 22)
on conflict (code) do nothing;

-- 2) 按全量问题类型建 Prompt 分组（一个类型一个分组，幂等）
insert into jotl97ayswo1_prompt_groups (name, description)
select display, '问题类型「' || display || '」的 Prompt 分组'
from jotl97ayswo1_problem_type_dict
on conflict (name) do nothing;

-- 3) 两步评测：第一步生成模型的 Prompt（可选，NULL = zero-shot 不带 system prompt）
alter table jotl97ayswo1_evaluation_runs add column if not exists generator_prompt_id uuid references jotl97ayswo1_prompts(id) on delete set null;
comment on column jotl97ayswo1_evaluation_runs.generator_prompt_id is '第一步生成模型 Prompt（可空：空 = zero-shot 不带 system prompt）';
