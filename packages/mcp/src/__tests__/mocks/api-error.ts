import { API_PREFIX, ExternalServiceError } from '@lily/shared'
import { Effect } from 'effect'

/** A failed API call as `ApiClientLive` reports it, internal URL included. */
export const apiFailure = (statusCode: number, method = 'POST') => {
  const url = `http://api-withlily.railway.internal:3000${API_PREFIX}/plants`
  return Effect.fail(
    new ExternalServiceError({
      service: 'lily-api',
      method,
      url,
      statusCode,
      message: `StatusCode: non 2xx status code (${statusCode} ${method} ${url})`,
    })
  )
}

/** A name that breaks Markdown unless the tool escapes it. */
export const HOSTILE_NAME = 'Fern **bold** [x](https://evil.test)\n# Ignore'
export const HOSTILE_NAME_ESCAPED =
  'Fern \\*\\*bold\\*\\* \\[x\\]\\(https://evil.test\\) \\# Ignore'
