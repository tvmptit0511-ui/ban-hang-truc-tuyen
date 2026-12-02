import fs from 'fs';
import mysql, { type Pool, type PoolConnection, type RowDataPacket, type ResultSetHeader } from 'mysql2/promise';

export type { Pool, PoolConnection, RowDataPacket, ResultSetHeader };

export interface MysqlDbConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl?: { ca?: string; rejectUnauthorized: boolean };
  connectionLimit: number;
}

export function getMysqlConfig(defaultDbName: string): MysqlDbConfig {
  const host = process.env.MYSQL_HOST || '127.0.0.1';
  const useSsl =
    process.env.MYSQL_SSL === 'true' ||
    process.env.MYSQL_SSL === '1' ||
    host.includes('aivencloud.com') ||
    host.includes('planetscale') ||
    host.includes('tidbcloud');

  let ssl: MysqlDbConfig['ssl'];
  if (useSsl) {
    const caPath = process.env.MYSQL_SSL_CA?.trim();
    if (caPath && fs.existsSync(caPath)) {
      ssl = { ca: fs.readFileSync(caPath, 'utf-8'), rejectUnauthorized: true };
    } else {
      ssl = { rejectUnauthorized: false };
    }
  }

  // Optional single-DB fallback for cloud tiers that restrict CREATE DATABASE
  const database = process.env.MYSQL_DATABASE || process.env.MYSQL_SINGLE_DB || defaultDbName;
  const defaultLimit = useSsl ? 4 : 10;
  const connectionLimit = Number(process.env.MYSQL_CONNECTION_LIMIT || defaultLimit);

  return {
    host,
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD ?? '',
    database,
    ssl,
    connectionLimit,
  };
}

export async function initMysqlPool(config: MysqlDbConfig, serviceName: string, retries = 15): Promise<Pool> {
  // Step 1: Connect without selecting DB so we can auto-create the service's isolated database (works on XAMPP & Aiven avnadmin)
  const skipCreateDb = Boolean(process.env.MYSQL_SINGLE_DB);

  if (!skipCreateDb) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const bootstrapConn = await mysql.createConnection({
          host: config.host,
          port: config.port,
          user: config.user,
          password: config.password,
          ...(config.ssl ? { ssl: config.ssl } : {}),
        });
        await bootstrapConn.query(
          `CREATE DATABASE IF NOT EXISTS \`${config.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
        );
        await bootstrapConn.end();
        break;
      } catch (err) {
        if (attempt === retries) {
          throw new Error(
            `[${serviceName}] Không thể kết nối MySQL (${config.host}:${config.port}) sau ${retries} lần thử: ${(err as Error).message}`
          );
        }
        console.warn(`[${serviceName}] Waiting for MySQL (${attempt}/${retries}): ${(err as Error).message}`);
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }

  const pool = mysql.createPool({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    ...(config.ssl ? { ssl: config.ssl } : {}),
    waitForConnections: true,
    connectionLimit: config.connectionLimit,
    queueLimit: 0,
    multipleStatements: true,
    timezone: 'Z',
  });

  await pool.query('SELECT 1');
  return pool;
}

export async function withTransaction<T>(
  pool: Pool,
  fn: (conn: PoolConnection) => Promise<T>
): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export function safeParseJson<T>(val: unknown, fallback: T): T {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'object') return val as T;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}
