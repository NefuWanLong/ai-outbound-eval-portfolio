-- 生成模型可见字段开关：记录每次 Run 中，case 各模块对第一步生成模型是否可见。
-- 默认只给「历史对话 + 用户输入」，当前错的输出 / 期望输出 / 标注等敏感模块默认隐藏。
alter table jotl97ayswo1_evaluation_runs add column if not exists generator_field_visibility jsonb;
