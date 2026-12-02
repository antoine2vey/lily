import { type Held, takesASlot } from '@lily/api/contexts/canopy/domain/canopy'
import {
  dissolve,
  type LeaveOutcome,
  type LeaverNotices,
  leave,
  removeMember,
} from '@lily/api/contexts/canopy/domain/endings'
import {
  declineInvitation,
  Entry,
  invite,
  join,
  withdrawInvitation,
} from '@lily/api/contexts/canopy/domain/entry'
import { CanopyTopic } from '@lily/api/contexts/canopy/domain/events'
import {
  hashInviteToken,
  newInviteToken,
} from '@lily/api/contexts/canopy/domain/invitation'
import {
  setMute,
  sharePlant,
  unsharePlant,
} from '@lily/api/contexts/canopy/domain/moves'
import {
  createCanopy,
  createLink,
  revokeLink,
  updateCanopy,
} from '@lily/api/contexts/canopy/domain/settings'
import {
  type CanopyChanges,
  Notice,
  type Placement,
  type Refusal,
  RoomMove,
} from '@lily/api/contexts/canopy/domain/vocabulary'
import { CanopyStore } from '@lily/api/contexts/canopy/store'
import {
  Find,
  InvitationScope,
  type LockPlan,
  lockPlan,
  PlantScope,
  RoomScope,
} from '@lily/api/contexts/canopy/store/lock-plan'
import { Outbox } from '@lily/api/kernel/outbox'
import { Actor, type PlantPermit } from '@lily/api/kernel/permit'
import { type RefusalTable, refusals } from '@lily/api/kernel/refusals'
import { servicesOf } from '@lily/api/kernel/services'
import {
  commandsOf,
  type Transaction,
  transact,
} from '@lily/api/kernel/transact'
import { DelegationRepository } from '@lily/api/repositories/delegation.repository'
import { NotificationRepository } from '@lily/api/repositories/notification.repository'
import { NotificationDelivery } from '@lily/api/repositories/notification-delivery.repository'
import {
  dispatchAll,
  recordNotification,
} from '@lily/api/services/helpers/schedule-notification'
import { MessageQueue } from '@lily/api/services/message-queue/service'
import { signedBy } from '@lily/api/services/notification-scheduler/translations/params'
import { LimitChecker } from '@lily/api/services/subscriptions/limit-checker'
import {
  AlreadyInCanopyError,
  CANOPY_INVITE_TTL_DAYS,
  CanopyFullError,
  CanopyId,
  CanopyInviteExpiredError,
  CanopyInviteeAlreadyMemberError,
  CanopyInviteNotFoundError,
  CanopyMemberNotFoundError,
  CanopyNotFoundError,
  type LimitExceededError,
  NotCanopyOwnerError,
  PlantInDelegationError,
  type PlantOwner,
  RoomNotFoundError,
  UnauthorizedError,
  UserNotFoundError,
} from '@lily/shared'
import {
  PlantNotAuthorizedError,
  PlantNotFoundError,
} from '@lily/shared/errors/plant'
import {
  Array,
  Context,
  Data,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
} from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SqlError } from 'effect/sql/SqlError'

interface InCanopy {
  readonly canopyId: CanopyId
}

/**
 * A soft deletion keeps the account row for the grace period. A hard one
 * deletes it, and every notification of the account with it.
 */
export type AccountDeletion = 'soft' | 'hard'

const NOTICES_OF_THE_DELETED = {
  soft: 'drop',
  hard: 'keep',
} as const satisfies Record<AccountDeletion, LeaverNotices>

export type JoinVia = Data.TaggedEnum<{
  /** The token from the join URL, as the joiner sent it. */
  Link: { readonly token: string }
  Invitation: { readonly invitationId: string }
}>
export const JoinVia = Data.taggedEnum<JoinVia>()

export type JoinError =
  | CanopyInviteNotFoundError
  | CanopyInviteExpiredError
  | AlreadyInCanopyError
  | CanopyFullError

/**
 * The one way to change a canopy, its members, links, invitations and mutes,
 * and the one way to change who owns a plant or a room once it exists. Each
 * command takes its locks, applies the rules, writes, records the
 * notifications it owes and publishes what happened, in one transaction.
 */
