# Tau WorkBuddy

在 Windows 桌面版 Tau 中使用国内版 CodeBuddy CLI 的模型。插件启用并获得本机后台授权后，打开 Tau 就会启动连接服务，退出或停用插件会释放本地端口。

## 安装和连接

在 Tau 开发版的「插件 → ⋯ → 从 ZIP 安装」中选择构建生成的 ZIP，启用 WorkBuddy，在插件详情中允许此版本的本机后台运行。正式版通过插件中心分发，发布需完成后台审核。

- **已配置旧桥接**：关闭之前由 `start.cmd` 打开的窗口。插件沿用相同的服务地址与密钥，已有模型和聊天选择继续生效。
- **首次使用**：先安装带 npm 的 Node.js，再在 WorkBuddy 插件设置中点击「安装 CodeBuddy CLI」。安装完成后，展开「首次连接（Windows）」，按提示登录一次，再复制本地连接密钥，通过 Tau 的「大语言模型服务商」添加 OpenAI 兼容服务商并选择模型。
- **日常使用**：在聊天中选择已添加的模型。端口占用、授权过期等启动错误可在插件详情的「本机后台」查看。模型列表来自 CLI，实际可调用范围取决于账号。只有文本输入，工具调用由 Tau 处理。

现有源码用户也可在完全退出 Tau 后运行 `setup.cmd` 配置服务商，再用 `login.cmd` 登录。配置使用当前 Windows 用户下的 `%LOCALAPPDATA%\TauWorkBuddy`。本地服务仅监听 `127.0.0.1:48763` 并校验连接密钥。

## 从源码构建

运行 `pnpm install --frozen-lockfile`、`pnpm test`、`pnpm build`。安装包在 `dist/`。
