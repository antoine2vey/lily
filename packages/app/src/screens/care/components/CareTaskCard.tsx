import { MaterialIcons } from '@expo/vector-icons'
import type { CareType, PlantSharer } from '@lily/shared'
import { Match, Option, pipe } from 'effect'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Pressable, Text, View } from 'react-native'
import { AnimatedImage } from '@/components/AnimatedImage'
import { Badge } from '@/components/Badge'
import { useIconColors } from '@/hooks/useIconColors'
import {
  type CareTypeConfig,
  getCareTypeConfig,
} from '@/screens/care/components/care-type-config'
import { OwnerBadge } from '@/screens/care/components/OwnerBadge'
import { UndoButton } from '@/screens/care/components/UndoButton'

interface CareTaskCardProps {
  task: {
    id: string
    plantId: string
    plantName: string
    plantImageUrl: string | null
    type: CareType
    completed: boolean
    dueDate: Date
    roomName?: string | null
    roomIcon?: string | null
    sharedBy?: PlantSharer | null
  }
  onCardPress: () => void
  onPlantPhotoPress: () => void
  onUndo?: () => void
  overdue?: boolean
  /** Server-computed signed day offset in the user's timezone; negative when overdue. */
  dueDayOffset?: number
  compact?: boolean
  isPendingCompletion?: boolean
  /** When the undo countdown began, in epoch milliseconds. */
  undoStartedAt?: number | undefined
}

type TaskConfig = CareTypeConfig

const getTaskConfig = getCareTypeConfig

const getTaskBadgeLabel = (
  labelKey: TaskConfig['labelKey'],
  t: TFunction
): string => t(`types.${labelKey}.badge`)

export function CareTaskCard({
  task,
  onCardPress,
  onPlantPhotoPress,
  onUndo,
  overdue = false,
  dueDayOffset,
  compact = false,
  isPendingCompletion = false,
  undoStartedAt,
}: CareTaskCardProps) {
  const { t } = useTranslation('care')
  const iconColors = useIconColors()
  const config = getTaskConfig(task.type, iconColors)

  const containerClass = pipe(
    Match.value({ overdue, isPendingCompletion }),
    Match.when(
      { isPendingCompletion: true },
      () => 'flex-row items-center p-3 rounded-xl mb-2 border border-primary'
    ),
    Match.when(
      { overdue: true },
      () =>
        'flex-row items-center p-3 rounded-xl mb-2 bg-surface dark:bg-surface-dark border border-coral active:opacity-90'
    ),
    Match.orElse(
      () =>
        'flex-row items-center p-3 rounded-xl mb-2 bg-surface dark:bg-surface-dark active:opacity-90'
    )
  )

  const imageUri = pipe(
    Option.fromNullishOr(task.plantImageUrl),
    Option.getOrUndefined
  )

  const isCompleted = task.completed || isPendingCompletion

  const daysLate = pipe(
    Option.fromNullishOr(dueDayOffset),
    Option.filter(() => overdue && !isPendingCompletion),
    Option.filter((offset) => offset < 0),
    Option.map(Math.abs)
  )

  return (
    <Pressable
      onPress={isPendingCompletion ? undefined : onCardPress}
      className={containerClass}
      disabled={isPendingCompletion}
    >
      <Pressable
        onPress={(e) => {
          e.stopPropagation()
          onPlantPhotoPress()
        }}
        hitSlop={{ top: 5, bottom: 5, left: 5, right: 5 }}
      >
        <AnimatedImage
          source={{ uri: imageUri }}
          className={`${compact ? 'w-10 h-10' : 'w-12 h-12'} bg-border`}
          rounded
        />
        {task.sharedBy && (
          <OwnerBadge name={task.sharedBy.name} image={task.sharedBy.image} />
        )}
      </Pressable>
      <View className="flex-1 ml-3">
        <View className="flex-row items-center gap-1.5">
          <Text
            className={`${compact ? 'text-sm' : 'text-base'} font-medium text-text-primary dark:text-white`}
            numberOfLines={1}
          >
            {task.plantName}
          </Text>
          {task.roomName && (
            <View className="flex-row items-center gap-0.5">
              <Text className="text-xs">{task.roomIcon}</Text>
              <Text className="text-xs text-text-muted dark:text-slate-400">
                {task.roomName}
              </Text>
            </View>
          )}
        </View>
        <View className="flex-row items-center gap-1.5 mt-1">
          <Badge
            label={getTaskBadgeLabel(config.labelKey, t)}
            variant={overdue ? 'error' : 'info'}
            size="sm"
            icon={
              <MaterialIcons
                name={config.icon}
                size={10}
                color={overdue ? iconColors.coral : config.color}
              />
            }
          />
          {Option.match(daysLate, {
            onNone: () => null,
            onSome: (count) => (
              <Badge
                label={t('task.daysLate', { count })}
                variant="error"
                size="sm"
              />
            ),
          })}
        </View>
      </View>
      {isPendingCompletion && onUndo ? (
        <UndoButton onUndo={onUndo} startedAt={undoStartedAt} />
      ) : (
        <View className="w-10 h-10 items-center justify-center">
          <MaterialIcons
            name={isCompleted ? 'check-circle' : 'radio-button-unchecked'}
            size={28}
            color={isCompleted ? iconColors.primary : iconColors.border}
          />
        </View>
      )}
    </Pressable>
  )
}
