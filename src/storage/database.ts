import Database from 'better-sqlite3';
import { URL as NodeURL } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

export interface Connection {
  query<T extends Record<string, unknown> = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
}
export interface DatabaseHandle {
  dialect: 'sqlite' | 'postgres';
  transaction<T>(work: (connection: Connection) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export function openSqlite(path: string): DatabaseHandle {
  const db = new Database(path);
  db.pragma('foreign_keys = ON'); db.pragma('journal_mode = WAL'); db.pragma('busy_timeout = 5000');
  // Serialize access to this connection across awaits, including reads.
  let tail: Promise<unknown> = Promise.resolve();
  const connection: Connection = {
    async query<T extends Record<string, unknown>>(sql: string, values: unknown[] = []) {
      const statement = db.prepare(sql);
      return (statement.reader ? statement.all(...values) : (statement.run(...values), [])) as T[];
    },
    async exec(sql) { db.exec(sql); },
  };
  return { dialect: 'sqlite',
    transaction<T>(work: (c: Connection) => Promise<T>) {
      const result = tail.then(async () => {
        db.exec('BEGIN IMMEDIATE');
        try { const value = await work(connection); db.exec('COMMIT'); return value; }
        catch (error) { if (db.inTransaction) db.exec('ROLLBACK'); throw error; }
      });
      tail = result.catch(() => {}); return result;
    },
    async close() { await tail; db.close(); },
  };
}
function pgConnection(client: PoolClient): Connection {
  return {
    async query<T extends Record<string, unknown>>(sql: string, values: unknown[] = []) {
      let index = 0;
      // Only internal SQL with parameter placeholders; never user SQL or literals containing '?'.
      return (await client.query<T>(sql.replace(/\?/g, () => `$${++index}`), values)).rows;
    },
    async exec(sql) { await client.query(sql); },
  };
}
export function openPostgres(url: string): DatabaseHandle {
  const pool = new Pool({ connectionString: url, max: 10 });
  pool.on('error', error => { console.error('PostgreSQL pool error:', error); });
  return { dialect: 'postgres',
    async transaction(work) {
      const client = await pool.connect();
      let releaseError: Error | undefined;
      try {
        await client.query('BEGIN');
        const result = await work(pgConnection(client));
        await client.query('COMMIT'); return result;
      } catch (error) {
        try { await client.query('ROLLBACK'); }
        catch (rollbackError) { releaseError = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError)); }
        throw error;
      } finally { client.release(releaseError); }
    },
    async close() { await pool.end(); },
  };
}
export async function migrate(db: DatabaseHandle): Promise<void> {
  const folder = new NodeURL(`../../migrations/${db.dialect}/`, import.meta.url);
  await db.transaction(async c => {
    if (db.dialect === 'postgres') await c.query('SELECT pg_advisory_xact_lock(70864201)');
    await c.exec('CREATE TABLE IF NOT EXISTS examsync_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL)');
    for (const name of readdirSync(folder).filter(f => f.endsWith('.sql')).sort()) {
      const sql = readFileSync(new NodeURL(name, folder), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const applied = (await c.query('SELECT checksum FROM examsync_migrations WHERE name = ?', [name]))[0];
      if (applied) {
        if (applied.checksum !== checksum) throw new Error(`Applied migration changed: ${name}`);
        continue;
      }
      await c.exec(sql);
      await c.query('INSERT INTO examsync_migrations (name, checksum) VALUES (?, ?)', [name, checksum]);
    }
  });
}
