-- 记录每条运行的发起人（登录名，与 members.user_id 同口径），用于结果汇总展示。
alter table jotl97ayswo1_evaluation_runs add column if not exists created_by text;
comment on column jotl97ayswo1_evaluation_runs.created_by is '发起运行的登录名（members.user_id）；历史 run 为空';
