// Fixed fictional bookmarks. Each topic has three relevant readings and
// four queries written independently of the ranking code.
const topics = [
  ['Rust 所有权', 'borrow checker', '借用检查', '借用结束后才能移动变量', 'Rust move 生命周期', 'language'],
  ['夜空摄影', 'astrophotography', '拍银河', '长曝光前先确认月相', '星轨 快门 采光', 'camera'],
  ['CSS Grid', 'two dimensional layout', '网页排版', '自动填充剩余轨道', '网格列宽怎么调', 'design'],
  ['人像分割', 'background removal', '在线抠图', '导出带透明通道的图片', '去掉照片背景', 'design'],
  [
    'SQLite WAL',
    'write ahead logging',
    '数据库并发写',
    '检查点将日志写回主文件',
    'sqlite lock 读取',
    'storage',
  ],
  [
    '贝叶斯推断',
    'posterior distribution',
    '更新先验',
    '样本越少越要注意区间宽度',
    'prior likelihood',
    'stats',
  ],
  ['Git rebase', 'rewrite history', '合并提交', '解决冲突再继续变基', '整理 git commit', 'git'],
  ['英文连读', 'connected speech', '练习听力', '注意词尾辅音与后续元音', '英语发音的弱读', 'learning'],
  ['河流生态', 'riparian habitats', '湿地保护', '浅滩附近设置采样点', '河岸 vegetation', 'nature'],
  [
    'WebAssembly',
    'portable bytecode',
    '浏览器跑原生代码',
    '线性内存按页增长',
    'wasm worker 并行',
    'language',
  ],
  ['城市骑行', 'cycle commute', '单车通勤', '夜间开启尾灯和反光标识', 'bike 城市路线规划', 'travel'],
  ['SVG 图标', 'vector symbols', '矢量素材', '描边宽度要和画布匹配', '免费 icons 下载', 'design'],
  ['Markdown 表格', 'pipe delimiter', '文档对齐', '在分隔行添加冒号', 'md 列居中', 'writing'],
  [
    'Python asyncio',
    'event loop',
    '异步任务调度',
    '等待多个协程按顺序完成',
    'python gather 取消',
    'language',
  ],
  ['面包发酵', 'sourdough starter', '天然酵种', '面团体积应增至两倍', 'bread 常温醒面', 'kitchen'],
  ['本地检索', 'inverted index', '离线找资料', '按文档编号记录词频', 'BM25 全文索引', 'storage'],
]

const titles = [
  '首页',
  'Untitled',
  'Documentation',
  'Quickstart',
  '我的笔记',
  '常见问题',
  '2025 Review',
  '资源汇总',
]
const boilerplate = [
  '更多阅读 · 目录 · 下一页 · 上次更新于 2025 年。转载时请注明出处。',
  'This article is part of the guide. Previous / Next. Subscribe for updates.',
  '附录列出了使用场景、原始记录与完整示例。版本不同，设置的位置可能会变。',
  '第三节 · 工具与操作。保存并重新打开文件，比较两次结果。',
  'The example assumes a local development setup. See changelog and troubleshooting.',
  'Read the documentation. 点击查看项目、作者和使用说明。导航 · 首页 · 返回顶部。',
]
const noise = [
  'Rust',
  'Python',
  '文档',
  '离线',
  '设计',
  '代码',
  '照片',
  'web',
  '本地',
  '提交',
  '浏览器',
  'commit',
  '样本',
  '城市',
  '数据库',
  '图标',
  '表格',
  '下载',
  'SVG',
  '发音',
  'Guide',
  '图片',
  'git',
  '发酵',
  'layout',
  'SQLite',
  'CSS',
  '摄影',
  '背景',
]
export const seed = 20261225
export function random(seedValue) {
  let state = seedValue
  return (max) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return Math.floor((state / 2 ** 32) * max)
  }
}
export function shuffle(rows, next) {
  for (let i = rows.length - 1; i > 0; i--) {
    const j = next(i + 1)
    ;[rows[i], rows[j]] = [rows[j], rows[i]]
  }
  return rows
}

export function corpus(n) {
  const next = random(seed)
  const pick = (values) => values[next(values.length)]
  const items = []
  const queries = []
  const add = (title, path, tags, keywords, text, quote = '', summary = '') => {
    const id = String(items.length)
    const url = 'https://' + path + '.example.test/' + next(1000000) + '?utm_source=reader'
    items.push({
      id,
      title,
      path: ['Bookmarks', path],
      url,
      info: {
        tags,
        keywords,
        summary,
        note: '',
        excerpts: quote ? [{ text: quote, created: 1 }] : [],
        page: { title, text, description: '', source: 'dom', capturedAt: 1 },
      },
    })
    return id
  }
  for (const [title, term, alias, quote, question, category] of topics) {
    const relevant = [
      add(title, category, [term], [alias], pick(boilerplate) + '\n' + quote, '', term),
      add(title + ' · 实践笔记', category, [category], [], term + '\n' + pick(boilerplate), quote, alias),
      add(pick(titles), category, [title], [], pick(boilerplate).repeat(180) + '\n' + quote + ' ' + term),
    ]
    for (const [type, query] of Object.entries({ title, intent: alias, passage: quote, mixed: question }))
      queries.push({ query, type, relevant })
  }
  while (items.length < n) {
    const category = pick(topics).at(-1)
    const title = pick(titles) + ' · ' + pick(noise) + ' ' + pick(noise)
    const words = Array.from({ length: 5 }, () => pick(noise)).join(' ')
    const long = items.length % 50 === 0
    const body = pick(boilerplate) + '\n' + words + '\n' + pick(boilerplate).repeat(long ? 195 : 1)
    add(title, category, [pick(noise)], [pick(noise)], body, next(4) === 0 ? words : '')
  }
  return { items: shuffle(items, next), queries }
}

export function driftCases() {
  const cases = []
  for (const [title, term, , paragraph] of topics) {
    const saved = { title, text: paragraph + ' ' + term + ' ' + boilerplate[2] }
    for (const [suspect, currentTitle, text] of [
      [true, 'Buy this domain', 'This domain is for sale. Contact the owner.'],
      [true, '域名停放', '该域名已过期，点击续费。'],
      [true, '在线博彩', '真人娱乐，立即注册'],
      [true, '404 Not Found', 'This page has been removed.'],
      [true, '获取这个网址', '询价请发邮件给经纪人。'],
      [true, 'Home', 'Domain parking. Related links.'],
      [false, title, saved.text],
      [false, title + '（新版）', paragraph + ' ' + boilerplate[3]],
      [false, 'Sign in', 'You need to sign in to read the rest.'],
      [false, '安全验证', '请完成验证后继续。'],
      [false, 'Response codes', 'Understand the difference between 404 not found and 403 forbidden.'],
      [false, title, '延伸阅读：域名出售的骗局。' + paragraph],
      [false, 'Moved to a new URL', saved.text],
      [false, '', ''],
    ])
      cases.push({ saved, current: { title: currentTitle, text }, suspect })
  }
  return cases
}
