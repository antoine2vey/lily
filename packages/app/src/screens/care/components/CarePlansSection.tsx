import { MaterialIcons } from '@expo/vector-icons'
import type { CarePlan, CarePlanStep } from '@lily/shared/care-plan'
import { Array, Option, pipe } from 'effect'
import { router } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { View } from 'react-native'
import { ConfirmationModal } from '@/components/ConfirmationModal'
import { SectionHeader } from '@/components/SectionHeader'
import {
  useDeleteCarePlan,
  useDeleteCarePlanStep,
} from '@/hooks/useCarePlanMutations'
import type { CarePlanStepActions } from '@/hooks/useCarePlanStepActions'
import { useCarePlans } from '@/hooks/useCarePlans'
import { useIconColors } from '@/hooks/useIconColors'
import { CarePlanChecklistCard } from '@/screens/care/components/CarePlanChecklistCard'

type PendingDeletion =
  | { _tag: 'None' }
  | { _tag: 'Plan'; plan: CarePlan }
  | { _tag: 'Step'; plan: CarePlan; step: CarePlanStep }

interface CarePlansSectionProps {
  /**
   * The step countdowns, owned by the screen: this section is a row of a
   * virtualized list, and a countdown must outlive the row scrolling away.
   */
  stepActions: CarePlanStepActions
}

/** Accepted AI care plans, one checklist card per plan. */
export function CarePlansSection({ stepActions }: CarePlansSectionProps) {
  const { t } = useTranslation('care')
  const iconColors = useIconColors()
  const { data } = useCarePlans()
  const { pendingStepIds, pendingStartedAt, toggleStep, undoStep } = stepActions
  const deletePlan = useDeleteCarePlan()
  const deleteStep = useDeleteCarePlanStep()
  const [pendingDeletion, setPendingDeletion] = useState<PendingDeletion>({
    _tag: 'None',
  })

  const plans = pipe(
    Option.fromNullishOr(data?.items),
    Option.getOrElse(() => [] as ReadonlyArray<CarePlan>)
  )

  if (!Array.isReadonlyArrayNonEmpty(plans)) return null

  const closeModal = () => setPendingDeletion({ _tag: 'None' })

  const confirmDeletion = () => {
    if (pendingDeletion._tag === 'Plan') {
      deletePlan.mutate({ params: { planId: pendingDeletion.plan.id } })
    }
    if (pendingDeletion._tag === 'Step') {
      deleteStep.mutate({
        params: {
          planId: pendingDeletion.plan.id,
          stepId: pendingDeletion.step.id,
        },
      })
    }
    closeModal()
  }

  const modalKey = pendingDeletion._tag === 'Step' ? 'deleteStep' : 'deletePlan'

  return (
    <View testID="care-plans-section">
      <SectionHeader title={t('plans.section')} />
      <View className="mt-3">
        {Array.map(plans, (plan) => (
          <CarePlanChecklistCard
            key={plan.id}
            plan={plan}
            showPlant
            pendingStepIds={pendingStepIds}
            pendingStartedAt={pendingStartedAt}
            onStepPress={(step) => toggleStep(plan, step)}
            onStepUndo={undoStep}
            onStepLongPress={(step) =>
              setPendingDeletion({ _tag: 'Step', plan, step })
            }
            onDeletePlan={() => setPendingDeletion({ _tag: 'Plan', plan })}
            onPlantPress={() => router.push(`/plant/${plan.plantId}`)}
          />
        ))}
      </View>

      <ConfirmationModal
        visible={pendingDeletion._tag !== 'None'}
        title={t(`plans.${modalKey}.title`)}
        message={t(`plans.${modalKey}.message`)}
        confirmLabel={t(`plans.${modalKey}.confirm`)}
        cancelLabel={t(`plans.${modalKey}.cancel`)}
        onConfirm={confirmDeletion}
        onCancel={closeModal}
        icon={
          <MaterialIcons
            name="delete-outline"
            size={28}
            color={iconColors.coral}
          />
        }
      />
    </View>
  )
}
