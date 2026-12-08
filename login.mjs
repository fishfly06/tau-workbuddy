import { spawn } from 'node:child_process';
import { authenticate } from './workbuddy-auth.mjs';

await authenticate({signal:new AbortController().signal,onUrl(url) {
  const browser = spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true,stdio:'ignore'});
  browser.unref();
}});
console.log('WorkBuddy 登录成功。');
