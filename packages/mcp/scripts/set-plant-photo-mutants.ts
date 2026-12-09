// biome-ignore-all lint/suspicious/noTemplateCurlyInString: each snippet is source text with its own ${}, not a template.
import { api, ENDPOINT_SCOPES_TEST, MCP, type Mutant, TOOLS } from './mutant'

const CLIENT = 'packages/mcp/src/api-client.ts'
const TOOL = `${TOOLS}/set-plant-photo.ts`
const DEFINITIONS = `${TOOLS}/definitions.ts`
const HANDLERS = `${TOOLS}/handlers.ts`
const SET_PLANT_IMAGE =
  'packages/api/src/services/plants/endpoints/set-plant-image.ts'
const SET_PLANT_IMAGE_TEST = 'src/__tests__/http/set-plant-image.test.ts'

export const SET_PLANT_PHOTO_MUTANTS: ReadonlyArray<Mutant> = [
  {
    name: 'photo: needs plants:write',
    file: 'packages/shared/src/domains/auth/tool-access.ts',
    from: "  set_plant_photo: {\n    scope: 'photos:write',",
    to: "  set_plant_photo: {\n    scope: 'plants:write',",
    suite: MCP,
  },
  {
    name: 'photo: setPlantImage stays app-only',
    file: 'packages/api/src/services/auth/endpoint-scopes.ts',
    from: "setPlantImage: 'photos:write',",
    to: "setPlantImage: 'app-only',",
    suite: api(ENDPOINT_SCOPES_TEST, SET_PLANT_IMAGE_TEST),
  },
  {
    name: 'photo: setPlantImage opens to plants:write',
    file: 'packages/api/src/services/auth/endpoint-scopes.ts',
    from: "setPlantImage: 'photos:write',",
    to: "setPlantImage: 'plants:write',",
    suite: api(SET_PLANT_IMAGE_TEST),
  },
  {
    name: 'photo: the API sets a dead plant its photo',
    file: SET_PLANT_IMAGE,
    from: 'plant.diedAt === null',
    to: 'true',
    suite: api(SET_PLANT_IMAGE_TEST),
  },
  {
    name: 'photo: the photo goes to the API under another field name',
    file: CLIENT,
    from: "  form.append(\n    'image',",
    to: "  form.append(\n    'images',",
    suite: MCP,
  },
  {
    name: 'photo: the photo call waits past 60 s',
    file: CLIENT,
    from: 'const SET_PLANT_IMAGE_TIMEOUT = Duration.seconds(60)',
    to: 'const SET_PLANT_IMAGE_TIMEOUT = Duration.seconds(61)',
    suite: MCP,
  },
  {
    name: 'photo: prints the plant name unescaped',
    file: TOOL,
    from: '${escapeInlineMarkdown(plant.name)}',
    to: '${plant.name}',
    suite: MCP,
  },
  {
    name: 'photo: a dead plant reads as any refusal',
    file: TOOL,
    from: 'error.statusCode === DEAD_STATUS',
    to: 'false',
    suite: MCP,
  },
  {
    name: 'photo: a download refusal says the identification was spared',
    file: TOOL,
    from: "so the plant's photo did not change.",
    to: 'so it identified nothing and used none of your monthly identifications.',
    suite: MCP,
  },
  {
    name: 'photo: the not-found text drops the plant ID',
    file: HANDLERS,
    from: '`No plant with ID ${inlineCode(plantId)} among your plants, so no photo changed.`',
    to: "'No plant among your plants, so no photo changed.'",
    suite: MCP,
  },
  {
    name: 'photo: tools/list names no file parameter',
    file: DEFINITIONS,
    from: "  .annotateMerge(hints({ title: 'Set the photo of a plant', ...CHANGES }))\n  .annotate(FileParams, ['image'])\n",
    to: "  .annotateMerge(hints({ title: 'Set the photo of a plant', ...CHANGES }))\n",
    suite: MCP,
  },
  {
    name: 'photo: listed to a client without fileLinks',
    file: DEFINITIONS,
    from: "...CHANGES }))\n  .annotate(FileParams, ['image'])\n  .annotate(RequiresFeatures, ['fileLinks'])\n",
    to: "...CHANGES }))\n  .annotate(FileParams, ['image'])\n",
    suite: MCP,
  },
]
