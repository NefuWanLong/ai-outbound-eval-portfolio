-- 判定码新增系统态「!」运行失败：把「评测按标准无法评测」（/）与「调用 / 运行失败」（!）拆开
-- 背景：此前 / 无法评测 同时装了两类事——评审模型明确判定「不可评测」（是评审的正式结论），
--       以及模型调用失败 / 评审无输出 / 解析失败（评测没有跑通，不是评审对输出的结论）。
--       现在新增第 5 个判定码 ! 表示后者。`!` 只由系统产生，评审模型永远不输出 `!`。
-- 与 lib/verdict.ts、lib/run-utils.ts 的 resolveItemAiVerdict、supabase/full-schema.sql 保持一致。

-- 1) 扩展 CHECK 约束：允许存储 '!'
--    评审 Prompt 仍只要求输出四态（1 / 0 / -1 / /）；'!' 是系统态
alter table jotl97ayswo1_evaluation_run_items
  drop constraint if exists jotl97ayswo1_run_items_judge_verdict_check;

alter table jotl97ayswo1_evaluation_run_items
  add constraint jotl97ayswo1_run_items_judge_verdict_check
  check (judge_verdict is null or judge_verdict in ('1', '0', '-1', '/', '!'));

-- 2) 口径回填（幂等、只动已明确属于运行失败的行）：
--    status = failed（生成 / 评测模型调用失败；历史行 judge_verdict 为 NULL 或 /）→ !
--      原因由 error_message 前缀读时推导，不需要回填原因
--    status = parse_failed 且评审没有任何输出 → !（评审无输出，评测没有跑通）
--    status = parse_failed 且评审有输出 → 交给读路径用当前解析器重判（可能是 1 / 0 / -1 / / 或 ! 解析失败），
--    这里不动，避免把解析器升级后能救回的数据写死成 !
--    评判对象为空（生成模型无输出 / case 无原始回复）→ 仍是 /（无法评测），不在本迁移范围
update jotl97ayswo1_evaluation_run_items
   set judge_verdict = '!'
 where (
     (status = 'failed' and (judge_verdict is null or judge_verdict = '/'))
     or (status = 'parse_failed' and judge_verdict = '/' and coalesce(judge_output, '') = '')
   );
