// 全局本地分流规则（用户自己添加，只存本机，订阅更新不覆盖）。渲染层与主进程共用。

export const USER_RULE_TYPES = [
  'DOMAIN',
  'DOMAIN-SUFFIX',
  'DOMAIN-KEYWORD',
  'IP-CIDR',
  'IP-CIDR6',
  'PROCESS-NAME'
] as const

export type UserRuleType = (typeof USER_RULE_TYPES)[number]

export interface UserRule {
  type: UserRuleType
  payload: string
  target: string
  noResolve?: boolean
}

export interface UserRulesStatus {
  rules: UserRule[]
  /** 目标策略组在当前配置中不存在、生成配置时会被跳过的规则下标 */
  invalid: number[]
}

export type UserRuleError =
  | 'invalidType'
  | 'emptyPayload'
  | 'invalidChar'
  | 'invalidCidr'
  | 'emptyTarget'
  | 'invalidNoResolve'
  | 'duplicate'

export const USER_RULE_BUILTIN_TARGETS = ['DIRECT', 'REJECT'] as const
/** 内核内置、无需在配置中定义的目标 */
export const CORE_BUILTIN_TARGETS = ['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'COMPATIBLE']
/** Smart 覆写给 url-test / load-balance 组追加的名称后缀 */
export const SMART_GROUP_SUFFIX = '(Smart Group)'

const IP_TYPES = new Set<UserRuleType>(['IP-CIDR', 'IP-CIDR6'])
const FORBIDDEN_CHARS = /[,\r\n]/

export function isIpRuleType(type: string): boolean {
  return IP_TYPES.has(type as UserRuleType)
}

function isIPv4(address: string): boolean {
  const parts = address.split('.')
  return (
    parts.length === 4 &&
    parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255 && String(Number(p)) === p)
  )
}

function isIPv6(address: string): boolean {
  if (!/^[0-9a-fA-F:.]+$/.test(address) || address.split('::').length > 2) return false
  let groups = address.split(':')
  // 末尾可能是内嵌 IPv4（::ffff:1.2.3.4），按两组计算
  const last = groups[groups.length - 1]
  let extra = 0
  if (last.includes('.')) {
    if (!isIPv4(last)) return false
    groups = groups.slice(0, -1)
    extra = 2
  }
  const compressed = address.includes('::')
  const filled = groups.filter((g) => g !== '')
  if (filled.some((g) => !/^[0-9a-fA-F]{1,4}$/.test(g))) return false
  const count = filled.length + extra
  if (compressed) return count <= 7
  return count === 8 && groups.every((g) => g !== '')
}

export function isValidCidr(value: string, version: 4 | 6): boolean {
  const slash = value.indexOf('/')
  if (slash <= 0 || slash !== value.lastIndexOf('/')) return false
  const address = value.slice(0, slash)
  const prefix = value.slice(slash + 1)
  if (!/^\d{1,3}$/.test(prefix)) return false
  const length = Number(prefix)
  if (version === 4) return isIPv4(address) && length <= 32
  return isIPv6(address) && length <= 128
}

export function canonicalTarget(name: string): string {
  const trimmed = name.trim()
  return trimmed.endsWith(SMART_GROUP_SUFFIX)
    ? trimmed.slice(0, -SMART_GROUP_SUFFIX.length).trim()
    : trimmed
}

export function validateUserRule(rule: UserRule): UserRuleError | undefined {
  if (!rule || !USER_RULE_TYPES.includes(rule.type)) return 'invalidType'
  const payload = typeof rule.payload === 'string' ? rule.payload.trim() : ''
  if (!payload) return 'emptyPayload'
  if (FORBIDDEN_CHARS.test(payload)) return 'invalidChar'
  if (rule.type === 'IP-CIDR' && !isValidCidr(payload, 4)) return 'invalidCidr'
  if (rule.type === 'IP-CIDR6' && !isValidCidr(payload, 6)) return 'invalidCidr'
  const target = typeof rule.target === 'string' ? rule.target.trim() : ''
  if (!target) return 'emptyTarget'
  if (FORBIDDEN_CHARS.test(target)) return 'invalidChar'
  if (rule.noResolve && !isIpRuleType(rule.type)) return 'invalidNoResolve'
  return undefined
}

export function userRuleKey(rule: Pick<UserRule, 'type' | 'payload'>): string {
  return `${rule.type},${rule.payload.trim().toLowerCase()}`
}

export function validateUserRules(
  rules: UserRule[]
): { index: number; error: UserRuleError } | undefined {
  if (!Array.isArray(rules)) return { index: -1, error: 'invalidType' }
  const seen = new Set<string>()
  for (let index = 0; index < rules.length; index++) {
    const error = validateUserRule(rules[index])
    if (error) return { index, error }
    const key = userRuleKey(rules[index])
    if (seen.has(key)) return { index, error: 'duplicate' }
    seen.add(key)
  }
  return undefined
}

/** 规整为存盘形式：去空白、目标去掉 Smart 后缀、仅 IP 类保留 noResolve */
export function normalizeUserRule(rule: UserRule): UserRule {
  const next: UserRule = {
    type: rule.type,
    payload: rule.payload.trim(),
    target: canonicalTarget(rule.target)
  }
  if (rule.noResolve && isIpRuleType(rule.type)) next.noResolve = true
  return next
}

export function userRuleToString(rule: UserRule, target: string): string {
  const parts: string[] = [rule.type, rule.payload.trim(), target]
  if (rule.noResolve && isIpRuleType(rule.type)) parts.push('no-resolve')
  return parts.join(',')
}

/**
 * 在给定的策略名集合中解析规则目标：精确命中优先，其次是 Smart 覆写改名后的
 * `名称(Smart Group)`，再次是去掉后缀的原名。都不存在返回 undefined。
 */
export function resolveUserRuleTarget(target: string, names: Set<string>): string | undefined {
  const name = target.trim()
  if (CORE_BUILTIN_TARGETS.includes(name) || names.has(name)) return name
  const base = canonicalTarget(name)
  if (names.has(base)) return base
  const smart = `${base}${SMART_GROUP_SUFFIX}`
  if (names.has(smart)) return smart
  return undefined
}
