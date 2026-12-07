import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as acp from './acp.mjs';

const fixture = `
import { createInterface } from 'node:readline';
import { existsSync, writeFileSync } from 'node:fs';
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method } = JSON.parse(line);
  const send = value => console.log(JSON.stringify({ jsonrpc: '2.0', ...value }));
  if (method === 'initialize') send({ id, result: { protocolVersion: 1, authMethods: [{ id: 'internal' }] } });
  if (method === 'session/new') {
    if (existsSync('logged-in')) send({ id, result: { sessionId: 'session' } });
    else send({ id, error: { code: -32000, message: 'Authentication required', data: { category: 'auth' } } });
  }
  if (method === 'authenticate') {
    if (existsSync('logged-in')) throw new Error('Already signed in');
    send({ method: '_codebuddy.ai/authUrl', params: { authUrl: 'https://copilot.tencent.com/login?state=fixture' } });
    writeFileSync('logged-in', '');
    send({ id, result: { _meta: { private: 'never returned' } } });
  }
}`;

test('recognizes existing login and only requests browser authorization when signed out', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'tau-workbuddy-auth-'));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  const cli = join(cwd, 'cli.mjs');
  await writeFile(cli, fixture);
  const options = { node: process.execPath, cli, cwd, signal: new AbortController().signal };
  assert.equal(await acp.checkLogin(options), 'logged-out');
  const links = [];
  assert.equal(await acp.authenticate({ ...options, onUrl: url => links.push(url) }), 'logged-in');
  assert.deepEqual(links, ['https://copilot.tencent.com/login?state=fixture']);
  assert.equal(await acp.checkLogin(options), 'logged-in');
  assert.equal(await acp.authenticate({ ...options, onUrl: url => links.push(url) }), 'logged-in');
  assert.equal(links.length, 1);
});

test('rejects authorization links outside the official login page', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'tau-workbuddy-auth-'));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  const cli = join(cwd, 'cli.mjs');
  await writeFile(cli, fixture.replace('https://copilot.tencent.com/login', 'https://copilot.tencent.com.example.test/login'));
  const options = { node: process.execPath, cli, cwd, signal: new AbortController().signal };
  await assert.rejects(acp.authenticate({ ...options, onUrl: () => assert.fail('Unexpected authorization link') }), /官方登录/);
});
