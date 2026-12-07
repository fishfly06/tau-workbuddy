import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

async function runAcp({ node, cli, cwd, env, signal, onUrl }, signIn) {
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(signIn ? 300_000 : 20_000)]);
  lifetime.throwIfAborted();
  const child = spawn(node, [cli, '--acp', '--tools', '', '--strict-mcp-config',
    '--setting-sources', '', '--settings', '{"disableAllHooks":true}', '--no-session-persistence'], {
    cwd, env: env ?? { ...process.env, CODEBUDDY_INTERNET_ENVIRONMENT: 'internal' },
    windowsHide: true, signal: lifetime, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const closed = new Promise(resolve => child.once('close', resolve));
  child.on('error', () => {});
  child.stdin.on('error', () => {});
  const lines = createInterface({ input: child.stdout });
  const replies = lines[Symbol.asyncIterator]();
  let requestId = 0;
  async function call(method, params) {
    const id = ++requestId;
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    for (;;) {
      const { value, done } = await replies.next();
      lifetime.throwIfAborted();
      if (done) throw new Error('CodeBuddy CLI 提前退出');
      let message;
      try { message = JSON.parse(value); } catch { continue; }
      if (message?.id === id) return message;
      if (signIn && message?.method === '_codebuddy.ai/authUrl') {
        const address = URL.parse(message.params?.authUrl ?? '');
        if (address?.origin !== 'https://copilot.tencent.com' || address.pathname !== '/login' || address.username || address.password)
          throw new Error('CodeBuddy CLI 未返回官方登录地址');
        onUrl(address.href);
      }
    }
  }
  try {
    const init = await call('initialize', { protocolVersion: 1, clientCapabilities: {} });
    if (init.result?.protocolVersion !== 1) throw new Error('CodeBuddy CLI 登录协议不兼容');
    const check = () => call('session/new', { cwd, mcpServers: [] });
    const session = await check();
    if (typeof session.result?.sessionId === 'string') return 'logged-in';
    if (session.error?.code !== -32000 || session.error.data?.category !== 'auth')
      throw new Error('无法检测 WorkBuddy 登录状态');
    if (!signIn) return 'logged-out';
    if (!init.result.authMethods?.some(method => method.id === 'internal'))
      throw new Error('当前 CodeBuddy CLI 不支持国内版登录');
    const auth = await call('authenticate', { methodId: 'internal' });
    if (auth.error || !(await check()).result?.sessionId) throw new Error('WorkBuddy 登录未完成');
    return 'logged-in';
  } finally {
    lines.close();
    child.kill();
    await closed;
  }
}

export const checkLogin = options => runAcp(options, false);
export const authenticate = options => runAcp(options, true);
