// jest globals provided via @types/jest
import {
  getDeviceTimezone,
  resolveNotificationRoute,
} from '@/utils/notifications'

describe('resolveNotificationRoute', () => {
  it('routes watering_reminder with single plant to plant screen', () => {
    const route = resolveNotificationRoute({
      topic: 'watering_reminder',
      plantIds: 'plant-1',
    })
    expect(route).toBe('/(app)/plant/plant-1')
  })

  it('routes watering_reminder with multiple plants to care tab', () => {
    const route = resolveNotificationRoute({
      topic: 'watering_reminder',
      plantIds: 'plant-1,plant-2',
    })
    expect(route).toBe('/(app)/(tabs)/care')
  })

  it('routes fertilization_reminder to care tab when no plants', () => {
    const route = resolveNotificationRoute({
      topic: 'fertilization_reminder',
    })
    expect(route).toBe('/(app)/(tabs)/care')
  })

  it('routes new_follower with senderId to public profile', () => {
    const route = resolveNotificationRoute({
      topic: 'new_follower',
      senderId: 'user-99',
    })
    expect(route).toBe('/(app)/public-profile/user-99')
  })

  it('routes new_follower with an empty senderId to null', () => {
    const route = resolveNotificationRoute({
      topic: 'new_follower',
      senderId: '',
    })
    expect(route).toBeNull()
  })

  it('routes new_follower without senderId to null', () => {
    const route = resolveNotificationRoute({
      topic: 'new_follower',
    })
    expect(route).toBeNull()
  })

  describe.each([
    'delegation_request',
    'delegation_accepted',
    'delegation_rejected',
    'delegation_canceled',
    'delegation_activated',
    'delegation_completed',
  ])('%s', (topic) => {
    it('routes a delegationId to the delegation detail', () => {
      const route = resolveNotificationRoute({
        topic,
        title: 'Delegation',
        body: 'Someone asked you to care for their plants',
        delegationId: 'deleg-1',
      })
      expect(route).toBe('/(app)/delegation/deleg-1')
    })

    it('routes a push without a delegationId to the delegations list', () => {
      const route = resolveNotificationRoute({ topic })
      expect(route).toBe('/(app)/delegations')
    })

    it('routes an empty delegationId to the delegations list', () => {
      const route = resolveNotificationRoute({ topic, delegationId: '' })
      expect(route).toBe('/(app)/delegations')
    })
  })

  it('routes canopy_invitation with invitationId to the invitation', () => {
    const route = resolveNotificationRoute({
      topic: 'canopy_invitation',
      invitationId: 'inv-1',
    })
    expect(route).toBe('/(app)/canopy-invitation/inv-1')
  })

  it('routes canopy_invitation with a numeric invitationId to null', () => {
    const route = resolveNotificationRoute({
      topic: 'canopy_invitation',
      invitationId: 7,
    })
    expect(route).toBeNull()
  })

  it('routes canopy_invitation with an empty invitationId to null', () => {
    const route = resolveNotificationRoute({
      topic: 'canopy_invitation',
      invitationId: '',
    })
    expect(route).toBeNull()
  })

  it('routes daily_tip to tip modal with encoded params', () => {
    const route = resolveNotificationRoute({
      topic: 'daily_tip',
      title: 'Tip of the day',
      body: 'Water your plants in the morning',
    })
    expect(route).toBe(
      `/(app)/tip?title=${encodeURIComponent('Tip of the day')}&body=${encodeURIComponent('Water your plants in the morning')}`
    )
  })

  it('routes plant_anniversary with single plant to plant screen', () => {
    const route = resolveNotificationRoute({
      topic: 'plant_anniversary',
      plantIds: 'plant-7',
    })
    expect(route).toBe('/(app)/plant/plant-7')
  })

  it('routes plant_anniversary without plants to plants tab', () => {
    const route = resolveNotificationRoute({
      topic: 'plant_anniversary',
    })
    expect(route).toBe('/(app)/(tabs)/plants')
  })

  it('returns null for unknown topic', () => {
    const route = resolveNotificationRoute({
      topic: 'something_new',
    })
    expect(route).toBeNull()
  })

  it('handles non-string plantIds gracefully', () => {
    const route = resolveNotificationRoute({
      topic: 'watering_reminder',
      plantIds: 42,
    })
    expect(route).toBe('/(app)/(tabs)/care')
  })
})

describe('getDeviceTimezone', () => {
  const onDevice = (timeZone: string) =>
    jest.spyOn(Intl, 'DateTimeFormat').mockReturnValue({
      resolvedOptions: () => ({ timeZone }),
    } as Intl.DateTimeFormat)

  afterEach(() => jest.restoreAllMocks())

  it.each([
    ['Asia/Calcutta', 'Asia/Kolkata'],
    ['Europe/Paris', 'Europe/Paris'],
    ['Mars/Base', 'UTC'],
  ])('reports %j as %j', (device, zone) => {
    onDevice(device)

    expect(getDeviceTimezone()).toBe(zone)
  })
})
