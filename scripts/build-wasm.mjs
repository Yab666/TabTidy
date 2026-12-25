import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const manifest = 'crates/tabtidy-engine/Cargo.toml'
const target = 'wasm32-unknown-unknown'
const args = ['--locked', '--manifest-path', manifest]
const metadata = JSON.parse(
  execFileSync('cargo', ['metadata', '--format-version', '1', '--no-deps', ...args], { encoding: 'utf8' })
)
execFileSync('cargo', ['build', ...args, '--release', '--target', target], { stdio: 'inherit' })
const source = resolve(metadata.target_directory, target, 'release/tabtidy_engine.wasm')
const dest = resolve('public/wasm/tabtidy_engine.wasm')
const bytes = readFileSync(source)
if (!WebAssembly.validate(bytes) || bytes.length > 200 * 1024) {
  throw new Error('Invalid WASM or larger than 200 KiB')
}
mkdirSync(dirname(dest), { recursive: true })
copyFileSync(source, dest)
console.log(`tabtidy_engine.wasm · ${bytes.length} bytes (${(bytes.length / 1024).toFixed(2)} KiB)`)
