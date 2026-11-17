-- 是否经过生成模型（run 级流程开关）
-- true（默认）：两步流程（第一步生成 → 第二步评审生成输出）
-- false：跳过第一步生成，直接用 case 错误轮次输出（target_turn.original_text）
--        作为唯一评判对象，单独测试评测模型 + 评测 Prompt 的效果
alter table jotl97ayswo1_evaluation_runs add column if not exists use_generator boolean not null default true;
