import { Pool } from 'pg';
import { config } from 'dotenv';

config({ path: '.env.local', override: true });

const pool = new Pool({
  connectionString: process.env.USER_POSTGRESQL_URL,
});

async function main() {
  try {
    // 先查询case表中是否存在这个case
    const caseInDataset = await pool.query(`
      select * from jotl97ayswo1_cases where sample_id::text like '%912_41%' limit 10
    `);

    console.log('=== 查询case表中匹配912_41的记录 ===');
    if (caseInDataset.rows.length === 0) {
      console.log('❌ case表中也没有找到相关记录');
    } else {
      console.table(caseInDataset.rows.map(item => ({
        id: item.id,
        sample_id: item.sample_id,
        dataset_id: item.dataset_id,
        expected_label: item.expected_label
      })));
    }

    // 再查询运行记录中包含912_41的
    const caseRecords = await pool.query(`
      select
        ri.id,
        ri.run_id,
        r.model,
        ri.status,
        ri.judge_verdict,
        ri.error_message,
        ri.case_id,
        ri.created_at
      from jotl97ayswo1_evaluation_run_items ri
      join jotl97ayswo1_evaluation_runs r on ri.run_id = r.id
      where ri.case_id like '%912_41%'
      order by ri.created_at desc
    `);

    if (caseRecords.rows.length === 0) {
      console.log('\\n❌ 运行记录表中也没有找到匹配912_41的记录');
      return;
    }

    console.log(`\\n✅ 查询到 ${caseRecords.rows.length} 条匹配的运行记录：`);
    console.table(caseRecords.rows.map(item => ({
      id: item.id,
      run_id: item.run_id,
      model: item.model,
      status: item.status,
      judge_verdict: item.judge_verdict,
      case_id: item.case_id,
      error_message: item.error_message?.substring(0, 100) + (item.error_message?.length > 100 ? '...' : ''),
      created_at: item.created_at
    })));

    // 查看最近一次失败的完整错误信息
    const latestFailed = caseRecords.rows.find(r => r.status === 'failed' || r.error_message);
    if (latestFailed) {
      console.log('\n=== 最近一次失败的完整错误信息 ===');
      console.log('错误信息:', latestFailed.error_message);
      console.log('生成输出:', latestFailed.generator_output);
      console.log('评审输出:', latestFailed.judge_output);
    }

  } catch (err) {
    console.error('查询失败:', err);
  } finally {
    await pool.end();
  }
}

main();