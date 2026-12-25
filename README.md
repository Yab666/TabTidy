<div align="center">
  <img src="docs/assets/logo.svg" alt="TabTidy" width="88" height="88" />
  <h1>TabTidy</h1>
  <p>Chrome & Edge 本地智能收藏夹 — 同步原生书签、毫秒搜正文、支持 MCP</p>
  <p>
    <a href="CHANGELOG.md"><img alt="Version" src="https://img.shields.io/badge/version-v0.1.0-0071e3?style=flat-square" /></a>
    <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-16a34a?style=flat-square" /></a>
    <img alt="Chrome and Edge MV3" src="https://img.shields.io/badge/Chrome%20%26%20Edge-MV3-334155?style=flat-square" />
    <a href="crates/tabtidy-engine"><img alt="Rust WASM" src="https://img.shields.io/badge/Engine-Rust%20%2F%20WASM-7c3aed?style=flat-square" /></a>
    <a href="mcp/README.md"><img alt="MCP" src="https://img.shields.io/badge/MCP-stdio-0284c7?style=flat-square" /></a>
  </p>
  <p><strong>简体中文</strong> · <a href="README.en.md">English</a></p>
</div>

<br />

![TabTidy 浅色工作台](docs/screenshots/library-light.png)

## 为什么做 TabTidy

- **只搜标题，搜不到正文**：很多网页收藏下来标题就叫「首页」「文档」，只记得里面某句话或报错码，根本找不到。
- **收藏完就吃灰**：过几个月再搜同一个问题，完全忘了自己早就存过更好的资料。
- **链接悄悄变质**：不少旧书签域名过期后变成了售卖页，但依然返回 HTTP 200，普通 404 检测查不出来。
- **AI 工具读不到书签**：在 Cursor、Claude Code、Codex 里写代码时，没法直接查你收藏夹里攒的文档。

TabTidy 直接接管你现有的 Chrome / Edge 原生收藏夹，把检索、离线正文和重点摘录都留在本地，装上就能用。

## 主要功能

- **原生收藏夹双向同步**：装上即读取 Edge / Chrome 原有书签树，两边改动实时同步，无需手动导入导出。
- **Rust / WASM 本地快搜（`Alt+K`）**：本机检索标题、网址、标签、摘录和网页正文，1 万条书签 P99 约 `1 ms`，找收藏不用等大模型。
- **划词摘录与离线阅读**：选中网页重点右键收藏，点击摘录直接跳回原文高亮位置；原页失效也能看本地离线副本。
- **上网自动提示**：在 Google、Bing、百度、DuckDuckGo、GitHub 搜索或看文章时，找到高度相关收藏会在右下角轻提示，支持单站静音与侧边栏一键开关。
- **书签清理**：查找重复链接、清理追踪参数、检测 404 与内容变质的「假 200」页面，批量清理前自动备份并支持撤销。
- **AI 助手与整理（可选）**：支持本机 Ollama 或 OpenAI 兼容接口，按收藏内容流式问答（附可核对出处）或生成可逐条勾选的整理预览。
- **接入 AI 编程工具（MCP）**：内置本地只读 MCP 服务，支持绑定自动同步文件或手动导出，让 Cursor、Claude Code、Codex 直接检索你的书签、摘录与正文。

<details>
<summary>查看更多界面截图</summary>
<br />

| 深蓝主题 | 本地正文快搜 | 假 200 变质清理 |
| :---: | :---: | :---: |
| ![深蓝主题](docs/screenshots/library-navy.png) | ![本地正文快搜](docs/screenshots/spotlight-search.png) | ![假 200 变质清理](docs/screenshots/drift-health.png) |

| AI 助手问答 | 浏览器侧边栏 |
| :---: | :---: |
| ![AI 助手问答](docs/screenshots/assistant-chat.png) | <img src="docs/screenshots/sidepanel.png" alt="浏览器侧边栏" width="240" /> |

</details>

## 性能对比（10,000 条书签）

| 方式 | Recall@5 | MRR@10 | P50 | P99 |
| :--- | ---: | ---: | ---: | ---: |
| 标题与 URL 子串 | 16.1% | 0.238 | 0.844 ms | 1.554 ms |
| JS 线性扫描 | 66.1% | 0.750 | 17.589 ms | 40.258 ms |
| **Rust / WASM 混合检索** | **66.1%** | **0.750** | **0.381 ms** | **1.023 ms** |

## 快速安装

1. 前往 [Releases](https://github.com/Yab666/TabTidy/releases) 下载 `tabtidy-v0.1.0-chromium.zip` 并解压（或按下方步骤从源码构建 `dist/`）。
2. 打开 `edge://extensions` 或 `chrome://extensions`，启用「开发人员模式」。
3. 点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的目录即可。

## 接入 MCP（Cursor / Claude Code / Codex）

在扩展的 **设置 → MCP 接入** 绑定自动同步文件（或导出本地知识库）后，填入客户端配置（需先运行 `npm run build:wasm`，并将路径替换为本机路径）：

**Cursor / Claude Code**

```json
{
  "mcpServers": {
    "tabtidy": {
      "command": "node",
      "args": ["/path/to/TabTidy/mcp/server.mjs", "/path/to/tabtidy-mcp.json"]
    }
  }
}
```

**Codex（`~/.codex/config.toml`）**

```toml
[mcp_servers.tabtidy]
command = "node"
args = ["/path/to/TabTidy/mcp/server.mjs", "/path/to/tabtidy-mcp.json"]
```

工具列表与详细配置见 [mcp/README.md](mcp/README.md)。

## 从源码构建

需要 Node.js 22+ 与 Rust stable：

```bash
rustup target add wasm32-unknown-unknown
npm ci
npm run package
```

构建产物位于 `dist/`，扩展包输出到 `release/tabtidy-v0.1.0-chromium.zip`。运行测试与压测：

```bash
cargo test --manifest-path crates/tabtidy-engine/Cargo.toml
npm run test
npm run bench
```

## 文档与许可

- [架构设计](docs/ARCHITECTURE.md) · [性能评测](docs/BENCHMARKS.md) · [更新日志](CHANGELOG.md) · [参与贡献](CONTRIBUTING.md)
- 基于 [MIT License](LICENSE) 开源