export class Canopy extends Context.Service<
  Canopy,
  {
    readonly create: (command: {
      readonly by: string
      readonly name: string
    }) => Effect.Effect<InCanopy, AlreadyInCanopyError | UnauthorizedError>
    /** Any member renames. Timezone and location need the owner. */
    readonly update: (command: {
      readonly by: string
      readonly changes: CanopyChanges
    }) => Effect.Effect<InCanopy, CanopyNotFoundError | NotCanopyOwnerError>
    /**
     * The plants the leaver shared go back to them. The earliest joiner
     * succeeds a leaving owner, and the last member dissolves the canopy.
     */
    readonly leave: (command: {
      readonly by: string
    }) => Effect.Effect<LeaveOutcome, CanopyNotFoundError>
    /** The owner only. The plants the member shared go back to them. */
    readonly removeMember: (command: {
      readonly by: string
      readonly target: string
    }) => Effect.Effect<
      InCanopy,
      CanopyNotFoundError | NotCanopyOwnerError | CanopyMemberNotFoundError
    >
    /**
     * The owner only. Each member takes back the plants they shared, the
     * owner takes the rooms and every other plant, and nobody is told.
     */
    readonly dissolve: (command: {
      readonly by: string
    }) => Effect.Effect<void, CanopyNotFoundError | NotCanopyOwnerError>
    /**
     * Account deletion, soft and hard. Takes the user out of their canopy,
     * where the plants they shared stay, and runs `deletion` in the same
     * transaction, once the key of the user, the canopy row and every
     * delegation of the user are locked. A user with no canopy still gets the
     * key, the delegation locks and the deletion.
     *
     * A soft deletion deletes the undelivered notices the user has on the
     * canopy's plants. A hard one locks no notification of the user: the
     * delete of the account in `deletion` takes them all, so a delivery move
     * that holds the account never waits for a row this command deleted.
     *
     * The one command that keeps `SqlError` typed: the account cleanup
     * isolates a failing account by catching it.
     */
    readonly leaveForDeletion: (
      userId: string,
      account: AccountDeletion
    ) => <A, E, R>(
      deletion: Effect.Effect<A, E, R>
    ) => Effect.Effect<A, E | SqlError, Exclude<R, Transaction>>
    /** Any member. Replaces the live link. */
    readonly createLink: (command: {
      readonly by: string
    }) => Effect.Effect<
      { readonly token: string; readonly expiresAt: DateTime.Utc },
      CanopyNotFoundError
    >
    readonly revokeLink: (command: {
      readonly by: string
    }) => Effect.Effect<void, CanopyNotFoundError>
    /**
     * Joining the canopy the joiner is already in succeeds and tells nobody.
     * A direct invitation is spent by the join it admits.
     */
    readonly join: (command: {
      readonly joiner: string
      readonly via: JoinVia
    }) => Effect.Effect<InCanopy, JoinError>
    /**
     * Any member invites an account that can be reached. Sending again while
     * the invitation is open, or within a week of the invitee declining,
     * succeeds and tells nobody.
     */
    readonly invite: (command: {
      readonly by: string
      readonly invitee: string
    }) => Effect.Effect<
      InCanopy,
      | CanopyNotFoundError
      | UserNotFoundError
      | CanopyInviteeAlreadyMemberError
      | CanopyFullError
    >
    /** The sender or the owner. Withdrawing twice succeeds. */
    readonly withdrawInvitation: (command: {
      readonly by: string
      readonly invitationId: string
    }) => Effect.Effect<
      InCanopy,
      CanopyNotFoundError | CanopyInviteNotFoundError
    >
    /** The invitee only, and nobody is told. Declining twice succeeds. */
    readonly declineInvitation: (command: {
      readonly by: string
      readonly invitationId: string
    }) => Effect.Effect<void, CanopyInviteNotFoundError>
    /**
     * The actor's own plant into their canopy. `roomId` is one of the
     * canopy's rooms, and none leaves the plant in no room. No job moves a
     * plant: a permit a job holds answers `PlantNotFoundError`, here and in
     * `unsharePlant`.
     */
    readonly sharePlant: (command: {
      readonly permit: PlantPermit<'share'>
      readonly roomId: Option.Option<string>
    }) => Effect.Effect<
      void,
      | CanopyNotFoundError
      | PlantInDelegationError
      | PlantNotFoundError
      | RoomNotFoundError
      | LimitExceededError
    >
    /**
     * A canopy plant to the actor, as their own. Its sharer may, and the
     * canopy owner may once the sharer is no longer a member.
     */
    readonly unsharePlant: (command: {
      readonly permit: PlantPermit<'unshare'>
      readonly roomId: Option.Option<string>
    }) => Effect.Effect<
      void,
      | CanopyNotFoundError
      | PlantNotFoundError
      | PlantNotAuthorizedError
      | RoomNotFoundError
      | LimitExceededError
    >
    /**
     * The actor stops, or starts again, being reminded of a plant of their
     * canopy. Answers `PlantNotFoundError` once the plant or the actor has
     * left the canopy, and to a job.
     */
    readonly setMute: (command: {
      readonly permit: PlantPermit<'mute'>
      readonly muted: boolean
    }) => Effect.Effect<void, PlantNotFoundError>
    /**
     * Locks `canopyId` and checks that `by` is a member. For the callers that
     * add a plant or a room to a canopy, so the count they read cannot move.
     */
    readonly holdAsMember: (command: {
      readonly by: string
      readonly canopyId: string
    }) => Effect.Effect<void, CanopyNotFoundError | SqlError, Transaction>
  }
