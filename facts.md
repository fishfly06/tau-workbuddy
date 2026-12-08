# 长期事实

- WorkBuddy 插件面向 Windows 桌面 Tau。聊天由腾讯国内站 /v2/chat/completions 处理，原生 SSE 转发给 Tau，CLI 提供模型目录。插件通过官方浏览器授权获得自己的登录凭据，并以 Windows 当前用户 DPAPI 加密保存。
- Tau 授权应用级后台后，插件随应用就绪启动并在应用运行期间提供服务。禁用插件或退出 Tau 会停止服务。
- 模型接口使用 OpenAI 兼容协议，仅监听 `127.0.0.1:48763`。连接密钥和 CLI 安装数据位于 `%LOCALAPPDATA%\TauWorkBuddy`，保留旧桥接使用的连接配置。
- Tau 的插件 AI 接口消费已配置的模型。宿主的 Pi 扩展注册限于 Agent 会话。当前全局模型选择器使用 Tau 的自定义服务商设置。
- 开发版从 ZIP 安装，正式版通过 Tau 插件中心分发，本机后台能力需审核。
