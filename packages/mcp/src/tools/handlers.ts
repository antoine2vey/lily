import { type ApiAccess, clientFor } from '@lily/mcp/api-access'
import {
  ApiClient,
  ApiRateLimitedError,
  type ApiRefusedError,
  CurrentJwt,
  PLANT_NOT_FOUND,
  publicApiFailure,
  rateLimitedText,
} from '@lily/mcp/api-client'
import {
  type MalformedChallenge,
  protectedResourceMetadataUrl,
  type Refusal,
  refusalText,
  Target,
  wwwAuthenticate,
} from '@lily/mcp/auth/challenge'
import { authorizeCall } from '@lily/mcp/auth/resolve-user'
import {
  clientForLog,
  hasFeatures,
  RequiresFeatures,
} from '@lily/mcp/client-features'
import { McpServerUrl } from '@lily/mcp/config'
import { imageDownloader } from '@lily/mcp/file-download'
import {
  askPlantQuestionEffect,
  carePlantEffect,
  createPlantEffect,
  createRoomEffect,
  deletePlantEffect,
  getAccountEffect,
  getCareHistoryEffect,
  getCareTasksEffect,
  getOverduePlantsEffect,
  getPlantDetailsEffect,
  getVacationEffect,
  identifyPlantEffect,
  listPlantsEffect,
  listRoomsEffect,
  markPlantDeadEffect,
  searchPlantCatalogEffect,
  setPlantPhotoEffect,
  setVacationEffect,
  undoCareLogEffect,
  updatePlantEffect,
  updateRemindersEffect,
} from '@lily/mcp/tools'
import type { CreatePlantRefusedError } from '@lily/mcp/tools/create-plant'
import {
  AskPlantQuestion,
  CarePlant,
  CreatePlant,
  CreateRoom,
  DeletePlant,
  FileParams,
  GetAccount,
  GetCareHistory,
  GetCareTasks,
  GetOverduePlants,
  GetPlantDetails,
  GetVacation,
  IdentifyPlant,
  ListPlants,
  ListRooms,
  MarkPlantDead,
  SearchPlantCatalog,
  SetPlantPhoto,
  SetVacation,
  UndoCareLog,
  UpdatePlant,
  UpdateReminders,
} from '@lily/mcp/tools/definitions'
import type { IdentifyPlantRefusedError } from '@lily/mcp/tools/identify-plant'
import { escapeInlineMarkdown, inlineCode } from '@lily/mcp/tools/markdown'
import { TOOL_SCOPES, type ToolName } from '@lily/mcp/tools/scopes'
import type { SetPlantPhotoRefusedError } from '@lily/mcp/tools/set-plant-photo'
import { ExternalServiceError } from '@lily/shared'
import type { Scope } from '@lily/shared/auth'
import type { TOOL_ACCESS } from '@lily/shared/auth/tool-access'
import {
  Array,
  Context,
  Effect,
  String as EffectString,
  Layer,
  Option,
  Predicate,
  pipe,
  Record,
  Result,
  Schema,
} from 'effect'
import { McpSchema, McpServer, Tool } from 'effect/ai'

type ToolOutput = { readonly text: string; readonly [key: string]: unknown }

const widgetMetaOf = (tool: Tool.Any) =>
  Context.getOption(tool.annotations, Tool.Meta)

const fileParamsOf = (tool: Tool.Any) =>
  Option.match(Context.getOption(tool.annotations, FileParams), {
    onNone: () => ({}),
    onSome: (params) => ({ 'openai/fileParams': params }),
  })

const isLinkedFile = Schema.is(Schema.Struct({ download_url: Schema.String }))

const hostOf = (file: unknown) =>
  pipe(
    Option.liftPredicate(file, isLinkedFile),
    Option.map(({ download_url }) => download_url),
    Option.filter((url) => URL.canParse(url)),
    Option.map((url) => new URL(url).host),
    Option.getOrNull
  )

/**
 * A file's `download_url` is a signed link to the user's file, so the log
 * writes each file parameter as the link's host only.
 */
const argsForLog = (tool: Tool.Any) => {
  const files = Option.getOrElse(
    Context.getOption(tool.annotations, FileParams),
    () => []
  )
  return (params: unknown) =>
    JSON.stringify(params, (key, value: unknown) =>
      Array.contains(files, key) ? { host: hostOf(value) } : value
    )
}

/**
 * Closed objects (`additionalProperties: false`) keep models from inventing
 * arguments; `Tool.getJsonSchema` would emit `true`. Arguments are still
 * decoded leniently.
 */
