import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadCatalog } from './bridge.mjs';

const dir = join(process.env.LOCALAPPDATA, 'TauWorkBuddy');
mkdirSync(dir, {recursive:true});
const keyFile = join(dir, 'bridge.key');
if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString('hex'), {flag:'wx', mode:0o600});
const apiKey = readFileSync(keyFile, 'utf8').trim();
const path = join(homedir(), '.editor/setting.json');
const original = readFileSync(path, 'utf8');
const settings = JSON.parse(original.replace(/^\uFEFF/, ''));
const baseUrl = 'http://127.0.0.1:48763/v1';
const providers = settings.llmProviders;
if (!Array.isArray(providers)) throw Error('Unknown Tau settings format');
const existing = providers.find(p => p.baseUrl === baseUrl);
if (existing && existing.name !== 'WorkBuddy CN (CLI)') throw Error('Another provider already uses this URL.');
const entry = existing ?? {id:randomUUID(), models:[]};
Object.assign(entry, {name:'WorkBuddy CN (CLI)', baseUrl, api:'openai-completions', apiKey});
if (!existing) {
  const catalog = await loadCatalog();
  const first = catalog.find(m => m.context_length && m.max_output_tokens);
  if (!first) throw Error('目录缺少模型容量信息，请在 Tau 中手动配置。');
  entry.models.push({id:first.id, name:first.name, input:['text'], reasoning:false,
    contextWindow:first.context_length, maxTokens:first.max_output_tokens});
  providers.push(entry);
  settings.llmUsageSettings ??= {};
  settings.llmUsageSettings.chat ??= {providerId:entry.id, modelId:first.id};
}
const updated = JSON.stringify(settings, null, 2);
if (updated !== original) {
  const backup = join(dir, 'tau-settings.before-workbuddy.json');
  if (!existsSync(backup)) writeFileSync(backup, original, {flag:'wx', mode:0o600});
  const temp = path + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, updated, {flag:'wx', mode:0o600});
  try {
    if (readFileSync(path, 'utf8') !== original) throw Error('Tau settings changed while saving. Retry.');
    renameSync(temp, path);
  } finally { if (existsSync(temp)) unlinkSync(temp); }
}
console.log('Configured ' + entry.name + ' with ' + entry.models.length + ' models.');
