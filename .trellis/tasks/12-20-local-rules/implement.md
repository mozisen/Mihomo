# Implement: 全局本地分流规则

## Checklist

1. **共享模块** `src/shared/user-rules.ts`
   - 类型、白名单、`validateUserRule(s)`、`userRuleToString`、`canonicalTarget`。
   - 测试 `src/shared/user-rules.test.ts`：各类型合法/非法、CIDR v4/v6 边界、逗号/换行、重复（大小写）、noResolve 仅 IP 类、Smart 后缀去除。
2. **路径** `src/main/utils/dirs.ts` 新增 `localRulesPath()`。
3. **主进程** `src/main/config/userRules.ts`
   - `getUserRules` / `setUserRules`（校验 → 备份 → 原子写 → 热重载 → 失败回滚）/ `applyUserRules`（纯函数）/ `getUserRulesStatus`。
   - 测试 `src/main/config/userRules.test.ts`：
     - `applyUserRules`：插到最前、保持顺序、目标不存在被跳过、`X` 不存在但 `X(Smart Group)` 存在时解析为后者、`no-resolve` 拼接、`rules` 缺失时新建；
     - `setUserRules`：非法输入不写文件；热重载失败时文件恢复（含原本不存在 → 删除）；
     - `getUserRules`：文件损坏返回空列表。
4. **配置生成** `src/main/core/factory.ts`：Smart 覆写之后、`deepMerge` 之前调用 `applyUserRules(currentProfile, await getUserRules())`。
   - 补测试（或在 userRules 测试中通过 mock 验证调用顺序）：Smart 覆写改写过的规则在本地规则之后，本地规则目标未被改写。
5. **IPC**：`src/main/utils/ipc.ts` 注册 `getUserRules`（返回 status）、`setUserRules`；`src/preload/index.ts` 加白名单；`src/renderer/src/utils/ipc.ts` 加 `IpcApi` 签名和导出。
6. **渲染层**
   - `src/renderer/src/components/rules/user-rules-modal.tsx`：列表 + 添加区 + 保存/取消，失效标签，排序/删除。
   - `src/renderer/src/pages/rules.tsx`：筛选栏右侧“本地规则”按钮，保存成功后刷新 `useRules`。
7. **i18n**：`rules.userRules.*` 加到 `zh-CN`、`zh-TW`、`en-US`、`ru-RU`、`fa-IR`。
8. **Spec 更新**（Phase 3）：`.trellis/spec/main/architecture.md` 的 Runtime config flow 补一句本地规则合并位置；frontend index 注明“本地规则”编辑是用户明确要求的例外。

## Validation

```bash
pnpm run format:check && pnpm run lint:check && pnpm run typecheck
npx vitest run
npx electron-vite build   # 新增组件/导入后确认可构建
```

## Review gates

- 第 4 步完成后：确认合并顺序（Smart 之后）与失效过滤，再做 UI。
- 全部完成后：`trellis-check` 全量检查。

## Rollback points

- 每个可独立验证的步骤（1–4 主进程、5–7 UI）各一个 commit；出问题 revert 对应 commit。
- 运行时回滚：删除 `<dataDir>/local-rules.yaml` 即恢复原行为。