const inputJsonSchema = (tool: Tool.Any) => {
  const document = Schema.toJsonSchemaDocument(tool.parametersSchema, {
    onExcessProperty: 'error',
  })
  return Record.isEmptyRecord(document.definitions)
    ? document.schema
    : { ...document.schema, $defs: document.definitions }
}

/**
 * ChatGPT reads `securitySchemes` to know which scopes a tool needs before
 * it calls it, and `openai/fileParams` to know which parameters take a file
 * the user attached. `McpSchema.Tool` has no such fields, so they travel in
 * `_meta`.
 */
const toMcpTool = (tool: Tool.Any, scope: Scope) =>
  Schema.decodeUnknownEffect(McpSchema.ToolJson)(inputJsonSchema(tool)).pipe(
    Effect.map(
      (inputSchema) =>
        new McpSchema.Tool({
          name: tool.name,
          description: Tool.getDescription(tool),
          inputSchema,
          annotations: {
            title: Context.getOrUndefined(tool.annotations, Tool.Title),
            readOnlyHint: Context.get(tool.annotations, Tool.Readonly),
            destructiveHint: Context.get(tool.annotations, Tool.Destructive),
            idempotentHint: Context.get(tool.annotations, Tool.Idempotent),
            openWorldHint: Context.get(tool.annotations, Tool.OpenWorld),
          },
          _meta: {
            ...Option.getOrUndefined(widgetMetaOf(tool)),
            ...fileParamsOf(tool),
            securitySchemes: [{ type: 'oauth2', scopes: [scope] }],
          },
        })
    ),
    Effect.orDie
  )

/**
 * Effect lists a tool only to a session whose `EnabledWhen` passes, and
 * answers a call to a tool it does not list as an unknown tool.
 */
const annotationsOf = (tool: Tool.Any) =>
  Option.match(Context.getOption(tool.annotations, RequiresFeatures), {
    onNone: () => tool.annotations,
    onSome: (required) =>
      Context.add(
        tool.annotations,
        McpSchema.EnabledWhen,
        hasFeatures(required)
      ),
  })

/**
 * ChatGPT needs the widget `_meta` on the result as well as on the tool
 * descriptor to bind `structuredContent` to the widget iframe.
 */
const successResult = (tool: Tool.Any, { text, ...structured }: ToolOutput) =>
  Option.match(widgetMetaOf(tool), {
    onNone: () =>
      new McpSchema.CallToolResult({ content: [{ type: 'text', text }] }),
    onSome: (meta) =>
      new McpSchema.CallToolResult({
        content: [{ type: 'text', text }],
        structuredContent: structured,
        _meta: meta,
      }),
  })

/**
 * Failures are reported as a tool result with `isError: true` so the model
 * sees them; a JSON-RPC error makes clients mark the tool as unavailable.
 */
const errorResult = (error: unknown, notFound: string, refused?: string) =>
  new McpSchema.CallToolResult({
    isError: true,
    content: [
      {
        type: 'text',
        // Tagged errors without a message field have message ''.
        text:
          error instanceof ApiRateLimitedError
            ? rateLimitedText(error)
            : error instanceof ExternalServiceError
              ? publicApiFailure(error, notFound, refused)
              : Predicate.isTagged(error, 'ApiRefusedError') &&
                  Predicate.hasProperty(error, 'message') &&
                  Predicate.isString(error.message)
                ? escapeInlineMarkdown(error.message)
                : Predicate.hasProperty(error, 'message') &&
                    Predicate.isString(error.message) &&
                    EffectString.isNonEmpty(error.message)
                  ? error.message
                  : 'Lily could not complete this request.',
      },
    ],
  })

/**
 * ChatGPT starts a new authorization when the result of a call carries
 * `_meta["mcp/www_authenticate"]`. Every other refusal reaches a tool only
 * when the request did not pass the endpoint guard.
 */
const refusalResult = (refusal: Refusal, resourceMetadataUrl: string) => {
  const result = (meta: Option.Option<string>) =>
    new McpSchema.CallToolResult({
      isError: true,
      content: [{ type: 'text', text: refusalText(refusal) }],
      ...Option.match(meta, {
        onNone: () => ({}),
        onSome: (header) => ({ _meta: { 'mcp/www_authenticate': [header] } }),
      }),
    })
  return refusal._tag === 'MetaChallenge'
    ? pipe(
        wwwAuthenticate(refusal, resourceMetadataUrl),
        Result.map((header) => result(Option.some(header)))
      )
    : Result.succeed(result(Option.none()))
}

