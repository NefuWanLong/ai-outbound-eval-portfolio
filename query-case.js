import { query } from './lib/db';

async function main() {
  // 先查cases表
  const caseResult = await query('select id, sample_id, dataset_id from jotl97ayswo1_cases where sample_id = $1 limit 5', ['case_914_35']);
  const caseRows = caseResult.rows || caseResult;
  console.log('cases表记录：', caseRows);

  if (caseRows.length > 0) {
    const caseDbId = caseRows[0].id;
    // 再查run_items表
    const result = await query('select * from jotl97ayswo1_evaluation_run_items where case_db_id = $1 limit 5', [caseDbId]);
    const rows = result.rows || result;
    console.log('run_items表记录：');
    if (rows.length > 0) {
      console.log('状态:', rows[0].status);
      console.log('错误信息:', rows[0].error_message);
      console.log('重试次数:', rows[0].retry_attempts);
      console.log('run_id:', rows[0].run_id);
    } else {
      console.log('未找到该case的运行记录');
    }
  }
}

main().catch(console.error);