import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { arch, cpus, platform, release } from 'node:os'
import { seed } from './corpus.mjs'

const path = 'public/wasm/tabtidy_engine.wasm'
const bytes = readFileSync(path)
const hash = createHash('sha256').update(bytes).digest('hex')
const labels = {
  native: '标题与 URL 子串',
  js: 'JS 线性扫描',
  bm25: 'WASM BM25',
  vector: 'WASM Int8',
  hybrid: 'WASM 混合',
}
const number = (x) => x.toFixed(3)
const percentage = (x) => (x * 100).toFixed(1) + '%'
const environment = [
  cpus()[0].model.trim(),
  platform() + ' ' + release() + ' ' + arch(),
  'Node ' + process.version,
  execFileSync('rustc', ['-V'], { encoding: 'utf8' }).trim(),
].join(' · ')
const size = bytes.length + ' B (' + (bytes.length / 1024).toFixed(2) + ' KiB)'
console.log(environment, '\nWASM', size, '\nSHA-256', hash)

const table = [
  '| 条目 | 方法 | Recall@5 | MRR@10 | P50 ms | P95 ms | P99 ms | 建索引 ms | JS 堆 MiB | WASM 内存 MiB |',
  '| ---: | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
]
const results = []
for (const n of [1000, 5000, 10000]) {
  for (const name of Object.keys(labels)) {
    const value = JSON.parse(
      execFileSync(process.execPath, ['benchmarks/measure.mjs', name, String(n)], { encoding: 'utf8' })
    )
    results.push(value)
    const row = [
      n,
      labels[name],
      percentage(value.recall),
      number(value.mrr),
      number(value.p50),
      number(value.p95),
      number(value.p99),
      value.build.toFixed(1),
      value.heap.toFixed(1),
      value.linear.toFixed(1),
    ]
    table.push('| ' + row.join(' | ') + ' |')
    console.log(table.at(-1))
  }
}

const last = results.at(-1)
const { tp, fp, tn, fn } = last.drift
const precision = percentage(tp / (tp + fp))
const recall = percentage(tp / (tp + fn))
const drift = `误报 ${fp}，漏报 ${fn}，正确标记 ${tp}，正确排除 ${tn}。精确率 ${precision}，召回率 ${recall}。`
const parts = Object.entries(last.breakdown).map(
  ([category, metrics]) =>
    '| ' + category + ' | ' + percentage(metrics.recall) + ' | ' + number(metrics.mrr) + ' |'
)
console.log('Drift:', drift)
console.log('10k warm hybrid P99:', number(last.p99), 'ms, target < 10 ms:', last.p99 < 10 ? 'met' : 'missed')
const report = `# TabTidy 本地检索评测

${new Date().toISOString().slice(0, 10)} UTC · ${environment}

同一份 release WASM 为 ${size}，SHA-256 为 \`${hash}\`。10,000 条时混合检索 P99 为 **${number(last.p99)} ms**，本次运行${last.p99 < 10 ? '达到' : '未达到'} 10 ms 目标。这是 Node 进程中已建索引的调用耗时，包含 JS 与 WASM 之间的数据转换，不含浏览器启动、Worker 通信、首次建库或界面渲染。

## 复现

在仓库根目录使用 Node.js 22.18 或以上版本和 Rust stable。命令会更新本页，耗时与内存随机器和负载变化。

\`\`\`sh
rustup target add wasm32-unknown-unknown
npm ci
npm run build:wasm
npm run bench
\`\`\`

## 检索结果

${table.join('\n')}

每组方法和规模在单独的 Node 子进程中运行。按固定顺序各查一次收集质量指标并预热，再按固定种子乱序执行 6 轮共 ${last.samples} 次查询，逐次核对结果一致。P50、P95、P99 取向上取整的最近秩。每次取前 10 个 ID，预处理、建库和排序均由各自方法完成。JS 堆为建库前后及各次查询后的 heapUsed 采样峰值，含数据集，可能遗漏瞬时峰值。WASM 列是线性内存容量，未计入 JS 堆。两列均不代表进程总内存。

- 标题与 URL 基线用小写子串匹配，按原顺序取前 10 条，模拟基础查找，不代表浏览器内部算法。
- JS 基线直接调用仓库原有的同步 createIndex，使用所有字段、中文相邻双字和模糊标题。
- BM25 和 Int8 分别只用字段加权词法分数或量化余弦分数。混合模式用 [RRF](https://cormack.uwaterloo.ca/cormack/cormacksigir09-rrf.pdf) 合并排名，常数为 60，双方分别取前 100 名。默认特征哈希不具备模型的语义理解能力，只有查询词覆盖最多的候选获得额外向量投票，标题完全匹配时优先。未调用外部 Embedding。各 WASM 组构建相同索引，消融只改变查询阶段。
- [Recall@5 与 MRR@10](https://ir-measur.es/en/latest/measures.html) 按查询取宏平均。前者为前五条中命中的相关文档数除以全部相关文档数，后者为首个相关结果的排名倒数，前十未命中计零。

## 10,000 条混合检索分项

| 查询类别 | Recall@5 | MRR@10 |
| :--- | ---: | ---: |
${parts.join('\n')}

[样本生成器](../benchmarks/corpus.mjs) 的种子为 ${seed}。16 个主题各有 3 篇相关资料，按标题、同义用途、正文或摘录、混合表述各出 1 条查询。相关性按主题预先指定，未根据命中结果调整。其余条目加入重复标题、追踪参数、常见词、模板文字及长正文。部分用途词已写入元数据，跨语言或缺少同义词的查询可能完全不命中。这是受控合成集，不能外推到个人收藏库。

## 内容指纹与假 200

SimHash 在建库时计算，聚类单独计时。10,000 条按汉明距离不超过 3 的连通分量得到 ${last.groups} 个多成员组，耗时 ${last.clusterMs.toFixed(2)} ms。重复模板也可能聚到一起。聚类不触发删除。

用 ${tp + fp + tn + fn} 对页面文本单独测试漂移判定，覆盖出售、停放、博彩、软 404、无明显关键词的替换页、登录门槛、正常修订及讨论失效页面的文章。${drift} 这些模板跨主题复用，未计入真实网络、跳转和 HTML 提取误差。疑似项须核对原文后手动选择。

这组查询和漂移模板也用于开发阶段的错误分析与规则修订。数据属于回归评测，不能当作独立留出集的泛化表现。
`
writeFileSync('docs/BENCHMARKS.md', report)
