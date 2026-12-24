// Turns a finished run into one JSON file the public replay can play:
//   npm run run-data -- <run-id> <decision-id>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadFinished } from '../../src/engine/replay.js';

const [runId, decision] = process.argv.slice(2);
if (!runId || !decision) throw new Error('usage: npm run run-data -- <run-id> <decision-id>');
const root = join(import.meta.dirname, '../..');
const data = await loadFinished({ reportsDir: join(root, 'reports'), runsDir: join(root, 'runs'), workdir: join(root, '.arena/work') }, runId, decision);
if (!data) throw new Error(`no evidence for ${decision} in reports/${runId}`);
const out = join(import.meta.dirname, '../public/runs');
mkdirSync(out, { recursive: true });
writeFileSync(join(out, `${runId}-${decision}.json`), JSON.stringify(data));
console.log(`${data.events.length} events, ${data.contenders.length} contenders`);
