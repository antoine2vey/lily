import { Array, Effect, Logger, Tracer } from 'effect'

export interface Recorded {
  readonly name: string
  readonly attributes: Readonly<Record<string, unknown>>
}

// Runs an effect with the production log-to-span bridge (`Logger.tracerLogger`,
// as `LoggerLayer` installs it) and returns the spans and span events
// Honeycomb would receive: each name and the attributes an operator can query.
export const withSpanEvents = <A, E, R>(
  effect: Effect.Effect<A, E, R>
): Effect.Effect<
  {
    readonly value: A
    readonly spans: ReadonlyArray<Recorded>
    readonly events: ReadonlyArray<Recorded>
  },
  E,
  R
> =>
  Effect.suspend(() => {
    const spans: Array<Tracer.NativeSpan> = []
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options)
        spans.push(span)
        return span
      },
    })
    return effect.pipe(
      Effect.withSpan('test'),
      Effect.withTracer(tracer),
      Effect.provide(Logger.layer([Logger.tracerLogger])),
      Effect.map((value) => ({
        value,
        spans: Array.map(spans, (span) => ({
          name: span.name,
          attributes: Object.fromEntries(span.attributes),
        })),
        events: Array.flatMap(spans, (span) =>
          Array.map(span.events, ([name, , attributes]) => ({
            name,
            attributes,
          }))
        ),
      }))
    )
  })
