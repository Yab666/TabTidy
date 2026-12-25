import { validate, type Portable } from './format'

const escapeTitle = (value: string) => value.replace(/\s+/g, ' ').replace(/([\\*\[\]<>_`])/g, '\\$1')
const unescape = (value: string) => value.replace(/\\([\\*\[\]<>_`])/g, '$1')

export function exportMarkdown(nodes: Portable[]) {
  const lines = ['# TabTidy', '']
  function list(entries: Portable[], indent: string) {
    for (const node of entries) {
      const title = escapeTitle(node.title)
      if (node.url) {
        const url = node.url.replace(/[<>\s]/g, (c) => encodeURIComponent(c))
        lines.push(indent + '- [' + title + '](<' + url + '>)')
      } else {
        lines.push(indent + '- **' + title + '**')
        list(node.children ?? [], indent + '  ')
      }
    }
  }
  list(nodes, '')
  return lines.join('\n') + '\n'
}

export function importMarkdown(text: string) {
  const levels: Portable[][] = [[]]
  for (const line of text.split(/\r?\n/)) {
    const entry = /^( *)[-*] (.*)$/.exec(line)
    if (!entry) continue
    const depth = entry[1].length / 2
    if (!levels[depth]) throw new Error('badBackup')
    levels.length = depth + 1
    const folder = /^\*\*(.*)\*\*$/.exec(entry[2])
    if (folder) {
      const children: Portable[] = []
      levels[depth].push({ title: unescape(folder[1]), children })
      levels.push(children)
      continue
    }
    const link = /^\[(.*)\]\((?:<([^>]+)>|(.+))\)$/.exec(entry[2])
    if (link) levels[depth].push({ title: unescape(link[1]), url: link[2] || link[3] })
  }
  if (!levels[0].length) throw new Error('badBackup')
  return validate(levels[0])
}
