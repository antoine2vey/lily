import {
  FREE_TIER,
  settings,
  subscription,
} from '@lily/mcp/__tests__/mocks/account'
import { callToolOn, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import {
  fakeFileNetwork,
  fileEnvironment,
  PHOTO_URL,
} from '@lily/mcp/__tests__/mocks/file-network'
import { identification } from '@lily/mcp/__tests__/mocks/identification'
import { makePlant } from '@lily/mcp/__tests__/mocks/plant'
import { ApiClientLive } from '@lily/mcp/api-client'
import { API_PREFIX, Room, SubscriptionInfo } from '@lily/shared'
import {
  MCP_ENDPOINTS,
  type McpEndpoint,
  TOOL_ACCESS,
  type ToolName,
} from '@lily/shared/auth/tool-access'
import { Plant, PlantDetail, PlantsListResponse } from '@lily/shared/plant'
import { UserSettings } from '@lily/shared/user'
import {
  Array,
  ConfigProvider,
  Layer,
  Option,
  Order,
  pipe,
  Record,
  Schema,
  String,
} from 'effect'
import { FetchHttpClient } from 'effect/http'
import { describe, expect, it } from 'vitest'

const PLANT_ID = '3f2b8c1e-5d4a-4b7e-9c0d-1a2b3c4d5e6f'
const ROOM_ID = '7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const CARE_LOG_ID = '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e'

/** A body each endpoint answers with, which its schema in the client decodes. */
const BODIES: Record<McpEndpoint, unknown> = {
  'plants.getPlants': Schema.encodeSync(Schema.toCodecJson(PlantsListResponse))(
    {
      items: [makePlant()],
      hasMore: false,
      total: 1,
      page: 1,
      limit: 100,
    }
  ),
  'plants.getPlant': Schema.encodeSync(Schema.toCodecJson(PlantDetail))({
    ...makePlant(),
    photos: [],
  }),
  'plants.createPlant': Schema.encodeSync(Schema.toCodecJson(Plant))(
    makePlant()
  ),
  'plants.carePlant': Schema.encodeSync(Schema.toCodecJson(Plant))(makePlant()),
  'plants.updatePlant': Schema.encodeSync(Schema.toCodecJson(Plant))(
    makePlant()
  ),
  'plants.markPlantDead': Schema.encodeSync(Schema.toCodecJson(Plant))(
    makePlant()
  ),
  'plants.deletePlant': Schema.encodeSync(Schema.toCodecJson(Plant))(
    makePlant()
  ),
  'careLogs.deleteCareLog': { message: 'Care log deleted successfully' },
  'rooms.createRoom': Schema.encodeSync(Schema.toCodecJson(Room))({
    id: ROOM_ID,
    name: 'Kitchen',
    icon: '🏠',
    luminosity: null,
    orientation: null,
    isOutdoor: false,
    order: 1,
    userId: 'user-1',
    canopyId: null,
    createdAt: new Date('2026-12-01'),
    updatedAt: new Date('2026-12-01'),
  }),
  'vacation.setVacation': {
    status: 'scheduled',
    startDate: '2026-12-20T00:00:00.000Z',
    endDate: '2026-12-27T00:00:00.000Z',
  },
  'vacation.cancelVacation': {
    status: 'none',
    startDate: null,
    endDate: null,
  },
  'users.updateUserSettings': { preferredNotificationTime: '08:30' },
  'careLogs.getCareLogs': {
    items: [],
    hasMore: false,
    total: 0,
    page: 1,
    limit: 20,
  },
  'careLogs.getRecentActivities': { items: [] },
  'careTasks.getCareTasks': {
    overdue: [],
    today: [],
    upcoming: [],
    completedToday: 0,
    windowDays: [],
  },
  'knowledge.queryKnowledge': { answer: 'Water it weekly.', sources: [] },
  'rooms.getRooms': [],
  'plantCatalog.getPlantCatalog': [],
  'vacation.getVacation': { status: 'none', startDate: null, endDate: null },
  'users.getUserSettings': Schema.encodeSync(Schema.toCodecJson(UserSettings))(
    settings()
  ),
  'subscriptions.getCurrentSubscription': Schema.encodeSync(
    Schema.toCodecJson(SubscriptionInfo)
  )(subscription(FREE_TIER)),
  'plants.aiIdentify': identification(),
  'plants.setPlantImage': Schema.encodeSync(Schema.toCodecJson(Plant))(
    makePlant()
  ),
}

/** Arguments that reach every branch of each tool that calls the API. */
const CASES: {
  readonly [Name in ToolName]: Array.NonEmptyReadonlyArray<
    Record<string, unknown>
  >
} = {
  list_plants: [{}],
  get_plant_details: [{ plantId: PLANT_ID }],
  get_care_tasks: [{}],
  get_overdue_plants: [{}],
  care_plant: [{ plantId: PLANT_ID, type: 'watering' }],
  create_plant: [
    { name: 'Fern', wateringFrequencyDays: 7 },
    { name: 'Fern', wateringFrequencyDays: 7, species: 'Nephrolepis' },
  ],
  ask_plant_question: [{ question: 'How often do I water a fern?' }],
  list_rooms: [{}],
  get_care_history: [{ plantId: PLANT_ID }, {}],
  search_plant_catalog: [{ query: 'fern' }],
  get_vacation: [{}],
  get_account: [{}],
  update_plant: [{ plantId: PLANT_ID, name: 'Kitchen fern', roomId: ROOM_ID }],
  create_room: [{ name: 'Kitchen' }],
  set_vacation: [
    { startDate: '2026-12-20', endDate: '2026-12-27' },
    { cancel: true },
  ],
  update_reminders: [{ reminderTime: '08:30' }],
  mark_plant_dead: [{ plantId: PLANT_ID, cause: 'overwatering' }],
  undo_care_log: [{ plantId: PLANT_ID, careLogId: CARE_LOG_ID }],
  delete_plant: [{ plantId: PLANT_ID }],
  identify_plant: [{ image: { download_url: PHOTO_URL, file_id: 'file-1' } }],
  set_plant_photo: [
    {
      plantId: PLANT_ID,
      image: { download_url: PHOTO_URL, file_id: 'file-1' },
    },
  ],
}

const routeMatches = (route: string, method: string, path: string) => {
  const [routeMethod, routePath = ''] = String.split(route, ' ')
  const expected = String.split(routePath, '/')
  const sent = String.split(path, '/')
  return (
    routeMethod === method &&
    expected.length === sent.length &&
    Array.every(
      Array.zip(expected, sent),
      ([want, got]) => String.startsWith(':')(want) || want === got
    )
  )
}

/**
 * The real API client, on a fetch that answers each endpoint of
 * `MCP_ENDPOINTS` and records the name of the one a request reached.
 */
const recordingClient = (reached: string[]) =>
  ApiClientLive.pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch, ((
        input: RequestInfo | URL,
        init?: RequestInit
      ) => {
        const request = new Request(input, init)
        const path = String.replace(
          API_PREFIX,
          ''
        )(new URL(request.url).pathname)
        return pipe(
          Record.toEntries(MCP_ENDPOINTS),
          Array.findFirst(([, route]) =>
            routeMatches(route, request.method, path)
          ),
          Option.match({
            onNone: () => {
              reached.push(`no endpoint: ${request.method} ${path}`)
              return Promise.resolve(new Response(null, { status: 404 }))
            },
            onSome: ([name]) => {
              reached.push(name)
              return Promise.resolve(Response.json(BODIES[name]))
            },
          })
        )
      }) as typeof fetch)
    ),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          API_BASE_URL: 'http://api.test',
          SERVICE_TOKEN_SECRET: 'secret',
        })
      )
    )
  )

describe('TOOL_ACCESS', () => {
  it.each(Record.keys(TOOL_ACCESS))(
    '%s calls every endpoint it lists and no other, with only its scope',
    async (name) => {
      const { scope, endpoints } = TOOL_ACCESS[name]
      const reached: string[] = []

      for (const args of CASES[name]) {
        const result = await callToolOn(
          recordingClient(reached),
          name,
          args,
          connectionWith([scope]),
          fileEnvironment(fakeFileNetwork())
        )
        expect(result).toMatchObject({ isError: false })
      }

      expect(Array.sort(Array.dedupe(reached), Order.String)).toEqual(
        Array.sort(endpoints, Order.String)
      )
    }
  )
})
