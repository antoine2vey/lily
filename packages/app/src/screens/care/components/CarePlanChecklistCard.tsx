import { MaterialIcons } from '@expo/vector-icons'
import {
  type CareDay,
  CareDays,
  formatShortDate,
  parseApiDate,
  type ZoneName,
} from '@lily/shared'
import type { CarePlan, CarePlanStep } from '@lily/shared/care-plan'
import { Array, DateTime, Match, Option, pipe } from 'effect'
import { useTranslation } from 'react-i18next'
import { Pressable, Text, View } from 'react-native'
import { AnimatedImage } from '@/components/AnimatedImage'
import { Badge } from '@/components/Badge'
import { useIconColors } from '@/hooks/useIconColors'
import { getCareTypeConfig } from '@/screens/care/components/care-type-config'
import { UndoButton } from '@/screens/care/components/UndoButton'
import { getDeviceTimezone } from '@/utils/notifications'

interface CarePlanChecklistCardProps {
  plan: CarePlan
  /** Show the plant avatar + name in the header (Care tab). */
  showPlant?: boolean
  pendingStepIds: ReadonlySet<string>
  /** When each pending step's countdown began, in epoch milliseconds. */
  pendingStartedAt?: ReadonlyMap<string, number> | undefined
  onStepPress: (step: CarePlanStep) => void
  onStepUndo: (stepId: string) => void
  onStepLongPress?: (step: CarePlanStep) => void
  onDeletePlan?: () => void
  onPlantPress?: () => void
}

type DueState = 'none' | 'overdue' | 'today' | 'future'

/**
 * `step.dueDate` is the local midnight that starts the due day, so the day is
 * read back in a zone. The device zone is also the one `formatShortDate`
 * prints the date in.
 */
const dueStateOf = (
  step: CarePlanStep,
  today: CareDay,
  timezone: ZoneName
): DueState =>
  pipe(
    Option.fromNullishOr(step.dueDate),
    Option.flatMap(parseApiDate),
    Option.map((due) =>
      CareDays.daysBetween(today, CareDays.of(due, timezone))
    ),
    Option.match({
      onNone: (): DueState => 'none',
      onSome: (days): DueState =>
        pipe(
          Match.value(days),
          Match.when(
            (d) => d < 0,
            (): DueState => 'overdue'
          ),
          Match.when(0, (): DueState => 'today'),
          Match.orElse((): DueState => 'future')
        ),
    })
  )

