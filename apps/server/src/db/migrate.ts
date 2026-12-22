/**
 * 幂等数据库迁移脚本（启动容器前自动运行）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function runMigrations(): Promise<void> {
  const candidates = [
    path.join(__dirname, 'migrations/0001_init.sql'),
    path.join(__dirname, '../../src/db/migrations/0001_init.sql'),
  ];
  const sqlPath = candidates.find((p) => fs.existsSync(p));
  if (!sqlPath) {
    throw new Error(`找不到迁移 SQL 文件，已检查: ${candidates.join(', ')}`);
  }
  const sql = fs.readFileSync(sqlPath, 'utf8');
  await pool.query(sql);
}

// 作为独立脚本执行时自动跑迁移并关闭连接池
if (import.meta.url === `file://${process.argv[1]}`) {
  runMigrations()
    .then(() => {
      console.log('数据库迁移完成（44 张表幂等就绪）');
      return pool.end();
    })
    .catch((err) => {
      console.error('数据库迁移失败:', err);
      process.exit(1);
    });
}
