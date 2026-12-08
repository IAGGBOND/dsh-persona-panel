# dsh-persona-panel

适用于 **DeepSeek Harness（DSH）桌面端** 的插件，将本地 **Persona** 服务集成至 DSH 界面，并提供统一的会话侧栏、归档管理、文件预览与跨引擎性能统计。

所有功能以标准 DSH 插件方式实现，无需修改 DSH 或 Persona 源码。

## 功能特性

- **统一会话侧栏与归档**：整合 DSH 原生会话与本地 Persona 会话，支持搜索、一键归档/取消归档及归档箱视图。当本地接入 Antigravity（AGY）或 Codex 时，自动按来源展示对应筛选标签；未接入时自动隐藏冗余入口。
- **毛玻璃主题适配**：内置仅监听 `127.0.0.1` 的本地 HTTP / WebSocket 代理，为嵌入的 Persona 界面注入四层深色烟熏毛玻璃样式（L0 ～ L3），与 DSH 桌面端壁纸和视觉层次保持一致。
- **右侧文件预览分栏**：支持在对话中直接点击 Markdown、代码、图片及目录路径于右侧可拖拽分栏中预览，支持多标签、Markdown 渲染/源码切换与行号高亮。
- **单轮性能状态条**：实时展示当前会话的模型名称、思考耗时、TTFT（首字延迟）、生成速率（tok/s）、本轮产出与上下文占用（悬停显示 `context_breakdown` 明细），单轮记录持久化至 `~/.dsh/data/dsh-persona-panel/telemetry.jsonl`。
- **统计看板与首页小组件**：提供独立的「统计」视图并向 `dsh-home` 注册「跨引擎性能统计」小组件，汇总 DSH 本地台账（`~/.dsh/data/dsh-home/ledger.json`）与 Persona 采集记录，展示轮次、产出趋势及模型性能对比。
- **自适应降级**：本地 Persona 未启动时，启动流程保持在 DSH 原生界面，侧栏自动退化为纯 DSH 模式，新建按钮回退为创建 DSH 会话，Persona 面板内提供清晰的状态说明与重试入口。

## 环境要求

- **必选**：
  - DeepSeek Harness 桌面端（`dsh >= 0.2.1-rc.5`）
  - Node.js `>= 18.14.0`（服务端与测试均基于原生 ESM 与 `node:test`，零构建依赖）
- **可选（按需启用）**：
  - 本地 **Persona** 服务（提供 Persona 主会话及外部引擎桥接）
  - **Antigravity Desktop（AGY）** 与 / 或 **Codex**（由本地 `persona-node` 自动发现，非必选项）
  - **`dsh-home`** 插件（用于将「跨引擎性能统计」添加为首页小组件）

## 配置本地 Persona（可选）

若需启用 Persona 面板及 AGY / Codex 会话集成，请先在本地运行 Persona 服务。

### 1. 启动本地服务

按 Persona 官方文档完成初始化后，确保以下本地进程正常运行：

- `personad`（Persona Hub，默认监听 `:18660`）
- `persona-node`（本地节点，用于桥接已安装的 Antigravity Desktop / Codex / 终端会话）
- `persona-manager`（助手主会话管理服务，可选）

通过健康检查确认 Hub 已就绪：

```bash
curl -s http://127.0.0.1:18660/api/v1/health
```

响应中包含 `"ok": true` 即表示服务正常。

### 2. 认证、端口与环境变量配置

Persona 初始化后会自动生成 `~/.persona/hub.json`：

```json
{
  "listen": ":18660",
  "token": "<local-access-token>"
}
```

插件会自动读取该文件中的 `listen` 端口与 `token` 完成本地鉴权，无需手动登录。常用环境变量如下：

| 环境变量 | 说明 | 默认值 |
|---|---|---|
| `PERSONA_URL` | 自定义本地或上游 Persona 地址（完整保留 `http://` / `https://` 协议） | 读取 `~/.persona/hub.json`（默认 `http://127.0.0.1:18660`） |
| `DSH_PERSONA_PROXY_PORT` | 指定本地毛玻璃代理优先监听端口（端口冲突时自动递增探测） | `18661`（范围 `18661-18680`） |
| `DSH_PERSONA_ALLOWED_ROOTS` | 额外允许右侧文件预览访问的白名单根目录（多路径按系统分隔符 `:` / `;` 分隔） | 仅允许当前已知会话 `cwd` |
| `DSH_PERSONA_ALLOW_REMOTE` | 设为 `1` 时允许 `PERSONA_URL` 指向非本机 loopback 上游 | 未开启（仅允许 loopback） |

```bash
export PERSONA_URL="http://127.0.0.1:19000"
export DSH_PERSONA_PROXY_PORT="18661"
export DSH_PERSONA_ALLOWED_ROOTS="/path/to/workspace1:/path/to/workspace2"
```

> 提示：若不希望启动时自动跳转到 Persona 主会话，可在前端 `localStorage` 中设置 `dsh-persona-panel:auto-landing` 为 `"0"`；且若用户在启动检测完成前已手动切换会话或路由，插件不会抢占焦点。

### 3. 接入 Antigravity 与 Codex（可选）

