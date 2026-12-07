# Tau WorkBuddy 开发协作

## 关键文件

- [README.md](README.md) 放安装和使用说明，[Tau 开发者文档](https://taunote.app/developers/) 查宿主能力与发布流程。
- [manifest.json](manifest.json) 声明插件能力，[src/backend.ts](src/backend.ts) 管理后台和 CLI 安装，[src/index.tsx](src/index.tsx) 提供插件设置页。
- [bridge.mjs](bridge.mjs) 提供本地模型接口，[bridge-cli.mjs](bridge-cli.mjs) 调用 CodeBuddy CLI，[build.mjs](build.mjs) 生成安装包。

## 交接和归档

1. 每个新对话首次处理本仓库时，先读 [handoff.md](handoff.md)。需要稳定背景或接口边界时再读 [facts.md](facts.md)。创建 `archive/`（如尚不存在），为当前对话新建一份 `archive/<日期>-<时间>-<主题>.md`，同一对话沿用该文件。
2. `handoff.md` 只写当前进度、下一步任务、遗留问题。`facts.md` 只写长期有效的结论，失效时原地改写。两份文档在本窗口结束或交接时一起核对，有变化的内容统一更新一次。
3. 把当前对话的关键决定、调试过程和验证细节写进本次归档。历史归档仅在回溯具体问题时查阅。`archive/` 留在本地，受 `.gitignore` 忽略。任何文档都避免记录凭据和个人敏感信息。

## 开发和提交

- 先核对 Tau SDK 和宿主源码支持的接口。涉及安装、自动启动或停用时，在隔离的 Tau 配置中验证生命周期。
- 改动代码后运行相关测试。涉及类型或安装包时运行 `pnpm build`。
- 每完成一个可独立验证的功能点，检查暂存范围和 `git diff --cached --check`，执行一次小粒度 `git commit`。

## 用户回复

用中文，写清用户能得到的结果、已通过的验证和仍待验证的步骤。可用「已完成……。已验证……。待……。」按需填写。
