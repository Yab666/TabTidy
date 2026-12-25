# TabTidy v0.1.0 架构

## 运行边界

TabTidy 面向在桌面浏览器保存网页、找回资料和整理文件夹的人。运行环境为 Chromium 120 及以上。工作台、浏览器侧栏和后台服务共用当前浏览器个人资料的原生书签树。浏览器负责账号同步，扩展没有中间服务器。独立网页只管理当前来源下的预览树，无法读取原生书签和标签。

```text
index.html · sidepanel.html → React 视图 → 书签服务 → 浏览器 API / 本地预览树
                                            ↓
                               IndexedDB 元数据、设置、快照
MV3 服务工作线程 → 右键摘录、事件通知、快捷键、网页提取、定时检查版本
```

- `src/data/bookmarks.ts` 的 BookmarkStore 提供 read、create、move、update、remove。observeBookmarks 单独监听创建、修改、移动、删除、排序和导入，页面最初调用 getTree，批量导入结束后统一刷新。根目录和系统文件夹不可删除或改名，受管目录的内容只读。基于浏览器返回的 id 与实际父子关系生成完整路径和子树数量，保留同名文件夹、重复 URL 和顺序。
- 界面维护路由、搜索、选择和任务进度。业务模块负责范围、冲突检查、快照与恢复。适配器处理浏览器事件、本地持久化与 HTTP。页面只接受本扩展的消息，网页内容不进入可执行模板。
- 浏览器启动与安装时维护每日闹钟。版本请求仅访问所选 GitHub 仓库的最新发布记录。没有发布、离线和新版本分开处理。更新由用户自行下载。
- 工作台按路由延迟加载设置、体检、标签和 AI 管家。视图使用 `src/ui/state.tsx` 订阅状态。核心树、网址和搜索逻辑独立于 React。平台适配层调用 tabs、tabGroups、sidePanel 和 scripting，批量写入由数据服务执行。
- 批量探测与网页提取只访问可识别的公网 HTTP(S) 地址，限制耗时和响应体，不带登录凭据。主机名检查无法保证 DNS 最终指向公网。失败、超时及受限状态不能作为删除依据。

## v0.1.0 检索与内容核对设计

