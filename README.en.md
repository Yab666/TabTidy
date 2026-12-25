<div align="center">
  <img src="docs/assets/logo.svg" alt="TabTidy" width="88" height="88" />
  <h1>TabTidy</h1>
  <p>Local-first Chrome & Edge bookmark workspace with Rust/WASM passage search and MCP</p>
  <p>
    <a href="CHANGELOG.md"><img alt="Version" src="https://img.shields.io/badge/version-v0.1.0-0071e3?style=flat-square" /></a>
    <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-16a34a?style=flat-square" /></a>
    <img alt="Chrome and Edge MV3" src="https://img.shields.io/badge/Chrome%20%26%20Edge-MV3-334155?style=flat-square" />
    <a href="crates/tabtidy-engine"><img alt="Rust WASM" src="https://img.shields.io/badge/Engine-Rust%20%2F%20WASM-7c3aed?style=flat-square" /></a>
    <a href="mcp/README.md"><img alt="MCP" src="https://img.shields.io/badge/MCP-stdio-0284c7?style=flat-square" /></a>
  </p>
  <p><a href="README.md">简体中文</a> · <strong>English</strong></p>
</div>

<br />

![TabTidy Light Workspace](docs/screenshots/library-light.png)

## Why TabTidy

- **Title-only search fails**: pages saved as "Home" or "Docs" vanish when you only remember a sentence or error code inside them.
- **Saved links turn into a graveyard**: months later you search the same topic again, forgetting you already saved a better answer.
- **Silent link rot**: expired domains turn into parked or for-sale pages while still returning HTTP 200, slipping past standard 404 checkers.
- **Bookmarks stay invisible to AI tools**: Cursor, Claude Code, and Codex cannot read the docs and highlights sitting in your browser.

TabTidy syncs directly with your existing Chrome / Edge bookmarks and keeps indexing, offline text copies, and highlights on your device.

## Features

- **Native Two-Way Sync**: reads your Chrome / Edge bookmark tree immediately on install; edits stay synced both ways with zero manual imports.
- **Rust / WASM On-Device Search (`Alt+K`)**: searches titles, URLs, tags, highlights, and saved page text locally (`~1 ms` P99 at 10,000 bookmarks) without waiting on an LLM.
- **Highlights & Offline Reader**: right-click any selection to save a quote with `#:~:text=` jump-back links and a readable offline snapshot.
- **Auto Tips**: surfaces strong local matches subtly in the corner while searching Google, Bing, Baidu, DuckDuckGo, or GitHub, with per-site mute and a one-click side panel toggle.
- **Bookmark Cleanup**: finds duplicates, strips tracking parameters, catches 404s and false-200 parked/drifted pages, with automatic snapshots and undo.
- **Optional AI Assistant**: connects to local Ollama or OpenAI-compatible APIs for streaming library Q&A with verifiable citations and reviewable folder reorganization plans.
- **Local MCP Server**: exposes your bookmarks, highlights, and offline snapshots to Cursor, Claude Code, and Codex over stdio MCP, with auto-synced local file binding or one-off export.

<details>
<summary>More screenshots</summary>
<br />

| Navy Theme | On-Device Passage Search | False-200 Drift Cleanup |
| :---: | :---: | :---: |
| ![Navy theme](docs/screenshots/library-navy.png) | ![On-device passage search](docs/screenshots/spotlight-search.png) | ![False-200 drift cleanup](docs/screenshots/drift-health.png) |

| AI Assistant | Browser Side Panel |
| :---: | :---: |
| ![AI Assistant](docs/screenshots/assistant-chat.png) | <img src="docs/screenshots/sidepanel.png" alt="Browser Side Panel" width="240" /> |

</details>

## Benchmarks (10,000 Bookmarks)

| Method | Recall@5 | MRR@10 | P50 | P99 |
| :--- | ---: | ---: | ---: | ---: |
| Title & URL substring | 16.1% | 0.238 | 0.844 ms | 1.554 ms |
| JS linear scan | 66.1% | 0.750 | 17.589 ms | 40.258 ms |
| **Rust / WASM hybrid** | **66.1%** | **0.750** | **0.381 ms** | **1.023 ms** |

## Install

1. Download `tabtidy-v0.1.0-chromium.zip` from [Releases](https://github.com/Yab666/TabTidy/releases) and extract it (or build `dist/` from source below).
2. Open `edge://extensions` or `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`.

## MCP Setup (Cursor / Claude Code / Codex)

Bind an auto-synced local file (or export your library) under **Settings → MCP**, build WASM once (`npm run build:wasm`), and add the paths to your client config:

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

**Codex (`~/.codex/config.toml`)**

```toml
[mcp_servers.tabtidy]
command = "node"
args = ["/path/to/TabTidy/mcp/server.mjs", "/path/to/tabtidy-mcp.json"]
```

See [mcp/README.md](mcp/README.md) for all four read-only tools and details.

## Build from Source

Requires Node.js 22+ and Rust stable:

```bash
rustup target add wasm32-unknown-unknown
npm ci
npm run package
```

The unpacked extension is built into `dist/` and packaged to `release/tabtidy-v0.1.0-chromium.zip`. Run tests and benchmarks:

```bash
cargo test --manifest-path crates/tabtidy-engine/Cargo.toml
npm run test
npm run bench
```

## Docs & License

- [Architecture](docs/ARCHITECTURE.md) · [Benchmarks](docs/BENCHMARKS.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)
- Licensed under the [MIT License](LICENSE)
