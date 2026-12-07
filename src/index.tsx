import { useState } from "react";
import { QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import { definePlugin, type PluginSettingsProps } from "@tau/plugins";
import { Button, Panel } from "@tau/ui";

declare const __PLUGIN_META__: { id: string; name: string; version: string };

const cliStatusText = {
  "missing-node": "请安装 Node.js，然后重新打开 Tau。",
  "missing-npm": "当前 Node.js 安装缺少 npm。请补齐 npm 后重新打开 Tau。",
  "missing-cli": "尚未安装 CodeBuddy CLI。",
  "installing": "正在安装 CodeBuddy CLI…",
  "ready": "已检测到 CodeBuddy CLI。",
  "failed": "安装失败。请检查 npm 网络连接后重试。",
} as const;

function ConnectionSettings({ context }: PluginSettingsProps) {
  const [message, setMessage] = useState("");
  const status = useQuery({
    queryKey: [context.pluginId, "cli-status"],
    queryFn: async ({ signal }) => {
      const state = await context.backend.call("cli.status", null, { signal });
      if (typeof state === "string" && Object.hasOwn(cliStatusText, state))
        return state as keyof typeof cliStatusText;
      throw new Error("无法读取 CodeBuddy CLI 状态");
    },
    retry: false,
    refetchInterval: query => query.state.data === "installing" ? 1000 : false,
  });
  const install = useMutation({
    mutationFn: () => context.backend.call("cli.install", null, { signal: context.signal }),
    onSuccess: () => { void status.refetch(); },
  });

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
  return (
    <Panel>
      {status.isPending && <p role="status">正在检查 CodeBuddy CLI…</p>}
      {status.data && <p role="status">{cliStatusText[status.data]}</p>}
      {status.error && (
        <>
          <p role="alert">{status.error.message}</p>
          <Button onClick={() => void status.refetch()} disabled={status.isFetching}>重新检查</Button>
        </>
      )}
      {!status.isError && (status.data === "missing-cli" || status.data === "failed") && (
        <Button onClick={() => install.mutate()} disabled={install.isPending}>
          {status.data === "failed" ? "重试安装" : "安装 CodeBuddy CLI"}
        </Button>
      )}
      {install.error && <p role="alert">{install.error.message}</p>}
      {status.data === "ready" && (
        <details>
          <summary>首次连接（Windows）</summary>
          <p>如尚未登录，请在 PowerShell 中运行以下命令，再在 CLI 中输入 /login。</p>
          <pre>{'$env:CODEBUDDY_INTERNET_ENVIRONMENT="internal"\nnode "$env:LOCALAPPDATA/TauWorkBuddy/cli/node_modules/@tencent-ai/codebuddy-code/bin/codebuddy"'}</pre>
          <p>在 Tau 的「大语言模型服务商」添加 OpenAI 兼容服务商，地址填写 <code>http://127.0.0.1:48763/v1</code>。将本地连接密钥填入 API Key，选择「从服务商获取」并勾选账号可用的模型。</p>
          <Button onClick={() => void copyConnectionKey()}>复制本地连接密钥</Button>
          {message && <p role="status">{message}</p>}
        </details>
      )}
    </Panel>
  );
}

function Settings(props: PluginSettingsProps) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <ConnectionSettings {...props} />
    </QueryClientProvider>
  );
}

export default definePlugin({
  ...__PLUGIN_META__,
  create: () => ({
    activate(context) {
      context.settings.register({ id: "bridge", title: "WorkBuddy 连接", component: Settings });
    },
  }),
});
