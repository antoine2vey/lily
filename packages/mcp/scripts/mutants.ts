/**
 * Mutation check for the v1 tools and the rules they lean on. Each
 * mutant rewrites one snippet, runs the tests or the typecheck that own it,
 * and restores the file. A mutant survives when they still pass.
 *
 * Run from the monorepo root, on a clean tree:
 *   bun packages/mcp/scripts/mutants.ts [substring of a mutant name]
 * It exits 1 when the suites fail unmutated, when a mutant survives, or when
 * a snippet no longer matches exactly once.
 */
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: each snippet is source text with its own ${}, not a template.
import { Array, Match, Option, pipe, String } from 'effect'

type Suite =
  | { readonly package: 'mcp' }
  | { readonly package: 'mcp-tsc' }
  | { readonly package: 'api-tsc' }
  | {
      readonly package: 'api' | 'shared'
      readonly files: ReadonlyArray<string>
    }

interface Mutant {
  readonly name: string
  readonly file: string
  readonly from: string
  readonly to: string
  readonly suite: Suite
}

const MCP: Suite = { package: 'mcp' }
const MCP_TSC: Suite = { package: 'mcp-tsc' }
const API_TSC: Suite = { package: 'api-tsc' }
const api = (...files: ReadonlyArray<string>): Suite => ({
  package: 'api',
  files,
})
const shared = (...files: ReadonlyArray<string>): Suite => ({
  package: 'shared',
  files,
})

const TOOLS = 'packages/mcp/src/tools'
const ENDPOINT_SCOPES_TEST =
  'src/__tests__/services/auth/endpoint-scopes.test.ts'
const CONNECTION_WRITES_TEST = 'src/__tests__/http/connection-writes.test.ts'
const VACATION_RULES_TEST =
  'src/__tests__/contexts/absence/vacation-rules.test.ts'
const SET_VACATION_TEST = 'src/__tests__/services/vacation/set-vacation.test.ts'
const CREATE_ROOM_TEST = 'src/__tests__/services/rooms/create-room.test.ts'
const USER_SCHEMA_TEST = 'src/__tests__/user-schema.test.ts'
const REQUEST_BOUNDS_TEST = 'src/__tests__/request-bounds.test.ts'
const CONNECTION_LIMITS_TEST = 'src/__tests__/http/connection-limits.test.ts'

