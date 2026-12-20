import { describe, expect, it } from 'vitest'
import {
  canonicalTarget,
  isValidCidr,
  normalizeUserRule,
  resolveUserRuleTarget,
  userRuleToString,
  validateUserRule,
  validateUserRules,
  type UserRule
} from './user-rules'

const rule = (over: Partial<UserRule> = {}): UserRule => ({
  type: 'DOMAIN-SUFFIX',
  payload: 'example.com',
  target: '节点选择',
  ...over
})

describe('isValidCidr', () => {
  it('accepts valid IPv4 and IPv6 networks', () => {
    expect(isValidCidr('10.0.0.0/8', 4)).toBe(true)
    expect(isValidCidr('1.2.3.4/32', 4)).toBe(true)
    expect(isValidCidr('2001:db8::/32', 6)).toBe(true)
    expect(isValidCidr('::/0', 6)).toBe(true)
    expect(isValidCidr('::ffff:1.2.3.4/128', 6)).toBe(true)
    expect(isValidCidr('1:2:3:4:5:6:7:8/64', 6)).toBe(true)
  })

  it('rejects malformed networks', () => {
    expect(isValidCidr('10.0.0.0', 4)).toBe(false)
    expect(isValidCidr('10.0.0.0/33', 4)).toBe(false)
    expect(isValidCidr('256.0.0.0/8', 4)).toBe(false)
    expect(isValidCidr('01.0.0.0/8', 4)).toBe(false)
    expect(isValidCidr('10.0.0/8', 4)).toBe(false)
    expect(isValidCidr('2001:db8::/129', 6)).toBe(false)
    expect(isValidCidr('2001::db8::1/64', 6)).toBe(false)
    expect(isValidCidr('1:2:3:4:5:6:7/64', 6)).toBe(false)
    expect(isValidCidr('10.0.0.0/8', 6)).toBe(false)
    expect(isValidCidr('gggg::/16', 6)).toBe(false)
  })
})

describe('validateUserRule', () => {
  it('accepts every supported type', () => {
    expect(validateUserRule(rule())).toBeUndefined()
    expect(validateUserRule(rule({ type: 'DOMAIN', payload: 'a.b.com' }))).toBeUndefined()
    expect(validateUserRule(rule({ type: 'DOMAIN-KEYWORD', payload: 'google' }))).toBeUndefined()
    expect(validateUserRule(rule({ type: 'PROCESS-NAME', payload: 'chrome.exe' }))).toBeUndefined()
    expect(
      validateUserRule(rule({ type: 'IP-CIDR', payload: '10.0.0.0/8', noResolve: true }))
    ).toBeUndefined()
    expect(validateUserRule(rule({ type: 'IP-CIDR6', payload: 'fd00::/8' }))).toBeUndefined()
  })

  it('reports each kind of invalid input', () => {
    expect(validateUserRule(rule({ type: 'GEOIP' as UserRule['type'] }))).toBe('invalidType')
    expect(validateUserRule(rule({ payload: '  ' }))).toBe('emptyPayload')
    expect(validateUserRule(rule({ payload: 'a.com,DIRECT' }))).toBe('invalidChar')
    expect(validateUserRule(rule({ payload: 'a.com\nMATCH' }))).toBe('invalidChar')
    expect(validateUserRule(rule({ type: 'IP-CIDR', payload: '10.0.0.1' }))).toBe('invalidCidr')
    expect(validateUserRule(rule({ type: 'IP-CIDR6', payload: '10.0.0.0/8' }))).toBe('invalidCidr')
    expect(validateUserRule(rule({ target: '' }))).toBe('emptyTarget')
    expect(validateUserRule(rule({ target: 'a,b' }))).toBe('invalidChar')
    expect(validateUserRule(rule({ noResolve: true }))).toBe('invalidNoResolve')
  })
})

describe('validateUserRules', () => {
  it('detects duplicates case-insensitively', () => {
    expect(
      validateUserRules([rule(), rule({ payload: ' EXAMPLE.com ', target: 'DIRECT' })])
    ).toEqual({ index: 1, error: 'duplicate' })
    expect(validateUserRules([rule(), rule({ type: 'DOMAIN' })])).toBeUndefined()
  })

  it('returns the first invalid index', () => {
    expect(validateUserRules([rule(), rule({ payload: '' })])).toEqual({
      index: 1,
      error: 'emptyPayload'
    })
  })
})

describe('helpers', () => {
  it('strips the Smart group suffix', () => {
    expect(canonicalTarget('自动选择(Smart Group)')).toBe('自动选择')
    expect(canonicalTarget(' DIRECT ')).toBe('DIRECT')
  })

  it('normalizes rules for storage', () => {
    expect(
      normalizeUserRule(rule({ payload: ' a.com ', target: 'X(Smart Group)', noResolve: true }))
    ).toEqual({ type: 'DOMAIN-SUFFIX', payload: 'a.com', target: 'X' })
    expect(
      normalizeUserRule(rule({ type: 'IP-CIDR', payload: '1.1.1.1/32', noResolve: true }))
    ).toEqual({ type: 'IP-CIDR', payload: '1.1.1.1/32', target: '节点选择', noResolve: true })
  })

  it('renders mihomo rule strings', () => {
    expect(userRuleToString(rule(), 'G')).toBe('DOMAIN-SUFFIX,example.com,G')
    expect(
      userRuleToString(rule({ type: 'IP-CIDR', payload: '1.1.1.1/32', noResolve: true }), 'DIRECT')
    ).toBe('IP-CIDR,1.1.1.1/32,DIRECT,no-resolve')
  })

  it('resolves targets including Smart renames', () => {
    const names = new Set(['节点选择', '自动选择(Smart Group)'])
    expect(resolveUserRuleTarget('节点选择', names)).toBe('节点选择')
    expect(resolveUserRuleTarget('DIRECT', names)).toBe('DIRECT')
    expect(resolveUserRuleTarget('REJECT-DROP', names)).toBe('REJECT-DROP')
    expect(resolveUserRuleTarget('自动选择', names)).toBe('自动选择(Smart Group)')
    expect(resolveUserRuleTarget('节点选择(Smart Group)', names)).toBe('节点选择')
    expect(resolveUserRuleTarget('不存在', names)).toBeUndefined()
  })
})
