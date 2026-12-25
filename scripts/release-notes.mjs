import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(path, 'utf8')
const { version } = JSON.parse(read('package.json'))
const manifest = JSON.parse(read('manifest.json'))
const tag = 'v' + version
if (process.argv[2] !== tag || manifest.version !== version || !/^v\d+\.\d+\.\d+$/.test(tag)) {
  throw new Error('The Git tag, package and extension versions must match.')
}
const sections = read('CHANGELOG.md').replace(/\r\n/g, '\n').split(/^## /m)
const section = sections.find((text) => text.split(/\s+/, 1)[0] === tag)
const notes = section?.split('\n').slice(1).join('\n').trim()
if (!notes) throw new Error('Missing release notes for ' + tag)
process.stdout.write(notes + '\n')