- **Antigravity Desktop**：启动后由本地 `persona-node` 自动发现并同步会话。建议在 DSH profile 中停用 `dsh-bundle-antigravity-acp`，避免侧栏出现重复入口。
- **Codex**：本地运行 Codex CLI 或通过 Persona 启动 Codex 会话后，将自动出现在侧栏中。

## 安装与启用

### 从 GitHub 安装

```bash
pnpm --dir ~/.dsh/profiles/desktop add github:IAGGBOND/dsh-persona-panel
```

### 从发布包安装

```bash
pnpm --dir ~/.dsh/profiles/desktop add /path/to/dsh-persona-panel-<version>.tgz
```

### 从源码构建并安装

```bash
cd /path/to/dsh-persona-panel
npm pack
pnpm --dir ~/.dsh/profiles/desktop add "$(pwd)/dsh-persona-panel-<version>.tgz"
```

## 开发与测试

本仓库采用零构建原生 ESM 架构（服务端入口为 `index.mjs`，子模块位于 `src/server/`，前端单文件 `client.js` 直接兼容 DSH `window.__ModuleLoader__`）。

```bash
# 语法检查
node --check index.mjs && node --check client.js
for f in src/server/*.mjs; do node --check "$f"; done

# 运行全部单元测试（安全、稳定性、架构与前端体验回归）
npm test
```

### 启用插件 Bundle

在 `~/.dsh/profiles/desktop/package.json` 的 `dsh.profile.bundles` 列表中确认已加入 `"dsh-persona-panel"`：

```json
{
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "dsh-persona-panel"
      ]
    }
  }
}
```

完成后完全退出 DeepSeek Harness 桌面端（macOS 按 `Cmd + Q`）并重新启动即可生效。

## 常见问题

- **侧栏提示 Persona 未连接**：请检查 `curl -s http://127.0.0.1:18660/api/v1/health` 输出，并确认 `~/.persona/hub.json` 存在且包含有效 `token`。
- **更新插件后界面未生效**：更新插件后需完全退出并重启 DSH 桌面端以重载服务端模块。
- **未安装 `dsh-home` 时如何查看统计**：可直接点击 Persona 面板顶部栏的「统计」标签页查看完整数据。
- **遥测数据位置**：单轮性能记录以 JSONL 格式保存在 `~/.dsh/data/dsh-persona-panel/telemetry.jsonl`，可按需备份或清理。

## 安全说明

- **本机代理与鉴权隔离**：本插件仅面向本机 DeepSeek Harness 桌面端使用，内置代理固定监听 `127.0.0.1`，由服务端自动向上游 Persona HTTP/WebSocket 请求注入 `Authorization: Bearer <token>`，不再向 iframe URL 或外部链接暴露长效 Token。代理严格校验请求 `Host` 与 WebSocket `Origin`（防 DNS rebinding 与跨站劫持），并在注入 HTML 时附带 `Content-Security-Policy: frame-ancestors 'self' <dsh-origin>`。
- **上游地址保护**：默认仅允许连接本机 loopback（`127.0.0.1`、`localhost`、`[::1]`）Persona 上游并完整保留 `http:` / `https:` 协议；如需显式连接非本机上游，必须主动设置 `DSH_PERSONA_ALLOW_REMOTE=1`。请勿将 DSH 服务暴露至公网。
- **白名单根目录与防符号链接文件预览**：右侧文件预览接口采用「**白名单根目录 + 敏感路径二次兜底**」模型：
  - 仅允许访问服务端当前活跃/已知 DSH 与 Persona 会话的 `cwd`，以及环境变量 `DSH_PERSONA_ALLOWED_ROOTS`（按系统路径分隔符 `:` / `;` 分隔）显式配置的根目录；禁止列举 `/` 与 `$HOME` 根目录，禁止相对路径使用 `..` 越级访问。
  - 所有目标路径、相对路径候选与目录项均先经 `fs.realpath()` 解析真实路径，再进行白名单前缀校验与敏感路径二次过滤（在 macOS/Windows 下统一大小写归一），防止软链接与大小写绕过。
  - 默认拦截的高敏路径与文件名包括：`~/.ssh`、`~/.aws`、`~/.gnupg`、`~/.kube`、`~/.claude`、`~/.gemini`、`~/.config/gcloud`、`~/Library/Keychains`、`~/.persona/hub.json`、`~/.dsh/.credentials.yaml`、`~/.dsh/.env`、`~/.config/gh/hosts.yml`、`~/.docker/config.json`、`~/.git-credentials`、`~/.codex/auth.json`、`~/.npmrc`、`~/.netrc`、`.zsh_history`、`.bash_history`、`.env*`、`.envrc`、`id_rsa` / `id_ecdsa` / `id_ed25519`、`*.pem`、`*.key`、`*.p12`、`*.pfx` 等。
- **SVG 与跨窗口通信防护**：`?raw=1` 返回 `.svg` 时强制附带 `Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'`、`X-Content-Type-Options: nosniff` 与 `Content-Disposition: inline`；iframe 与宿主之间的 `postMessage` 双向校验 `origin`、`source` 与消息结构；写入接口校验 `Content-Type: application/json`、同源 `Origin` / `Sec-Fetch-Site` 及服务端会话存在性。

## License

MIT — 详见 [LICENSE](./LICENSE)。
