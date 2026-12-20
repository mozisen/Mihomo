import BasePage from '@renderer/components/base/base-page'
import RuleItem from '@renderer/components/rules/rule-item'
import UserRulesModal from '@renderer/components/rules/user-rules-modal'
import { Virtuoso } from 'react-virtuoso'
import { useEffect, useMemo, useState } from 'react'
import { Button, Divider, Input } from '@heroui/react'
import { MdOutlineEditNote } from 'react-icons/md'
import { useRules } from '@renderer/hooks/use-rules'
import { includesIgnoreCase } from '@renderer/utils/includes'
import { useTranslation } from 'react-i18next'

const RULES_FILTER_KEY = 'rules-filter'

const Rules: React.FC = () => {
  const { rules, mutate } = useRules()
  const [userRulesOpen, setUserRulesOpen] = useState(false)
  const [filter, setFilter] = useState(() => localStorage.getItem(RULES_FILTER_KEY) || '')
  const { t } = useTranslation()

  useEffect(() => {
    localStorage.setItem(RULES_FILTER_KEY, filter)
  }, [filter])

  const filteredRules = useMemo<IMihomoRulesDetail[]>(() => {
    const entries = rules?.rules || []
    if (filter === '') return entries
    return entries.filter((rule) => {
      return (
        includesIgnoreCase(rule.payload, filter) ||
        includesIgnoreCase(rule.type, filter) ||
        includesIgnoreCase(rule.proxy, filter)
      )
    })
  }, [rules, filter])

  return (
    <BasePage title={t('rules.title')}>
      {userRulesOpen && (
        <UserRulesModal onClose={() => setUserRulesOpen(false)} onSaved={() => mutate()} />
      )}
      <div className="sticky top-0 z-40 bg-background">
        <div className="flex gap-2 p-2">
          <Input
            size="sm"
            value={filter}
            placeholder={t('rules.filter')}
            isClearable
            onValueChange={setFilter}
          />
          <Button
            size="sm"
            variant="flat"
            className="shrink-0"
            startContent={<MdOutlineEditNote className="text-lg" />}
            onPress={() => setUserRulesOpen(true)}
          >
            {t('rules.userRules.button')}
          </Button>
        </div>
        <Divider />
      </div>
      <div className="h-[calc(100vh-100px)] mt-px">
        <Virtuoso
          data={filteredRules}
          itemContent={(i, rule) => (
            <RuleItem
              index={rule.index ?? i}
              type={rule.type}
              payload={rule.payload}
              proxy={rule.proxy}
              size={rule.size}
              extra={rule.extra}
            />
          )}
        />
      </div>
    </BasePage>
  )
}

export default Rules
