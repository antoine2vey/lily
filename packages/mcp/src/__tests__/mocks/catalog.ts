import { type CatalogPlant, type LanguageCode, Rating } from '@lily/shared'
import { CATALOG } from '@lily/shared/plant-catalog'
import { Array, Order, pipe } from 'effect'

export const catalogEntry = (
  entry: Partial<CatalogPlant> & Pick<CatalogPlant, 'name'>
): CatalogPlant => ({
  id: `catalog-${entry.name}`,
  scientificName: null,
  family: null,
  description: null,
  category: null,
  imageUrl: null,
  wateringFrequencyDays: 7,
  fertilizationFrequencyDays: null,
  mistingFrequencyDays: null,
  repottingFrequencyDays: null,
  humidityRating: Rating.make(50),
  lightingRating: Rating.make(50),
  petToxicityRating: Rating.make(50),
  wateringRating: Rating.make(50),
  luxNeeded: null,
  ...entry,
})

/** The catalog as `GET /plant-catalog` serves it to a user of `language`. */
export const servedCatalog = (
  language: LanguageCode
): ReadonlyArray<CatalogPlant> =>
  pipe(
    CATALOG,
    Array.map((row) =>
      catalogEntry({
        ...row,
        id: `catalog-${row.scientificName}`,
        name: row.translations[language].name,
        description: row.translations[language].description,
        humidityRating: Rating.make(row.humidityRating),
        lightingRating: Rating.make(row.lightingRating),
        petToxicityRating: Rating.make(row.petToxicityRating),
        wateringRating: Rating.make(row.wateringRating),
      })
    ),
    Array.sort(
      Order.mapInput(Order.String, (entry: CatalogPlant) => entry.name)
    )
  )