>()('canopy/Canopy') {}

const errorOf = {
  NotMember: () => new CanopyNotFoundError(),
  NotOwner: () => new NotCanopyOwnerError(),
  AlreadyInCanopy: ({ canopyName }) => new AlreadyInCanopyError({ canopyName }),
  CreatorGone: () =>
    new UnauthorizedError({ message: 'Authentication failed' }),
  CanopyFull: ({ limit }) => new CanopyFullError({ limit }),
  MemberNotFound: () => new CanopyMemberNotFoundError(),
  InviteNotFound: () => new CanopyInviteNotFoundError(),
  InviteExpired: () => new CanopyInviteExpiredError(),
  InviteeNotFound: ({ userId }) => new UserNotFoundError({ userId }),
  InviteeAlreadyMember: () => new CanopyInviteeAlreadyMemberError(),
  PlantInDelegation: ({ plantId }) => new PlantInDelegationError({ plantId }),
  PlantGone: ({ plantId }) => new PlantNotFoundError({ plantId }),
  PlantNotYours: () => new PlantNotAuthorizedError(),
  RoomNotFound: ({ roomId }) => new RoomNotFoundError({ roomId }),
  OverLimit: ({ error }) => error,
} satisfies RefusalTable<Refusal>

const asError = refusals<Refusal>()(errorOf)

const record = Notice.$match({
  MemberJoined: ({ to, joinerName, canopyName }) =>
    recordNotification(
      'canopy_member_joined',
      to.userId,
      { ...signedBy(joinerName), canopyName },
      to.language,
      {}
    ),
  MemberLeft: ({ to, leaverName, canopyName }) =>
    recordNotification(
      'canopy_member_left',
      to.userId,
      { ...signedBy(leaverName), canopyName },
      to.language,
      {}
    ),
  MemberRemoved: ({ to, canopyName }) =>
    recordNotification(
      'canopy_member_removed',
      to.userId,
      { canopyName },
      to.language,
      {}
    ),
  Invited: ({ to, inviterName, canopyName, invitationId }) =>
    recordNotification(
      'canopy_invitation',
      to.userId,
      { ...signedBy(inviterName), canopyName },
      to.language,
      { invitationId }
    ),
})

const viaAsEntry = JoinVia.$match({
  Link: ({ token }) => ({
    entry: Entry.Link({ tokenHash: hashInviteToken(token) }),
    canopy: Find.ByLink({ tokenHash: hashInviteToken(token) }),
    invitations: InvitationScope.None(),
  }),
  Invitation: ({ invitationId }) => ({
    entry: Entry.Invitation({ invitationId }),
    canopy: Find.ByInvitation({ invitationId }),
    invitations: InvitationScope.One({ invitationId }),
  }),
})

const userOf = (
  permit: PlantPermit<'share' | 'unshare' | 'mute'>
): Effect.Effect<string, PlantNotFoundError> =>
  Actor.$match(permit.actor, {
    User: ({ userId }) => Effect.succeed(userId),
    System: () =>
      Effect.fail(new PlantNotFoundError({ plantId: permit.plantId })),
  })

const movePlan = (by: string, plantId: string, roomId: Option.Option<string>) =>
  lockPlan({
    actor: Option.some(by),
    canopy: Find.OfMember({ userId: by }),
    rooms: Option.match(roomId, {
      onNone: () => RoomScope.None(),
      onSome: (id) => RoomScope.Pin({ roomId: id }),
    }),
    plants: PlantScope.Move({ plantId }),
  })

const ending = (userId: string) =>
  lockPlan({
    canopy: Find.OfMember({ userId }),
    members: 'pin',
    invitations: InvitationScope.All(),
    rooms: RoomScope.OfCanopy(),
    plants: PlantScope.OfCanopy(),
  })

