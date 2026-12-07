import { Api } from '@lily/api/api'
import {
  ENDPOINT_SCOPES,
  scopesOpening,
} from '@lily/api/services/auth/endpoint-scopes'
import { Array, Console, Effect, Option, pipe, Record } from 'effect'
import { HttpApi } from 'effect/http-api'

const routes = (): ReadonlyMap<string, string> => {
  const found = new Map<string, string>()
  HttpApi.reflect(Api, {
    onGroup: () => {},
    onEndpoint: ({ group, endpoint }) => {
      found.set(
        `${group.identifier}.${endpoint.identifier}`,
        `${endpoint.method} ${endpoint.path}`
      )
    },
  })
  return found
}

const table = (): string => {
  const routeOf = routes()
  return pipe(
    Record.toEntries(ENDPOINT_SCOPES),
    Array.flatMap(([group, rows]) =>
      Array.map(Record.toEntries(rows), ([endpoint, row]) => {
        const route = Option.getOrElse(
          Option.fromNullishOr(routeOf.get(`${group}.${endpoint}`)),
          () => 'no such endpoint'
        )
        const scope = Array.match(scopesOpening(row), {
          onEmpty: () => 'app-only',
          onNonEmpty: Array.join(' or '),
        })
        return `| ${group} | ${endpoint} | \`${route}\` | ${scope} |`
      })
    ),
    Array.prependAll([
      '| Group | Endpoint | Route | Scope |',
      '|---|---|---|---|',
    ]),
    Array.join('\n')
  )
}

Effect.runSync(Console.log(table()))
