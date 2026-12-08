import http from 'node:http';
import { execFile } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { requestChat, collectCompletion } from './native-chat.mjs';
import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { readdir, stat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { promisify } from 'node:util';

const port = 48763;
export const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
export const dataDir = join(localAppData, 'TauWorkBuddy');
export const cliPrefix = join(dataDir, 'cli');
const cliPackage = join(cliPrefix, 'node_modules/@tencent-ai/codebuddy-code');
export const cliPath = join(cliPackage, 'bin/codebuddy');
let nodeExecutablePath;

export function nodeExecutable() {
  if (!nodeExecutablePath) {
    nodeExecutablePath = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute)
      .map(directory => join(directory, 'node.exe')).find(path => existsSync(path));
    if (!nodeExecutablePath) throw Error('未找到 Node.js，请安装 Node.js 后重启 Tau。');
  }
  return nodeExecutablePath;
}

export function cliEnvironment() {
  return { ...process.env, LOCALAPPDATA: localAppData,
    APPDATA: process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'),
    CODEBUDDY_INTERNET_ENVIRONMENT: 'internal' };
}

const positiveInt = value => Number.isSafeInteger(value) && value > 0;

export function catalogFromHelp(help, metadata, fallback = []) {
  const list = /--model\s+<model>[^\n]*?Currently supported:\s*\(([^)]+)\)/i.exec(help)?.[1];
  if (!list) throw Error('无法读取国内版 CLI 的模型目录。');
  const ids = [...new Set(list.split(',').map(id => id.trim()))];
  if (!ids.every(id => /^[\w][\w./:-]*$/.test(id))) throw Error('CLI 模型目录格式无效。');
  const index = models => new Map(models.filter(m => typeof m?.id === 'string').map(m => [m.id, m]));
  const byId = index(metadata);
  const fallbackById = index(fallback);
  return ids.map(id => {
    const m = byId.get(id);
    const fromCli = fallbackById.get(id);
    const name = [m?.name, fromCli?.name].find(value => typeof value === 'string' && value.trim()) ?? id;
    const row = {id, name, object:'model', owned_by:'WorkBuddy', architecture:{input_modalities:['text']}};
    const context = [m?.maxInputTokens, fromCli?.maxInputTokens].find(positiveInt);
    const output = [m?.maxOutputTokens, fromCli?.maxOutputTokens].find(positiveInt);
    if (context !== undefined) row.context_length = context;
    if (output !== undefined) row.max_output_tokens = output;
    return row;
  });
}

async function bundledMetadata() {
  try {
    const product = JSON.parse(await readFile(join(cliPackage, 'product.internal.json'), 'utf8'));
    return Array.isArray(product?.models) ? product.models : [];
  } catch {
    // Older CLI releases can omit the bundled domestic catalog.
    return [];
  }
}

async function localMetadata() {
  const dir = join(homedir(), '.workbuddy/cache/conversation-product-spill');
  try {
    const files = (await readdir(dir)).filter(name => /^acc-product-config-v3-[\da-f]+\.json$/i.test(name));
    const dated = await Promise.all(files.map(async name => ({name, time:(await stat(join(dir,name))).mtimeMs})));
    for (const {name} of dated.sort((a,b) => b.time - a.time)) {
      try {
        const product = JSON.parse(await readFile(join(dir,name),'utf8'));
        if (Array.isArray(product.models) && product.models.length) return product.models;
      } catch { /* WorkBuddy can replace its cache while we read it. */ }
    }
  } catch { /* A CLI-only installation can have no desktop cache. */ }
  return [];
}

let latestCatalog, fetching;
export async function loadCatalog(refresh = false) {
  if (!refresh && latestCatalog) return latestCatalog;
  if (!fetching) {
    fetching = Promise.all([
      promisify(execFile)(nodeExecutable(), [cliPath, '--help'], {
        cwd:dataDir, env:cliEnvironment(), windowsHide:true, timeout:20000
      }),
      localMetadata(),
      bundledMetadata(),
    ]).then(([{stdout}, metadata, fallback]) => latestCatalog = catalogFromHelp(stdout, metadata, fallback))
      .finally(() => { fetching = undefined; });
  }
  return fetching;
}

function json(res, status, value) {
  res.writeHead(status, {'content-type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(value));
}

export function createBridgeServer(key) {
  if (key.length < 32) throw Error('Missing local bridge key');
  return http.createServer(async (req, res) => {
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    const timeout = setTimeout(() => abort.abort(), 240000);
    try {
      if (req.headers.authorization !== 'Bearer ' + key) return json(res, 401, {error:{message:'Invalid bridge key'}});
      if (req.method === 'GET' && req.url === '/v1/models') {
        return json(res, 200, {object:'list', data:await loadCatalog(true)});
      }
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return json(res, 404, {error:{message:'Unknown route'}});
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4194304) return json(res, 413, {error:{message:'Request too large'}});
        chunks.push(chunk);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { return json(res, 400, {error:{message:'Invalid JSON'}}); }
      if (!body || typeof body.model !== 'string' || !Array.isArray(body.messages) || !body.messages.length ||
          body.messages.some(message => !message || typeof message.role !== 'string') ||
          (body.tools != null && (!Array.isArray(body.tools) ||
            body.tools.some(tool => tool?.type !== 'function' || typeof tool.function?.name !== 'string' || !tool.function.name)))) {
        return json(res, 400, {error:{message:'Invalid model, tools or messages'}});
      }
      if (!(await loadCatalog()).some(model => model.id === body.model)) {
        return json(res, 400, {error:{message:'Unknown WorkBuddy model'}});
      }
      const upstream = await requestChat(body, abort.signal);
      if (body.stream) {
        res.writeHead(200, {'content-type':'text/event-stream', 'cache-control':'no-cache'});
        await pipeline(Readable.fromWeb(upstream.body), res, {signal:abort.signal});
      } else {
        json(res, 200, await collectCompletion(upstream, body.model));
      }
    } catch (error) {
      if (res.destroyed) return;
      const failure = {error:{message:error.message}};
      if (!res.headersSent) json(res, 502, failure);
      else res.end('data: ' + JSON.stringify(failure) + '\n\ndata: [DONE]\n\n');
    } finally { clearTimeout(timeout); }
  });
}

export async function startBridge(key, listenPort = port) {
  const server = createBridgeServer(key);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenPort, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    close: () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    })
  };
}
