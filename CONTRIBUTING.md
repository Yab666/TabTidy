# 参与 TabTidy 开发

使用 Node.js 22.18、npm、Rust stable 和桌面版 Chrome 或 Edge。先阅读[架构说明](docs/ARCHITECTURE.md)，再选择对应的模块。浏览器拥有书签树，扩展在本机保存附加信息。新功能应当在没有模型密钥时仍能正常说明用途和限制。

## 开发和自测

```sh
npm ci
rustup target add wasm32-unknown-unknown
npm run build:wasm
npm run dev
```

开发服务器使用独立的空收藏夹。测试书签同步、侧栏、右键菜单或浏览器标签组时，运行 `npm run package`，在单独的浏览器个人资料中加载 `dist/`。这些操作会真的改动书签。

提交改动前运行完整检查。

```sh
cargo test --manifest-path crates/tabtidy-engine/Cargo.toml
npm run build:wasm
npm run typecheck
npm run test
npm run package
```

业务行为变化先写一个能复现问题的测试。同步和恢复改动请覆盖同名文件夹、重复网址、外部编辑和部分失败。文案写在 `src/ui/i18n.ts`，同步维护简体中文和英语。涉及浏览器菜单或命令的文字还需要更新 `public/_locales/`。

## 浏览器验收

`tests/e2e/` 使用 Python Playwright，通过本机安装的 Chrome 和 Edge 分别运行。建议在独立 Python 环境中安装 `playwright==1.57.0`。测试从 `dist/` 加载扩展，在临时配置里创建原生收藏夹，关闭后清理。测试截图位于被 Git 忽略的 `.impeccable/review/`。本机 HTTP 服务只监听回环地址。模型和 GitHub 更新使用测试响应，严禁填入个人密钥。

```sh
python tests/e2e/smoke.py
python tests/e2e/reading.py
python tests/e2e/panel.py
python tests/e2e/saved.py
python tests/e2e/health.py
python tests/e2e/wave2.py
python tests/e2e/preview.py
python tests/e2e/matrix.py
python tests/e2e/latency.py
```

每个脚本可追加 `chrome` 或 `msedge` 只运行一种浏览器。右键菜单验收需要 Windows 交互桌面和 Windows PowerShell，侧栏验收也要显示隔离窗口。请顺序运行。延迟测试用合成数据，统计输入事件至结果列表发生 DOM 更新的时间，排除启动和首次建索引。机器负载会影响测量，报告时写明浏览器、数据量和采样条件。

界面改动须检查 1440×900 与 1280×720、四套主题、长文件夹名和键盘焦点。请使用测试资料，勿提交个人书签、截图中的账户信息、浏览记录、凭据、浏览器配置目录或打包文件。

## 发布流程

版本号保持一致，更新 `package.json`、`package-lock.json`、`manifest.json` 和 `CHANGELOG.md`。更新记录使用 `## vX.Y.Z` 作为版本标题。维护者复核后推送对应标签，发布工作流再次检查版本、运行测试、校验 ZIP 并使用该节内容创建 GitHub Release。工作流由仓库授权令牌发布，无需在项目中保存额外凭据。
