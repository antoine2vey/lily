declare const OwnedDeviceTokenIdBrand: unique symbol
declare const FittingRoomIdBrand: unique symbol
declare const OwnedConversationIdBrand: unique symbol

/** A device token the check found registered to the current user. */
export type OwnedDeviceTokenId = string & {
  readonly [OwnedDeviceTokenIdBrand]: true
}

/**
 * A room the check found owned by the plant's owner, which is not always the
 * current user: a Canopy plant sits in a room of its Canopy.
 */
export type FittingRoomId = string & { readonly [FittingRoomIdBrand]: true }

/** A conversation the check found owned by the current user. */
export type OwnedConversationId = string & {
  readonly [OwnedConversationIdBrand]: true
}
