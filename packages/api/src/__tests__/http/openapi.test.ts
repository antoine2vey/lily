import { Api } from '@lily/api/api'
import { OpenApi } from 'effect/http-api'
import { describe, expect, it } from 'vitest'

const document = OpenApi.fromApi(Api)

describe('OpenAPI document', () => {
  it('documents the scope challenge on POST /api/v1/plants as optional', () => {
    const forbidden = document.paths['/api/v1/plants']?.post?.responses?.['403']

    expect(forbidden?.headers?.['www-authenticate']).toEqual({
      schema: { type: 'string' },
      required: false,
    })
  })

  it('requires www-authenticate on no 403', () => {
    const required = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.entries(item)
        .filter(
          ([, operation]) =>
            'responses' in operation &&
            operation.responses['403']?.headers?.['www-authenticate']?.required
        )
        .map(([method]) => `${method} ${path}`)
    )

    expect(required).toEqual([])
  })
})
