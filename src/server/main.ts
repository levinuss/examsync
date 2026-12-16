import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { openSqlite, openPostgres, migrate } from '../storage/database.js';
import { WorkbookStore } from '../storage/workbook.js';
import { creationOidcFromEnv } from './creation-auth.js';
import { createApp } from './app.js';
const dialect = process.env.DATABASE_DIALECT ?? 'sqlite';
if (!['sqlite','postgres'].includes(dialect)) throw new Error('DATABASE_DIALECT must be sqlite or postgres');
const path = resolve(process.env.SQLITE_PATH ?? 'data/examsync.sqlite');
if (dialect === 'sqlite') mkdirSync(dirname(path), { recursive: true });
if (dialect === 'postgres' && !process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const db = dialect === 'sqlite' ? openSqlite(path) : openPostgres(process.env.DATABASE_URL!);
await migrate(db);
function parseTrustProxy(value: string | undefined): boolean | string {
  if (!value || value === 'false' || value === '0') return false;
  if (value === 'true') return true;
  return value;
}
const app = await createApp(new WorkbookStore(db), {
  staticRoot: resolve('dist/client'),
  origin: process.env.APP_ORIGIN,
  creationOidc: creationOidcFromEnv(process.env),
  omcBaseUrl: process.env.OMC_BASE_URL,
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  logger: true,
});
app.addHook('onClose', () => db.close());
const port = Number(process.env.PORT ?? 3000);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app.close(); });
await app.listen({ host: process.env.HOST ?? '127.0.0.1', port });
console.log(`ExamSync läuft auf http://${process.env.HOST ?? '127.0.0.1'}:${port}`);
