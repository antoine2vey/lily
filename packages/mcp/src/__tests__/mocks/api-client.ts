import { ApiClient, type IApiClient } from '@lily/mcp/api-client'
import { Effect, Layer } from 'effect'

const emptyPaginated = {
  items: [],
  hasMore: false,
  total: 0,
  page: 1,
  limit: 100,
}

export const createMockApiClient = (
  overrides: Partial<IApiClient> = {}
): Layer.Layer<ApiClient> => {
  const defaults: IApiClient = {
    sendMagicLink: () => Effect.succeed({ message: 'sent' }),
    issueServiceToken: () => Effect.die(new Error('Not mocked')),
    listPlants: () => Effect.succeed(emptyPaginated),
    getPlant: () => Effect.die(new Error('Not mocked')),
    createPlant: () => Effect.die(new Error('Not mocked')),
    getCareLogs: () => Effect.succeed(emptyPaginated),
    carePlant: () => Effect.die(new Error('Not mocked')),
    updatePlant: () => Effect.die(new Error('Not mocked')),
    markPlantDead: () => Effect.die(new Error('Not mocked')),
    deletePlant: () => Effect.die(new Error('Not mocked')),
    deleteCareLog: () => Effect.die(new Error('Not mocked')),
    createRoom: () => Effect.die(new Error('Not mocked')),
    setVacation: () => Effect.die(new Error('Not mocked')),
    cancelVacation: Effect.die(new Error('Not mocked')),
    updateReminders: () => Effect.die(new Error('Not mocked')),
    getCareTasks: Effect.succeed({
      overdue: [],
      today: [],
      upcoming: [],
      completedToday: 0,
      windowDays: [],
    }),
    queryKnowledge: () => Effect.succeed({ answer: '', sources: [] }),
    getRecentActivities: () => Effect.succeed({ items: [] }),
    getRooms: Effect.succeed([]),
    searchPlantCatalog: () => Effect.succeed([]),
    getVacation: Effect.succeed({
      status: 'none',
      startDate: null,
      endDate: null,
    }),
    getUserSettings: Effect.die(new Error('Not mocked')),
    getSubscription: Effect.die(new Error('Not mocked')),
    refreshToken: () => Effect.die(new Error('Not mocked')),
  }
  return Layer.succeed(ApiClient, { ...defaults, ...overrides })
}
