import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { defineBackend } from "@tau/plugins/backend";
import { cliEnvironment, cliPath, cliPrefix, dataDir, nodeExecutable, startBridge } from "../bridge.mjs";
import { createCliSetup } from "../cli-setup.mjs";
import { authenticate, checkLogin } from "../acp.mjs";

const noParameters = {
  parse(value: unknown) {
    if (value !== null) throw new Error("无需参数");
    return null;
  },
};
const textResult = {
  parse(value: unknown) {
    if (typeof value !== "string") throw new Error("后台返回的数据格式无效");
    return value;
  },
};

function npmPath() {
  return join(dirname(nodeExecutable()), "node_modules/npm/bin/npm-cli.js");
}

async function bridgeKey() {
  const file = join(dataDir, "bridge.key");
  await mkdir(dataDir, { recursive: true });
  try {
    await writeFile(file, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const key = (await readFile(file, "utf8")).trim();
  if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error("本地连接密钥格式无效，请恢复 bridge.key。");
  return key;
}

export default defineBackend({
  create: () => ({
    async activate(context) {
      if (process.platform !== "win32") throw new Error("此版本仅支持 Windows 桌面。");
      const key = await bridgeKey();
      const bridge = await startBridge(key).catch(error => {
        if (error.code === "EADDRINUSE") throw new Error("48763 端口已被占用。请先关闭旧版桥接，再重新启动插件后台。");
        throw error;
      });
      try {
        context.register({ dispose: bridge.close });
      } catch (error) {
        await bridge.close();
        throw error;
      }
      let state = "idle";
      let loginUrl = "";
      let operation: Promise<void> | undefined;
      function startAuthentication(signIn: boolean) {
        if (operation || !existsSync(cliPath) || context.signal.aborted) return state;
        state = signIn ? "signing-in" : "checking";
        loginUrl = "";
        const run = async () => {
          const options = { node: nodeExecutable(), cli: cliPath, cwd: dataDir, env: cliEnvironment(), signal: context.signal };
          state = signIn ? await authenticate({ ...options, onUrl: (url: string) => { loginUrl = url; } }) : await checkLogin(options);
        };
        operation = run().catch(() => { state = signIn ? "login-failed" : "check-failed"; })
          .finally(() => { loginUrl = ""; operation = undefined; });
        return state;
      }
      const setup = createCliSetup({
        discover() {
          let npm: string;
          try {
            npm = npmPath();
          } catch {
            return "missing-node";
          }
          if (existsSync(cliPath)) return "ready";
          return existsSync(npm) ? "missing-cli" : "missing-npm";
        },
        async install() {
          const result = await context.process.run("node", [
            npmPath(), "install", "--prefix", cliPrefix, "--no-audit", "--no-fund",
            "@tencent-ai/codebuddy-code@2.189.0",
          ], { timeoutMs: 120_000, signal: context.signal });
          if (result.exitCode !== 0) throw new Error("安装 CodeBuddy CLI 失败");
          startAuthentication(false);
        },
      });
      const schemas = { input: noParameters, output: textResult };
      context.rpc.register("connection.key", schemas, () => key);
      context.rpc.register("cli.status", schemas, setup.status);
      context.rpc.register("cli.install", schemas, setup.start);
      context.rpc.register("connection.status", schemas, () => state);
      context.rpc.register("connection.refresh", schemas, () => startAuthentication(false));
      context.rpc.register("connection.login", schemas, () => startAuthentication(true));
      context.rpc.register("connection.login-url", schemas, () => loginUrl);
      if (setup.status() === "ready") startAuthentication(false);
    },
  }),
});
