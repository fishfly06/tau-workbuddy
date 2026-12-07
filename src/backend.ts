import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { defineBackend } from "@tau/plugins/backend";
import { dataDir, startBridge } from "../bridge.mjs";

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
      context.rpc.register("connection.key", {
        input: { parse(value) { if (value !== null) throw new Error("无需参数"); return null; } },
        output: { parse(value) { if (typeof value !== "string") throw new Error("密钥无效"); return value; } },
      }, () => key);
    },
  }),
});
