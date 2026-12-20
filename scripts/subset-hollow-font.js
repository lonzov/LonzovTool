/**
 * 预构建脚本：子集化鸿蒙体 Bold，只保留空心描边效果用到的文字
 *
 * 依赖：.env 的 HARMONY_FONT_PATH 指向 HarmonyOS_Sans_SC_Bold.ttf + Python fonttools
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadProjectEnv } from './env.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
loadProjectEnv(ROOT)

const ABOUT_PATH = resolve(ROOT, 'src/views/AboutView.vue')
const OUTPUT_DIR = resolve(ROOT, 'public/fonts')
const OUTPUT_FILE = resolve(OUTPUT_DIR, 'harmonyos-hollow.woff2')
const CACHE_FILE = resolve(ROOT, 'node_modules/.cache/lonzovtool/hollow-font-text.txt')

const FONT_PATH = (process.env.HARMONY_FONT_PATH || '').trim()
if (!FONT_PATH) {
  console.warn('[subset-font] 未配置 HARMONY_FONT_PATH，跳过子集化，沿用已有的 harmonyos-hollow.woff2')
  process.exit(0)
}

const SOURCE_FONT = resolve(ROOT, FONT_PATH)
if (!existsSync(SOURCE_FONT)) {
  console.warn('[subset-font] 字体未找到，跳过:', FONT_PATH)
  process.exit(0)
}

/* 1. 从 AboutView.vue 提取描边文字 */
const about = readFileSync(ABOUT_PATH, 'utf-8')
const chars = new Set()
for (const re of [/class="w l-hollow">(.+?)<\/span>/, /class="o">(.+?)<\/span>/]) {
  const m = about.match(re)
  if (m) for (const ch of m[1]) chars.add(ch)
}
const text = [...chars].join('')

if (!text) {
  console.log('[subset-font] 未找到描边文字，跳过')
  process.exit(0)
}
console.log(`[subset-font] 描边文字: ${text} (${chars.size} 字)`)

/* 2. 文字、来源字体路径与文件状态未变化则跳过 */
const fontStat = statSync(SOURCE_FONT)
const cacheKey = createHash('sha256')
  .update([FONT_PATH, fontStat.size, fontStat.mtimeMs, text].join('\0'))
  .digest('hex')
if (existsSync(CACHE_FILE) && readFileSync(CACHE_FILE, 'utf-8') === cacheKey) {
  console.log('[subset-font] 文字未变化，跳过子集化')
  process.exit(0)
}

/* 3. pyftsubset 子集化 → woff2 */
if (!existsSync(OUTPUT_DIR)) mkdirSync(OUTPUT_DIR, { recursive: true })

const cmd = [
  'pyftsubset',
  `"${SOURCE_FONT}"`,
  `--text="${text}"`,
  `--output-file="${OUTPUT_FILE}"`,
  '--flavor=woff2',
  '--layout-features=""',
  '--no-hinting',
].join(' ')

console.log('[subset-font] 子集化中...')
execSync(cmd, { stdio: 'inherit', cwd: ROOT })
mkdirSync(dirname(CACHE_FILE), { recursive: true })
writeFileSync(CACHE_FILE, cacheKey, 'utf-8')
console.log('[subset-font] 完成:', OUTPUT_FILE)
