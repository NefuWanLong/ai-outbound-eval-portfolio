#!/usr/bin/env node

/**
 * 通用迁移执行脚本：按文件路径执行 supabase/migrations/*.sql（单连接、整文件、事务内）
 *
 * 使用方式：
 *   tsx --env-file=.env.local scripts/run-migration.ts supabase/migrations/20261117150000_prompt_unit_version_refactor.sql
 */

import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const envLocalPath = path.join(__dirname, '..', '.env.local');
if (fs.existsSync(envLocalPath)) {
  config({ path: envLocalPath, override: true });
}

const relPath = process.argv[2];
if (!relPath) {
  console.error('用法: tsx --env-file=.env.local scripts/run-migration.ts <sql文件路径>');
  process.exit(1);
}

const sqlPath = path.isAbsolute(relPath) ? relPath : path.join(__dirname, '..', relPath);
if (!fs.existsSync(sqlPath)) {
  console.error(`迁移文件不存在: ${sqlPath}`);
  process.exit(1);
}

const sql = fs.readFileSync(sqlPath, 'utf8');

async function main() {
  const connectionString = process.env.USER_POSTGRESQL_URL;
  if (!connectionString) {
    console.error('USER_POSTGRESQL_URL 未配置');
    process.exit(1);
  }
  const client = new Client({ connectionString });
  await client.connect();
  try {
    console.log(`执行迁移: ${path.basename(sqlPath)}`);
    await client.query(sql);
    console.log('✅ 迁移执行完成');
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('❌ 迁移失败:', error instanceof Error ? error.message : error);
  process.exit(1);
});
