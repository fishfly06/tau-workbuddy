import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const gateway = 'https://copilot.tencent.com';
const directory = join(process.env.LOCALAPPDATA || join(homedir(),'AppData','Local'), 'TauWorkBuddy');
const file = join(directory, 'native-account.dpapi');
const loginRequired = '请在 WorkBuddy 插件设置中登录并授权直连。';

async function protect(value, decrypt) {
  const method = decrypt ? 'Unprotect' : 'Protect';
  const script = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; " +
    '$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); ' +
    '[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::' +
    method + '($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))';
  const powershell = join(process.env.SystemRoot || 'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
  const child = spawn(powershell,['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  const closed = new Promise((resolve,reject) => {child.once('error',reject); child.once('close',resolve);});
  child.stdin.on('error',()=>{});
  child.stdin.end(value.toString('base64'));
  const chunks = [];
  for await (const chunk of child.stdout) chunks.push(chunk);
  if (await closed !== 0) throw Error('无法访问当前 Windows 用户的 WorkBuddy 登录凭据。');
  return Buffer.from(Buffer.concat(chunks).toString(),'base64');
}

let cached, refreshing;
async function save(account) {
  const encrypted = await protect(Buffer.from(JSON.stringify(account)),false);
  await mkdir(directory,{recursive:true});
  const temp = file + '.' + randomUUID() + '.tmp';
  try { await writeFile(temp,encrypted,{flag:'wx',mode:0o600}); await rename(temp,file); }
  finally { await rm(temp,{force:true}); }
  cached = account;
  return account;
}

function tokens(data, previous = {}) {
  const accessToken = data.accessToken ?? data.access_token;
  if (typeof accessToken !== 'string' || !accessToken.trim()) throw Error(loginRequired);
  return {accessToken, refreshToken:data.refreshToken || data.refresh_token || previous.refreshToken,
    domain:data.domain || previous.domain || 'www.codebuddy.cn', uid:previous.uid, enterpriseId:previous.enterpriseId,
    expiresAt:Number(data.expiresIn ?? data.expires_in) > 0 ? Date.now()+Number(data.expiresIn ?? data.expires_in)*1000 : 0};
}

async function getJson(url, options) {
  const response = await fetch(url,{...options,redirect:'error', signal:options.signal ?? AbortSignal.timeout(20000)});
  if (!response.ok) throw Error('WorkBuddy 授权服务返回 HTTP ' + response.status);
  return response.json();
}

export async function getAccount(rejectedToken) {
  if (!cached) cached = JSON.parse((await protect(await readFile(file).catch(error=>{
    if(error.code === 'ENOENT') throw Error(loginRequired);
    throw error;
  }),true)).toString());
  if (cached.accessToken !== rejectedToken && (!cached.expiresAt || cached.expiresAt > Date.now()+30000)) return cached;
  if (!cached.refreshToken) throw Error(loginRequired);
  if (!refreshing) {
    const previous = cached;
    refreshing = getJson(gateway+'/v2/plugin/auth/token/refresh',{method:'POST',
      headers:{'X-Refresh-Token':previous.refreshToken,'X-Auth-Refresh-Source':'workbuddy','X-Domain':previous.domain,
        ...(previous.uid ? {'X-User-Id':previous.uid} : {})}})
      .then(j => save(tokens(j.data ?? {},previous))).finally(()=>{refreshing=undefined;});
  }
  return refreshing;
}

export async function checkLogin() {
  try { await getAccount(); return 'logged-in'; }
  catch { return 'logged-out'; }
}

export async function authenticate({onUrl,signal}) {
  const lifetime = AbortSignal.any([signal,AbortSignal.timeout(300000)]);
  const start = await getJson(gateway+'/v2/plugin/auth/state?platform=workbuddy',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:lifetime});
  const state = start.data?.state;
  if (typeof state !== 'string' || !state) throw Error('WorkBuddy 登录会话创建失败。');
  const url = new URL(start.data.authUrl || gateway+'/login?state='+encodeURIComponent(state));
  if (url.origin !== gateway || url.pathname !== '/login' || url.username || url.password) throw Error('WorkBuddy 未返回官方登录页。');
  onUrl(url.href);
  for (;;) {
    await delay(1500,undefined,{signal:lifetime});
    const result = await getJson(gateway+'/v2/plugin/auth/token?state='+encodeURIComponent(state),{signal:lifetime});
    if (![0,200].includes(result.code) || !(result.data?.accessToken || result.data?.access_token)) continue;
    const account = tokens(result.data);
    const profile = await getJson(gateway+'/v2/plugin/login/account',{headers:{Authorization:'Bearer '+account.accessToken,'X-Domain':account.domain},signal:lifetime}).catch(()=>null);
    account.uid = profile?.data?.uid;
    account.enterpriseId = profile?.data?.enterpriseId;
    await save(account);
    return 'logged-in';
  }
}
