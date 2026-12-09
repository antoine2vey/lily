import { PHOTO_AFTER_CREATE } from '@lily/mcp/tools/definitions'

/**
 * What the server tells every client on `initialize`. It names tools, never
 * clients: a client without a feature gets no tool that needs it, and these
 * lines tell the model what to do with the tools it has.
 */
export const SERVER_INSTRUCTIONS = [
  "Lily keeps the user's plants, their watering and care schedules, and their care history.",
  'Photos of plants: when the user shares a photo of a plant, to name it or to add it, call identify_plant with the attached file if identify_plant is among your tools. If it is not, this client cannot send Lily the photo: identify the plant yourself from the photo, tell the user your guess and how sure you are, and check it with search_plant_catalog. When the user wants the plant added, pass your guess as species to create_plant. Never answer that the plant cannot be identified because identify_plant is missing.',
  `${PHOTO_AFTER_CREATE} set_plant_photo also changes the photo of a plant the user already has.`,
].join('\n\n')
