import {
  Button,
  Chip,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  Select,
  SelectItem,
  Switch
} from '@heroui/react'
import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IoArrowDown, IoArrowUp, IoTrashOutline } from 'react-icons/io5'
import { toast } from '@renderer/components/base/toast'
import { useGroups } from '@renderer/hooks/use-groups'
import { getUserRules, setUserRules } from '@renderer/utils/ipc'
import {
  USER_RULE_BUILTIN_TARGETS,
  USER_RULE_TYPES,
  canonicalTarget,
  isIpRuleType,
  userRuleKey,
  validateUserRule,
  type UserRule,
  type UserRuleError,
  type UserRuleType
} from '../../../../shared/user-rules'

interface Props {
  onClose: () => void
  onSaved: () => void
}

const emptyDraft = (target: string): UserRule => ({
  type: 'DOMAIN-SUFFIX',
  payload: '',
  target
})

function errorMessage(e: unknown, t: (key: string) => string): string {
  const match = /USER_RULE:(\w+)/.exec(String(e))
  return match ? t(`rules.userRules.error.${match[1]}`) : String(e)
}

const UserRulesModal: React.FC<Props> = ({ onClose, onSaved }) => {
  const { t } = useTranslation()
  const { groups } = useGroups()
  const [rules, setRules] = useState<UserRule[]>([])
  const [invalid, setInvalid] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [draft, setDraft] = useState<UserRule>(emptyDraft('DIRECT'))
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    getUserRules()
      .then((status) => {
        setRules(status.rules)
        setInvalid(new Set(status.invalid.map((i) => userRuleKey(status.rules[i]))))
      })
      .catch((e) => toast.error(String(e)))
      .finally(() => setLoading(false))
  }, [])

  const targets = useMemo(() => {
    const names = new Set<string>(USER_RULE_BUILTIN_TARGETS)
    for (const group of groups ?? []) names.add(canonicalTarget(group.name))
    for (const rule of rules) names.add(rule.target)
    return [...names]
  }, [groups, rules])

  const draftError: UserRuleError | undefined = useMemo(() => {
    const error = validateUserRule(draft)
    if (error) return error
    const key = userRuleKey(draft)
    return rules.some((rule) => userRuleKey(rule) === key) ? 'duplicate' : undefined
  }, [draft, rules])

  const addRule = (): void => {
    setTouched(true)
    if (draftError) return
    const next: UserRule = { ...draft, payload: draft.payload.trim() }
    if (!isIpRuleType(next.type)) delete next.noResolve
    setRules((list) => [...list, next])
    setDraft(emptyDraft(draft.target))
    setTouched(false)
  }

  const move = (index: number, delta: number): void => {
    setRules((list) => {
      const next = [...list]
      const [item] = next.splice(index, 1)
      next.splice(index + delta, 0, item)
      return next
    })
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await setUserRules(rules)
      toast.success(t('rules.userRules.saved'))
      onSaved()
      onClose()
    } catch (e) {
      toast.detailedError(errorMessage(e, t), t('rules.userRules.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      backdrop="blur"
      classNames={{ backdrop: 'top-[48px]' }}
      size="2xl"
      scrollBehavior="inside"
      hideCloseButton
      isOpen
      onOpenChange={(open) => !open && !saving && onClose()}
    >
      <ModalContent>
        <ModalHeader className="flex flex-col gap-1 app-drag">
          {t('rules.userRules.title')}
          <span className="text-xs font-normal text-foreground-500">
            {t('rules.userRules.description')}
          </span>
        </ModalHeader>
        <ModalBody className="gap-3">
          <div className="flex flex-col gap-2">
            {!loading && rules.length === 0 && (
              <div className="py-4 text-center text-sm text-foreground-500">
                {t('rules.userRules.empty')}
              </div>
            )}
            {rules.map((rule, index) => (
              <div
                key={userRuleKey(rule)}
                className="flex items-center gap-2 rounded-medium bg-content2 px-3 py-2"
              >
                <span className="text-xs text-foreground-500 w-6 shrink-0">{index + 1}</span>
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm">{rule.payload}</span>
                  <span className="truncate text-xs text-foreground-500">
                    {rule.type}
                    {rule.noResolve ? ' · no-resolve' : ''} → {rule.target}
                  </span>
                </div>
                {invalid.has(userRuleKey(rule)) && (
                  <Chip size="sm" color="danger" variant="flat">
                    {t('rules.userRules.invalid')}
                  </Chip>
                )}
                <Button
                  isIconOnly
                  size="sm"
                  variant="light"
                  aria-label={t('rules.userRules.moveUp')}
                  isDisabled={index === 0}
                  onPress={() => move(index, -1)}
                >
                  <IoArrowUp />
                </Button>
                <Button
                  isIconOnly
                  size="sm"
                  variant="light"
                  aria-label={t('rules.userRules.moveDown')}
                  isDisabled={index === rules.length - 1}
                  onPress={() => move(index, 1)}
                >
                  <IoArrowDown />
                </Button>
                <Button
                  isIconOnly
                  size="sm"
                  variant="light"
                  color="danger"
                  aria-label={t('common.delete')}
                  onPress={() => setRules((list) => list.filter((_, i) => i !== index))}
                >
                  <IoTrashOutline />
                </Button>
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-2 rounded-medium border border-divider p-3">
            <span className="text-sm">{t('rules.userRules.add')}</span>
            <div className="flex flex-wrap gap-2">
              <Select
                size="sm"
                className="w-44"
                aria-label={t('rules.userRules.type')}
                label={t('rules.userRules.type')}
                selectedKeys={[draft.type]}
                disallowEmptySelection
                onSelectionChange={(keys) => {
                  const type = Array.from(keys)[0] as UserRuleType | undefined
                  if (type) setDraft((d) => ({ ...d, type }))
                }}
              >
                {USER_RULE_TYPES.map((type) => (
                  <SelectItem key={type}>{type}</SelectItem>
                ))}
              </Select>
              <Input
                size="sm"
                className="min-w-48 flex-1"
                label={t('rules.userRules.payload')}
                placeholder={t(`rules.userRules.placeholder.${draft.type}`)}
                value={draft.payload}
                isInvalid={touched && !!draftError && draftError !== 'emptyTarget'}
                errorMessage={
                  touched && draftError ? t(`rules.userRules.error.${draftError}`) : undefined
                }
                onValueChange={(payload) => setDraft((d) => ({ ...d, payload }))}
                onKeyDown={(e) => e.key === 'Enter' && addRule()}
              />
              <Select
                size="sm"
                className="w-48"
                aria-label={t('rules.userRules.target')}
                label={t('rules.userRules.target')}
                selectedKeys={[draft.target]}
                disallowEmptySelection
                onSelectionChange={(keys) => {
                  const target = Array.from(keys)[0] as string | undefined
                  if (target) setDraft((d) => ({ ...d, target }))
                }}
              >
                {targets.map((name) => (
                  <SelectItem key={name}>{name}</SelectItem>
                ))}
              </Select>
            </div>
            <div className="flex items-center justify-between">
              {isIpRuleType(draft.type) ? (
                <Switch
                  size="sm"
                  isSelected={!!draft.noResolve}
                  onValueChange={(noResolve) => setDraft((d) => ({ ...d, noResolve }))}
                >
                  <span className="text-sm">no-resolve</span>
                </Switch>
              ) : (
                <span />
              )}
              <Button size="sm" color="primary" variant="flat" onPress={addRule}>
                {t('rules.userRules.add')}
              </Button>
            </div>
          </div>
        </ModalBody>
        <ModalFooter>
          <Button size="sm" variant="light" isDisabled={saving} onPress={onClose}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" color="primary" isLoading={saving} isDisabled={loading} onPress={save}>
            {t('common.save')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  )
}

export default UserRulesModal
