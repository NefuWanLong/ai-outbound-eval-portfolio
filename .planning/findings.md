# Generation snapshot findings

Existing detail inputs are reconstructed from mutable case/config; they are not historical evidence. Batch generation has per-request shared Promise cache; append clones existing output. Single-case rerun defaults to prefilled output reuse. Capture must happen inside gateway body assembly, not by rebuilding inputs later. Snapshot stores only body and lifecycle metadata, never endpoint configuration, headers, credentials or upstream error text.

Read supabase/README.md (migration-first + full-schema sync), existing .planning/task_plan.md, approved plan and installed Next 16.2.12 route-handler docs. Existing planning files describe earlier work and are preserved.
