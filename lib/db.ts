import { Pool, type QueryResultRow } from 'pg';

let pool: Pool | null = null;

function getConnectionString() {
  const connectionString = process.env.USER_POSTGRESQL_URL;
  if (!connectionString) {
    throw new Error('USER_POSTGRESQL_URL is not configured. 请先为当前 Next.js 项目创建并配置火山云 Supabase 数据库。');
  }
  return connectionString;
}

function getPool() {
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
