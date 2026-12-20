import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateProfile, getRuntimeConfig } from './factory'

let testDir = ''
const SMART_ID = 'smart-core-override'

// 模拟 Smart 覆写：把所有非 DIRECT 规则的目标替换为 Smart 组
const smartScript = `function main(config) {
  config.rules = (config.rules || []).map(function (rule) {
    var parts = rule.split(',')
    if (parts[parts.length - 1] !== 'DIRECT') parts[parts.length - 1] = 'Smart'
    return parts.join(',')
  })
  config['proxy-groups'].push({ name: 'Smart', type: 'smart', proxies: ['香港 01'] })
  return config
}`

vi.mock('../config', () => ({
  getProfileConfig: vi.fn(async () => ({ current: 'sub', items: [{ id: 'sub', type: 'remote' }] })),
  getAppConfig: vi.fn(async () => ({ controlDns: false, controlSniff: false })),
  getProfileItem: vi.fn(async () => ({ id: 'sub', type: 'remote', override: [] })),
  getControledMihomoConfig: vi.fn(async () => ({})),
  getOverrideConfig: vi.fn(async () => ({ items: [{ id: SMART_ID, global: true, ext: 'js' }] })),
  getOverrideItem: vi.fn(async () => ({ id: SMART_ID, ext: 'js' })),
  getOverride: vi.fn(async () => smartScript),
  getProfile: vi.fn(async () => ({
    proxies: [{ name: '香港 01' }],
    'proxy-groups': [{ name: '节点选择', type: 'select', proxies: ['香港 01'] }],
    rules: ['DOMAIN,sub.com,节点选择', 'MATCH,节点选择']
  }))
}))
vi.mock('../utils/dirs', () => ({
  localRulesPath: () => join(testDir, 'local-rules.yaml'),
  rulePath: (id: string) => join(testDir, 'rules', `${id}.yaml`),
  overridePath: (id: string, ext: string) => join(testDir, `${id}.${ext}`),
  mihomoWorkConfigPath: () => join(testDir, 'config.yaml'),
  mihomoProfileWorkDir: () => testDir,
  mihomoWorkDir: () => testDir
}))
vi.mock('../utils/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() })
}))
vi.mock('../local/service', () => ({ compileLocalRuntime: vi.fn() }))
vi.mock('./exitListener', () => ({
  exitListenerPort: vi.fn(async () => 0),
  injectExitListener: vi.fn(() => undefined),
  setActiveExitGroup: vi.fn()
}))
vi.mock('./dnsOverrideGuard', () => ({
  evaluateDnsOverrideGuard: vi.fn(() => ({
    controlDns: false,
    autoDisabled: false,
    fingerprint: null,
    request: null
  }))
}))

beforeEach(() => {
  testDir = mkdtempSync(join(tmpdir(), 'nexo-factory-test-'))
})

afterEach(() => {
  rmSync(testDir, { recursive: true, force: true })
})

describe('generateProfile with local rules', () => {
  it('puts local rules first, after the Smart override, without rewriting their targets', async () => {
    writeFileSync(
      join(testDir, 'local-rules.yaml'),
      [
        'version: 1',
        'rules:',
        '  - { type: DOMAIN-SUFFIX, payload: mine.com, target: 节点选择 }',
        '  - { type: DOMAIN, payload: gone.com, target: 不存在的组 }'
      ].join('\n')
    )
    await generateProfile()
    const rules = (await getRuntimeConfig()).rules as unknown as string[]
    expect(rules).toEqual([
      'DOMAIN-SUFFIX,mine.com,节点选择',
      'DOMAIN,sub.com,Smart',
      'MATCH,Smart'
    ])
    expect(readFileSync(join(testDir, 'config.yaml'), 'utf-8')).toContain(
      'DOMAIN-SUFFIX,mine.com,节点选择'
    )
  })

  it('leaves the profile untouched without a local rules file', async () => {
    await generateProfile()
    expect((await getRuntimeConfig()).rules).toEqual(['DOMAIN,sub.com,Smart', 'MATCH,Smart'])
  })
})