type ToolFailure =
  | ExternalServiceError
  | ApiRateLimitedError
  | ApiRefusedError
  | CreatePlantRefusedError
  | IdentifyPlantRefusedError
  | SetPlantPhotoRefusedError

// The not-found text of a failure that no lookup of the tool caused.
const NO_LOOKUP = 'Lily could not complete this request.'

type WriteTool = {
  [N in ToolName]: (typeof TOOL_ACCESS)[N]['scope'] extends `${string}:read`
    ? never
    : N
}[ToolName]

/**
 * What a write tool answers when the API refuses the change with a 403. The
 * API answers 403 for a record the caller can see but may not change, such
 * as a Canopy plant another member added, so a write tool never answers it
 * with its not-found text. Who may do what follows `allowedRoles` in the
 * API's `plant-access.ts`. `create_plant` and `identify_plant` read their
 * 403 themselves: the API answers it for a full plant limit or a used
 * monthly quota, which the tool names. `set_plant_photo` answers a 403 with
 * its not-found text, because every role that sees a plant may edit it.
 */
export const WRITE_REFUSED: Record<
  Exclude<WriteTool, 'create_plant' | 'identify_plant' | 'set_plant_photo'>,
  string
> = {
  care_plant: 'Lily refused to log this care, so nothing was recorded.',
  update_plant: 'Lily refused this change to the plant, so nothing was saved.',
  create_room: 'Lily refused to create this room, so nothing was created.',
  set_vacation: 'Lily refused to change your vacation, so it stays as it was.',
  update_reminders:
    'Lily refused to change your reminders, so they stay as they were.',
  mark_plant_dead:
    "Lily refused to mark this plant as dead, so it stays as it was. Only the plant's owner and the members of its Canopy can, not someone who looks after it for its owner.",
  undo_care_log:
    "Lily refused to undo this care log, so it stays. On a plant you share or look after, you can undo only the care you logged yourself. The plant's owner, the member who added it to the Canopy and the Canopy owner can undo any care.",
  delete_plant:
    'Lily refused to delete this plant, so it stays. A plant shared in a Canopy can be deleted only by the member who added it or by the Canopy owner, and a plant you look after for someone else only by its owner.',
}

const refusedText = (name: ToolName): Option.Option<string> => {
  const texts: Readonly<Record<string, string>> = WRITE_REFUSED
  return Record.get(texts, name)
}

