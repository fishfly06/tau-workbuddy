import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startBridge } from './bridge.mjs';

const key = readFileSync(join(process.env.LOCALAPPDATA, 'TauWorkBuddy', 'bridge.key'), 'utf8').trim();
await startBridge(key);
