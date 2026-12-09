import type { Api } from '@lily/api/api'
import {
  type Authentication,
  type EndpointScope,
  Grant,
} from '@lily/api/services/auth/middleware.types'
import type { Scope } from '@lily/shared/auth'
import { Array, Option, Predicate, pipe, Record } from 'effect'
import type { HttpApi, HttpApiGroup } from 'effect/http-api'

type ApiGroup =
  typeof Api extends HttpApi.HttpApi<string, infer Groups> ? Groups : never

type Guarded<Endpoint> = Endpoint extends {
  readonly '~Middleware': infer Middleware
}
  ? [Authentication] extends [Middleware]
    ? Endpoint
    : never
  : never

type GuardedEndpoint<Group> = Guarded<HttpApiGroup.Endpoints<Group>>

/**
 * The rows that hold a list of scopes, any one of which opens the endpoint.
 * Every other row holds one scope or `'app-only'`.
 */
type ListRow = 'plantCatalog.getPlantCatalog'

/**
 * The scope that opens an endpoint, or a list of scopes any one of which
 * opens it. A connection's challenge names the first.
 */
export type EndpointRow = EndpointScope | Array.NonEmptyReadonlyArray<Scope>

type RowOf<Name extends string> = Name extends ListRow
  ? Array.NonEmptyReadonlyArray<Scope>
  : EndpointScope

/**
 * One row per endpoint behind `Authentication`, by group identifier and then
 * endpoint identifier. `tsc` fails on a guarded endpoint without a row, on
 * a row that names no guarded endpoint, and on a list outside `ListRow`.
 */
type EndpointScopes = {
  readonly [Group in ApiGroup as [GuardedEndpoint<Group>] extends [never]
    ? never
    : Group['identifier']]: {
    readonly [Endpoint in GuardedEndpoint<Group> as Endpoint['identifier']]: RowOf<`${Group['identifier']}.${Endpoint['identifier']}`>
  }
}

/**
 * The scope a `Connection` needs for each endpoint. `'app-only'` means no
 * scope opens the endpoint, which is the answer for every endpoint the scope
 * taxonomy does not name. The app's own token passes every row.
 */
export const ENDPOINT_SCOPES: Readonly<
  Record<string, Readonly<Record<string, EndpointRow>>>