- Chrome / Edge 120+ 的工作台和侧栏各自拥有一个 Dedicated Worker，按当前书签树顺序建立索引。每次请求携带序号，旧请求不能覆盖新查询。索引与每次读取返回的书签列表绑定，即使条目数相同也会在编辑后重建。Worker 重启会清空索引状态，过期的后台读取不能覆盖新索引。快搜、侧栏和提问候选使用相同的字段映射，文件夹过滤先于排名。保留同步搜索函数供兼容调用和故障回退。
- 后台只负责验证来源、调用浏览器 API 和转发。按需使用 [offscreen 的 WORKERS 模式](https://developer.chrome.com/docs/extensions/reference/api/offscreen)承载后台 Worker，减少 MV3 服务线程休眠引起的重复建索引。书签变化通知使缓存失效，下一次查找重建。离屏页被回收后按需创建。页面脚本仅能请求当前页面的召回、关闭、静音和打开已返回的条目，不能读取整库或设置。
- Rust crate 以单实例内存持有词典、变长编码倒排表、384 维 Int8 向量及内容指纹。浏览器和 Node 通过同一 JS 适配器传入 UTF-8 字段与可选的 384 维浮点向量，取回行号、分数、字段与 UTF-16 偏移。索引是可重建的派生数据，书签 ID 及网址由调用方核对。扩展只加载包内 WASM。
- 沿用数据库版本 2。正文增加可选的 16 位十六进制 SimHash，旧记录在复检时从已存文字计算。复检结果只留在当前视图，不能覆盖原快照。公开 HTTP(S) 探针逐跳检查地址，限制字节、次数和总时间。疑似变质项单独勾选，仍经删除确认、快照和撤销流程。召回开关、静音主机和冷却时间属于当前个人资料。
- 用户手动导出独立的 TabTidy MCP v1 JSON，包含各级文件夹、书签及已保存正文、摘录。导出不包含模型配置。Node 进程只通过 stdio 提供只读工具，由启动它的本地用户指定文件，不监听端口。浏览器与它没有实时连接，导出文件由用户保管和删除。
- 升级不改表或重写旧记录。回退时用同一 ID 加载原扩展，旧版可忽略附加字段。回退前按需保存本地快照，含正文的 MCP 文件不能作为通用备份导入。验收覆盖 Rust、真实 WASM、stdio 子进程、双浏览器隔离配置、受控 HTTP 页面及 1,000 至 10,000 条资料的分层评测。

2026-12-25 核对了 [MCP 2025-11-25 生命周期](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)、[stdio 传输](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)及官方 TypeScript SDK v1.25.2 的[传输实现](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.25.2/src/shared/stdio.ts)和[依赖清单](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.25.2/package.json)（MIT）。SDK 支持多种传输与模式校验，本项目只需要四个本地工具，选择 Node 标准库实现换行分帧与参数校验，不引入 HTTP 服务或复制 SDK 源码。与原同步线性扫描相比，Worker 有建索引和传输成本，收益和局限由同一批查询评估。

## 保存、检索和提问

1. 保存当前标签、通过右键菜单摘录或使用侧栏时，`chrome.scripting.executeScript` 在主框架的隔离环境中读取已渲染文字。优先选择 article / main，忽略隐藏元素、表单、编辑区、导航和脚本。执行结束后核对当前网址。成功时保留标题、简介和最多约 16,000 字，失败仍保存原生链接。访问尚无本地正文的旧书签时会再尝试。
2. 手动抓取公开摘要由服务工作线程核对书签 ID 和网址，最多读取 1 MiB 的 HTML，保留约 1,500 字。不会覆盖已保存的浏览器正文。文本定位保留原有页内锚点，跨段选择使用首尾两段。网页修改、登录失效和浏览器策略都可能影响原文定位。
3. `src/engine/worker.ts` 建立索引，`src/engine/engine.mjs` 与 MCP 共用相同字段顺序。Rust 对中日韩文字生成单字与相邻双字，英文支持词元和前缀。倒排表以变长整数保存行号差、字段、词频和首个偏移。按非空字段的平均长度计算[加权 BM25](https://nlp.stanford.edu/IR-book/html/htmledition/okapi-bm25-a-non-binary-model-1.html)，与 Int8 余弦排名融合。默认特征哈希只给词面覆盖充分的候选追加向量分，整条标题相同优先。工作台每批显示 72 条，快搜最多 16 条。初次建库随总字数增长，索引失效后可从原生目录与本机记录重建。加载失败会在工作台提示并回退到同步搜索。
4. 模型只在主动提问、整理和补全，或用户开启保存时自动补全后调用。OpenAI 兼容服务使用 /models 和 /chat/completions，Ollama 使用 /api/tags 和 /api/chat。只允许 HTTPS 或本机 HTTP。自动补全在后台按每批 12 条处理，写入简介、标签和用途关键词，进度放在本次浏览器会话中。
5. 问答先在选定范围内检索，最多提交 18 条候选，单条正文约 1,100 字，摘录最多 6 条。去除网址参数和片段，不发送独立备注、页面 Cookie 或完整快照。没有词面命中时只提供有限的标题、域名和标识。回答仅绑定已提供的 ID，原文引用须能在提供的文字中找到。模型仍可能误读资料，用户可以打开出处核对。
6. 整理按每批 30 条请求。解析器仅接受范围内的 ID、标题和文件夹路径。服务根据现有树生成移动和改名步骤，用户分项确认后才调用浏览器 API。模型不能执行代码、修改网址或删除书签。

## 后台召回和体检

1. `src/content/recall.ts` 只在 HTTP(S) 主框架空闲时取搜索词或文章标题与首个一级标题，查询最多 448 个 UTF-8 字节。服务线程先检查来源、开关、冷却和主机静音。Worker 候选必须通过明确短语或多词覆盖与余弦阈值检验。过滤当前网址、重复网址及重复指纹，最多返回三条。封闭 Shadow DOM 不载入第三方资源。打开操作按标签页、文档 ID 和已下发的条目校验，并重查原生网址。关闭暂停 30 分钟，静音按主机保留到用户解除。会话授权限时一小时，关闭标签后清理。
2. [webRequest](https://developer.chrome.com/docs/extensions/reference/api/webRequest) 只在手动体检期间读取本扩展对应 GET 的 Location。Fetch 使用手动跳转，最多跟随四跳，每跳执行地址过滤，拒绝从 HTTPS 降级。无法获得目标时只报告跳转。HTML 限制为 1 MiB，提取最多 16,000 字。仅直接返回 404 或 410 的条目进入全选范围。疑似变质使用标题词元重合、指纹差异和页首特征，登录、验证、维护等页面会受到保护。网站改版可能误报，缺少原文时只匹配明显特征。
3. 同一份 WASM 暴露 `simhash`、`hamming` 和 `drift_score`。近似聚类通过四个 16 位分段筛选候选，以汉明距离不超过 3 的连通分量分组。相似文章并不自动作为重复网址删除。向量接口 `add(bookmark, embedding)` 和 `search(query, { embedding })` 接受同一模型生成的 384 维有限非零向量，按各向量绝对值最大值缩放成 Int8。向量检索隔离外部向量与特征哈希空间。未配置自动联网生成 Embedding。

## 数据和恢复

独立数据库 `tabtidy-bookmarks` 使用 IndexedDB。版本 1 建立下列对象仓库，版本 2 在升级事务中给 snapshots 增加摘要索引，保留原主键。列表使用键游标，打开预览或恢复时才读取整份快照。

| 仓库 | 主键与用途 |
| --- | --- |
| metadata | 原生书签 ID 与规范网址的组合键。相同网址的两份收藏各自保留标签、关键词、备注、简介、访问次数、置顶、摘录和正文。删除节点时清理该 ID 的本机记录。 |
| settings | 外观、模型配置、仓库检查结果、撤销记录及恢复时的 ID 映射。模型密钥保存在浏览器个人资料中，有本机访问权限的人可能读取。 |
| snapshots | UUID 对应操作前的树和元数据，可手动删除。摘要索引按创建时间、ID、书签数和原因排列。 |
| preview | 仅网页预览使用的树，原生扩展从浏览器读树。 |

标注以 IndexedDB 读写事务合并。工作台和侧栏通过 Web Locks 协调写入，使用 BroadcastChannel 通知其他扩展页面。外部书签事件仍以浏览器中的现况为准。打开整组会递归读取文件夹内容并新建标签组，超过 20 页时先确认。

整理、清理和破坏性批处理必须先成功保存本地树快照。浏览器没有跨调用事务，执行中途失败时保留快照并重读现状。恢复保留后来新增的收藏，避免覆盖快照以外的内容。写入前校验原位置、网址和标题。整理过程记录已执行步骤，撤销时拒绝覆盖不相符的后续修改，自动创建的文件夹只在为空时删除。恢复缺失收藏会追踪原 ID 和新 ID 的关系，跨快照复用恢复结果。浏览器外部编辑与多步写入无法完全互斥。

JSON 文件格式为 TabTidy 版本 1，保留备注和摘录，排除模型密钥与网页正文。云端凭据仅保留在当前表单中。Gist 与 WebDAV 只在用户确认后上传 JSON。导入先检查格式、网址和目录深度，再向目标目录追加，不清空现有书签。脚本书签和不支持的链接仅留在原生树和本地快照中。

旧版 `tabtidy-workspace` 与新库隔离，升级过程不清空或改写旧库，也不自动将旧空间写进浏览器。升级前应从旧版导出 JSON 和浏览器书签 HTML。旧 JSON 的 schemaVersion 1–3 可导入原有文件夹、链接和备注，忽略历史、同步凭据和设备设置。回退时在同一扩展 ID 下重新加载原构建，恢复旧库的读取路径；已写入浏览器的书签需先用快照恢复或从导出文件找回。

## 选型

2026-12-25 核对了五个项目的指定提交。沿用现有 Vite、React、TypeScript 和 Manifest V3。Bookmark Otter（[ab2bb7c](https://github.com/agmmnn/bookmark-otter/tree/ab2bb7c2f070b75f1f930bb828b17960d27fdcc4)，MIT）的原生书签操作和预览流程适合单机部署，直接调用浏览器 API 可省去额外封装与多套模型 SDK。Karakeep（[031c2ba](https://github.com/karakeep-app/karakeep/tree/031c2ba6454b090b36a718bf0bcc0649ae238b39)，AGPL-3.0）的数据库、独立抓取和搜索服务更适合自托管场景。此处采用本机数据库与按需提取，避免服务器运维。

Raindrop 客户端（[c14ce97](https://github.com/raindropio/app/tree/c14ce97bdefe71422c2798a8b980d1284287485e)，MIT）将标签作为条目属性。GlassyTableau（[fe91202](https://github.com/Shushant17711/GlassyTableau/tree/fe912027057c133042aa3748664bb6ca9a681ba3)，MIT）和 Frostmark（[b30e39f](https://github.com/prem-k-r/Frostmark/tree/b30e39ff5d2b827ec6210818ab7df4ca5df77317)，GPL-3.0）展示了新标签页与侧栏两种布局。TabTidy 使用扩展页，保留用户原有的新标签页。以上项目用于比较，未复制实现。服务工作线程没有 DOM，使用 parse5 7.3.0（MIT）解析不可信 HTML，避免载入页面的子资源。

## 发布和验收

`npm run package` 生成相对路径的 MV3 扩展和 ZIP，按清单核对入口、图标、语言文件、权限和依赖，再解压逐文件比对。发布流程要求标签、package.json、manifest.json 和更新记录版本一致，由 GitHub Actions 将对应 ZIP 和版本说明上传到 Release。客户端只查询公开的 releases/latest，使用 SemVer 比较，展示同一仓库下的 ZIP 或发布页链接，不下载或执行远程代码。

执行 `cargo test --manifest-path crates/tabtidy-engine/Cargo.toml`、`npm run build:wasm`、`npm run typecheck`、`npm test`、`npm run bench`、`npm run package`。用全新隔离配置加载 dist，核对原生双向读写、Worker、召回与静音、停放页核对、MCP 导出、摘录与原文定位、整组打开、模型预览和撤销、GitHub 更新、四种主题与两种桌面分辨率。模拟端点只用于测试，不能进入发布包。
