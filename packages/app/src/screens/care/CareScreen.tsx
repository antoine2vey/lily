import { MaterialIcons } from '@expo/vector-icons'
import {
  CARE_TASK_UNDO_TIMEOUT_MS,
  type CareTask,
  type CareType,
  formatDateHeader,
  formatPlainDateWeekday,
} from '@lily/shared'
import { Array, DateTime, Match, Option, pipe } from 'effect'
import { router } from 'expo-router'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, Text, View } from 'react-native'
import Animated, { FadeIn } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { toast } from 'sonner-native'
import { ConfirmationModal } from '@/components/ConfirmationModal'
import { EmptyState } from '@/components/EmptyState'
import { PullToRefresh } from '@/components/PullToRefresh'
import { SectionHeader } from '@/components/SectionHeader'
import { useTabBarInset } from '@/contexts/TabBarInsetContext'
import { useCarePlanStepActions } from '@/hooks/useCarePlanStepActions'
import { useCarePlans } from '@/hooks/useCarePlans'
import { useCareTasks } from '@/hooks/useCareTasks'
import { useCompleteTask } from '@/hooks/useCompleteTask'
import { useDelayedLoading } from '@/hooks/useDelayedLoading'
import { useIconColors } from '@/hooks/useIconColors'
import { useSkipWaitingPreference } from '@/hooks/useSkipWaitingPreference'
import { useVacation } from '@/hooks/useVacation'
import {
  type CareRow,
  careRowKey,
  careRows,
  type TaskSection,
} from '@/screens/care/care-rows'
import { CareContentSkeleton } from '@/screens/care/components/CareContentSkeleton'
import { CarePlansSection } from '@/screens/care/components/CarePlansSection'
import { CareTaskCard } from '@/screens/care/components/CareTaskCard'
import { DelegatedTasksSection } from '@/screens/care/components/DelegatedTasksSection'
import { SkipWaitingToggle } from '@/screens/care/components/SkipWaitingToggle'

const NO_TASKS: ReadonlyArray<CareTask> = []

interface FutureTaskModalState {
  visible: boolean
  task: CareTask | null
  daysUntilDue: number
}

const formatDate = (
  dateTime: DateTime.DateTime,
  locale?: Intl.LocalesArgument
): string => formatDateHeader(dateTime, locale)

