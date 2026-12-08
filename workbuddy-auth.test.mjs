import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('browser grant binds to the official origin and persists only user-protected credentials', {skip:process.platform !== 'win32'}, async t => {
  const dir = await mkdtemp(join(tmpdir(),'tau-native-auth-'));
  const old = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = dir;
  t.after(async () => { if (old === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = old; await rm(dir,{recursive:true,force:true}); });
  const module = await import('./workbuddy-auth.mjs?first');
  let link = 'https://untrusted.example/login';
  const visited = [];
  t.mock.method(globalThis,'fetch',async (url, options) => {
    assert.equal(new URL(url).origin, 'https://copilot.tencent.com');
    const path = new URL(url).pathname;
    visited.push(path);
    if (path.endsWith('/state')) return Response.json({data:{state:'example',authUrl:link}});
    if (path.endsWith('/token')) return Response.json({code:0,data:{accessToken:'access-sample',refreshToken:'refresh-sample',expiresIn:3600}});
    if (path.endsWith('/account')) return Response.json({data:{uid:'sample-id'}});
    assert.equal(path,'/v2/plugin/auth/token/refresh');
    assert.equal(options.headers['X-Refresh-Token'],'refresh-sample');
    return Response.json({code:0,data:{accessToken:'new-sample',expiresIn:3600}});
  });
  const signal = AbortSignal.timeout(20000);
  await assert.rejects(module.authenticate({signal,onUrl:()=>assert.fail()}),/官方登录页/);
  link = 'https://copilot.tencent.com/login?state=example';
  let opened;
  assert.equal(await module.authenticate({signal,onUrl:url=>{opened=url;}}),'logged-in');
  assert.equal(opened,link);
  const blob = await readFile(join(dir,'TauWorkBuddy/native-account.dpapi'));
  assert.equal(blob.includes(Buffer.from('access-sample')),false);
  const reopened = await import('./workbuddy-auth.mjs?reopened');
  assert.equal((await reopened.getAccount()).accessToken,'access-sample');
  const refreshed = await Promise.all([reopened.getAccount('access-sample'),reopened.getAccount('access-sample')]);
  assert.deepEqual(refreshed.map(a=>a.accessToken),['new-sample','new-sample']);
  assert.equal(visited.filter(p=>p.endsWith('/refresh')).length,1);
});
