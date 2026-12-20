/**
 * 预构建脚本：生成 T显预览用的游戏度量字体 public/fonts/mc-game-<版本>.woff2
 *
 * 外部路径与产物版本来自项目根目录 .env（模板见 .env.example）：
 * MC_GLYPH_DIR 指定 glyph_XX.png 所在目录，MC_GAME_FONT_VERSION 决定产物文件名与字体内部标识。
 * 实际构造在 build-game-font.py（Python + fontTools，WOFF2 输出还依赖 brotli），这里只负责
 * 找到 Python、在输入未变化时跳过重生成，以及资源缺失但对应版本产物已存在时沿用 ——
 * 产物提交在仓库里，跳过不会导致构建失败。
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadProjectEnv, readGameFontVersion } from './env.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const SCRIPT = resolve(__dirname, 'build-game-font.py')
const FONTS_DIR = resolve(ROOT, 'public', 'fonts')
const CACHE = resolve(ROOT, 'node_modules', '.cache', 'lonzovtool', 'game-font-hash.txt')

let version
try {
  loadProjectEnv(ROOT)
  version = readGameFontVersion()
} catch (error) {
  console.error(`[game-font] ${error.message}`)
  process.exit(1)
}

// /fonts 走 CacheFirst 长期缓存；版本变化时必须同步换文件名，mcfc.css 的引用由 Vite 读取同一个版本号
const FILENAME = `mc-game-${version}.woff2`
const FONT = resolve(FONTS_DIR, FILENAME)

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

function skipOrFail(reason) {
  if (existsSync(FONT)) {
    console.warn(`[game-font] ${reason}，跳过生成，沿用已有的 ${FILENAME}`)
    process.exit(0)
  }
  console.error(`[game-font] ${reason}，且缺少 ${FILENAME}；请在项目根目录 .env 中配置字形资源目录（模板见 .env.example）`)
  process.exit(1)
}

if (!python) {
  skipOrFail('未找到可用的 Python + fontTools + brotli')
}

function isGlyphDir(dir) {
  return Boolean(dir)
    && existsSync(join(dir, 'glyph_00.png'))
    && existsSync(join(dir, 'glyph_FF.png'))
}

function findGlyphDir() {
  const raw = (process.env.MC_GLYPH_DIR || '').trim()
  if (!raw) return { dir: null, reason: '未配置 MC_GLYPH_DIR' }
  const dir = resolve(ROOT, raw)
  if (!isGlyphDir(dir)) {
    return { dir: null, reason: `MC_GLYPH_DIR 指向的目录缺少 glyph_00.png / glyph_FF.png：${dir}` }
  }
  return { dir, reason: '' }
}

const { dir: glyphDir, reason: glyphReason } = findGlyphDir()
if (!glyphDir) {
  skipOrFail(glyphReason)
}

function pruneOldFonts() {
  if (!existsSync(FONTS_DIR)) return
  for (const name of readdirSync(FONTS_DIR)) {
    if (name === FILENAME || !/^mc-game-.*\.woff2$/.test(name)) continue
    try {
      // 版本切换后清掉旧名产物，避免 dist 继续带着已不再引用的字体
      unlinkSync(join(FONTS_DIR, name))
    } catch (error) {
      console.warn(`[game-font] 清理旧字体 ${name} 失败：${error.message}`)
    }
  }
}

// 字形内容、生成脚本与版本号共同决定产物；资源目录不同但内容一致时仍可命中缓存
const hash = createHash('sha256')
  .update('mc-game-font-v2\0')
  .update(readFileSync(SCRIPT))
  .update(version)
  .update('\0')
const glyphFiles = readdirSync(glyphDir)
  .filter((name) => /^glyph_[0-9A-F]{2}\.png$/.test(name))
  .sort()
for (const name of glyphFiles) {
  hash.update(name)
  hash.update(readFileSync(join(glyphDir, name)))
}
const digest = hash.digest('hex')

if (existsSync(FONT) && existsSync(CACHE) && readFileSync(CACHE, 'utf-8').trim() === digest) {
  pruneOldFonts()
  console.log(`[game-font] 字形资源与脚本未变化，跳过生成（${FILENAME}）`)
  process.exit(0)
}

try {
  execFileSync(python, [SCRIPT, '--glyph-dir', glyphDir, '--version', version, '--output', FONT], {
    stdio: 'inherit',
    cwd: ROOT,
  })
} catch (error) {
  if (existsSync(FONT)) {
    console.warn(`[game-font] 生成失败，沿用已有的 ${FILENAME}：${error.message || error}`)
    pruneOldFonts()
    process.exit(0)
  }
  console.error(`[game-font] 生成失败且仓库中缺少 ${FILENAME}：${error.message || error}`)
  process.exit(1)
}

if (!existsSync(FONT)) {
  console.error(`[game-font] 脚本未生成 ${FILENAME}`)
  process.exit(1)
}

pruneOldFonts()

mkdirSync(dirname(CACHE), { recursive: true })
const cacheTemp = CACHE + '.tmp-' + process.pid
writeFileSync(cacheTemp, digest + '\n')
renameSync(cacheTemp, CACHE)