export const ToolsLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer
    const apiClient = yield* ApiClient
    const resourceMetadataUrl = protectedResourceMetadataUrl(
      yield* McpServerUrl
    )
    const downloadImage = yield* imageDownloader

    const register = <N extends ToolName, P>(
      tool: Tool.Tool<
        N,
        {
          readonly parameters: Schema.Decoder<P>
          readonly success: Schema.Top
          readonly failure: Schema.Top
          readonly failureMode: Tool.FailureMode
        },
        unknown
      >,
      notFound: string | ((params: P) => string),
      run: (
        params: P
      ) => Effect.Effect<
        ToolOutput,
        ToolFailure,
        ApiAccess<NoInfer<N>> | CurrentJwt
      >
    ) => {
      const decode = Schema.decodeUnknownEffect(tool.parametersSchema)
      const scope = TOOL_SCOPES[tool.name]
      const target = Target.Tool({ name: tool.name, scope })
      const refused = Option.getOrUndefined(refusedText(tool.name))
      const logged = argsForLog(tool)
      const caller = McpSchema.McpRequestContext.useSync(
        ({ clientInfo, clientCapabilities }) =>
          `tool=${tool.name} ${clientForLog({ clientInfo, capabilities: clientCapabilities })}`
      )
      const failed =
        (notFoundText: string) =>
        (error: ToolFailure | Schema.SchemaError | MalformedChallenge) =>
          Effect.as(
            Effect.flatMap(caller, (who) =>
              Effect.logWarning(`${who} failed`, error)
            ),
            errorResult(error, notFoundText, refused)
          )
      const notFoundFor = (params: P) =>
        Predicate.isString(notFound) ? notFound : notFound(params)
      return Effect.flatMap(toMcpTool(tool, scope), (mcpTool) =>
        server.addTool({
          tool: mcpTool,
          annotations: annotationsOf(tool),
          // The scope is settled before the arguments are decoded, so a
          // connection that lacks it gets the challenge, not a schema error.
          handle: (payload: unknown) =>
            Effect.gen(function* () {
              const access = yield* authorizeCall(target)
              if (Result.isFailure(access)) {
                yield* Effect.logWarning(
                  `${yield* caller} refused=${access.failure._tag}`
                )
                return yield* Effect.fromResult(
                  refusalResult(access.failure, resourceMetadataUrl)
                )
              }
              const { jwt, userId } = access.success
              const params = yield* pipe(
                Option.fromNullishOr(payload),
                Option.getOrElse(() => ({})),
                decode
              )
              return yield* run(params).pipe(
                Effect.provideService(CurrentJwt, jwt),
                Effect.provideService(clientFor(tool.name), apiClient),
                Effect.flatMap((output) =>
                  Effect.as(
                    Effect.flatMap(caller, (who) =>
                      Effect.log(
                        `${who} userId=${userId} args=${logged(params)}`
                      )
                    ),
                    successResult(tool, output)
                  )
                ),
                Effect.catchTag(
                  'ExternalServiceError',
                  failed(notFoundFor(params))
                )
              )
            }).pipe(
              Effect.catchTags({
                ExternalServiceError: failed(NO_LOOKUP),
                ApiRateLimitedError: failed(NO_LOOKUP),
                ApiRefusedError: failed(NO_LOOKUP),
                CreatePlantRefusedError: failed(NO_LOOKUP),
                IdentifyPlantRefusedError: failed(NO_LOOKUP),
                SetPlantPhotoRefusedError: failed(NO_LOOKUP),
                SchemaError: failed(NO_LOOKUP),
                MalformedChallenge: failed(NO_LOOKUP),
              }),
              // A bug in a tool still answers with a result: on a JSON-RPC
              // error the client marks the tool unavailable.
              Effect.catchDefect((defect) =>
                Effect.as(
                  Effect.flatMap(caller, (who) =>
                    Effect.logError(`${who} died`, defect)
                  ),
                  errorResult(undefined, NO_LOOKUP)
                )
              )
            ),
        })
      )
    }

    const yourPlants = 'Lily could not find your plants.'
    yield* register(ListPlants, yourPlants, listPlantsEffect)
    yield* register(GetPlantDetails, PLANT_NOT_FOUND, getPlantDetailsEffect)
    yield* register(GetCareTasks, 'Lily could not find your care tasks.', () =>
      getCareTasksEffect()
    )
    yield* register(GetOverduePlants, yourPlants, () =>
      getOverduePlantsEffect()
    )
    yield* register(CarePlant, PLANT_NOT_FOUND, carePlantEffect)
    yield* register(
      CreatePlant,
      'Lily could not find where to add this plant.',
      createPlantEffect
    )
    yield* register(
      AskPlantQuestion,
      'Lily could not find the plant care knowledge base.',
      (params) =>
        Effect.map(askPlantQuestionEffect(params), (text) => ({ text }))
    )
    yield* register(ListRooms, 'Lily could not find your rooms.', () =>
      listRoomsEffect()
    )
    yield* register(
      GetCareHistory,
      ({ plantId }) =>
        Predicate.isUndefined(plantId)
          ? 'Lily could not find your recent care.'
          : PLANT_NOT_FOUND,
      getCareHistoryEffect
    )
    yield* register(
      SearchPlantCatalog,
      'Lily could not find the plant catalog.',
      searchPlantCatalogEffect
    )
    yield* register(GetVacation, 'Lily could not find your vacation.', () =>
      getVacationEffect()
    )
    yield* register(GetAccount, 'Lily could not find your account.', () =>
      getAccountEffect()
    )
    yield* register(
      UpdatePlant,
      'Not found, or not one of your plants or rooms.',
      updatePlantEffect
    )
    yield* register(
      CreateRoom,
      'Lily could not find where to create this room. A Canopy room needs a Canopy you belong to.',
      createRoomEffect
    )
    yield* register(
      SetVacation,
      'Lily could not find your vacation.',
      setVacationEffect
    )
    yield* register(
      UpdateReminders,
      'Lily could not find your account.',
      updateRemindersEffect
    )
    yield* register(MarkPlantDead, PLANT_NOT_FOUND, markPlantDeadEffect)
    yield* register(
      UndoCareLog,
      'Not found, or not one of your plants or care logs.',
      undoCareLogEffect
    )
    yield* register(DeletePlant, PLANT_NOT_FOUND, deletePlantEffect)
    yield* register(
      IdentifyPlant,
      'Lily could not identify this photo.',
      identifyPlantEffect(downloadImage)
    )
    yield* register(
      SetPlantPhoto,
      ({ plantId }) =>
        `No plant with ID ${inlineCode(plantId)} among your plants, so no photo changed.`,
      setPlantPhotoEffect(downloadImage)
    )
  })
)
