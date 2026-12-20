// 全局本地分流规则：只存本机（<dataDir>/local-rules.yaml），订阅更新、NEXO 同步、切换订阅都不会改动。
// 生成运行配置时在 Smart 覆写之后插到规则最前面，所以优先级最高，目标也不会被 Smart 改写。
// 注意：本模块不能静态导入 core/factory 或 core/mihomoApi（factory 静态导入本模块）。
import { existsSync } from 'fs'
import { readFile, rm } from 'fs/promises'
import { localRulesPath } from '../utils/dirs'
import { atomicWriteFile } from '../utils/safeFile'
import { createLogger } from '../utils/logger'
import { parse, stringify } from '../utils/yaml'
import {
  normalizeUserRule,
  resolveUserRuleTarget,
  userRuleToString,
  validateUserRule,
  validateUserRules,
  type UserRule,
  type UserRulesStatus
} from '../../shared/user-rules'

const logger = createLogger('UserRules')

interface UserRulesFile {
  version: 1
  rules: UserRule[]
}

function parseUserRules(content: string): UserRule[] {
  const data = parse(content) as Partial<UserRulesFile> | null
  if (!data || typeof data !== 'object' || !Array.isArray(data.rules)) return []
  const rules: UserRule[] = []
  for (const item of data.rules) {
    if (!item || typeof item !== 'object' || validateUserRule(item)) {
      logger.warn('Skipping invalid local rule', item)
      continue
    }
    rules.push(normalizeUserRule(item))
  }
  return rules
}

export async function getUserRules(): Promise<UserRule[]> {
  const file = localRulesPath()
  if (!existsSync(file)) return []
  try {
    return parseUserRules(await readFile(file, 'utf-8'))
  } catch (error) {
    logger.error('Failed to read local rules, ignoring them', error)
    return []
  }
}

/** 运行配置中可作为规则目标的名称：策略组和节点（内置目标由 resolveUserRuleTarget 处理）。 */
export function collectTargetNames(profile: Partial<IMihomoConfig>): Set<string> {
  const names = new Set<string>()
  for (const key of ['proxy-groups', 'proxies'] as const) {
    const list = profile[key] as unknown
    if (!Array.isArray(list)) continue
    for (const item of list) {
      const name = (item as { name?: unknown } | null)?.name
      if (typeof name === 'string' && name) names.add(name)
    }
  }
  return names
}

/** 把本地规则插到 profile.rules 最前面；目标不存在的规则跳过，避免内核拒绝加载整个配置。 */
export function applyUserRules(profile: IMihomoConfig, rules: UserRule[]): IMihomoConfig {
  if (rules.length === 0) return profile
  const names = collectTargetNames(profile)
  const rendered: string[] = []
  for (const rule of rules) {
    const target = resolveUserRuleTarget(rule.target, names)
    if (!target) {
      logger.warn(
        `Skipping local rule ${rule.type},${rule.payload}: target "${rule.target}" not found`
      )
      continue
    }
    rendered.push(userRuleToString(rule, target))
  }
  const existing = Array.isArray(profile.rules) ? (profile.rules as unknown as string[]) : []
  profile.rules = [...rendered, ...existing] as unknown as []
  return profile
}

export function invalidUserRuleIndexes(
  rules: UserRule[],
  profile: Partial<IMihomoConfig>
): number[] {
  const names = collectTargetNames(profile)
  return rules.flatMap((rule, index) => (resolveUserRuleTarget(rule.target, names) ? [] : [index]))
}

export async function getUserRulesStatus(): Promise<UserRulesStatus> {
  const rules = await getUserRules()
  const { getRuntimeConfig } = await import('../core/factory')
  let invalid: number[] = []
  try {
    invalid = invalidUserRuleIndexes(rules, await getRuntimeConfig())
  } catch (error) {
    logger.warn('Failed to read runtime config for local rule status', error)
  }
  return { rules, invalid }
}

let saveChain: Promise<void> = Promise.resolve()

async function reload(): Promise<void> {
  const { mihomoHotReloadConfig } = await import('../core/mihomoApi')
  await mihomoHotReloadConfig()
}

async function writeRaw(content: string | undefined): Promise<void> {
  if (content === undefined) await rm(localRulesPath(), { force: true })
  else await atomicWriteFile(localRulesPath(), content)
}

async function doSetUserRules(input: UserRule[]): Promise<void> {
  const invalid = validateUserRules(input)
  if (invalid) throw new Error(`USER_RULE:${invalid.error}:${invalid.index}`)
  const file = localRulesPath()
  const previous = existsSync(file) ? await readFile(file, 'utf-8') : undefined
  const next: UserRulesFile = { version: 1, rules: input.map(normalizeUserRule) }
  await writeRaw(stringify(next))
  try {
    await reload()
  } catch (error) {
    logger.error('Failed to apply local rules, rolling back', error)
    await writeRaw(previous)
    await reload().catch((e) => logger.error('Failed to reload after rolling back local rules', e))
    throw error
  }
}

/** 校验 → 写入 → 热重载；失败时恢复原文件。并发调用串行执行。 */
export function setUserRules(rules: UserRule[]): Promise<void> {
  const run = saveChain.then(() => doSetUserRules(rules))
  saveChain = run.catch(() => {})
  return run
}