> = {
  auth: {
    getCurrentUser: 'account:read',
    logout: 'app-only',
    setUsername: 'app-only',
  },
  username: {
    checkUsername: 'app-only',
  },
  users: {
    getUserSettings: 'account:read',
    updateUserSettings: 'account:write',
    uploadAvatar: 'app-only',
    deleteAccount: 'app-only',
  },
  plants: {
    getPlants: 'plants:read',
    createPlant: 'plants:write',
    scanCard: 'app-only',
    scanCardMultiple: 'app-only',
    detect: 'app-only',
    aiIdentify: 'photos:write',
    careMultiplePlants: 'app-only',
    getPlant: 'plants:read',
    updatePlant: 'plants:write',
    setPlantImage: 'photos:write',
    deletePlant: 'plants:delete',
    markPlantDead: 'plants:delete',
    revivePlant: 'app-only',
    getPlantPhotos: 'plants:read',
    uploadPlantPhoto: 'app-only',
    deletePlantPhoto: 'app-only',
    carePlant: 'plants:write',
    correctCareDates: 'app-only',
    sharePlant: 'app-only',
    sharePlantWithCanopy: 'app-only',
    unsharePlant: 'app-only',
    mutePlant: 'app-only',
    unmutePlant: 'app-only',
  },
  plantCatalog: {
    // `create_plant` reads the catalog for a species' care. The catalog is
    // Lily's list of species and holds nothing of the user's.
    getPlantCatalog: ['plants:read', 'plants:write'],
  },
  rooms: {
    getRooms: 'plants:read',
    createRoom: 'plants:write',
    updateRoom: 'app-only',
    deleteRoom: 'app-only',
  },
  careLogs: {
    getRecentActivities: 'plants:read',
    getCareLogs: 'plants:read',
    createCareLog: 'app-only',
    getCareLog: 'plants:read',
    updateCareLog: 'app-only',
    deleteCareLog: 'plants:delete',
  },
  careTasks: {
    getCareTasks: 'plants:read',
  },
  carePlans: {
    getCarePlans: 'app-only',
    getPlantCarePlans: 'app-only',
    acceptCarePlan: 'app-only',
    dismissCarePlan: 'app-only',
    deleteCarePlan: 'app-only',
    completeCarePlanStep: 'app-only',
    uncompleteCarePlanStep: 'app-only',
    deleteCarePlanStep: 'app-only',
  },
  notifications: {
    getNotifications: 'app-only',
    getUnreadCount: 'app-only',
    markAllRead: 'app-only',
    markNotificationRead: 'app-only',
    deleteNotification: 'app-only',
  },
  deviceTokens: {
    registerDeviceToken: 'app-only',
    unregisterDeviceToken: 'app-only',
  },
  activityPushTokens: {
    registerStartToken: 'app-only',
    registerActivityToken: 'app-only',
    listDeviceActivities: 'app-only',
    endActivity: 'app-only',
  },
  aiChat: {
    createConversation: 'app-only',
    listConversations: 'app-only',
    listChatStarters: 'app-only',
    listChatSuggestions: 'app-only',
    listChatFollowUps: 'app-only',
    requestChatFollowUps: 'app-only',
    getConversation: 'app-only',
    deleteConversation: 'app-only',
    getConversationMessages: 'app-only',
    streamConversationMessage: 'app-only',
    uploadConversationImage: 'app-only',
  },
  diagnosis: {
    getDiagnoses: 'app-only',
  },
  achievements: {
    getUserAchievements: 'app-only',
    achievementEvents: 'app-only',
    unlockAchievement: 'app-only',
  },
  subscriptions: {
    getCurrentSubscription: 'account:read',
    getTiers: 'app-only',
    redeemGiftCode: 'app-only',
  },
  social: {
    followUser: 'app-only',
    unfollowUser: 'app-only',
    getFollowers: 'app-only',
    getFollowing: 'app-only',
    getUserFollowers: 'app-only',
    getUserFollowing: 'app-only',
    getPublicProfile: 'app-only',
    searchUsers: 'app-only',
    getSuggestedUsers: 'app-only',
    sendNudge: 'app-only',
  },
  delegations: {
    createDelegation: 'app-only',
    respondToDelegation: 'app-only',
    cancelDelegation: 'app-only',
    completeDelegation: 'app-only',
    getDelegation: 'app-only',
    getMyDelegations: 'app-only',
    getDelegatedTasks: 'app-only',
  },
  canopy: {
    createCanopy: 'app-only',
    getMyCanopy: 'app-only',
    updateMyCanopy: 'app-only',
    deleteMyCanopy: 'app-only',
    leaveMyCanopy: 'app-only',
    removeCanopyMember: 'app-only',
    createCanopyInvite: 'app-only',
    revokeCanopyInvite: 'app-only',
    acceptCanopyInvite: 'app-only',
    sendCanopyInvitation: 'app-only',
    withdrawCanopyInvitation: 'app-only',
    getCanopyInvitation: 'app-only',
    acceptCanopyInvitation: 'app-only',
    declineCanopyInvitation: 'app-only',
  },
  vacation: {
    getVacation: 'account:read',
    setVacation: 'account:write',
    cancelVacation: 'account:write',
  },
  weather: {
    getWeather: 'app-only',
    getCareAdjustments: 'app-only',
  },
  knowledge: {
    queryKnowledge: 'knowledge:read',
  },
} satisfies EndpointScopes

/** The scopes that open an endpoint with this row, none for `'app-only'`. */
export const scopesOpening = (row: EndpointRow): ReadonlyArray<Scope> =>
  Predicate.isString(row) ? (row === 'app-only' ? [] : [row]) : row

/**
 * The scope the grant lacks for this endpoint, or none when the grant covers
 * it. An endpoint without a row is refused as `'app-only'`.
 */
export const missingScope = (
  grant: Grant,
  groupIdentifier: string,
  endpointIdentifier: string
): Option.Option<EndpointScope> =>
  Grant.$match(grant, {
    App: () => Option.none(),
    Connection: ({ scopes }) => {
      const opening = pipe(
        Record.get(ENDPOINT_SCOPES, groupIdentifier),
        Option.flatMap(Record.get(endpointIdentifier)),
        Option.map(scopesOpening),
        Option.getOrElse((): ReadonlyArray<Scope> => [])
      )
      return Array.some(opening, (scope) => scopes.has(scope))
        ? Option.none()
        : Option.some(
            Option.getOrElse(
              Array.head(opening),
              (): EndpointScope => 'app-only'
            )
          )
    },
  })
