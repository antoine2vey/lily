import { Alerter, logAndAlertWarning } from '@lily/api/services/alerting'
import { Array, Effect, Option } from 'effect'

/** The sign-in that asked for the link: the app's or the MCP server's. */
export type SignInPath = 'app' | 'mcp'

/**
 * The code to answer in place of an email when `normalized` is on
 * `REVIEWER_EMAILS`, or none for any other address.
 *
 * Every use logs and alerts. The summary names the address and the path, so
 * the alert channel, which groups one summary for 15 minutes, still reports
 * each address on each path.
 */
export const reviewerInstantCode = ({
  reviewerEmails,
  normalized,
  token,
  path,
}: {
  readonly reviewerEmails: ReadonlyArray<string>
  readonly normalized: string
  readonly token: string
  readonly path: SignInPath
}): Effect.Effect<Option.Option<string>, never, Alerter> =>
  Array.contains(reviewerEmails, normalized)
    ? Effect.flatMap(Alerter, (alerter) =>
        logAndAlertWarning(
          alerter,
          'auth',
          `Reviewer instant login used (${path}): ${normalized}`,
          { email: normalized, via: path }
        )
      ).pipe(Effect.as(Option.some(token)))
    : Effect.succeedNone
