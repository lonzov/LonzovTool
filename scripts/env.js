/**
 * 项目根目录 .env 的统一读取入口，供构建脚本与 Vite 配置共用。
 * 已存在的环境变量优先，便于 CI 或命令行临时覆盖。
 */

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const GAME_FONT_VERSION_RE = /^[0-9A-Za-z]+(?:[._-][0-9A-Za-z]+)*$/

export function loadProjectEnv(root = process.cwd()) {
  const envPath = resolve(root, '.env')
  if (!existsSync(envPath)) return false
  try {
    process.loadEnvFile(envPath)
  } catch (error) {
    throw new Error(`读取 ${envPath} 失败：${error.message}`, { cause: error })
  }
  return true
}

export function readGameFontVersion() {
  const version = (process.env.MC_GAME_FONT_VERSION || '').trim()
  if (!version) {
    throw new Error('缺少 MC_GAME_FONT_VERSION，请在项目根目录 .env 中配置（模板见 .env.example）')
  }
  if (!GAME_FONT_VERSION_RE.test(version)) {
    throw new Error('MC_GAME_FONT_VERSION 必须以字母或数字开头，且只能包含字母、数字、点、下划线和连字符')
  }
  return version
}
