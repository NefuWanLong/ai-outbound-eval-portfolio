import { Pool, type QueryResultRow } from 'pg';
import fs from 'fs';
import path from 'path';

let pool: Pool | null = null;

/**
 * 从 .env.local 文件直接兜底读取连接串。
 *
 * 背景：Next.js 进程只在启动那一刻把 .env.local 读进内存。容器重建时，环境变量注入
 * .env.local 与 dev server 启动之间存在时序竞争——如果 server 抢先在连接串写好之前
 * 启动，进程内存里的 process.env.USER_POSTGRESQL_URL 会永远是空的，导致运行期一直报
 * "not configured"（表现为“数据全空了”），过去只能靠手动重启恢复。
 *
 * 这里在 process.env 缺失时，实时读一次 .env.local 文件作为兜底，使连接层能自愈：
 * 只要 .env.local 后来写好了，下一次查询就能自动恢复，无需人工重启。
 */
function readConnectionStringFromEnvFile(): string {
  try {
    const envPath = path.join(process.cwd(), '.env.local');
    const content = fs.readFileSync(envPath, 'utf8');
    const m = content.match(/^USER_POSTGRESQL_URL=(.*)$/m);
    if (!m) return '';
    return m[1].trim().replace(/^["']|["']$/g, '').trim();
  } catch {
    return '';
  }
}

function getConnectionString() {
  const connectionString = process.env.USER_POSTGRESQL_URL || readConnectionStringFromEnvFile();
  if (!connectionString) {
    throw new Error('USER_POSTGRESQL_URL is not configured. 请先为当前 Next.js 项目创建并配置火山云 Supabase 数据库。');
  }
  // 兜底读到值后回写进程环境，后续调用直接命中，无需重复读文件。
  if (!process.env.USER_POSTGRESQL_URL) {
    process.env.USER_POSTGRESQL_URL = connectionString;
  }
  return connectionString;
}

/**
 * 需要事务（多条语句在同一连接上、持锁到 commit）时用它拿一个独占连接：
 *   const client = await getPool().connect(); try { begin … commit } finally { client.release() }
 * 注意 query / queryOne 走的是池，和独占连接不是同一条连接——事务里不要混用。
 */
export function getPool() {
  if (!pool) {
    pool = new Pool({
      connectionString: getConnectionString(),
      max: 8,
      idleTimeoutMillis: 30_000,
    });
  }
  return pool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []) {
  const result = await getPool().query<T>(sql, params);
  return result;
}

export async function queryRows<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []) {
  const result = await query<T>(sql, params);
  return result.rows;
}

export async function queryOne<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []) {
  const result = await query<T>(sql, params);
  return result.rows[0] ?? null;
}
