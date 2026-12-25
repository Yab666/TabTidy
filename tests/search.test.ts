import { expect, test } from 'vitest'
import { createIndex, search } from '../src/core/search'
import { indexTree } from '../src/core/tree'

test('search ranks saved quotes and article text for vague titles, then finds tags, folders and fuzzy titles', () => {
  const { items } = indexTree([
    {
      id: '0',
      title: '',
      children: [
        {
          id: '1',
          title: '设计',
          children: [
            { id: '2', title: '首页', url: 'https://x.org/' },
            { id: '3', title: 'React Documentation', url: 'https://react.dev/' },
            { id: '4', title: 'Untitled', url: 'https://example.com/' },
          ],
        },
      ],
    },
  ])
  items[0].info.excerpts.push({ text: '先设置环境变量 REACT_DEFAULT，再重启', created: 5 })
  items[0].info.tags = ['部署']
  items[2].info.page = {
    title: 'Icons',
    description: '',
    source: 'public',
    capturedAt: 0,
    text: '下载免费的矢量图标，也可以在线切图。',
  }
  expect(search(items, '环境变量')[0].excerpt?.text).toContain('REACT_DEFAULT')
  expect(search(items, '我之前收藏的免费切图或矢量图标网站在哪？')[0].bookmark.id).toBe('4')
  expect(search(items, '部署')[0].bookmark.id).toBe('2')
  expect(search(items, '设计')).toHaveLength(3)
  expect(search(items, 'rctdoc')[0].bookmark.id).toBe('3')
  expect(search(items, 'unfindable')).toHaveLength(0)
})

test('local index returns intent matches and a source excerpt even at the end of a long offline document', () => {
  const { items } = indexTree([
    {
      id: '0',
      title: '',
      children: [
        { id: '1', title: 'T', children: [{ id: '2', title: 'Untitled', url: 'https://remove.bg' }] },
      ],
    },
  ])
  items[0].info.keywords = ['抠图', '去背景', '透明底']
  items[0].info.page = {
    source: 'dom',
    capturedAt: 1,
    title: 'Description',
    description: '',
    text: '文'.repeat(15600) + '最后还有下载选项',
  }
  const find = createIndex(items)
  expect(find('免费抠图')[0]).toMatchObject({ source: 'keywords', bookmark: { id: '2' } })
  expect(find('去背景')[0].snippet).toContain('去背景')
  expect(find('下载选项')[0]).toMatchObject({ source: 'body', snippet: expect.stringContaining('下载选项') })
})
