import { useState } from "react";
import { definePlugin, type PluginSettingsProps } from "@tau/plugins";
import { Button, Panel } from "@tau/ui";

declare const __PLUGIN_META__: { id: string; name: string; version: string };

function Settings({ context }: PluginSettingsProps) {
  const [message, setMessage] = useState("");
  async function copyConnectionKey() {
    try {
      const key = await context.backend.call("connection.key", null, { signal: context.signal });
      if (typeof key !== "string") throw new Error("连接密钥不可用");
      await navigator.clipboard.writeText(key);
      setMessage("本地连接密钥已复制。");
    } catch (error) {
      if (!context.signal.aborted) setMessage(error instanceof Error ? error.message : "无法复制连接密钥");
    }
  }
  return <Panel>
    <p>已有 WorkBuddy CN (CLI) 服务商的用户，关闭旧的桥接窗口，启用插件并允许本机后台后即可继续对话。</p>
    <details><summary>首次连接（Windows）</summary>
      <p>安装 Node.js 后，在 PowerShell 中运行以下命令。在 CLI 中输入 /login 登录国内版账号。</p>
      <pre>{'npm install --prefix "$env:LOCALAPPDATA/TauWorkBuddy/cli" @tencent-ai/codebuddy-code@2.189.0\n$env:CODEBUDDY_INTERNET_ENVIRONMENT="internal"\nnode "$env:LOCALAPPDATA/TauWorkBuddy/cli/node_modules/@tencent-ai/codebuddy-code/bin/codebuddy"'}</pre>
      <p>在 Tau 的「大语言模型服务商」添加 OpenAI 兼容服务商，地址填写 <code>http://127.0.0.1:48763/v1</code>，API Key 填下面复制的本地连接密钥。选择「从服务商获取」并勾选账号可用的模型。</p>
      <Button onClick={() => void copyConnectionKey()}>复制本地连接密钥</Button>
      <p role="status">{message}</p>
    </details>
  </Panel>;
}

export default definePlugin({
  ...__PLUGIN_META__,
  create: () => ({
    activate(context) {
      context.settings.register({ id: "bridge", title: "WorkBuddy 连接", component: Settings });
    },
  }),
});