const roomMove = (roomId: Option.Option<string>): Placement =>
  Option.match(roomId, {
    onNone: () => RoomMove.Clear(),
    onSome: (id) => RoomMove.Put({ roomId: id }),
  })

export const CanopyLive = Layer.effect(
  Canopy,
  Effect.gen(function* () {
    const store = yield* CanopyStore
    const delegations = yield* DelegationRepository
    const limits = yield* LimitChecker
    const context = yield* servicesOf(
      Outbox,
      SqlClient.SqlClient,
      NotificationRepository,
      NotificationDelivery,
      MessageQueue
    )
    const sql = yield* SqlClient.SqlClient
    const outbox = yield* Outbox

    const { run, body } = commandsOf(
      {
        topic: CanopyTopic,
        apply: store.apply,
        notices: {
          record: (notice: Notice) => Effect.provide(record(notice), context),
          dispatch: (recorded) =>
            Effect.provide(dispatchAll(recorded), context),
        },
        asError,
      },
      context
    )

    const overLimit = (held: Held, plantId: string, receiver: PlantOwner) =>
      Array.some(
        held.plants,
        (plant) => plant.id === plantId && takesASlot(plant)
      )
        ? limits
            .checkPlantLimit(receiver)
            .pipe(
              Effect.as(Option.none<LimitExceededError>()),
              Effect.catchTag('LimitExceededError', Effect.succeedSome)
            )
        : Effect.succeed(Option.none<LimitExceededError>())

    const informed = <Facts>(
      plan: LockPlan,
      factsUnder: (held: Held) => Effect.Effect<Facts, SqlError>
    ) =>
      Effect.flatMap(store.lockAndLoad(plan), (held) =>
        Effect.map(factsUnder(held), (facts) => ({ held, facts }))
      )

    const ofMember = (userId: string) =>
      lockPlan({ canopy: Find.OfMember({ userId }) })

    return Canopy.of({
      create: ({ by, name }) =>
        Effect.flatMap(DateTime.now, (now) =>
          run(
            'canopy.create',
            store.lockAndLoad(
              lockPlan({ actor: Option.some(by), accounts: [by] })
            ),
            (held) =>
              createCanopy(held, {
                by,
                canopyId: CanopyId.make(crypto.randomUUID()),
                name,
                now,
              })
          )
        ),
      update: ({ by, changes }) =>
        run('canopy.update', store.lockAndLoad(ofMember(by)), (held) =>
          updateCanopy(held, { by, changes })
        ),
      leave: ({ by }) =>
        Effect.flatMap(DateTime.now, (now) =>
          run('canopy.leave', store.lockAndLoad(ending(by)), (held) =>
            leave(held, {
              by,
              plants: 'return',
              notices: 'drop',
              reason: 'left',
              now,
            })
          )
        ),
      removeMember: ({ by, target }) =>
        Effect.flatMap(DateTime.now, (now) =>
          run('canopy.removeMember', store.lockAndLoad(ending(by)), (held) =>
            removeMember(held, { by, target, now })
          )
        ),
      dissolve: ({ by }) =>
        run('canopy.dissolve', store.lockAndLoad(ending(by)), (held) =>
          dissolve(held, { by })
        ),
      leaveForDeletion: (userId, account) => (deletion) =>
        Effect.flatMap(DateTime.now, (now) =>
          transact(
            Effect.andThen(
              body(
                store.lockAndLoad({
                  ...ending(userId),
                  // The plants stay, so no notification of another member is
                  // deleted, and a pin would outlast the purge's photo erasure.
                  members: 'read',
                  actor: Option.some(userId),
                  absenceOf: Option.some(userId),
                  plants: PlantScope.Leaver({ userId }),
                }),
                (held) =>
                  leave(held, {
                    by: userId,
                    plants: 'stay',
                    notices: NOTICES_OF_THE_DELETED[account],
                    reason: 'accountDeleted',
                    now,
                  })
              ).pipe(Effect.catchTag('NotMember', () => Effect.void)),
              deletion
            )
          )
        ).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(Outbox, outbox),
          Effect.withSpan('canopy.leaveForDeletion', {
            attributes: { 'user.id': userId },
          })
        ),
      createLink: ({ by }) =>
        Effect.gen(function* () {
          const { token, tokenHash } = yield* newInviteToken
          const now = yield* DateTime.now
          const expiresAt = DateTime.addDuration(
            now,
            Duration.days(CANOPY_INVITE_TTL_DAYS)
          )
          yield* run(
            'canopy.createLink',
            store.lockAndLoad(ofMember(by)),
            (held) => createLink(held, { by, tokenHash, expiresAt, now })
          )
          return { token, expiresAt }
        }),
      revokeLink: ({ by }) =>
        Effect.flatMap(DateTime.now, (now) =>
          run('canopy.revokeLink', store.lockAndLoad(ofMember(by)), (held) =>
            revokeLink(held, { by, now })
          )
        ),
      join: ({ joiner, via }) => {
        const { entry, canopy, invitations } = viaAsEntry(via)
        return Effect.flatMap(DateTime.now, (now) =>
          run(
            'canopy.join',
            store.lockAndLoad(
              lockPlan({
                actor: Option.some(joiner),
                canopy,
                accounts: [joiner],
                invitations,
              })
            ),
            (held) => join(held, { joiner, via: entry, now })
          )
        )
      },
      invite: ({ by, invitee }) =>
        Effect.flatMap(DateTime.now, (now) =>
          run(
            'canopy.invite',
            store.lockAndLoad(
              lockPlan({
                canopy: Find.OfMember({ userId: by }),
                accounts: [invitee],
                invitations: InvitationScope.OfInvitee({ invitee }),
              })
            ),
            (held) =>
              invite(held, {
                by,
                invitee,
                newInvitationId: crypto.randomUUID(),
                expiresAt: DateTime.addDuration(
                  now,
                  Duration.days(CANOPY_INVITE_TTL_DAYS)
                ),
                now,
              })
          )
        ),
      withdrawInvitation: ({ by, invitationId }) =>
        Effect.flatMap(DateTime.now, (now) =>
          run(
            'canopy.withdrawInvitation',
            store.lockAndLoad(
              lockPlan({
                canopy: Find.OfMember({ userId: by }),
                invitations: InvitationScope.One({ invitationId }),
              })
            ),
            (held) => withdrawInvitation(held, { by, invitationId, now })
          )
        ),
      declineInvitation: ({ by, invitationId }) =>
        Effect.flatMap(DateTime.now, (now) =>
          run(
            'canopy.declineInvitation',
            store.lockAndLoad(
              lockPlan({ invitations: InvitationScope.One({ invitationId }) })
            ),
            (held) => declineInvitation(held, { by, invitationId, now })
          )
        ),
      sharePlant: ({ permit, roomId }) =>
        Effect.flatMap(userOf(permit), (by) =>
          run(
            'canopy.sharePlant',
            informed(movePlan(by, permit.plantId, roomId), (held) =>
              Effect.all({
                inOpenDelegation: delegations.hasOpenDelegationForPlant(
                  permit.plantId
                ),
                overLimit: Option.match(held.canopy, {
                  onNone: () =>
                    Effect.succeed(Option.none<LimitExceededError>()),
                  onSome: (canopy) =>
                    overLimit(held, permit.plantId, {
                      _tag: 'Canopy',
                      canopyId: canopy.id,
                    }),
                }),
              })
            ),
            ({ held, facts }) =>
              sharePlant(held, {
                by,
                plantId: permit.plantId,
                room: roomMove(roomId),
                facts,
              })
          )
        ),
      unsharePlant: ({ permit, roomId }) =>
        Effect.flatMap(userOf(permit), (by) =>
          run(
            'canopy.unsharePlant',
            informed(movePlan(by, permit.plantId, roomId), (held) =>
              Effect.map(
                overLimit(held, permit.plantId, { _tag: 'User', userId: by }),
                (limit) => ({ overLimit: limit })
              )
            ),
            ({ held, facts }) =>
              unsharePlant(held, {
                by,
                plantId: permit.plantId,
                room: roomMove(roomId),
                facts,
              })
          )
        ),
      setMute: ({ permit, muted }) =>
        Effect.flatMap(userOf(permit), (by) =>
          run(
            'canopy.setMute',
            store.lockAndLoad(
              lockPlan({
                canopy: Find.OfMember({ userId: by }),
                plants: PlantScope.Pin({ plantId: permit.plantId }),
              })
            ),
            (held) => setMute(held, { by, plantId: permit.plantId, muted })
          )
        ),
      holdAsMember: ({ by, canopyId }) =>
        Effect.flatMap(store.lockAndLoad(ofMember(by)), (held) =>
          Option.exists(held.canopy, (canopy) => canopy.id === canopyId)
            ? Effect.void
            : Effect.fail(new CanopyNotFoundError())
        ),
    })
  })
)