const MUTANTS: ReadonlyArray<Mutant> = [
  {
    name: 'history prints the UTC day of a plant log',
    file: `${TOOLS}/get-care-history.ts`,
    from: 'return `- ${log.careDay}: ${log.type}',
    to: 'return `- ${log.date.toISOString().slice(0, 10)}: ${log.type}',
    suite: MCP,
  },
  {
    name: 'history prints the UTC day of a recent action',
    file: `${TOOLS}/get-care-history.ts`,
    from: '`- ${activity.careDay}: ${activity.type}',
    to: '`- ${activity.date.toISOString().slice(0, 10)}: ${activity.type}',
    suite: MCP,
  },
  {
    name: 'history prints "by null" for a performer without a username',
    file: `${TOOLS}/get-care-history.ts`,
    from: 'Option.flatMap((performer) => Option.fromNullishOr(performer.name)),',
    to: 'Option.map((performer) => `${performer.name}`),',
    suite: MCP,
  },
  {
    name: 'history escapes the performer instead of a code span',
    file: `${TOOLS}/get-care-history.ts`,
    from: '` by ${inlineCode(username)}`',
    to: '` by ${escapeInlineMarkdown(username)}`',
    suite: MCP,
  },
  {
    name: 'history drops the Canopy note from the recent list',
    file: `${TOOLS}/get-care-history.ts`,
    from: '\\n\\n${CANOPY_NOTE}`,',
    to: '`,',
    suite: MCP,
  },
  {
    name: 'account prints the reminder time unescaped',
    file: `${TOOLS}/get-account.ts`,
    from: '${escapeInlineMarkdown(orNotSet(settings.preferredNotificationTime))}',
    to: '${orNotSet(settings.preferredNotificationTime)}',
    suite: MCP,
  },
  {
    name: 'account prints the tier name unescaped',
    file: `${TOOLS}/get-account.ts`,
    from: '`- **Tier**: ${escapeInlineMarkdown(tierConfig.name)}`',
    to: '`- **Tier**: ${tierConfig.name}`',
    suite: MCP,
  },
  {
    name: 'account prints the language as en',
    file: `${TOOLS}/get-account.ts`,
    from: '`- **Language**: ${settings.language}`',
    to: "`- **Language**: ${'en'}`",
    suite: MCP,
  },
  {
    name: 'account names the user by the username when no name is set',
    file: `${TOOLS}/get-account.ts`,
    from: 'onEmpty: () => NOT_SET,\n      onNonEmpty',
    to: 'onEmpty: () => settings.name ?? NOT_SET,\n      onNonEmpty',
    suite: MCP,
  },
  {
    name: 'account says the username is not set',
    file: `${TOOLS}/get-account.ts`,
    from: '`- **Username**: ${username}`',
    to: '`- **Username**: ${NOT_SET}`',
    suite: MCP,
  },
  {
    name: 'account escapes the email instead of a code span',
    file: `${TOOLS}/get-account.ts`,
    from: '`- **Email**: ${inlineCode(settings.email)}`',
    to: '`- **Email**: ${escapeInlineMarkdown(settings.email)}`',
    suite: MCP,
  },
  {
    name: 'catalog prints the category unescaped',
    file: `${TOOLS}/search-plant-catalog.ts`,
    from: 'Option.map(Option.fromNullishOr(plant.category), escapeInlineMarkdown)',
    to: 'Option.fromNullishOr(plant.category)',
    suite: MCP,
  },
  {
    name: 'catalog hides the count of one unshown match',
    file: `${TOOLS}/search-plant-catalog.ts`,
    from: '...(more > 0',
    to: '...(more > 1',
    suite: MCP,
  },
  {
    name: 'catalog query advertises no minimum length',
    file: `${TOOLS}/definitions.ts`,
    from: '      Schema.isMinLength(1),\n',
    to: '',
    suite: MCP,
  },
  {
    name: 'catalog query advertises no maximum length',
    file: `${TOOLS}/definitions.ts`,
    from: 'Schema.isMinLength(1),\n      Schema.isMaxLength(CATALOG_QUERY_MAX_LENGTH)\n',
    to: 'Schema.isMinLength(1)\n',
    suite: MCP,
  },
  {
    name: 'inlineCode uses a single backtick fence',
    file: `${TOOLS}/markdown.ts`,
    from: 'String.repeat(longestBacktickRun(flat) + 1)',
    to: 'String.repeat(1)',
    suite: MCP,
  },
  {
    name: 'inlineCode never pads its content',
    file: `${TOOLS}/markdown.ts`,
    from: "      ? ' '\n      : ''",
    to: "      ? ''\n      : ''",
    suite: MCP,
  },
  {
    name: 'inlineCode keeps line breaks',
    file: `${TOOLS}/markdown.ts`,
    from: "const flat = String.replaceAll(LINE_BREAKS, ' ')(text)",
    to: 'const flat = text',
    suite: MCP,
  },
  {
    name: 'every 404 answers with the plant text',
    file: 'packages/mcp/src/api-client.ts',
    from: '    Match.when(404, () => notFound),',
    to: '    Match.when(404, () => PLANT_NOT_FOUND),',
    suite: MCP,
  },
  {
    name: 'get_account answers a 404 with the vacation text',
    file: `${TOOLS}/handlers.ts`,
    from: "register(GetAccount, 'Lily could not find your account.'",
    to: "register(GetAccount, 'Lily could not find your vacation.'",
    suite: MCP,
  },
  {
    name: 'get_account calls an endpoint outside its entry',
    file: `${TOOLS}/get-account.ts`,
    from: '[apiClient.getUserSettings, apiClient.getSubscription]',
    to: "[apiClient.getUserSettings, apiClient.getSubscription, apiClient.getRecentActivities({ limit: '1' })]",
    suite: MCP,
  },
  {
    name: 'TOOL_ACCESS forgets an endpoint get_account calls',
    file: 'packages/shared/src/domains/auth/tool-access.ts',
    from: "      'users.getUserSettings',\n      'subscriptions.getCurrentSubscription',\n",
    to: "      'users.getUserSettings',\n",
    suite: MCP,
  },
  {
    name: 'MCP_ENDPOINTS names the wrong path for rooms',
    file: 'packages/shared/src/domains/auth/tool-access.ts',
    from: "'rooms.getRooms': 'GET /rooms',",
    to: "'rooms.getRooms': 'GET /room',",
    suite: MCP,
  },
  {
    name: 'MCP_ENDPOINTS names the wrong path for the vacation (api side)',
    file: 'packages/shared/src/domains/auth/tool-access.ts',
    from: "'vacation.getVacation': 'GET /vacation',",
    to: "'vacation.getVacation': 'GET /vacations',",
    suite: api(ENDPOINT_SCOPES_TEST),
  },
  {
    name: 'rooms.getRooms becomes app-only',
    file: 'packages/api/src/services/auth/endpoint-scopes.ts',
    from: "    getRooms: 'plants:read',",
    to: "    getRooms: 'app-only',",
    suite: api(ENDPOINT_SCOPES_TEST),
  },
  {
    name: 'subscriptions.getCurrentSubscription becomes app-only',
    file: 'packages/api/src/services/auth/endpoint-scopes.ts',
    from: "    getCurrentSubscription: 'account:read',",
    to: "    getCurrentSubscription: 'app-only',",
    suite: api(ENDPOINT_SCOPES_TEST),
  },
  {
    name: 'careLogs.getRecentActivities becomes app-only',
    file: 'packages/api/src/services/auth/endpoint-scopes.ts',
    from: "    getRecentActivities: 'plants:read',",
    to: "    getRecentActivities: 'app-only',",
    suite: api(ENDPOINT_SCOPES_TEST),
  },
  {
    name: 'a connection counts a care history view',
    file: 'packages/api/src/services/care-logs/endpoints/get-care-logs.ts',
    from: "currentPage === 1 && Grant.$is('App')(grant)",
    to: 'currentPage === 1',
    suite: api('src/__tests__/services/care-logs/get-care-logs.test.ts'),
  },
  {
    name: 'create_plant reads the rooms on the Canopy branch only',
    file: `${TOOLS}/create-plant.ts`,
    from: '    const canopy = params.canopy === true\n',
    to: '    const canopy = params.canopy === true\n    if (canopy) yield* apiClient.getRooms\n',
    suite: MCP_TSC,
  },
  {
    name: "get_overdue_plants reads through list_plants' client",
    file: `${TOOLS}/get-overdue-plants.ts`,
    from: "clientFor('get_overdue_plants')",
    to: "clientFor('list_plants')",
    suite: MCP_TSC,
  },
  {
    name: 'the middleware hands every token the app grant',
    file: 'packages/api/src/services/auth/middleware.impl.ts',
    from: 'Effect.provideService(CurrentGrant, grant),',
    to: "Effect.provideService(CurrentGrant, { _tag: 'App' } as typeof grant),",
    suite: api(ENDPOINT_SCOPES_TEST),
  },
  {
    name: 'get_care_history without a plantId answers with the plant text',
    file: `${TOOLS}/handlers.ts`,
    from: "? 'Lily could not find your recent care.'",
    to: '? PLANT_NOT_FOUND',
    suite: MCP,
  },
  {
    name: 'inlineCode prints a blank value as bare backticks',
    file: `${TOOLS}/markdown.ts`,
    from: "  if (String.isEmpty(String.trim(flat))) return 'not set'\n",
    to: '',
    suite: MCP,
  },
  {
    name: 'the catalog search leaves % and _ as wildcards',
    file: 'packages/api/src/repositories/plant-catalog.repository.ts',
    from: '/[\\\\%_]/g',
    to: '/[\\\\]/g',
    suite: api('src/__tests__/repositories/plant-catalog-pattern.test.ts'),
  },
  {
    name: 'update_plant prints the plant name unescaped',
    file: `${TOOLS}/update-plant.ts`,
    from: 'Updated **${escapeInlineMarkdown(plant.name)}**',
    to: 'Updated **${plant.name}**',
    suite: MCP,
  },
  {
    name: 'update_plant calls an endpoint outside its entry',
    file: `${TOOLS}/update-plant.ts`,
    from: '  const plant = yield* apiClient.updatePlant(plantId, changes)',
    to: '  yield* apiClient.getRooms\n  const plant = yield* apiClient.updatePlant(plantId, changes)',
    suite: MCP,
  },
  {
    name: 'update_plant accepts a call that changes nothing',
    file: `${TOOLS}/definitions.ts`,
    from: '  }).check(changesSomething(UpdatePlantChanges)),',
    to: '  }),',
    suite: MCP,
  },
  {
    name: 'create_room prints the room unescaped',
    file: `${TOOLS}/create-room.ts`,
    from: '**${escapeInlineMarkdown(`${room.icon} ${room.name}`)}**',
    to: '**${room.icon} ${room.name}**',
    suite: MCP,
  },
  {
    name: 'create_room puts every room in the Canopy',
    file: `${TOOLS}/create-room.ts`,
    from: "owner: canopy ? 'canopy' : 'me',",
    to: "owner: 'canopy',",
    suite: MCP,
  },
  {
    name: 'set_vacation answers a second cancel with an error',
    file: `${TOOLS}/set-vacation.ts`,
    from: 'Match.when(404, () =>',
    to: 'Match.when(410, () =>',
    suite: MCP,
  },
  {
    name: 'set_vacation accepts dates with cancel',
    file: `${TOOLS}/definitions.ts`,
    from: '? params.startDate === undefined && params.endDate === undefined',
    to: '? true',
    suite: MCP,
  },
  {
    name: 'set_vacation sends the first day without its UTC offset',
    file: 'packages/mcp/src/api-client.ts',
    from: 'startDate: `${start}T00:00:00.000Z`,',
    to: 'startDate: `${start}T00:00:00.000`,',
    suite: MCP,
  },
  {
    name: 'update_reminders sends an empty notifications object',
    file: `${TOOLS}/update-reminders.ts`,
    from: '...(Array.isReadonlyArrayEmpty(Struct.keys(notifications))\n    ? {}\n    : { notifications }),',
    to: 'notifications,',
    suite: MCP,
  },
  {
    name: 'update_reminders drops the reminder time',
    file: `${TOOLS}/update-reminders.ts`,
    from: 'onSome: (time) => ({ preferredNotificationTime: time }),',
    to: 'onSome: () => ({}),',
    suite: MCP,
  },
  {
    name: 'update_reminders prints the reminder time unescaped',
    file: `${TOOLS}/update-reminders.ts`,
    from: '`Reminder time: ${escapeInlineMarkdown(Option.getOrElse(',
    to: '`Reminder time: ${(Option.getOrElse(',
    suite: MCP,
  },
  {
    name: 'update_reminders accepts a call that changes nothing',
    file: `${TOOLS}/definitions.ts`,
    from: '  }).check(changesSomething(UpdateRemindersChanges)),',
    to: '  }),',
    suite: MCP,
  },
  {
    name: 'mark_plant_dead defaults the cause to other',
    file: `${TOOLS}/mark-plant-dead.ts`,
    from: "(): PlantDeathCause => 'unknown'",
    to: "(): PlantDeathCause => 'other'",
    suite: MCP,
  },
  {
    name: 'mark_plant_dead prints the plant name unescaped',
    file: `${TOOLS}/mark-plant-dead.ts`,
    from: 'Moved **${escapeInlineMarkdown(plant.name)}**',
    to: 'Moved **${plant.name}**',
    suite: MCP,
  },
  {
    name: 'undo_care_log answers a 404 with the plant text',
    file: `${TOOLS}/handlers.ts`,
    from: "      'Not found, or not one of your plants or care logs.',",
    to: '      PLANT_NOT_FOUND,',
    suite: MCP,
  },
  {
    name: 'delete_plant prints the plant name unescaped',
    file: `${TOOLS}/delete-plant.ts`,
    from: 'Deleted **${escapeInlineMarkdown(plant.name)}**',
    to: 'Deleted **${plant.name}**',
    suite: MCP,
  },
  {
    name: 'delete_plant is not destructive',
    file: `${TOOLS}/definitions.ts`,
    from: "hints({ title: 'Delete a plant', ...DELETES })",
    to: "hints({ title: 'Delete a plant', ...CHANGES })",
    suite: MCP,
  },
  {
    name: 'delete_plant stops offering mark_plant_dead',
    file: `${TOOLS}/definitions.ts`,
    from: 'ask the user to confirm, and offer mark_plant_dead instead when the plant died, because that keeps its history and can be undone.',
    to: 'ask the user to confirm.',
    suite: MCP,
  },
  {
    name: 'delete_plant needs plants:write',
    file: 'packages/shared/src/domains/auth/tool-access.ts',
    from: "delete_plant: { scope: 'plants:delete',",
    to: "delete_plant: { scope: 'plants:write',",
    suite: MCP,
  },
  {
    name: 'a 409 loses the reason the API gives',
    file: 'packages/mcp/src/api-client.ts',
    from: 'const REFUSAL_STATUSES: ReadonlyArray<number> = [400, 409]',
    to: 'const REFUSAL_STATUSES: ReadonlyArray<number> = [400]',
    suite: MCP,
  },
  {
    name: 'a refused write prints its reason unescaped',
    file: `${TOOLS}/handlers.ts`,
    from: '? escapeInlineMarkdown(error.message)',
    to: '? error.message',
    suite: MCP,
  },
  {
    name: 'plants.markPlantDead stays at plants:write',
    file: 'packages/api/src/services/auth/endpoint-scopes.ts',
    from: "    markPlantDead: 'plants:delete',",
    to: "    markPlantDead: 'plants:write',",
    suite: api(ENDPOINT_SCOPES_TEST),
  },
  {
    name: 'vacation.cancelVacation becomes app-only',
    file: 'packages/api/src/services/auth/endpoint-scopes.ts',
    from: "    cancelVacation: 'account:write',",
    to: "    cancelVacation: 'app-only',",
    suite: api(ENDPOINT_SCOPES_TEST),
  },
  {
    name: 'rooms.createRoom becomes app-only',
    file: 'packages/api/src/services/auth/endpoint-scopes.ts',
    from: "    createRoom: 'plants:write',",
    to: "    createRoom: 'app-only',",
    suite: api(ENDPOINT_SCOPES_TEST),
  },
  {
    name: 'a write no tool calls opens to a connection',
    file: 'packages/api/src/services/auth/endpoint-scopes.ts',
    from: "    deletePlantPhoto: 'app-only',",
    to: "    deletePlantPhoto: 'plants:delete',",
    suite: api(ENDPOINT_SCOPES_TEST),
  },
  {
    name: 'a connection reads back the settings it did not set',
    file: 'packages/api/src/services/user/connection-settings.ts',
    from: 'Schema.decodeEffect(ReminderSettingsReply)(\n          asSent(settings, stored)\n        )',
    to: 'Schema.decodeEffect(ReminderSettingsReply)(stored)',
    suite: api('src/__tests__/services/user/connection-settings.test.ts'),
  },
  {
    name: "a connection's settings reply skips ReminderSettingsReply",
    file: 'packages/api/src/services/user/connection-settings.ts',
    from: 'Schema.decodeEffect(ReminderSettingsReply)(\n          asSent(settings, stored)\n        ).pipe(\n          Effect.flatMap(HttpServerResponse.schemaJson(ReminderSettingsReply)),\n          Effect.orDie\n        ),',
    to: 'Effect.succeed(HttpServerResponse.jsonUnsafe(asSent(settings, stored))),',
    suite: api('src/__tests__/services/user/connection-settings.test.ts'),
  },
  {
    name: 'A1 the updatePlant handler no longer calls imageWithinGrant',
    file: 'packages/api/src/services/plants/handlers.ts',
    from: "imageWithinGrant(image).pipe(\n          Effect.andThen(withinConnectionLimits('updatePlant')(data)),\n",
    to: "withinConnectionLimits('updatePlant')(data).pipe(\n",
    suite: api(CONNECTION_WRITES_TEST),
  },
  {
    name: 'A2 the updateUserSettings handler answers a connection with every setting',
    file: 'packages/api/src/services/user/handlers.ts',
    from: '          Effect.flatMap((stored) => settingsReply(payload, stored)),\n',
    to: '',
    suite: api(CONNECTION_WRITES_TEST),
  },
  {
    name: 'a connection may start a new vacation before today',
    file: 'packages/api/src/contexts/absence/domain/vacation.ts',
    from: "      requested.startsFrom === 'Today' &&\n      !keepsItsStart(held, requested.start) &&\n      isBeforeToday(requested.start, today),",
    to: '      false,',
    suite: api(VACATION_RULES_TEST, SET_VACATION_TEST),
  },
  {
    name: 'a connection may not start a new vacation today',
    file: 'packages/api/src/contexts/absence/domain/vacation.ts',
    from: '      isBeforeToday(requested.start, today),',
    to: '      hasBegun(requested.start, today),',
    suite: api(VACATION_RULES_TEST, SET_VACATION_TEST),
  },
  {
    name: 'a scheduled vacation sent back with its own past start is refused',
    file: 'packages/api/src/contexts/absence/domain/vacation.ts',
    from: '    Scheduled: (away) => sameInstant(away.start, start),',
    to: '    Scheduled: () => false,',
    suite: api(VACATION_RULES_TEST),
  },
  {
    name: 'a past start is checked in UTC, not in the account zone',
    file: 'packages/api/src/contexts/absence/domain/vacation.ts',
    from: '  CareDays.isBefore(PickedDays.of(picked), CareDays.today(timezone, now))',
    to: '  CareDays.isBefore(PickedDays.of(picked), PickedDays.of(now))',
    suite: api(VACATION_RULES_TEST),
  },
  {
    name: 'the app may not start a vacation before today',
    file: 'packages/api/src/contexts/absence/domain/vacation.ts',
    from: "      requested.startsFrom === 'Today' &&\n",
    to: '',
    suite: api(VACATION_RULES_TEST, CONNECTION_LIMITS_TEST),
  },
  {
    name: 'a connection gets the start floor of the app',
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: "    Connection: (): StartsFrom => 'Today',",
    to: "    Connection: (): StartsFrom => 'AnyDay',",
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: 'the setVacation handler drops the start floor of the grant',
    file: 'packages/api/src/services/vacation/handlers.ts',
    from: 'Effect.flatMap((startsFrom) => setVacation(payload, startsFrom)),',
    to: "Effect.flatMap(() => setVacation(payload, 'AnyDay')),",
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: 'an owner keeps one room past the cap',
    file: 'packages/api/src/services/rooms/endpoints/create-room.ts',
    from: '>= ROOMS_PER_OWNER_MAX',
    to: '> ROOMS_PER_OWNER_MAX',
    suite: api(CREATE_ROOM_TEST),
  },
  {
    name: "the room cap counts the member's rooms for a Canopy room",
    file: 'packages/api/src/services/rooms/endpoints/create-room.ts',
    from: 'repo.countByOwner(owner)',
    to: "repo.countByOwner({ _tag: 'User', userId })",
    suite: api(CREATE_ROOM_TEST),
  },
  {
    name: 'the reminder time takes any string',
    file: 'packages/shared/src/domains/user/schema.ts',
    from: '  preferredNotificationTime: Schema.optional(TimeString),',
    to: '  preferredNotificationTime: Schema.optional(Schema.String),',
    suite: shared(USER_SCHEMA_TEST),
  },
  {
    name: 'free text lets the NUL character through for every caller',
    file: 'packages/shared/src/domains/common/string.ts',
    from: "      !EffectString.includes('\\u0000')(text) ||",
    to: '      true ||',
    suite: shared(REQUEST_BOUNDS_TEST),
  },
  {
    name: 'a new room name takes the NUL character',
    file: 'packages/shared/src/domains/room/schema.ts',
    from: '  name: StoredText,\n  icon: StoredText.pipe(',
    to: '  name: Schema.String,\n  icon: StoredText.pipe(',
    suite: shared(REQUEST_BOUNDS_TEST),
  },
  {
    name: 'a care note takes the NUL character',
    file: 'packages/shared/src/domains/plant/schema.ts',
    from: '  careType: CareType,\n  notes: Schema.optional(StoredText),',
    to: '  careType: CareType,\n  notes: Schema.optional(Schema.String),',
    suite: shared(REQUEST_BOUNDS_TEST),
  },
  {
    name: 'care_plant passes a NUL note on to the API',
    file: `${TOOLS}/definitions.ts`,
    from: "notes: Schema.optionalKey(storedText('Optional notes about the care')),",
    to: 'notes: Schema.optionalKey(Schema.String),',
    suite: MCP,
  },
  {
    name: 'a care interval has no ceiling for any caller',
    file: 'packages/shared/src/domains/plant/schema.ts',
    from: '  Schema.isLessThanOrEqualTo(CARE_FREQUENCY_MAX_DAYS, {',
    to: '  Schema.isLessThanOrEqualTo(Number.MAX_VALUE, {',
    suite: shared(REQUEST_BOUNDS_TEST),
  },
  {
    name: 'the app is refused a fraction of a day again',
    file: 'packages/shared/src/domains/plant/schema.ts',
    from: 'export const CareFrequencyDays = Schema.Finite.check(',
    to: 'export const CareFrequencyDays = Schema.Int.check(',
    suite: shared(REQUEST_BOUNDS_TEST),
  },
  {
    name: 'a room ID may be any string',
    file: 'packages/shared/src/domains/plant/schema.ts',
    from: "  Schema.isGUID({ message: 'A room ID is a UUID' })",
    to: '  Schema.isMinLength(0)',
    suite: shared(REQUEST_BOUNDS_TEST),
  },
  {
    name: 'a luminosity may pass its integer column',
    file: 'packages/shared/src/domains/room/schema.ts',
    from: '    { minimum: -2_147_483_647, maximum: 2_147_483_646 },',
    to: '    { minimum: -Number.MAX_VALUE, maximum: Number.MAX_VALUE },',
    suite: shared(REQUEST_BOUNDS_TEST),
  },
  {
    name: 'the app is held to the product limits',
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: '        App: () => Effect.succeed(request),',
    to: "        App: () => Effect.fail(new ConnectionLimitError({ message: 'app' })),",
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "a limit's refusal does not name its field",
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: "`${Array.join(Array.map(first.path ?? [], String), '.')}: ${first.message}`",
    to: 'first.message',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "a connection's care interval may pass a year",
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: '    Schema.isBetween({ minimum, maximum: CARE_INTERVAL_MAX_DAYS }, { message })',
    to: '    Schema.isBetween({ minimum, maximum: 100_000 }, { message })',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "a connection's care interval may be a fraction of a day",
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: '    Schema.isInt({ message }),\n',
    to: '',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "a connection's plant name may be blank",
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: '        EffectString.isNonEmpty(EffectString.trim(text)) || message',
    to: '        true',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "a connection's pot size may be negative",
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: '    { minimum: 0, maximum: POT_SIZE_MAX_CM },',
    to: '    { minimum: -POT_SIZE_MAX_CM, maximum: POT_SIZE_MAX_CM },',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "R2-d a connection's new plant description has no limit",
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: '    name: PlantName,\n    description: Schema.optional(PlantDescription),',
    to: '    name: PlantName,\n    description: Schema.optional(Schema.String),',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "R2-f a connection's new plant takes a negative optional interval",
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: 'const IntervalOrNone = intervalFrom(\n  0,',
    to: 'const IntervalOrNone = intervalFrom(\n  -365 as 0,',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "S1 a connection's edited fertilization interval has no limit",
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: 'fertilizationFrequencyDays: Schema.optional(Schema.NullOr(Interval)),',
    to: 'fertilizationFrequencyDays: Schema.optional(Schema.NullOr(Schema.Finite)),',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "S2 a connection's new plant pot height has no limit",
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: 'potHeightCm: Schema.optional(Schema.NullOr(PotSize)),\n  }),\n  updatePlant',
    to: 'potHeightCm: Schema.optional(Schema.NullOr(Schema.Finite)),\n  }),\n  updatePlant',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "S5 a connection's edited repotting interval has no limit",
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: 'repottingFrequencyDays: Schema.optional(Schema.NullOr(Interval)),',
    to: 'repottingFrequencyDays: Schema.optional(Schema.NullOr(Schema.Finite)),',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "S6 a connection's pot has no maximum",
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: 'Schema.isBetween(\n    { minimum: 0, maximum: POT_SIZE_MAX_CM },',
    to: 'Schema.isBetween(\n    { minimum: 0, maximum: 1e9 },',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "a connection's care note has no limit",
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: '    notes: Schema.optional(CareNote),',
    to: '    notes: Schema.optional(Schema.String),',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "a connection's room name has no limit",
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: "    name: name('room name', ROOM_NAME_MAX_LENGTH),",
    to: '    name: Schema.String,',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "a connection's room icon has no limit",
    file: 'packages/api/src/services/auth/connection-limits.ts',
    from: '      Schema.isMaxLength(ROOM_ICON_MAX_LENGTH, { message: ROOM_ICON_RANGE })',
    to: '      Schema.isMaxLength(Number.MAX_SAFE_INTEGER)',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: 'the createPlant handler skips the connection limits',
    file: 'packages/api/src/services/plants/handlers.ts',
    from: "        withinConnectionLimits('createPlant')(payload).pipe(\n          Effect.andThen(withScanPhoto(payload, createPlant)),",
    to: '        withScanPhoto(payload, createPlant).pipe(',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: 'the updatePlant handler skips the connection limits',
    file: 'packages/api/src/services/plants/handlers.ts',
    from: "          Effect.andThen(withinConnectionLimits('updatePlant')(data)),\n",
    to: '',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: 'the carePlant handler skips the connection limits',
    file: 'packages/api/src/services/plants/handlers.ts',
    from: "        withinConnectionLimits('carePlant')(payload).pipe(\n          Effect.andThen(withPlantPermit(id, 'care')),",
    to: "        withPlantPermit(id, 'care').pipe(",
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: 'the createRoom handler skips the connection limits',
    file: 'packages/api/src/services/rooms/handlers.ts',
    from: "        withinConnectionLimits('createRoom')(payload).pipe(\n          Effect.flatMap(createRoom),",
    to: '        createRoom(payload).pipe(',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: 'the plant delete waits for storage again',
    file: 'packages/api/src/services/plants/endpoints/delete-plant.ts',
    from: '  releasingThroughOutbox,\n} from',
    to: '  releasing as releasingThroughOutbox,\n} from',
    suite: api('src/__tests__/services/plants/delete-plant.test.ts'),
  },
  {
    name: 'the storage consumer swallows a failed delete, so nothing retries it',
    file: 'packages/api/src/services/helpers/release-objects.ts',
    from: '        Effect.fail(ConsumerFailed.because(STORAGE_CONSUMER, error))',
    to: '        Effect.logError(ConsumerFailed.because(STORAGE_CONSUMER, error))',
    suite: api('src/__tests__/services/helpers/release-objects.test.ts'),
  },
  {
    name: 'the outbox release records nothing',
    file: 'packages/api/src/services/helpers/release-objects.ts',
    from: "      .append(StorageTopic, [{ _tag: 'ObjectsReleased', scopes, objects }])",
    to: '      .append(StorageTopic, [])',
    suite: api('src/__tests__/services/helpers/release-objects.test.ts'),
  },
  {
    name: 'an object inside a released scope is deleted again beside the scope',
    file: 'packages/api/src/services/helpers/release-objects.ts',
    from: "{ _tag: 'ObjectsReleased', scopes, objects }",
    to: "{ _tag: 'ObjectsReleased', scopes, objects: unheldObjects }",
    suite: api('src/__tests__/services/helpers/release-objects.test.ts'),
  },
  {
    name: 'a stored reference names a key holding U+0000, which the outbox jsonb refuses',
    file: 'packages/api/src/services/file/stored-object.ts',
    from: '      Array.filter(mayBeOurKey),',
    to: '      Array.filter(String.isNonEmpty),',
    suite: api('src/__tests__/services/file/stored-object.test.ts'),
  },
  {
    name: 'the AI may suggest more repotting days than a connection can send back',
    file: 'packages/api/src/services/ai/plant-schema.ts',
    from: "    .max(CARE_INTERVAL_MAX_DAYS)\n    .describe('How often to repot in days')",
    to: "    .describe('How often to repot in days')",
    suite: api('src/__tests__/services/ai/plant-schema.test.ts'),
  },
  {
    name: 'a write tool answers an API 403 with its not-found text',
    file: 'packages/mcp/src/api-client.ts',
    from: '    Match.when(403, () => refused),',
    to: '    Match.when(403, () => notFound),',
    suite: MCP,
  },
  {
    name: 'the tools lose the refusal text of a write',
    file: 'packages/mcp/src/tools/handlers.ts',
    from: '            errorResult(error, notFoundText, refused)',
    to: '            errorResult(error, notFoundText)',
    suite: MCP,
  },
  {
    name: 'delete_plant does not say who may delete a shared plant',
    file: 'packages/mcp/src/tools/handlers.ts',
    from: "    'Lily refused to delete this plant, so it stays. A plant shared in a Canopy can be deleted only by the member who added it or by the Canopy owner, and a plant you look after for someone else only by its owner.',",
    to: "    'Lily refused to delete this plant, so it stays.',",
    suite: MCP,
  },
  {
    name: 'a 400 reaches the model as the generic service error',
    file: 'packages/mcp/src/api-client.ts',
    from: 'const REFUSAL_STATUSES: ReadonlyArray<number> = [400, 409]',
    to: 'const REFUSAL_STATUSES: ReadonlyArray<number> = [409]',
    suite: MCP,
  },
  {
    name: 'undo_care_log sends the plant ID as the care log ID',
    file: 'packages/mcp/src/api-client.ts',
    from: '/logs/${encodeURIComponent(careLogId)}',
    to: '/logs/${encodeURIComponent(plantId)}',
    suite: MCP,
  },
  {
    name: 'a care interval of 1096 days reaches the API',
    file: `${TOOLS}/definitions.ts`,
    from: '  Schema.isBetween({ minimum: 1, maximum: CARE_INTERVAL_MAX_DAYS })',
    to: '  Schema.isBetween({ minimum: 1, maximum: CARE_INTERVAL_MAX_DAYS + 1 })',
    suite: MCP,
  },
  {
    name: "a connection's care interval stops at two years, below the AI's three-year repotting",
    file: 'packages/shared/src/domains/plant/schema.ts',
    from: 'export const CARE_INTERVAL_MAX_DAYS = 1095',
    to: 'export const CARE_INTERVAL_MAX_DAYS = 730',
    suite: api(CONNECTION_LIMITS_TEST),
  },
  {
    name: "update_plant stops at two years, below the AI's three-year repotting",
    file: `${TOOLS}/definitions.ts`,
    from: '  Schema.isBetween({ minimum: 1, maximum: CARE_INTERVAL_MAX_DAYS })',
    to: '  Schema.isBetween({ minimum: 1, maximum: 730 })',
    suite: MCP,
  },
  {
    name: 'a connection sends a plant picture',
    file: 'packages/api/src/services/plants/helpers/image-within-grant.ts',
    from: "Option.isSome(Option.fromUndefinedOr(image)) &&\n    Grant.$is('Connection')(grant)",
    to: 'false',
    suite: api('src/__tests__/services/plants/image-within-grant.test.ts'),
  },
  {
    name: 'create_plant matches a name that only contains the species',
    file: `${TOOLS}/create-plant.ts`,
    from: '({ name }) => normalized(name) === normalized(species)',
    to: '({ name }) => String.includes(normalized(species))(normalized(name))',
    suite: MCP,
  },
  {
    name: 'create_plant keeps accents',
    file: `${TOOLS}/create-plant.ts`,
    from: "    String.replaceAll(/\\p{M}/gu, ''),\n",
    to: '',
    suite: MCP,
  },
  {
    name: 'create_plant compares species case-sensitively',
    file: `${TOOLS}/create-plant.ts`,
    from: '    String.toLowerCase,\n',
    to: '',
    suite: MCP,
  },
  {
    name: 'create_plant keeps a quoted cultivar',
    file: `${TOOLS}/create-plant.ts`,
    from: "    String.replaceAll(QUOTED_CULTIVAR, ' '),\n",
    to: '',
    suite: MCP,
  },
  {
    name: 'create_plant ignores the common names of other languages',
    file: `${TOOLS}/create-plant.ts`,
    from: '  ...translationsOf(entry),\n',
    to: '',
    suite: MCP,
  },
  {
    name: 'create_plant calls a scientific match a common name',
    file: `${TOOLS}/create-plant.ts`,
    from: "(name): CatalogName => ({ name, kind: 'scientific' })",
    to: "(name): CatalogName => ({ name, kind: 'common' })",
    suite: MCP,
  },
  {
    name: 'create_plant does not name the other-language name that matched',
    file: `${TOOLS}/create-plant.ts`,
    from: '`its ${LANGUAGE_NAMES[language]} name "${escapeInlineMarkdown(name)}"`',
    to: "'its common name'",
    suite: MCP,
  },
  {
    name: 'create_plant ranks a family or category hit with a name hit',
    file: `${TOOLS}/create-plant.ts`,
    from: 'Match.when(relatesTo(nameWords), () => total + 2),',
    to: 'Match.when(relatesTo(nameWords), () => total + 1),',
    suite: MCP,
  },
  {
    name: 'create_plant lists six candidates',
    file: `${TOOLS}/create-plant.ts`,
    from: 'const MAX_CANDIDATES = 5',
    to: 'const MAX_CANDIDATES = 6',
    suite: MCP,
  },
  {
    name: 'create_plant lists candidates in catalog order',
    file: `${TOOLS}/create-plant.ts`,
    from: '    Array.sort(byCloseness),\n',
    to: '',
    suite: MCP,
  },
  {
    name: 'create_plant counts generic words',
    file: `${TOOLS}/create-plant.ts`,
    from: "const GENERIC_WORDS: ReadonlyArray<string> = ['plant', 'plante', 'of', 'de']",
    to: 'const GENERIC_WORDS: ReadonlyArray<string> = []',
    suite: MCP,
  },
  {
    name: 'create_plant relates a one-letter word by prefix',
    file: `${TOOLS}/create-plant.ts`,
    from: '(Math.min(a.length, b.length) >= 3 &&',
    to: '(Math.min(a.length, b.length) >= 1 &&',
    suite: MCP,
  },
  {
    name: 'create_plant reads a 429 as an unreachable catalog',
    file: `${TOOLS}/create-plant.ts`,
    from: "    Match.when(429, (): CatalogFailure => 'busy'),\n",
    to: '',
    suite: MCP,
  },
  {
    name: 'create_plant reads a 403 as an unreachable catalog',
    file: `${TOOLS}/create-plant.ts`,
    from: '(status) => status === 401 || status === 403,',
    to: '(status) => status === 401,',
    suite: MCP,
  },
  {
    name: 'create_plant reads a 401 as an unreachable catalog',
    file: `${TOOLS}/create-plant.ts`,
    from: '(status) => status === 401 || status === 403,',
    to: '(status) => status === 403,',
    suite: MCP,
  },
  {
    name: 'create_plant fails when the catalog fails',
    file: `${TOOLS}/create-plant.ts`,
    from: "          Effect.catchTag('ExternalServiceError', (error) =>\n            Effect.as(\n              Effect.logWarning('create_plant catalog lookup failed', error),",
    to: "          Effect.catchTag('NoSuchError' as 'ExternalServiceError', (error) =>\n            Effect.as(\n              Effect.logWarning('create_plant catalog lookup failed', error),",
    suite: MCP,
  },
  {
    name: 'create_plant lets petSafe win over a toxic catalog rating',
    file: `${TOOLS}/create-plant.ts`,
    from: 'Predicate.isUndefined(petSafe) || overrulesPetSafe(entry, petSafe)',
    to: 'Predicate.isUndefined(petSafe)',
    suite: MCP,
  },
  {
    name: "create_plant lets the catalog's pet safety win over petSafe",
    file: `${TOOLS}/create-plant.ts`,
    from: 'Predicate.isUndefined(petSafe) || overrulesPetSafe(entry, petSafe)',
    to: 'true',
    suite: MCP,
  },
  {
    name: 'create_plant reads a pet-safe catalog rating as toxic',
    file: `${TOOLS}/create-plant.ts`,
    from: 'petSafe === true && !isPetSafe(entry.petToxicityRating)',
    to: 'petSafe === true',
    suite: MCP,
  },
  {
    name: 'create_plant overrules petSafe without saying so',
    file: `${TOOLS}/create-plant.ts`,
    from: '    ...(overrulesPetSafe(entry, petSafe)\n',
    to: '    ...(false\n',
    suite: MCP,
  },
  {
    name: 'create_plant always says the catalog waters differently',
    file: `${TOOLS}/create-plant.ts`,
    from: '...(entry.wateringFrequencyDays === wateringDays',
    to: '...(false',
    suite: MCP,
  },
  {
    name: 'create_plant never says the catalog waters differently',
    file: `${TOOLS}/create-plant.ts`,
    from: '...(entry.wateringFrequencyDays === wateringDays',
    to: '...(true',
    suite: MCP,
  },
  {
    name: 'create_plant gives an entry without lux 0 lux',
    file: `${TOOLS}/create-plant.ts`,
    from: '    () => BRIGHT_INDIRECT_LUX\n  ),\n  lightingRating',
    to: '    () => 0\n  ),\n  lightingRating',
    suite: MCP,
  },
  {
    name: 'create_plant ignores the matched entry',
    file: `${TOOLS}/create-plant.ts`,
    from: 'onSome: (entry) => careFrom(entry, params.petSafe),',
    to: 'onSome: () => ({}),',
    suite: MCP,
  },
  {
    name: 'create_plant sends a catalog interval a connection cannot set',
    file: `${TOOLS}/create-plant.ts`,
    from: '    Option.filter(isFrequency),\n',
    to: '',
    suite: MCP,
  },
  {
    name: 'create_plant calls every unsettable interval over the limit',
    file: `${TOOLS}/create-plant.ts`,
    from: '      days > CARE_INTERVAL_MAX_DAYS\n',
    to: '      true\n',
    suite: MCP,
  },
  {
    name: 'create_plant calls an interval over the limit not a whole number',
    file: `${TOOLS}/create-plant.ts`,
    from: '      days > CARE_INTERVAL_MAX_DAYS\n',
    to: '      false\n',
    suite: MCP,
  },
  {
    name: 'create_plant prints the species unescaped',
    file: `${TOOLS}/create-plant.ts`,
    from: 'const asked = `"${escapeInlineMarkdown(species)}"`',
    to: 'const asked = `"${species}"`',
    suite: MCP,
  },
  {
    name: 'create_plant takes a species of any length',
    file: `${TOOLS}/definitions.ts`,
    from: '      }).pipe(\n        Schema.decodeTo(\n          Schema.Trim.check(\n            Schema.isNonEmpty(),\n            Schema.isMaxLength(PLANT_NAME_MAX_LENGTH)\n          )\n        )\n      )\n    ),\n    petSafe:',
    to: '      }).pipe(Schema.decodeTo(Schema.Trim.check(Schema.isNonEmpty())))\n    ),\n    petSafe:',
    suite: MCP,
  },
  {
    name: 'create_plant no longer tells the model to read a photo',
    file: `${TOOLS}/definitions.ts`,
    from: ' When the user shares a photo of the plant, identify the species yourself, tell the user your guess, and pass it as species.',
    to: '',
    suite: MCP,
  },
  {
    name: 'create_plant no longer tells the model what a near miss does',
    file: `${TOOLS}/definitions.ts`,
    from: " If it is not, but close catalog entries exist, Lily adds nothing and lists up to five of them: ask the user which one it is, then call create_plant again with that entry's exact name, or without species to add the plant by its name with your values.",
    to: '',
    suite: MCP,
  },
  {
    name: 'create_plant adds the plant when it lists candidates',
    file: `${TOOLS}/create-plant.ts`,
    from: "      Option.exists(lookup, ({ match }) => SpeciesMatch.$is('Close')(match))\n",
    to: '      false\n',
    suite: MCP,
  },
  {
    name: 'create_plant drops the candidates list',
    file: `${TOOLS}/create-plant.ts`,
    from: "      `Close catalog entries: ${Array.join(Array.map(candidates, entryName), ', ')}.`,\n",
    to: '',
    suite: MCP,
  },
  {
    name: 'create_plant adds the plant on a near miss too, so a retry adds it twice',
    file: `${TOOLS}/create-plant.ts`,
    from: "      return { text: Array.join(lines, '\\n') }\n",
    to: "      yield* apiClient.createPlant({ name: params.name, wateringFrequencyDays: params.wateringFrequencyDays, luxNeeded: BRIGHT_INDIRECT_LUX, petToxicityRating: petToxicity(params.petSafe), owner: 'me' })\n      return { text: Array.join(lines, '\\n') }\n",
    suite: MCP,
  },
  {
    name: 'create_plant reads the catalog outside its entry',
    file: 'packages/shared/src/domains/auth/tool-access.ts',
    from: "    endpoints: ['plants.createPlant', 'plantCatalog.getPlantCatalog'],",
    to: "    endpoints: ['plants.createPlant'],",
    suite: MCP_TSC,
  },
  {
    name: 'the catalog row opens to plants:read only',
    file: 'packages/api/src/services/auth/endpoint-scopes.ts',
    from: "    getPlantCatalog: ['plants:read', 'plants:write'],",
    to: "    getPlantCatalog: 'plants:read',",
    suite: api(ENDPOINT_SCOPES_TEST),
  },
  ...Array.map(
    [
      ["    carePlant: 'plants:write',", "['plants:write', 'plants:read']"],
      [
        "    markPlantDead: 'plants:delete',",
        "['plants:delete', 'plants:write']",
      ],
      ["    createPlant: 'plants:write',", "['plants:write', 'account:read']"],
      ["    deletePlant: 'plants:delete',", "['plants:delete', 'plants:read']"],
    ] as const,
    ([from, list]): Mutant => ({
      name: `a list widens the row ${from.trim()}`,
      file: 'packages/api/src/services/auth/endpoint-scopes.ts',
      from,
      to: `${from.slice(0, from.indexOf(':') + 2)}${list},`,
      suite: API_TSC,
    })
  ),
  {
    name: 'a list joins the catalog row',
    file: 'packages/api/src/services/auth/endpoint-scopes.ts',
    from: "    getPlantCatalog: ['plants:read', 'plants:write'],",
    to: "    getPlantCatalog: ['plants:read', 'plants:write', 'account:read'],",
    suite: api(ENDPOINT_SCOPES_TEST),
  },
  {
    name: 'a row with a list needs every scope of it',
    file: 'packages/api/src/services/auth/endpoint-scopes.ts',
    from: 'return Array.some(opening, (scope) => scopes.has(scope))',
    to: 'return Array.every(opening, (scope) => scopes.has(scope)) && Array.isReadonlyArrayNonEmpty(opening)',
    suite: api(ENDPOINT_SCOPES_TEST),
  },
  {
    name: 'a row with a list challenges for its last scope',
    file: 'packages/api/src/services/auth/endpoint-scopes.ts',
    from: 'Array.head(opening),',
    to: 'Array.last(opening),',
    suite: api(ENDPOINT_SCOPES_TEST),
  },
]

