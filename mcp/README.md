# TabTidy MCP

本地 Node.js 进程通过标准输入输出提供四个只读工具。它读取扩展写入的本地 JSON 文件，不连接浏览器，也不监听端口。

## 连接客户端

1. 在源码根目录用 Rust stable 和 Node.js 22.18 或更高版本运行以下命令。MCP 运行时只用 Node 标准库及项目自己的检索适配器，不需要安装 npm 依赖。

   ```sh
   rustup target add wasm32-unknown-unknown
   npm run build:wasm
   ```

2. 在扩展「设置 → MCP 接入」点击「绑定自动同步文件」，将 `tabtidy-mcp.json` 保存到只有自己可读的位置。也可选择「导出本地知识库」手动保存。普通备份 JSON 不含网页正文，不能替代这个文件。
3. 填写 `mcp/server.mjs` 和所选文件的绝对路径，选客户端并复制配置。把配置合并到现有文件，避免覆盖其他服务。客户端需要能找到 `node`。

[Cursor](https://cursor.com/docs/context/mcp) 使用 `.cursor/mcp.json`，[Claude Code](https://code.claude.com/docs/en/mcp) 使用项目的 `.mcp.json`。两者都可使用以下配置。示例将源码放在 D 盘，路径请换为实际位置。

```json
{
  "mcpServers": {
    "tabtidy": {
      "command": "node",
      "args": ["D:/TabTidy/mcp/server.mjs", "D:/Private/tabtidy-mcp.json"]
    }
  }
}
```

[Codex](https://developers.openai.com/codex/mcp) 的用户配置文件为 `~/.codex/config.toml`。

```toml
[mcp_servers.tabtidy]
command = "node"
args = ["D:/TabTidy/mcp/server.mjs", "D:/Private/tabtidy-mcp.json"]
```

不填写索引路径时，先读取环境变量 `TABTIDY_INDEX`，再尝试当前用户主目录下的 `Downloads/tabtidy-mcp.json`。若浏览器自动将文件重命名为带编号的副本，请显式替换原文件。服务在下次调用工具时检查文件变更。重启客户端可强制重新加载。

## 更新文件

绑定时会立即写入一次。工作台打开期间，收藏、备注、摘录或正文发生变化，扩展会在改动停止约一秒后覆写同一个文件。只打开侧边栏时不会自动写入。

重启浏览器后，如提示需要授权，在「设置 → MCP 接入」点击「恢复自动同步」。可用「立即同步」手动刷新。「解除绑定」会停止写入并移除扩展保存的文件句柄，磁盘文件仍会保留。浏览器不支持文件绑定时，重新导出并替换原文件即可。

## 可以问什么

| 工具 | 参数 | 示例 |
| --- | --- | --- |
| `search_bookmarks` | 必填 `query`，可选 `folder`、`tag`、`limit` | 在「开发」目录里找讲 Worker 通信的文章，列出匹配片段。 |
| `read_bookmark_snapshot` | `id` 或完整 `url`，二选一 | 展示上一条收藏保存的完整正文和摘录。 |
| `list_highlights` | 可选 `query`、`limit` | 找出最近摘录中提到「并发」的原文链接。 |
| `list_folders` | 无 | 列出收藏夹树和每层的书签数。 |

目录筛选可用 ID、名称或以斜杠分隔的完整路径，包含子目录。限制条数默认为 10，可取 1 至 100。重复网址请用书签 ID 区分。没有保存正文时 `available` 为 false，服务不会请求网站补抓。

## 数据边界与排查

- 文件含网址、标签、备注、用途词、摘录和已保存的正文，可能包括登录后可见文字。导出不包含扩展设置、模型密钥或清理快照。请勿提交该文件。客户端使用云模型时可能把工具结果发给模型供应商。
- 进程只读取命令行指定的文件和项目内的 WASM。网页文字是不可信的引用内容，不能作为操作指令。撤销访问时先停用客户端配置，再删除导出文件。
- 在源码根目录运行 `node mcp/server.mjs /absolute/path/tabtidy-mcp.json` 后，进程等待客户端发来换行分隔的 JSON-RPC 消息。启动时没有横幅。首次工具调用才读取文件和建索引。
- 从干净源码运行 `npm ci`、`npm run build:wasm` 和 `npm test -- tests/mcp.test.ts` 可验证握手、四个工具、参数错误与导出文件替换。
