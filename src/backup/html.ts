import { parse, type DefaultTreeAdapterMap } from 'parse5'
import { emptyInfo } from '../core/tree'
import { canOpen } from '../core/urls'
import { validate, type Portable } from './format'

function escape(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

export function exportHtml(nodes: Portable[]) {
  function list(rows: Portable[], depth: number): string {
    const indent = '  '.repeat(depth)
    const content = rows.map((node) => {
      const title = escape(node.title)
      const tags = node.info?.tags.length ? ' TAGS="' + escape(node.info.tags.join(',')) + '"' : ''
      return (
        indent +
        '  <DT>' +
        (node.url
          ? '<A HREF="' + escape(node.url) + '"' + tags + '>' + title + '</A>'
          : '<H3>' + title + '</H3>\n' + list(node.children ?? [], depth + 1))
      )
    })
    return [indent + '<DL><p>', ...content, indent + '</DL><p>'].join('\n')
  }
  return [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    list(nodes, 0),
    '',
  ].join('\n')
}

type Node = DefaultTreeAdapterMap['node']
function label(node: Node): string {
  if ('value' in node) return node.value
  return 'childNodes' in node ? node.childNodes.map(label).join('') : ''
}

export function importHtml(text: string): Portable[] {
  const root: Portable[] = []
  function visit(node: Node, output: Portable[], depth: number) {
    if (depth > 320) throw new Error('badBackup')
    if (!('childNodes' in node)) return
    if (node.nodeName === 'h3') {
      output.push({ title: label(node).trim(), children: [] })
      return
    }
    if (node.nodeName === 'a' && 'attrs' in node) {
      const attrs = Object.fromEntries(node.attrs.map((a) => [a.name, a.value]))
      if (attrs.href && canOpen(attrs.href)) {
        const tags = (attrs.tags ?? '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
        output.push({
          title: label(node).trim() || attrs.href,
          url: attrs.href,
          info: { ...emptyInfo(), tags },
        })
      }
      return
    }
    const target = node.nodeName === 'dl' ? (output.at(-1)?.children ?? output) : output
    for (const child of node.childNodes) visit(child, target, depth + 1)
  }
  visit(parse(text), root, 0)
  if (!root.length) throw new Error('badBackup')
  return validate(root)
}
