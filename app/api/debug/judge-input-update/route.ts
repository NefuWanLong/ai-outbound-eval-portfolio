import { NextResponse } from 'next/server';
import { query, queryOne, queryRows } from '@/lib/db';
import {
  rerunRunItem,
  refreshRunCounts,
  mapWithConcurrency,
  checkStaleRun,
  finalizeStaleRun,
  type RerunOutcome,
} from '@/lib/run-utils';

/**
 * [OPS] 线上一次性运维接口：给指定任务（批次名）下的全部 run 打开评测输入的「标注备注」，
 * 然后仅重跑评测（复用已有生成结果，不重新调生成模型；人工核验字段保留）。
 *
 * 背景：线上「测评不同模型的准确率」任务发起时「标注备注」（labelComment）开关是关的
 * （默认防泄漏），评测输入里没有标注备注。需求要求该任务的评测输入包含标注备注。
 * 评测输入是评测时按 run 上的 judge_field_visibility 实时构建的，所以需要：
 *   1) update：把这些 run 的 judge_field_visibility.labelComment 置为 true
 *   2) rerun：仅重跑评测——rerunRunItem 自带 prefilled 复用（item 自身的 generator_output），
 *      不会重新调生成模型；manual_verdict / manual_comment 不在结算 UPDATE 列里，天然保留；
 *      跑完 refreshRunCounts 重算准确率。
 *
 * 鉴权：与 /api/debug/sync-production-data 相同的 secret 参数（仅应在线上带密钥调用）。
 *
 * 用法（task = 任务/批次名，需 URL 编码）：
 *   GET ?secret=…&action=info&task=测评不同模型的准确率    查看各 run 当前配置与规模
 *   GET ?secret=…&action=update&task=测评不同模型的准确率  打开「标注备注」可见性
 *   GET ?secret=…&action=rerun&task=测评不同模型的准确率   仅重跑评测（后台异步执行）
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const secret = url.searchParams.get('secret');
  // 与既有 debug 运维路由同一把密钥（数据库密码，仅本地与生产环境变量持有）
  if (secret !== 'RNjn4T78H5vf2omXZ4') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const action = url.searchParams.get('action') || 'info';
  const task = (url.searchParams.get('task') || '').trim();

  // ── action=list：按时间倒序列出最近的批次名（用于确认线上真实存储的名称后再按名操作）──
  if (action === 'list') {
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 20));
    const batches = await queryRows<Record<string, unknown>>(
      `select coalesce(matrix_batch_id::text, id::text) as batch_key,
              min(started_at) as batch_start,
              string_agg(distinct coalesce(name, '(unnamed)'), ' | ') as names,
              count(*) as run_count
       from jotl97ayswo1_evaluation_runs
       group by 1
       order by batch_start desc
       limit $1`,
      [limit]
    );
    return NextResponse.json({ success: true, action, batches });
  }

  if (!task) {
    return NextResponse.json({ error: '缺少 task 参数（任务/批次名）' }, { status: 400 });
  }

  try {
    // 定位任务：按 name 找到所属批次，再取批次内全部 run（追加产生的 run 也一并覆盖）。
    // 必须取 r.*：rerunRunItem 需要 prompt_id / prompt_version_id / retry_count 等完整 run 配置，
    // 只选部分列会让每条明细都以 "Prompt not found" 失败。
    const runs = await queryRows<Record<string, unknown>>(
      `select r.*,
              (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id) as item_count,
              (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id and i.manual_verdict is not null) as manual_count
       from jotl97ayswo1_evaluation_runs r
       where coalesce(r.matrix_batch_id::text, r.id::text) in (
         select coalesce(matrix_batch_id::text, id::text)
         from jotl97ayswo1_evaluation_runs
         where name = $1
       )
       order by r.started_at asc`,
      [task]
    );

    if (runs.length === 0) {
      return NextResponse.json({ error: `未找到任务名为「${task}」的运行`, found: 0 }, { status: 404 });
    }

    const brief = runs.map((r) => ({
      id: String(r.id),
      name: r.name ? String(r.name) : null,
      model: String(r.model),
      status: String(r.status),
      labelCommentVisible: (r.judge_field_visibility as Record<string, unknown> | null)?.labelComment === true,
      judgeInputMaxChars: r.judge_input_max_chars == null ? null : Number(r.judge_input_max_chars),
      useGenerator: r.use_generator === true,
      itemCount: Number(r.item_count),
      manualCount: Number(r.manual_count),
    }));

    // ── action=info：只读，返回各 run 当前配置 ──
    if (action === 'info') {
      return NextResponse.json({ success: true, action, task, found: runs.length, runs: brief });
    }

    // ── action=update：打开「标注备注」可见性（只动 labelComment，其余开关不变）──
    if (action === 'update') {
      const result = await query(
        `update jotl97ayswo1_evaluation_runs
         set judge_field_visibility = jsonb_set(coalesce(judge_field_visibility, '{}'::jsonb), '{labelComment}', 'true'::jsonb, true)
         where coalesce(matrix_batch_id::text, id::text) in (
           select coalesce(matrix_batch_id::text, id::text)
           from jotl97ayswo1_evaluation_runs
           where name = $1
         )`,
        [task]
      );
      return NextResponse.json({
        success: true,
        action,
        task,
        updatedRuns: result.rowCount ?? 0,
        note: '已把该任务全部 run 的评测输入「标注备注」开关置为可见；下一步调用 action=rerun 仅重跑评测使其生效。',
        runs: brief,
      });
    }

    // ── action=rerun：仅重跑评测（复用生成结果，后台异步执行）──
    if (action === 'rerun') {
      const scheduled: Array<{ runId: string; model: string; rerunCount: number }> = [];
      const skipped: Array<{ runId: string; model: string; reason: string }> = [];
      const backgroundJobs: Promise<void>[] = [];

      for (let i = 0; i < runs.length; i += 1) {
        const run = runs[i];
        const runId = String(run.id);
        const model = String(run.model);

        // 运行中的 run 先做僵尸收尾判定（与 rerun-all 同口径），真在跑就跳过
        if (run.status === 'running' || run.status === 'pending') {
          const stale = await checkStaleRun(run);
          if (!stale.isStale) {
            skipped.push({ runId, model, reason: '仍在运行中' });
            continue;
          }
          await finalizeStaleRun(runId);
        }

        // 全量可重跑明细（排除在途；skipped 的也会一起补跑，与 rerun-all 一致）
        const allItems = await queryRows<Record<string, unknown>>(
          `select id, case_db_id, case_id, status
           from jotl97ayswo1_evaluation_run_items
           where run_id = $1
           order by created_at asc`,
          [runId]
        );
        const targets = allItems.filter((item) => !['pending', 'running', 'retrying'].includes(String(item.status)));
        if (targets.length === 0) {
          skipped.push({ runId, model, reason: '没有可重跑的明细' });
          continue;
        }

        const concurrency = Math.max(1, Math.min(10, Number(run.concurrency) || 1));
        const itemIds = targets.map((item) => String(item.id));
        const statusBefore = new Map<string, string>();
        targets.forEach((item) => statusBefore.set(String(item.id), String(item.status)));

        // 明细标 running + run 置回 running（复用进度轮询口径，支持中途强制停止）
        await query(
          `update jotl97ayswo1_evaluation_run_items
           set status = 'running', error_message = null
           where id = any($1::uuid[])`,
          [itemIds]
        );
        await query(
          `update jotl97ayswo1_evaluation_runs set status = 'running', finished_at = null where id = $1`,
          [runId]
        );

        scheduled.push({ runId, model, rerunCount: targets.length });

        // 后台并发执行：rerunRunItem 复用 item 自身 generator_output（不重新生成），
        // 按 run 最新 judge_field_visibility（上一步 update 已打开标注备注）重建评测输入。
        const job = (async () => {
          let cancelled = false;
          const outcomes = await mapWithConcurrency(targets, concurrency, async (item) => {
            const fresh = await queryOne<{ status: string }>(
              'select status from jotl97ayswo1_evaluation_runs where id = $1',
              [runId]
            );
            if (!fresh || fresh.status !== 'running') {
              cancelled = true;
              return {
                itemId: String(item.id),
                caseId: String(item.case_id),
                ran: false,
                status: null,
                verdictCode: null,
                error: '运行已被停止',
              } satisfies RerunOutcome;
            }
            try {
              return await rerunRunItem(run, item);
            } catch (error) {
              return {
                itemId: String(item.id),
                caseId: String(item.case_id),
                ran: false,
                status: null,
                verdictCode: null,
                error: error instanceof Error ? error.message : String(error),
              } satisfies RerunOutcome;
            }
          });

          // 没跑起来的明细恢复原状态（带 running 守卫，不覆盖强制停止写入的终态）
          const untouched = outcomes.filter((o) => !o.ran);
          for (let k = 0; k < untouched.length; k += 1) {
            const outcome = untouched[k];
            const restore = statusBefore.get(outcome.itemId) || 'skipped';
            await query(
              `update jotl97ayswo1_evaluation_run_items
               set status = $3,
                   error_message = $2,
                   judge_verdict = case when $3 in ('failed', 'parse_failed') then '!' else null end
               where id = $1 and status = 'running'`,
              [outcome.itemId, `未重新运行: ${outcome.error || '未知原因'}`, restore]
            ).catch(() => null);
          }

          console.log(`[ops-judge-visibility] run=${runId} model=${model} total=${outcomes.length} ran=${outcomes.length - untouched.length} notRun=${untouched.length} cancelled=${cancelled}`);
          await refreshRunCounts(runId, cancelled ? undefined : 'completed').catch(() => null);
        })().catch(async (error) => {
          console.error(`[ops-judge-visibility] run=${runId} background batch failed`, error);
          await query(
            `update jotl97ayswo1_evaluation_run_items
             set status = 'failed', error_message = $2, judge_verdict = '!'
             where run_id = $1 and status in ('running', 'retrying')`,
            [runId, `整批重新评测异常: ${error instanceof Error ? error.message : String(error)}`]
          ).catch(() => null);
          await refreshRunCounts(runId, 'completed').catch(() => null);
        });
        backgroundJobs.push(job);
      }

      // 不等后台跑完（与 rerun-all 一样立即返回）；仅 await 到这里确保所有 run 都已排上
      void Promise.all(backgroundJobs).catch(() => null);

      return NextResponse.json({
        success: true,
        action,
        task,
        scheduled,
        skipped,
        message: `已开始仅重跑评测（复用生成结果）：${scheduled.length} 个 run 共 ${scheduled.reduce((s, r) => s + r.rerunCount, 0)} 条明细在后台执行，可通过运行详情页观察进度。`,
      });
    }

    return NextResponse.json({ error: `未知 action: ${action}（支持 info / update / rerun）` }, { status: 400 });
  } catch (error) {
    console.error('[ops-judge-visibility] failed:', error);
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
