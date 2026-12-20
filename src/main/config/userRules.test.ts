import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserRule } from '../../shared/user-rules'
import {
  applyUserRules,
  getUserRules,
  getUserRulesStatus,
  invalidUserRuleIndexes,
  setUserRules
} from './userRules'

let testDir = ''
const mocks = vi.hoisted(() => ({
  hotReload: vi.fn(),
  getRuntimeConfig: vi.fn()
}))

vi.mock('../utils/dirs', () => ({
  localRulesPath: () => join(testDir, 'local-rules.yaml')
}))
vi.mock('../utils/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() })
}))
vi.mock('../core/mihomoApi', () => ({ mihomoHotReloadConfig: mocks.hotReload }))
vi.mock('../core/factory', () => ({ getRuntimeConfig: mocks.getRuntimeConfig }))

const filePath = (): string => join(testDir, 'local-rules.yaml')

const profile = (): IMihomoConfig =>
  ({
    proxies: [{ name: '香港 01' }],
    'proxy-groups': [{ name: '节点选择' }, { name: '自动选择(Smart Group)' }],
    rules: ['DOMAIN,sub.com,节点选择', 'MATCH,自动选择(Smart Group)']
  }) as unknown as IMihomoConfig

beforeEach(() => {
  testDir = mkdtempSync(join(tmpdir(), 'nexo-user-rules-test-'))
  mocks.hotReload.mockReset().mockResolvedValue(undefined)
  mocks.getRuntimeConfig.mockReset()
})

afterEach(() => {
  rmSync(testDir, { recursive: true, force: true })
})

describe('applyUserRules', () => {
  it('prepends local rules in order before subscription rules', () => {
    const result = applyUserRules(profile(), [
      { type: 'DOMAIN-SUFFIX', payload: 'a.com', target: '节点选择' },
      { type: 'IP-CIDR', payload: '10.0.0.0/8', target: 'DIRECT', noResolve: true },
      { type: 'PROCESS-NAME', payload: 'x.exe', target: '香港 01' }
    ])
    expect(result.rules).toEqual([
      'DOMAIN-SUFFIX,a.com,节点选择',
      'IP-CIDR,10.0.0.0/8,DIRECT,no-resolve',
      'PROCESS-NAME,x.exe,香港 01',
      'DOMAIN,sub.com,节点选择',
      'MATCH,自动选择(Smart Group)'
    ])
  })

  it('skips rules whose target is missing and resolves Smart renames', () => {
    const result = applyUserRules(profile(), [
      { type: 'DOMAIN', payload: 'gone.com', target: '已删除的组' },
      { type: 'DOMAIN', payload: 'smart.com', target: '自动选择' }
    ])
    expect(result.rules).toEqual([
      'DOMAIN,smart.com,自动选择(Smart Group)',
      'DOMAIN,sub.com,节点选择',
      'MATCH,自动选择(Smart Group)'
    ])
  })

  it('creates the rules list when the profile has none', () => {
    const base = { 'proxy-groups': [{ name: 'G' }] } as unknown as IMihomoConfig
    expect(applyUserRules(base, [{ type: 'DOMAIN', payload: 'a', target: 'G' }]).rules).toEqual([
      'DOMAIN,a,G'
    ])
  })

  it('reports invalid indexes against a profile', () => {
    expect(
      invalidUserRuleIndexes(
        [
          { type: 'DOMAIN', payload: 'a', target: '节点选择' },
          { type: 'DOMAIN', payload: 'b', target: 'nope' },
          { type: 'DOMAIN', payload: 'c', target: 'REJECT' }
        ],
        profile()
      )
    ).toEqual([1])
  })
})

describe('getUserRules', () => {
  it('returns an empty list without a file or with a corrupt file', async () => {
    expect(await getUserRules()).toEqual([])
    writeFileSync(filePath(), 'rules: [: broken')
    expect(await getUserRules()).toEqual([])
  })

  it('drops invalid entries and keeps valid ones', async () => {
    writeFileSync(
      filePath(),
      [
        'version: 1',
        'rules:',
        '  - { type: DOMAIN, payload: ok.com, target: DIRECT }',
        '  - { type: GEOIP, payload: CN, target: DIRECT }',
        '  - { type: DOMAIN, payload: "a,b", target: DIRECT }'
      ].join('\n')
    )
    expect(await getUserRules()).toEqual([{ type: 'DOMAIN', payload: 'ok.com', target: 'DIRECT' }])
  })
})

describe('setUserRules', () => {
  const rules: UserRule[] = [
    { type: 'DOMAIN-SUFFIX', payload: ' a.com ', target: '自动选择(Smart Group)' }
  ]

  it('writes normalized rules and hot-reloads', async () => {
    await setUserRules(rules)
    expect(mocks.hotReload).toHaveBeenCalledTimes(1)
    expect(await getUserRules()).toEqual([
      { type: 'DOMAIN-SUFFIX', payload: 'a.com', target: '自动选择' }
    ])
  })

  it('rejects invalid input without touching the file', async () => {
    await expect(
      setUserRules([
        { type: 'DOMAIN', payload: 'a.com', target: 'DIRECT' },
        { type: 'DOMAIN', payload: 'A.com', target: 'REJECT' }
      ])
    ).rejects.toThrow('USER_RULE:duplicate:1')
    expect(existsSync(filePath())).toBe(false)
    expect(mocks.hotReload).not.toHaveBeenCalled()
  })

  it('restores the previous file when the reload fails', async () => {
    const previous = 'version: 1\nrules:\n  - { type: DOMAIN, payload: old.com, target: DIRECT }\n'
    writeFileSync(filePath(), previous)
    mocks.hotReload.mockRejectedValueOnce(new Error('reload failed'))
    await expect(setUserRules(rules)).rejects.toThrow('reload failed')
    expect(readFileSync(filePath(), 'utf-8')).toBe(previous)
    expect(mocks.hotReload).toHaveBeenCalledTimes(2)
  })

  it('removes the file again when it did not exist before a failed reload', async () => {
    mocks.hotReload.mockRejectedValueOnce(new Error('reload failed'))
    await expect(setUserRules(rules)).rejects.toThrow('reload failed')
    expect(existsSync(filePath())).toBe(false)
  })

  it('serializes concurrent saves', async () => {
    let release: () => void = () => {}
    mocks.hotReload.mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = resolve))
    )
    const first = setUserRules([{ type: 'DOMAIN', payload: 'first.com', target: 'DIRECT' }])
    const second = setUserRules([{ type: 'DOMAIN', payload: 'second.com', target: 'DIRECT' }])
    await vi.waitFor(() => expect(mocks.hotReload).toHaveBeenCalledTimes(1))
    release()
    await Promise.all([first, second])
    expect(mocks.hotReload).toHaveBeenCalledTimes(2)
    expect((await getUserRules())[0].payload).toBe('second.com')
  })
})

describe('getUserRulesStatus', () => {
  it('marks rules whose target is missing from the runtime config', async () => {
    await setUserRules([
      { type: 'DOMAIN', payload: 'a.com', target: '节点选择' },
      { type: 'DOMAIN', payload: 'b.com', target: '旧组' }
    ])
    mocks.getRuntimeConfig.mockResolvedValue(profile())
    expect(await getUserRulesStatus()).toEqual({
      rules: [
        { type: 'DOMAIN', payload: 'a.com', target: '节点选择' },
        { type: 'DOMAIN', payload: 'b.com', target: '旧组' }
      ],
      invalid: [1]
    })
  })
})
