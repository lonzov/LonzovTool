/**
 * 预构建脚本：生成 T显预览用的游戏度量字体 public/fonts/mc-game-26.71.woff2
 *
 * 实际构造在 build-game-font.py（Python + fontTools，WOFF2 输出还依赖 brotli），这里只负责
 * 找到 Python 与字形资源包、在输入未变化时跳过重生成，以及资源缺失时降级 ——
 * 产物提交在仓库里，跳过不会导致构建失败。
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const SCRIPT = resolve(__dirname, 'build-game-font.py')
// /fonts 走 CacheFirst 长期缓存；度量规则或字形来源变化时必须同步换文件名和 mcfc.css 的引用
const FONT = resolve(ROOT, 'public', 'fonts', 'mc-game-26.71.woff2')
const CACHE = resolve(ROOT, 'node_modules', '.cache', 'lonzovtool', 'game-font-hash.txt')

let python = null
for (const candidate of [process.env.MC_PYTHON, 'python', 'python3', 'py'].filter(Boolean)) {
  try {
    // 导入 woff2 子模块会同时检查 brotli，避免运行时才发现缺依赖
    execFileSync(candidate, ['-c', 'import fontTools; from fontTools.ttLib import woff2'], { stdio: 'ignore' })
    python = candidate
    break
  } catch {
    continue
  }
}

if (!python) {
  console.warn('[game-font] 未找到可用的 Python + fontTools + brotli，跳过生成，沿用仓库里已有的 mc-game-26.71.woff2')
  process.exit(0)
}

function isGlyphDir(dir) {
  return Boolean(dir)
    && existsSync(join(dir, 'glyph_00.png'))
    && existsSync(join(dir, 'glyph_FF.png'))
}

function findGlyphDir() {
  const candidates = []
  if (process.env.MC_GLYPH_DIR) candidates.push(process.env.MC_GLYPH_DIR)
  const parent = resolve(ROOT, '..')
  try {
    for (const name of readdirSync(parent).sort()) {
      if (name.startsWith('br-ar-')) candidates.push(join(parent, name, 'usr', 'bin', 'font'))
    }
  } catch {
    // 上层目录不可读时只用固定候选
  }
  candidates.push('D:\\MCLDownload\\MinecraftBENeteasePath\\x64_mc\\data\\resource_packs\\vanilla\\font')
  if (process.env.APPDATA) {
    candidates.push(join(process.env.APPDATA, '.minecraft', 'resource_packs', 'vanilla', 'font'))
  }
  return candidates.find(isGlyphDir) || null
}

const glyphDir = findGlyphDir()
if (!glyphDir) {
  console.warn('[game-font] 未找到字形资源包（可用 MC_GLYPH_DIR 指定），跳过生成，沿用仓库里已有的 mc-game-26.71.woff2')
  process.exit(0)
}

// 字形内容与生成脚本共同决定产物，资源包目录不同但内容一致时仍可命中缓存
const hash = createHash('sha256').update(readFileSync(SCRIPT)).update('mc-game-font-v1\0')
const glyphFiles = readdirSync(glyphDir)
  .filter((name) => /^glyph_[0-9A-F]{2}\.png$/.test(name))
  .sort()
for (const name of glyphFiles) {
  hash.update(name)
  hash.update(readFileSync(join(glyphDir, name)))
}
const digest = hash.digest('hex')

if (existsSync(FONT) && existsSync(CACHE) && readFileSync(CACHE, 'utf-8').trim() === digest) {
  console.log('[game-font] 字形资源与脚本未变化，跳过生成')
  process.exit(0)
}

try {
  execFileSync(python, [SCRIPT, '--glyph-dir', glyphDir, '--output', FONT], { stdio: 'inherit', cwd: ROOT })
} catch (error) {
  if (existsSync(FONT)) {
    console.warn('[game-font] 生成失败，沿用仓库里已有的 mc-game-26.71.woff2：' + (error.message || error))
    process.exit(0)
  }
  console.error('[game-font] 生成失败且仓库中缺少 mc-game-26.71.woff2：' + (error.message || error))
  process.exit(1)
}

if (!existsSync(FONT)) {
  console.warn('[game-font] 脚本未生成 mc-game-26.71.woff2，跳过缓存写入')
  process.exit(0)
}

mkdirSync(dirname(CACHE), { recursive: true })
const cacheTemp = CACHE + '.tmp-' + process.pid
writeFileSync(cacheTemp, digest + '\n')
renameSync(cacheTemp, CACHE)