export function CarePlanChecklistCard({
  plan,
  showPlant = false,
  pendingStepIds,
  pendingStartedAt,
  onStepPress,
  onStepUndo,
  onStepLongPress,
  onDeletePlan,
  onPlantPress,
}: CarePlanChecklistCardProps) {
  const { t, i18n } = useTranslation('care')
  const iconColors = useIconColors()
  const timezone = getDeviceTimezone()
  const today = CareDays.today(timezone, DateTime.nowUnsafe())

  const doneCount = Array.length(
    Array.filter(plan.steps, (s) =>
      Option.isSome(Option.fromNullishOr(s.completedAt))
    )
  )
  const totalCount = Array.length(plan.steps)

  const renderDueLabel = (step: CarePlanStep) => {
    const state = dueStateOf(step, today, timezone)
    const isDone = Option.isSome(Option.fromNullishOr(step.completedAt))
    if (state === 'none' || isDone) return null
    const label = pipe(
      Match.value(state),
      Match.when('overdue', () => t('plans.overdue')),
      Match.when('today', () => t('plans.dueToday')),
      Match.when('future', () =>
        t('plans.due', {
          date: pipe(
            Option.fromNullishOr(step.dueDate),
            Option.flatMap(parseApiDate),
            Option.map((d) => formatShortDate(d, i18n.language)),
            Option.getOrElse(() => '')
          ),
        })
      ),
      Match.exhaustive
    )
    return (
      <Text
        className={`text-xs ml-2 ${state === 'overdue' ? 'text-coral' : 'text-text-muted dark:text-slate-400'}`}
      >
        {label}
      </Text>
    )
  }

  return (
    <View
      testID={`care-plan-${plan.id}`}
      className="rounded-2xl p-4 mb-3 bg-surface dark:bg-surface-dark"
    >
      <View className="flex-row items-center mb-3">
        {showPlant && (
          <Pressable
            onPress={onPlantPress}
            hitSlop={{ top: 5, bottom: 5, left: 5, right: 5 }}
          >
            <AnimatedImage
              source={{
                uri: pipe(
                  Option.fromNullishOr(plan.plantImageUrl),
                  Option.getOrUndefined
                ),
              }}
              className="w-10 h-10 bg-border"
              rounded
            />
          </Pressable>
        )}
        <View className={`flex-1 ${showPlant ? 'ml-3' : ''}`}>
          {showPlant && (
            <Text
              className="text-xs uppercase font-medium text-text-muted dark:text-slate-400"
              numberOfLines={1}
            >
              {plan.plantName}
            </Text>
          )}
          <Text
            className="text-base font-semibold text-text-primary dark:text-white"
            numberOfLines={2}
          >
            {plan.title}
          </Text>
          <Text className="text-xs mt-0.5 text-text-muted dark:text-slate-400">
            {t('plans.progress', { done: doneCount, total: totalCount })}
            {' · '}
            {t('plans.fromLily')}
          </Text>
        </View>
        {onDeletePlan && (
          <Pressable
            testID={`care-plan-${plan.id}-delete`}
            onPress={onDeletePlan}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            className="ml-2"
          >
            <MaterialIcons
              name="delete-outline"
              size={20}
              color={iconColors.muted}
            />
          </Pressable>
        )}
      </View>

      <View className="gap-1">
        {Array.map(plan.steps, (step) => {
          const isDone = Option.isSome(Option.fromNullishOr(step.completedAt))
          const isPending = pendingStepIds.has(step.id)
          const careConfig = pipe(
            Option.fromNullishOr(step.careType),
            Option.map((type) => getCareTypeConfig(type, iconColors)),
            Option.getOrUndefined
          )
          return (
            <Pressable
              key={step.id}
              testID={`care-plan-step-${step.id}`}
              onPress={isPending ? undefined : () => onStepPress(step)}
              onLongPress={
                onStepLongPress ? () => onStepLongPress(step) : undefined
              }
              disabled={isPending}
              className={`flex-row items-center py-2 px-2 rounded-xl ${isPending ? 'border border-primary' : 'active:bg-surface-tinted dark:active:bg-slate-700'}`}
            >
              <View className="w-8 h-8 items-center justify-center">
                <MaterialIcons
                  name={
                    isDone || isPending
                      ? 'check-circle'
                      : 'radio-button-unchecked'
                  }
                  size={24}
                  color={
                    isDone || isPending ? iconColors.primary : iconColors.border
                  }
                />
              </View>
              <View className="flex-1 ml-2">
                <Text
                  className={`text-sm font-medium ${isDone ? 'line-through text-text-muted dark:text-slate-500' : 'text-text-primary dark:text-white'}`}
                >
                  {step.title}
                </Text>
                {step.description && !isDone && (
                  <Text className="text-xs mt-0.5 text-text-muted dark:text-slate-400">
                    {step.description}
                  </Text>
                )}
                {(careConfig ||
                  dueStateOf(step, today, timezone) !== 'none') && (
                  <View className="flex-row items-center mt-1">
                    {careConfig && (
                      <Badge
                        label={t(`types.${careConfig.labelKey}.badge`)}
                        variant="info"
                        size="sm"
                        icon={
                          <MaterialIcons
                            name={careConfig.icon}
                            size={10}
                            color={careConfig.color}
                          />
                        }
                      />
                    )}
                    {renderDueLabel(step)}
                  </View>
                )}
              </View>
              {isPending && (
                <UndoButton
                  onUndo={() => onStepUndo(step.id)}
                  startedAt={pendingStartedAt?.get(step.id)}
                />
              )}
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}