const testCommand = (suite: Suite): ReadonlyArray<string> =>
  Match.value(suite).pipe(
    Match.when({ package: 'mcp' }, () => [
      'bun',
      'run',
      '--filter=@lily/mcp',
      'test',
    ]),
    Match.when({ package: 'mcp-tsc' }, () => [
      'bunx',
      'turbo',
      'run',
      'tsc',
      '--filter=@lily/mcp',
    ]),
    Match.when({ package: 'api-tsc' }, () => [
      'bunx',
      'turbo',
      'run',
      'tsc',
      '--filter=@lily/api',
    ]),
    Match.when({ package: 'api' }, ({ files }) => [
      'bun',
      'run',
      '--filter=@lily/api',
      'test',
      ...files,
    ]),
    Match.when({ package: 'shared' }, ({ files }) => [
      'bun',
      'run',
      '--filter=@lily/shared',
      'test',
      ...files,
    ]),
    Match.exhaustive
  )

const passes = async (suite: Suite) =>
  (await Bun.spawn([...testCommand(suite)], {
    stdout: 'ignore',
    stderr: 'ignore',
  }).exited) === 0

type Outcome = 'killed' | 'SURVIVED' | 'NO MATCH'

const run = async (mutant: Mutant): Promise<Outcome> => {
  const source = await Bun.file(mutant.file).text()
  if (String.split(source, mutant.from).length !== 2) return 'NO MATCH'
  await Bun.write(mutant.file, String.replace(mutant.from, mutant.to)(source))
  try {
    return (await passes(mutant.suite)) ? 'SURVIVED' : 'killed'
  } finally {
    await Bun.write(mutant.file, source)
  }
}

const baselines: ReadonlyArray<Suite> = Array.dedupeWith(
  Array.map(MUTANTS, (mutant) => mutant.suite),
  (a, b) => JSON.stringify(a) === JSON.stringify(b)
)
for (const suite of baselines) {
  if (!(await passes(suite))) {
    console.log(`The unmutated suite fails: ${testCommand(suite).join(' ')}`)
    process.exit(1)
  }
}

const filter = Option.fromNullishOr(process.argv[2])
const selected = Array.filter(MUTANTS, (mutant) =>
  Option.match(filter, {
    onNone: () => true,
    onSome: (text) => String.includes(text)(mutant.name),
  })
)

const results: Array<readonly [Mutant, Outcome]> = []
for (const mutant of selected) {
  const outcome = await run(mutant)
  results.push([mutant, outcome])
  console.log(`${outcome.padEnd(8)} ${mutant.name}`)
}

const failed = pipe(
  results,
  Array.filter(([, outcome]) => outcome !== 'killed')
)
console.log(
  `\n${results.length - failed.length} of ${results.length} mutants killed`
)
process.exit(Array.isReadonlyArrayNonEmpty(failed) ? 1 : 0)
