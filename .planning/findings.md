# 生成预览
按版本读取系统 Prompt，使用 target_turn.user_prompt。历史过滤用 sample_id 而非 case_db_id。预览与请求共用 composeGenerator。

# Generation snapshot findings

Existing detail inputs are reconstructed from mutable case/config; they are not historical evidence. Batch generation has per-request shared Promise cache; append clones existing output. Single-case rerun defaults to prefilled output reuse. Capture must happen inside gateway body assembly, not by rebuilding inputs later. Snapshot stores only body and lifecycle metadata, never endpoint configuration, headers, credentials or upstream error text.

Read supabase/README.md (migration-first + full-schema sync), existing .planning/task_plan.md, approved plan and installed Next 16.2.12 route-handler docs. Existing planning files describe earlier work and are preserved.
