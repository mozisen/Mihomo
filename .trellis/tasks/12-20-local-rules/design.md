# Design: 全局本地分流规则

## 1. 存储

- 路径：`dirs.ts` 新增 `localRulesPath()` → `<dataDir>/local-rules.yaml`。
  - 不放进 `rules/` 目录，避免与按订阅的 `rules/<profileId>.yaml` 冲突（订阅 id 可以是任意字符串）。
- 格式（结构化，便于 UI 编辑与校验）：

```yaml
version: 1
rules:
  - type: DOMAIN-SUFFIX
    payload: example.com
    target: 节点选择
  - type: IP-CIDR
    payload: 10.0.0.0/8
    target: DIRECT
    noResolve: true
```

- 写入用 `atomicWriteFile`；文件不存在 = 空列表；解析失败 = 空列表 + 日志（不阻断配置生成）。
- 现有 `rules/<profileId>.yaml` / `applyRuleOverride` 不改动。

## 2. 共享类型与校验（`src/shared/local-rules.ts` 已存在，新增独立模块避免混淆）

新文件 `src/shared/user-rules.ts`（renderer 与 main 共用）：

```ts
export const USER_RULE_TYPES = ['DOMAIN','DOMAIN-SUFFIX','DOMAIN-KEYWORD','IP-CIDR','IP-CIDR6','PROCESS-NAME'] as const
export type UserRuleType = typeof USER_RULE_TYPES[number]
export interface UserRule { type: UserRuleType; payload: string; target: string; noResolve?: boolean }
export const USER_RULE_BUILTIN_TARGETS = ['DIRECT', 'REJECT']
export const SMART_GROUP_SUFFIX = '(Smart Group)'
export function validateUserRule(rule): string | undefined   // 返回错误码，供 i18n
export function validateUserRules(rules): string | undefined // 含重复检测（type+payload 小写比较）
export function userRuleToString(rule, target): string       // TYPE,payload,target[,no-resolve]
export function canonicalTarget(name): string                // 去掉 SMART_GROUP_SUFFIX
```

校验规则：类型在白名单；payload trim 后非空、不含 `,` `\n` `\r`；IP-CIDR 用 IPv4 CIDR、IP-CIDR6 用 IPv6 CIDR 校验（`net.isIP` 在 main；shared 中用正则 + 前缀长度范围，保证 renderer 可用）；`noResolve` 只允许 IP 类；target 非空、不含逗号。错误码如 `emptyPayload` / `invalidChar` / `invalidCidr` / `duplicate` / `invalidType` / `emptyTarget`。

## 3. 主进程

新文件 `src/main/config/userRules.ts`：

- `getUserRules(): Promise<UserRule[]>` — 读取并过滤掉单条非法项（容错）。
- `setUserRules(rules: UserRule[]): Promise<void>`
  1. `validateUserRules`，失败抛 `Error('USER_RULE:<code>')`；
  2. 保存旧文件内容（或“不存在”标记）；
  3. 原子写入新文件（target 存 `canonicalTarget`）；
  4. `mihomoHotReloadConfig()`；失败 → 恢复旧文件 → 再次 `mihomoHotReloadConfig()`（尽力而为，错误只记日志）→ 抛出原错误。
  - 用模块内 promise 链串行化并发保存。
- `applyUserRules(profile, rules, log)`（纯函数，便于测试）：
  - 收集目标名集合：`proxy-groups[].name` ∪ `proxies[].name` ∪ `DIRECT/REJECT/REJECT-DROP/PASS`；
  - 每条规则解析目标：精确命中 → 用之；否则尝试 `target + SMART_GROUP_SUFFIX`（Smart 覆写改名后）；都不命中 → 跳过并记日志；
  - 结果字符串数组插到 `profile.rules` 最前面（`rules` 不存在则新建）。

`core/factory.ts#generateProfile`：在 Smart 覆写（`applyOverrides(..., overrideIds.smart)`）**之后**、`deepMerge(controledMihomoConfig)` 之前调用 `applyUserRules`。这样：
- 位于订阅规则和按订阅规则覆写之前 → 优先级最高；
- Smart 覆写不会改写它的目标；
- local 类型订阅同样生效（全局）。

### 失效状态给 UI

- `getUserRulesStatus(): Promise<{ rules: UserRule[]; invalid: number[] }>`：基于 `getRuntimeConfig()` 的组 / 节点名做同样的目标解析，返回失效下标。UI 只拿到名字集合判断结果，不返回节点内容。

### IPC（按 `ipc-and-security.md` 三处同步）

- `getUserRules` → `{ rules, invalid }`
- `setUserRules(rules)` → `void`
- `nexo/ipcGuard.ts` 是黑名单式包装（只拦截列出的 handler）。新 IPC 不向渲染层返回订阅/运行配置内容（只返回用户自己的规则和失效下标），无需加入拦截。
- 注意：渲染层拿到的 `getRuntimeConfig` 在 NEXO 下会被裁掉 `proxy-groups`，所以目标下拉选项用 `mihomoGroups()`（代理页已在用），失效判断放在主进程做。

## 4. 渲染层

- `pages/rules.tsx` 顶部筛选栏右侧加按钮“本地规则”（图标按钮 + 文字），打开 `components/rules/user-rules-modal.tsx`。
- 弹窗（HeroUI `Modal`）：
  - 列表：每行 `类型 · 内容 → 目标`，失效项显示红色“失效”标签；上移 / 下移 / 删除按钮；
  - 添加区：类型 `Select`、内容 `Input`、目标 `Select`（选项 = `DIRECT`、`REJECT` + `mihomoGroups()` 的组名经 `canonicalTarget` 去重）、IP 类显示 `no-resolve` 开关；
  - 输入即时用 `validateUserRule` 校验，错误文案走 i18n；
  - 底部“取消 / 保存”；保存调用 `setUserRules`，成功后关闭并刷新规则列表（`useRules` 的 mutate），失败 toast 显示错误。
- 编辑在本地 state 中进行，保存才落盘，避免每步都热重载。

## 5. i18n

`rules.userRules.*`：按钮、标题、空状态、类型/内容/目标标签、no-resolve、失效、上移/下移/删除、保存成功、各校验错误码。5 个 locale 文件都加。

## 6. 兼容与回滚

- 新文件不存在时行为与现在完全一致。
- 回滚：删除 `local-rules.yaml` 即恢复原状；代码回滚只需 revert 提交。
- 不改变订阅、NEXO 加密、Smart 覆写脚本本身。

## 7. 取舍

- 结构化存储 vs 字符串列表：结构化更易校验和 UI 编辑，代价是只支持白名单类型——符合 MVP 范围。
- 合并在 Smart 之后 vs 让 Smart 跳过：前者不动 Smart 脚本（生成的 JS 字符串，难测），更稳妥。
- 失效规则跳过 vs 报错阻止：跳过保证“能上网”优先，符合普通用户定位。
