import http from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { readdir, stat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { promisify } from 'node:util';

export const toolPrefix = 'TAU_TOOL_CALL';
const toolStart = new RegExp(toolPrefix + '(?=[{ \\t\\r\\n])');
export function decodeAnswer(answer, tools) {
  const start = answer.search(toolStart);
  if (start < 0) return { content: answer };
  const before = answer.slice(0, start);
  // Only accept a terminal instruction after plain prose, outside Markdown examples.
  if (before && (!/(?:^|[。！？.!?\r\n]) {0,3}$/.test(before) ||
      /(?:^|\n)(?: {0,3}(?:`{3}|~{3}|>)| {4}|\t)|[:：]\s*$/.test(before))) {
    return { content: answer };
  }
  let call;
  try { call = JSON.parse(answer.slice(start + toolPrefix.length)); }
  catch (error) {
    if (before) return { content: answer };
    throw error;
  }
  if (!call || !tools.some(t => t.type === 'function' && t.function.name === call.name) ||
      !call.arguments || typeof call.arguments !== 'object' || Array.isArray(call.arguments)) {
    throw Error('Invalid tool requested by the model.');
  }
  return { content: before || null, tool_calls: [{ id: 'call_' + randomUUID(), type: 'function',
    function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] };
}

export function createAnswerStream(onText) {
  let sent = '', pending = '', foundMarker = false;
  return {
    push(delta) {
      if (foundMarker) return;
      pending += delta;
      let end = pending.search(toolStart);
      foundMarker = end >= 0;
      if (!foundMarker) {
        end = pending.length;
        for (let size = Math.min(toolPrefix.length, end); size > 0; size--) {
          if (pending.endsWith(toolPrefix.slice(0, size))) {
            end -= size;
            break;
          }
        }
      }
      if (end) {
        const text = pending.slice(0, end);
        onText(text);
        sent += text;
      }
      pending = pending.slice(end);
    },
    finish(answer, tools) {
      const message = decodeAnswer(answer, tools);
      if (message.content?.startsWith(sent) && message.content.length > sent.length) {
        onText(message.content.slice(sent.length));
      }
      return message;
    },
  };
}

const port = 48763;
export const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
export const dataDir = join(localAppData, 'TauWorkBuddy');
export const cliPrefix = join(dataDir, 'cli');
const cliPackage = join(cliPrefix, 'node_modules/@tencent-ai/codebuddy-code');
export const cliPath = join(cliPackage, 'bin/codebuddy');
const loginError = '请打开 WorkBuddy 插件设置并登录。';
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

async function complete(body, signal, onText) {
  const tools = body.tool_choice === 'none' ? [] : body.tools ?? [];
  const instruction = 'Respond to the final turn of the supplied conversation. The JSON contains the ordered roles and their messages, including prior tool results. Follow the system and developer messages. ' +
    (tools.length ? 'To request a listed tool, output exactly TAU_TOOL_CALL followed by JSON {"name":"tool name","arguments":{...}} on one line. The caller executes it. Otherwise answer normally.' : '');
  const child = spawn(nodeExecutable(), [cliPath, '-p', '--model', body.model, '--tools', '',
    '--strict-mcp-config', '--no-session-persistence', '--permission-mode', 'dontAsk',
    '--setting-sources', '', '--settings', '{"disableAllHooks":true}', '--max-turns', '1',
    '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--system-prompt', instruction], {
    cwd: dataDir, env: cliEnvironment(),
    windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], signal
  });
  let spawnError;
  child.on('error', error => { spawnError = error; });
  child.stdin.on('error', () => {});
  child.stderr.resume();
  child.stdin.end(JSON.stringify({ messages: body.messages, tools, tool_choice: body.tool_choice }));
  const stream = createAnswerStream(onText);
  let result, rejectedModel = false;
  try {
    for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      if (/^Authentication required/i.test(line)) throw Error(loginError);
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      if (event.type === 'result') result = event;
      if (event.type === 'assistant' && event.message?.content?.some?.(item =>
        item.type === 'text' && /^400 model .*not allowed for user type/i.test(item.text))) rejectedModel = true;
      const delta = event.event?.delta;
      if (event.type === 'stream_event' && delta?.type === 'text_delta') {
        stream.push(delta.text);
      }
    }
    if (spawnError) throw spawnError;
    if (result?.is_error || result?.subtype !== 'success' || typeof result.result !== 'string') {
      if (rejectedModel) throw Error('当前 WorkBuddy 账号没有此模型的调用权限。');
      if (/login|authentication required/i.test(JSON.stringify(result ?? {}))) throw Error(loginError);
      throw Error('WorkBuddy CLI 未返回成功结果。请检查 CLI 登录状态和所选模型权限。');
    }
    return stream.finish(result.result, tools);
  } finally { if (child.exitCode === null) child.kill(); }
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
      const meta = { id:'chatcmpl-' + randomUUID(), created:Math.floor(Date.now()/1000), model:body.model };
      function stream(delta, finish_reason = null) {
        if (!res.headersSent) res.writeHead(200, {'content-type':'text/event-stream', 'cache-control':'no-cache'});
        res.write('data: ' + JSON.stringify({...meta, object:'chat.completion.chunk', choices:[{index:0, delta, finish_reason}]}) + '\n\n');
      }
      const message = await complete(body, abort.signal, content => {
        if (body.stream && content) stream({role:'assistant', content});
      });
      const finish = message.tool_calls ? 'tool_calls' : 'stop';
      if (!body.stream) return json(res, 200, {...meta, object:'chat.completion', choices:[{index:0, message:{role:'assistant', ...message}, finish_reason:finish}]});
      if (message.tool_calls) stream({role:'assistant', tool_calls:message.tool_calls.map((call,index) => ({index,...call}))});
      stream({}, finish);
      res.end('data: [DONE]\n\n');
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
