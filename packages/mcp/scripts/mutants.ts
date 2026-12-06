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
  | { readonly package: 'api'; readonly files: ReadonlyArray<string> }

interface Mutant {
  readonly name: string
  readonly file: string
  readonly from: string
  readonly to: string
  readonly suite: Suite
}

const MCP: Suite = { package: 'mcp' }
const MCP_TSC: Suite = { package: 'mcp-tsc' }
const api = (...files: ReadonlyArray<string>): Suite => ({
  package: 'api',
  files,
})

const TOOLS = 'packages/mcp/src/tools'
const ENDPOINT_SCOPES_TEST =
  'src/__tests__/services/auth/endpoint-scopes.test.ts'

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
    from: 'Match.when(Match.is(403, 404), () => notFound),',
    to: 'Match.when(Match.is(403, 404), () => PLANT_NOT_FOUND),',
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
    from: 'HttpServerResponse.jsonUnsafe(\n          keysSet(A_CONNECTION_MAY_SET, settings, stored)\n        ),',
    to: 'HttpServerResponse.jsonUnsafe(stored),',
    suite: api('src/__tests__/services/user/connection-settings.test.ts'),
  },
  {
    name: 'a connection sends a plant picture',
    file: 'packages/api/src/services/plants/helpers/image-within-grant.ts',
    from: "Option.isSome(Option.fromUndefinedOr(image)) &&\n    Grant.$is('Connection')(grant)",
    to: 'false',
    suite: api('src/__tests__/services/plants/image-within-grant.test.ts'),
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
    Match.when({ package: 'api' }, ({ files }) => [
      'bun',
      'run',
      '--filter=@lily/api',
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
