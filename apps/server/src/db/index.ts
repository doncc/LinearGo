/**
 * 数据库连接池与 Drizzle 实例
 */
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

const { Pool } = pg;

export function getDatabaseUrl(): string {
  return process.env.DATABASE_URL || 'postgresql://lineargo:lineargo_lan_dev_pass@127.0.0.1:5433/lineargo';
}

export const pool = new Pool({
  connectionString: getDatabaseUrl(),
  max: 20,
});

export const db = drizzle(pool, { schema });
export type DbClient = typeof db;
