import { Array, Effect, Logger, Tracer } from 'effect'

export interface SpanEvent {
  readonly name: string
  readonly attributes: Readonly<Record<string, unknown>>
}

// Runs an effect with the production log-to-span bridge (`Logger.tracerLogger`,
// as `LoggerLayer` installs it) and returns the span events Honeycomb would
// receive: the event name and the attributes an operator can query.
export const withSpanEvents = <A, E, R>(
  effect: Effect.Effect<A, E, R>
): Effect.Effect<
  { readonly value: A; readonly events: ReadonlyArray<SpanEvent> },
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
        events: Array.flatMap(spans, (span) =>
          Array.map(span.events, ([name, , attributes]) => ({
            name,
            attributes,
          }))
        ),
      }))
    )
  })
