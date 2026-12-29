# @iaggbond/dsh-persona-panel

适用于 **DeepSeek Harness（DSH）桌面端** 的社区开源集成插件（`v0.20.1`），用于对接 **[nwverse/persona](https://github.com/nwverse/persona) 多端个人 AI 助手与 Agent 编排中枢**（而非单个工作区内的角色人设记忆卡）。

所有功能均以标准 DSH 插件（`manifestVersion: 1`）与严格模式 TypeScript / TSX 模块化架构实现，保持 **0 运行时依赖**，无需修改 DSH 或 Persona 源码。

> **命名说明（v0.13.0）**：因 npm 官方源上未加作用域的 `dsh-persona-panel` 已被其他项目注册，本插件自 `v0.13.0` 起统一采用作用域包名 **`@iaggbond/dsh-persona-panel`**，同时保留 `/api/dsh-persona-panel/...` 内部路由与 `~/.dsh/data/dsh-persona-panel/` 本地数据目录，确保升级过程 `telemetry.jsonl` 等历史数据零丢失。

## 功能特性

- **跨 DSH 主面板 `<iframe>` 常驻保活与桌面切窗无感唤醒（v0.20.1 新增）**：
  - 将嵌入式 Persona `<iframe>` 与 `MessageChannel` 桥接通道提升至插件生命周期级常驻宿主层，并通过 `ResizeObserver` 与视口同步精准贴合内容区槽位；切换至首页、终端或其他 DSH 插件面板再切回，或从左侧会话栏跨面板跳回会话时，直接复用保活实例与无刷新路由导航，彻底消除切出重载与白屏等待（插件禁用/卸载时自动移除容器、关闭通道并释放全部监听）；
  - 加固桌面端 `visibilitychange` 切窗回显探活逻辑：当代理源 `proxyOrigin` 未变且会话在线时，不再因 Electron 切窗节流或瞬时 `ping` 延迟误触发整页重建或闪现离线卡片，仅在代理端口实际变更或离线恢复时重建。
- **全插件统一 CSS 变量毛玻璃预设体系、每日待办投影与文档中心（v0.20.0 新增）**：
  - 升级为 CSS Variables 驱动的全插件统一玻璃主题体系，内置 5 套和谐暗色磨砂预设：`smoky`（默认 · 烟熏炭灰）、`clear`（通透微雾，亮暗背景对比度均满足 WCAG AA）、`solid`（沉稳哑光）、`midnight`（午夜蓝调）、`obsidian`（暖雾黑曜），覆盖指挥台首页、Persona 面板顶栏、待办投影页、文档中心、统计页、右侧文件预览抽屉、设置抽屉以及 `boot-inject` 内嵌玻璃样式（初始注入与热切换共享同一套 CSS 变量选择器），并在设置抽屉提供色块预览点与中英名称实时切换；
  - 新增以 Persona 待办为唯一真相源的「每日待办投影」（含即时乐观更新与 8 秒可重试撤销）与白名单工作区范围内的本地 Markdown「文档中心」（支持按文件串行乐观锁复选框回写，版本冲突返回 `409`），并在指挥台首页构建「左每日待办 + 右长任务/常用文档」双栏主工作区（零待拍板自动收敛为单行清零条，支持设置项一键隐藏嵌入页 `persona-pixel` 浮窗）；
  - 模型额度卡片内置 14px 零外链内联 SVG 图标（Antigravity / Codex / DeepSeek / 自定义源），为低余额（`< ¥5`）、低额度、已耗尽、超时/不可用等状态提供带微图标的清晰语义徽标，并收敛低余额卡片底色使其与深色磨砂风格和谐统一；
  - **v0.20.0 升级与迁移说明**：老版本 `settings.json` 升级后自动补齐 `todos` / `docs` 顶栏页签与首页区块（若存在同名旧自定义路由 ID 自动消解冲突并保留原配置）；自 `v0.20.0` 起已移除历史内置 `claude` 额度源/刷新端点与内置引擎项（历史 `telemetry.jsonl` 与 `erasedIds` 中的 `claude` 记录自动容错忽略，`.claude` 高敏目录屏蔽与 `CLAUDE.md` 预览识别完整保留）。
- **全量 TypeScript / TSX 模块化架构与零运行时依赖构建（v0.15.0 新增）**：
  - 服务端入口（`src/index.ts`）、18 个服务端模块（`src/server/*.ts`）与前后端共享类型契约（`src/shared/types.ts`）全部启用 `strict: true` 严格类型校验；
  - 将前端拆分为 `src/client/` 下的常量、双语词典、样式、工具函数、Markdown 渲染、待办状态控制器、运行时状态与 12 个独立 UI 组件（`.ts` / `.tsx`）；
  - 通过 `scripts/build.mjs`（`tsc --noEmit` + `esbuild`）编译输出 `index.mjs`、`dist/server/*.mjs` 与兼容 `window.__ModuleLoader__` 且不内联 `react` 的可读 `client.js`，同时通过 `prepare` / `prepack` / `pretest` 钩子确保 GitHub 直装与发包自动构建；
  - 严格保持 `package.json` **0 运行时 `dependencies`**，开发依赖仅含 `typescript`、`esbuild`、`@types/node`、`@types/react`。
- **全模块分层配置中心与可视化双语设置面板（v0.14.0 新增）**：
  - 统一持久化配置 `~/.dsh/data/dsh-persona-panel/settings.json` 与 `/api/dsh-persona-panel/settings` 热更新路由；
  - 严格四层确定性优先级合并：`进程环境变量 (DSH_PERSONA_* / PERSONA_URL) > Cordis pluginConfig > settings.json > 内置默认值`；
  - 支持首页区块 `homeSections` 开关与上下排序、Persona 离线自动精简首页（仅本地模式）、嵌入式顶部导航 `routes` 增删与显隐、五套统一毛玻璃预设（`smoky` / `clear` / `solid` / `midnight` / `obsidian`）、额度轮询间隔以及只增不减内置高敏黑名单的 `extraBlockedPatterns`；
  - 首页与 Persona 面板顶部栏均提供轻量 **「⚙ 设置 / Settings」** 中英双语可视化抽屉，实时展示环境变量锁定状态并支持一键恢复默认。
- **可扩展 `EngineRegistry` 与未知引擎自动发现（v0.14.0 新增）**：
  - 内置 `dsh`、`persona`、`agy`、`codex`、`pi`、`omp`、`cursor`、`trae`、`kiro`、`opencode`、`gemini` 引擎适配器；
  - 导出 `createEngineRegistry` / `addEngineAdapter` / `eraseEngineAdapter` / `restoreEngineAdapter` / `listEngineAdapters` / `classifySource` 编程接口并支持在 `settings.json` 持久化自定义引擎；
  - 遇到未知非空 `agent`（如 `opencode`、`amp`、`herdr`）且未被显式 `erase` 时自动归一化并分配柔和色盘颜色，统计看板动态分桶（`bySource` / `daily.tokensBySource` / `enginesMeta`）且 100% 兼容旧字段。
- **原生毛玻璃指挥台首页**：接管 DSH 首页并提供深色烟熏毛玻璃（L0 ～ L3）视觉层次，整合「需要你拍板」、长任务实时看板、最近交付、双轨快速发起（Enter 直达 DSH 对话 / 主按钮派发 Persona 长任务）与系统健康指示器。
- **可扩展弹性模型额度看板（v0.13.0 新增）**：
  - 首屏内置 **Google Antigravity**、**OpenAI Codex**、**DeepSeek API** 三大额度源，支持多时间窗进度条、重置/恢复倒计时与余额明细；
  - 彻底移除固定三列硬编码，按实际可见卡片数（`0 / 1 / 2 / 3 / 4+`）自适应弹性排布；
  - 支持前端可视化「管理」面板一键 `erase` 移除、恢复内置源、切换「自动隐藏未安装/未配置项」，以及安全添加自定义 HTTP JSON 额度源；
  - 后端导出 `QuotaProviderRegistry` 编程接口（`addQuotaProvider` / `eraseQuotaProvider` / `restoreQuotaProvider` / `listQuotaProviders`），单源超时或未安装完全容差隔离。
- **注意力调度台与 `/promote` 会话转待办**：聚合 Persona 交互请求、收件箱、活跃任务与交付动态，支持将当前 DSH 对话一键打包上下文升级为 Persona 长任务（离线时自动降级为可复制草稿）。
- **跨引擎统一会话侧栏与归档**：整合 DSH 原生会话与 Persona / Antigravity（AGY） / Codex 等多引擎会话，支持来源筛选、搜索、一键归档/取消归档、按天数批量归档超期旧会话与归档箱视图；未接入外部引擎时自动隐藏冗余入口。
- **白名单防软链右侧文件预览**：支持在对话中点击 Markdown、代码、图片及目录路径于右侧可拖拽分栏中预览，支持多标签、渲染/源码切换与行号高亮。
- **单轮性能条与 30 天跨引擎统计看板**：实时展示当前会话的模型名称、思考耗时、TTFT（首字延迟）、生成速率（tok/s）、本轮产出与上下文占用；第二屏折叠区与独立「统计」视图汇总 DSH 本地台账（`~/.dsh/data/dsh-home/ledger.json`）与 Persona 采集记录，支持 7 天 / 30 天跨引擎趋势与模型对比。

## 环境要求

- **必选**：
  - DeepSeek Harness 桌面端（`dsh >= 0.2.1-rc.5`）
  - Node.js `>= 18.14.0`（构建期依赖 TypeScript / esbuild，运行期保持 0 `dependencies` 与原生 ESM）
- **可选（按需启用）**：
  - 本地 **[nwverse/persona](https://github.com/nwverse/persona)** 服务（提供 Persona 主会话、注意力调度台及外部引擎桥接）
  - **Antigravity Desktop（AGY）** 与 / 或 **Codex** CLI（未安装时自动容差降级或隐藏）
  - **`dsh-home`** 插件（用于向首页注册指挥台小组件）

## 安装与启用

### 方式一：通过 DSH CLI 安装（推荐）

```bash
dsh plugin --profile desktop add github:IAGGBOND/dsh-persona-panel
```

### 方式二：通过 `pnpm` 安装

```bash
# 从 GitHub 安装
pnpm --dir ~/.dsh/profiles/desktop add github:IAGGBOND/dsh-persona-panel

# 或从本地发布包安装
pnpm --dir ~/.dsh/profiles/desktop add /path/to/iaggbond-dsh-persona-panel-<version>.tgz
```

### 方式三：从源码打包并安装

```bash
cd /path/to/dsh-persona-panel
npm pack
pnpm --dir ~/.dsh/profiles/desktop add "$(pwd)/iaggbond-dsh-persona-panel-<version>.tgz"
```

### 启用插件 Bundle

在 `~/.dsh/profiles/desktop/package.json` 的 `dsh.profile.bundles` 列表中确认已加入 `"@iaggbond/dsh-persona-panel"`（若此前安装了旧包名 `"dsh-persona-panel"`，请先移除旧条目）：

```json
{
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "@iaggbond/dsh-persona-panel"
      ]
    }
  }
}
```

完成后完全退出 DeepSeek Harness 桌面端（macOS 按 `Cmd + Q`）并重新启动即可生效。

## 统一分层配置中心与 `EngineRegistry`（v0.14.0）

### 1. 四层确定性配置优先级

插件通过 `src/server/settings.ts`（编译产物 `dist/server/settings.mjs`）统一管理所有行为、代理、预览安全边界与界面编排配置，合并优先级从高到低为：

1. **进程环境变量**（`PERSONA_URL` / `DSH_PERSONA_*`，锁定后在设置面板展示「环境变量锁定」标识）
2. **Cordis `apply(ctx, pluginConfig)`** 传入的 `pluginConfig`
3. **本机持久化配置** `~/.dsh/data/dsh-persona-panel/settings.json`（可通过 `DSH_PERSONA_SETTINGS_FILE` 覆盖，或通过前端 **「⚙ 设置」** 抽屉热更新）
4. **内置默认值**

### 2. 可视化设置面板与 HTTP API

点击首页或 Persona 面板右上角的 **「⚙ 设置 / Settings」** 即可可视化调整并保存到 `POST /api/dsh-persona-panel/settings`（同样支持 `GET` / `PUT` 与 `{ "action": "reset" }` 一键恢复默认）：
- **基础行为与视觉**：`autoLanding`（启动默认打开首页）、`autoHidePersonaSectionsWhenOffline`（Persona 未运行时自动折叠空的 Persona 专属区块，仅保留发起栏、模型额度、常用文档与统计）、`hidePersonaPixel`（隐藏嵌入页右下角 `persona-pixel` 像素小人）、`glassPreset`（`smoky` 烟熏炭灰 / `clear` 通透微雾 / `solid` 沉稳哑光 / `midnight` 午夜蓝调 / `obsidian` 暖雾黑曜）、`quotasRefreshIntervalMs`（`15000–3600000ms`）；
- **首页区块编排（`homeSections`）**：自由开关与上移/下移 `needsYou` / `quotas` / `todos` / `tasks` / `docs` / `deliveries` / `analytics`；
- **顶部导航路由（`routes`）**：显隐内置 Tab 或新增自定义 Persona 站内相对路径（严格校验必须以单个 `/` 开头且禁止 `//` 协议相对 URL）；
- **上游与文件预览边界**：`personaUrl`、`allowRemote`、`allowedRoots`（禁止 `/` 与 `$HOME`）、`extraBlockedPatterns`（仅追加屏蔽规则，绝不削弱内置高敏黑名单）、`maxTextBytes`、`maxImageBytes`。

### 3. `EngineRegistry` 引擎自动发现与扩展

无需修改插件源码即可识别新 Agent 引擎：
- **内置引擎**：`dsh`、`persona`、`agy`、`codex`、`pi`、`omp`、`cursor`、`trae`、`kiro`、`opencode`、`gemini`；
- **未知引擎自动发现**：遇到未登记的非空 `item.agent`（如 `opencode`、`amp`、`herdr`）且未被显式 `erase` 时，自动归一化 ID、生成首字母大写标签与确定性柔和色盘颜色，并动态聚合到侧栏筛选、会话徽章（`--engine-color`）与统计看板；
- **编程接口**：

```js
import {
  addEngineAdapter,
  eraseEngineAdapter,
  restoreEngineAdapter,
  listEngineAdapters,
  classifySource,
} from '@iaggbond/dsh-persona-panel'

addEngineAdapter({
  id: 'opencode',
  label: 'OpenCode',
  color: '#6ee7b7',
  matchPatterns: ['opencode', 'opencode-*'],
})
eraseEngineAdapter('trae')
restoreEngineAdapter('trae')
console.log(listEngineAdapters())
```

## 自定义模型额度源（UI / 配置文件 / 编程接口）

### 1. 前端可视化管理面板

点击首页「模型额度与账户余额」右上角的 **「管理（Manage）」** 按钮，即可：
- 点击任意卡片右上角 **「移除（Erase）」** 隐藏不需要的额度源；
- 开启 **「自动隐藏未安装/未配置项」**，针对未安装 `agy` / `codex` 或未配置 API Key 的机器自动收起空白卡片；
- 一键点击 **「恢复内置源」** 胶囊重新启用 Antigravity / Codex / DeepSeek；
- 展开 **「+ 添加自定义 HTTP 额度源」** 表单，填入展示名称、展示模式（`money` / `percent` / `metric`）、接口 URL、凭据环境变量名（如 `OPENROUTER_API_KEY`）、数值 JSON 路径（如 `data.total_credits`）与主题色，保存后立即刷新。

### 2. 配置文件持久化

管理面板的变更会自动持久化到 `~/.dsh/data/dsh-persona-panel/quota-providers.json`，也可手动编辑（仅允许声明式 HTTP JSON 接口与环境变量引用，**严禁配置命令执行或明文 API Key**）：

```json
{
  "version": 1,
  "erasedIds": [],
  "hideUnavailable": false,
  "customProviders": [
    {
      "id": "openrouter",
      "label": "OpenRouter",
      "accentColor": "#f472b6",
      "displayMode": "money",
      "url": "https://openrouter.ai/api/v1/credits",
      "method": "GET",
      "apiKeyEnv": "OPENROUTER_API_KEY",
      "authHeader": "Authorization",
      "valuePath": "data.total_credits",
      "secondaryValuePath": "data.total_usage",
      "currency": "USD"
    }
  ]
}
```

### 3. JavaScript 编程扩展接口

其他插件或集成脚本可直接从 `@iaggbond/dsh-persona-panel` 导入注册表 API：

```js
import {
  addQuotaProvider,
  eraseQuotaProvider,
  restoreQuotaProvider,
  listQuotaProviders,
} from '@iaggbond/dsh-persona-panel'

addQuotaProvider({
  id: 'my-gateway',
  label: 'Internal Gateway',
  accentColor: '#34d399',
  kind: 'percent',
  order: 40,
  async read(ctx, helpers) {
    return { available: true, remainingPercent: 82, unit: 'Quota' }
  },
})

eraseQuotaProvider('codex')
restoreQuotaProvider('codex')
console.log(listQuotaProviders())
```

## 配置本地 Persona（可选）

若需启用 Persona 面板、注意力调度台及 AGY / Codex 会话集成，请按 [nwverse/persona](https://github.com/nwverse/persona) 文档在本地运行 `personad`（默认监听 `:18660`）与 `persona-node`，并通过健康检查确认：

```bash
curl -s http://127.0.0.1:18660/api/v1/health
```

远程节点可在插件设置的「连接与文件预览边界」中填写可信 Hub 的 **HTTPS** 地址，开启远程访问并保存设置，再在「远程访问令牌」中单独保存令牌。无需复制主机的 `hub.json`。独立令牌会自动绑定规范化后的上游 `origin`（非本机远程发送凭据强制要求 `https://`）：切换到另一台远程 Hub 时不会混发旧令牌，清除远程独立令牌也绝不会回退把本机 `hub.json` 令牌发往远程地址。

令牌按 `PERSONA_TOKEN` → `DSH_PERSONA_TOKEN` → `~/.dsh/data/dsh-persona-panel/persona-token`（校验 `persona-token.origin` 作用域匹配）→ 本机 `~/.persona/hub.json`（仅限本机 loopback 上游）的顺序读取，跳过空值。环境变量生效时禁止在抽屉中修改。独立文件为纯文本，写入权限为 `0600`（Windows 由目录和文件 ACL 控制）。保存和清除从下一次请求起生效。普通设置和重置操作不修改独立令牌。

常用环境变量：

| 环境变量 | 说明 | 默认值 |
|---|---|---|
| `PERSONA_TOKEN` / `DSH_PERSONA_TOKEN` | 覆盖并锁定访问令牌，前者优先 | 未设置 |
| `PERSONA_URL` | 自定义本地或上游 Persona 地址（完整保留 `http://` / `https://` 协议） | 读取 `~/.persona/hub.json`（默认 `http://127.0.0.1:18660`） |
| `DSH_PERSONA_PROXY_PORT` | 指定本地毛玻璃代理优先监听端口（端口冲突时自动递增探测） | `18661`（范围 `18661-18680`） |
| `DSH_PERSONA_ALLOWED_ROOTS` | 额外允许右侧文件预览访问的白名单根目录（按系统路径分隔符 `:` / `;` 分隔） | 仅允许当前已知会话 `cwd` |
| `DSH_PERSONA_ALLOW_REMOTE` | 设为 `1` 时允许 `PERSONA_URL` 指向非本机 loopback 上游 | 未开启（仅允许 loopback） |
| `DSH_PERSONA_QUOTA_PROVIDERS_FILE` | 覆盖 `quota-providers.json` 的存储路径（主要用于测试或定制部署） | `~/.dsh/data/dsh-persona-panel/quota-providers.json` |
| `DSH_PERSONA_SETTINGS_FILE` | 覆盖 `settings.json` 的存储路径（用于多配置或测试隔离） | `~/.dsh/data/dsh-persona-panel/settings.json` |
| `DSH_PERSONA_GLASS_PRESET` | 强制全插件毛玻璃视觉预设（`smoky` / `clear` / `solid` / `midnight` / `obsidian`） | `smoky` |
| `DSH_PERSONA_EXTRA_BLOCKED_PATTERNS` | 额外追加的文件预览屏蔽规则（逗号分隔或 JSON 数组，只增不减） | 空 |

> 提示：若不希望启动时自动跳转到 Persona 主会话，可在前端 `localStorage` 中设置 `dsh-persona-panel:auto-landing` 为 `"0"`。

## 隐私与数据流向声明（Privacy & Data Flow）

本插件坚持**本地优先、最小权限与零第三方遥测上传**原则。下表逐项列出插件可能读取的本机文件、本地命令与网络请求边界：

| 数据源 / 本机路径或命令 | 触发条件 | 用途说明 | 网络外联边界 |
|---|---|---|---|
| `~/.dsh/data/dsh-persona-panel/persona-token`（及 `persona-token.origin`） | 无环境变量覆盖时 | 单独保存访问令牌及绑定的规范化上游 `origin`，不写入 `settings.json` | 仅在目标上游匹配已绑定 `origin` 时发送（非本机远程强制要求 HTTPS） |
| `~/.persona/hub.json` | 启用本地 Persona 集成（启动代理、会话/注意力轮询或 `/promote`） | 读取本机 Persona Hub 监听端口与本机访问 Token | **严格仅限本机 loopback**（默认 `127.0.0.1:18660`）；非本机远程地址绝不回退发送本机 `hub.json` 令牌 |
| `~/.dsh/data/dsh-home/ledger.json` | 打开跨引擎统计看板或解析文件预览/收藏文档允许根目录 | 汇总 DSH 本地会话用量统计与已知工作目录 | 无网络外联（纯本机只读） |
| `~/.dsh/data/dsh-persona-panel/telemetry.jsonl`、`quotas-cache.json`、`quota-providers.json`、`doc-favorites.json`、`settings.json` | 记录单轮性能指标、额度快照缓存、自定义额度源、收藏 Markdown 清单与插件设置 | 本机持久化性能记录、额度缓存与界面/文档配置（默认收藏为空，仅允许工作区与 `allowedRoots` 内的普通 `.md` 文件） | 无网络外联（纯本机存储，不保存任何密钥明文） |
| `agy usage --json`（回退 `agy usage`） | 首屏额度卡片启用 `antigravity` 源时 | 查询本机 Antigravity CLI 剩余额度窗口 | 由本机 `agy` CLI 自行处理；未安装时直接返回 `not-installed`，不发起额外请求 |
| `codex app-server --stdio` | 首屏额度卡片启用 `codex` 源时 | 通过标准输入输出查询本机 Codex 速率限制 | 由本机 `codex` CLI 自行处理；未安装时直接返回 `not-installed`，不发起额外请求 |
| DSH `credentials.resolve('DEEPSEEK_API_KEY')` / `process.env.DEEPSEEK_API_KEY` | 首屏额度卡片启用 `dsh` 源且宿主账户接口不可用时 | 解析 DeepSeek API Key 查询账户余额 | 仅请求官方 **`https://api.deepseek.com/user/balance`** |
| 用户显式添加的自定义 `apiKeyEnv`（经 `credentials.resolve(apiKeyEnv)` 与 `process.env[apiKeyEnv]` 解析） | 用户主动在管理面板或 `quota-providers.json` 中添加自定义 HTTP 额度源时 | 为用户配置的自定义额度接口附加鉴权请求头 | 仅请求用户自行填写的 `http:` / `https:` 目标 URL |

- **零第三方遥测上传**：本插件不包含任何埋点、分析 SDK 或第三方上报端点，所有统计数据均仅存储于本机 `~/.dsh/data/dsh-persona-panel/`。
- **零密钥泄露承诺**：所有 API Key 与 Persona Token 均**仅在服务端内存中解析与使用**，绝不写入前端 HTML、DOM、接口 JSON 响应、告警日志或 `quota-providers.json` 配置文件。自定义额度源严禁配置任意 Shell 命令执行，仅支持声明式 HTTP JSON 读取与安全点号路径提取（拦截 `__proto__` / `constructor` / `prototype`）。

## 安全说明

- **本机代理与宿主嵌入会话鉴权隔离**：内置毛玻璃代理固定监听 `127.0.0.1`，HTTP 与 WebSocket 请求在转发及注入 `Authorization: Bearer <token>` 之前统一强制校验由宿主 `POST /api/dsh-persona-panel/launch` 签发的嵌入会话凭证，同时校验 `Host` 与 WebSocket `Origin`（防本机未授权页面借用凭据、DNS rebinding 与跨站劫持）；父窗口允许列表严格从可信宿主请求上下文构建（不信任请求负载声明），并对注入脚本/样式生成单次响应 CSP `nonce` 与 `frame-ancestors` 策略。
- **白名单根目录与防符号链接文件预览**：所有目标路径与目录项均经 `fs.realpath()` 解析后校验白名单前缀，并对高敏路径（如 `~/.ssh`、`~/.aws`、`~/.persona/hub.json`、`~/.dsh/.credentials.yaml`、`.env*`、`*.key` 等）执行二次兜底拦截。
- **SVG 沙箱与写接口同源保护**：`?raw=1` 返回 `.svg` 时强制附加 `Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'` 与 `X-Content-Type-Options: nosniff`；所有写入接口强制校验 `Content-Type: application/json`、同源 `Origin` 与 `Sec-Fetch-Site`。

## 开发与测试

```bash
# 安装开发依赖（typescript / esbuild / @types/node / @types/react）
npm ci

# 严格模式类型校验
npm run typecheck

# 构建服务端 ESM（index.mjs + dist/server/*.mjs）与前端产物（client.js）
npm run build

# 语法检查
node --check index.mjs && node --check client.js
for f in dist/server/*.mjs test/*.mjs; do node --check "$f"; done

# 运行全部单元测试（自动触发构建）
npm test

# 核验打包内容
npm pack --dry-run
```

## 非官方关联与商标声明（Disclaimer & Trademarks）

本项目（`@iaggbond/dsh-persona-panel`）为**独立社区开源项目**，与 **DeepSeek**、**Persona（`nwverse`）**、**Google（Antigravity）**、**OpenAI（Codex）** 或 **Anthropic（Claude）** 均无任何官方隶属、合作、赞助或背书关系。文中提及的各产品名称、服务标识与商标均归各自权利人所有，仅用于说明兼容性与集成对象。

## License

MIT — 详见 [LICENSE](./LICENSE)。
