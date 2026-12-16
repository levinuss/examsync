import { monitorEventLoopDelay } from 'node:perf_hooks';
import { join } from 'node:path';
import { createApp } from '../src/server/app.js';
import { WorkbookStore } from '../src/storage/workbook.js';
import { openSqlite, migrate } from '../src/storage/database.js';
const root = process.argv[2]!;
if (!process.send || !root) throw new Error('Use npm run test:capacity');
const db = openSqlite(join(root, 'capacity.sqlite'));
await migrate(db);
const app = await createApp(new WorkbookStore(db), { origin: 'http://localhost:3000', mediaRoot: root });
const delay = monitorEventLoopDelay({ resolution: 10 });
delay.enable();
process.send(await app.listen({ host: '127.0.0.1', port: 0 }));
process.once('message', () => process.disconnect());
process.once('disconnect', async () => {
  delay.disable();
  console.log({
    serverLoopP99ms: Math.round(delay.percentile(99) / 1e6),
    serverPeakMiB: Math.round(process.resourceUsage().maxRSS / 1024),
  });
  await new Promise((resolve) => setTimeout(resolve, 500));
  await app.close();
  await db.close();
});