export function CareScreen() {
  const { t, i18n } = useTranslation(['care', 'vacation'])
  const iconColors = useIconColors()
  const insets = useSafeAreaInsets()
  const tabBarInset = useTabBarInset()
  const { data: tasks, isLoading, isRefetching, refetch } = useCareTasks()
  const { data: carePlans } = useCarePlans()
  const { data: vacation } = useVacation()
  const { mutate: completeTask } = useCompleteTask()
  const { skipWaiting, setSkipWaiting } = useSkipWaitingPreference()
  // Held here, not in the plans row: the list unmounts rows that scroll out
  // of its window, and a countdown must keep running when that happens.
  const stepActions = useCarePlanStepActions()
  const today = DateTime.nowUnsafe()

  const [pendingTaskIds, setPendingTaskIds] = useState<Set<string>>(new Set())
  const pendingTimeouts = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  )
  const pendingStartedAt = useRef<Map<string, number>>(new Map())
  const [futureTaskModal, setFutureTaskModal] = useState<FutureTaskModalState>({
    visible: false,
    task: null,
    daysUntilDue: 0,
  })

  const handlePlantPhotoPress = (plantId: string) => {
    router.push(`/plant/${plantId}`)
  }

  const handleCompleteTaskApi = (
    taskId: string,
    plantId: string,
    type: CareType
  ) => {
    completeTask({ taskId, plantId, type })
  }

  const handleUndo = (taskId: string) => {
    const timeout = pendingTimeouts.current.get(taskId)
    if (timeout) {
      clearTimeout(timeout)
      pendingTimeouts.current.delete(taskId)
    }
    pendingStartedAt.current.delete(taskId)
    setPendingTaskIds((prev) => {
      const next = new Set(prev)
      next.delete(taskId)
      return next
    })
  }

  const handleImmediateComplete = (task: CareTask) => {
    // Power-user mode: bypass the undo countdown and complete immediately.
    if (skipWaiting) {
      handleCompleteTaskApi(task.id, task.plantId, task.type)
      toast.success(`${task.plantName} ${t(`types.${task.type}.completed`)}!`)
      return
    }

    pendingStartedAt.current.set(
      task.id,
      DateTime.toEpochMillis(DateTime.nowUnsafe())
    )
    setPendingTaskIds((prev) => new Set(prev).add(task.id))

    const timeoutId = setTimeout(() => {
      handleCompleteTaskApi(task.id, task.plantId, task.type)
      toast.success(`${task.plantName} ${t(`types.${task.type}.completed`)}!`)
      pendingTimeouts.current.delete(task.id)
      pendingStartedAt.current.delete(task.id)
      setPendingTaskIds((prev) => {
        const next = new Set(prev)
        next.delete(task.id)
        return next
      })
    }, CARE_TASK_UNDO_TIMEOUT_MS)
    pendingTimeouts.current.set(task.id, timeoutId)
  }

  const handleCardPress = (task: CareTask, section: TaskSection) => {
    pipe(
      Match.value(section),
      Match.when('upcoming', () => {
        setFutureTaskModal({
          visible: true,
          task,
          daysUntilDue: task.dueDayOffset,
        })
      }),
      Match.when('overdue', () => handleImmediateComplete(task)),
      Match.when('today', () => handleImmediateComplete(task)),
      Match.exhaustive
    )
  }

  const handleConfirmFutureTask = () => {
    if (futureTaskModal.task) {
      handleCompleteTaskApi(
        futureTaskModal.task.id,
        futureTaskModal.task.plantId,
        futureTaskModal.task.type
      )
    }
    setFutureTaskModal({ visible: false, task: null, daysUntilDue: 0 })
  }

  const handleCancelFutureTask = () => {
    setFutureTaskModal({ visible: false, task: null, daysUntilDue: 0 })
  }

  const isInitialLoading = isLoading && !tasks
  const showSkeleton = useDelayedLoading(isInitialLoading)

  const tasksOf = (list: ReadonlyArray<CareTask> | undefined) =>
    Option.getOrElse(Option.fromNullishOr(list), () => NO_TASKS)
  const overdueTasks = tasksOf(tasks?.overdue)
  const todayTasks = tasksOf(tasks?.today)
  const upcomingTasks = tasksOf(tasks?.upcoming)
  const planCount = pipe(
    Option.fromNullishOr(carePlans?.items),
    Option.map(Array.length),
    Option.getOrElse(() => 0)
  )
  const totalTasks =
    Array.length(overdueTasks) +
    Array.length(todayTasks) +
    Array.length(upcomingTasks) +
    planCount

  const rows = useMemo(
    () =>
      careRows({
        overdue: overdueTasks,
        today: todayTasks,
        upcoming: upcomingTasks,
        hasPlans: planCount > 0,
      }),
    [overdueTasks, todayTasks, upcomingTasks, planCount]
  )

  // Re-render the rows when a task or a plan step starts or ends its countdown.
  const pendingRows = useMemo(
    () => [pendingTaskIds, stepActions.pendingStepIds],
    [pendingTaskIds, stepActions.pendingStepIds]
  )

  const sectionTitle = (section: TaskSection) => t(`screen.sections.${section}`)

  const renderRow = ({ item, index }: { item: CareRow; index: number }) =>
    pipe(
      Match.value(item),
      Match.tag('Heading', ({ section, count }) =>
        section === 'overdue' ? (
          <View
            className={`flex-row items-center mb-3 ${index === 0 ? '' : 'mt-6'}`}
          >
            <SectionHeader title={sectionTitle(section)} />
            <View className="ml-2 px-2 py-0.5 rounded-full bg-coral">
              <Text className="text-xs font-semibold text-white">{count}</Text>
            </View>
          </View>
        ) : (
          <View className={`mb-3 ${index === 0 ? '' : 'mt-6'}`}>
            <SectionHeader title={sectionTitle(section)} />
          </View>
        )
      ),
      Match.tag('Day', ({ dayKey, first }) => (
        <Text
          className={`text-xs uppercase mb-2 font-medium text-text-muted dark:text-slate-400 ${first ? '' : 'mt-4'}`}
        >
          {formatPlainDateWeekday(dayKey, i18n.language)}
        </Text>
      )),
      Match.tag('Task', ({ task, section }) => (
        <CareTaskCard
          task={task}
          onCardPress={() => handleCardPress(task, section)}
          onPlantPhotoPress={() => handlePlantPhotoPress(task.plantId)}
          onUndo={() => handleUndo(task.id)}
          overdue={section === 'overdue'}
          dueDayOffset={task.dueDayOffset}
          isPendingCompletion={pendingTaskIds.has(task.id)}
          undoStartedAt={pendingStartedAt.current.get(task.id)}
        />
      )),
      Match.tag('Plans', () => (
        <View className={index === 0 ? '' : 'mt-6'}>
          <CarePlansSection stepActions={stepActions} />
        </View>
      )),
      Match.exhaustive
    )

  return (
    <View
      testID="care-screen"
      className="flex-1 bg-background dark:bg-background-dark"
      style={{ paddingTop: insets.top }}
    >
      <View className="px-6 pt-4 pb-4 flex-row items-center justify-between">
        <View className="flex-1">
          <Text className="text-2xl font-bold tracking-tight text-text-primary dark:text-white">
            {t('screen.title')}
          </Text>
          <Text className="text-xs uppercase mt-1 font-medium text-text-muted dark:text-slate-400">
            {t('screen.todayDate', {
              date: formatDate(today, i18n.language),
            })}
          </Text>
        </View>
        <SkipWaitingToggle value={skipWaiting} onValueChange={setSkipWaiting} />
      </View>

      <PullToRefresh isRefreshing={isRefetching} onRefresh={refetch}>
        {(scrollHandler) =>
          showSkeleton ? (
            <Animated.ScrollView
              className="flex-1 px-6"
              contentContainerStyle={{
                flexGrow: 1,
                paddingBottom: tabBarInset,
              }}
              showsVerticalScrollIndicator={false}
              onScroll={scrollHandler}
              scrollEventThrottle={16}
            >
              <Animated.View entering={FadeIn.duration(300)}>
                <CareContentSkeleton />
              </Animated.View>
            </Animated.ScrollView>
          ) : isInitialLoading ? null : (
            <Animated.View entering={FadeIn.duration(300)} className="flex-1">
              <Animated.FlatList
                testID="care-list"
                data={rows}
                renderItem={renderRow}
                keyExtractor={careRowKey}
                extraData={pendingRows}
                initialNumToRender={12}
                windowSize={5}
                className="flex-1 px-6"
                contentContainerStyle={{
                  flexGrow: 1,
                  paddingBottom: tabBarInset,
                }}
                showsVerticalScrollIndicator={false}
                onScroll={scrollHandler}
                scrollEventThrottle={16}
                ListHeaderComponentStyle={
                  totalTasks === 0 ? { flexGrow: 1 } : undefined
                }
                ListHeaderComponent={
                  <>
                    {vacation?.status === 'active' && (
                      <Pressable
                        onPress={() => router.push('/vacation-mode')}
                        className="flex-row items-center rounded-2xl p-4 mb-4 bg-primary-tint dark:bg-primary/20 border border-primary/30 active:opacity-80"
                      >
                        <MaterialIcons
                          name="beach-access"
                          size={22}
                          color={iconColors.primary}
                        />
                        <Text className="flex-1 ml-3 text-sm font-medium text-text-primary dark:text-white">
                          {t('vacation:banner.active')}
                        </Text>
                        <MaterialIcons
                          name="chevron-right"
                          size={20}
                          color={iconColors.primary}
                        />
                      </Pressable>
                    )}
                    {totalTasks === 0 && <EmptyState kind="careAllCaughtUp" />}
                  </>
                }
                ListFooterComponent={<DelegatedTasksSection />}
              />
            </Animated.View>
          )
        }
      </PullToRefresh>

      <ConfirmationModal
        visible={futureTaskModal.visible}
        title={t('screen.completeEarly.title')}
        message={t('screen.completeEarly.message', {
          count: futureTaskModal.daysUntilDue,
        })}
        confirmLabel={t('screen.completeEarly.confirm')}
        cancelLabel={t('screen.completeEarly.cancel')}
        onConfirm={handleConfirmFutureTask}
        onCancel={handleCancelFutureTask}
        icon={
          <MaterialIcons name="schedule" size={28} color={iconColors.warning} />
        }
      />
    </View>
  )
}
