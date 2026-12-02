import { Array, Match, Predicate, Record, Result } from 'effect'
import IntlMessageFormat from 'intl-messageformat'
import i18n, { resources } from '../index'

const getStrings = (value: unknown): string[] =>
  Match.value(value).pipe(
    Match.when(Match.string, (text) => [text]),
    Match.when(Match.record, (node) =>
      Array.flatMap(Record.values(node), getStrings)
    ),
    Match.orElse(() => [])
  )

const parses = (language: string) => (text: string) =>
  Result.isSuccess(
    Result.try(
      () =>
        new IntlMessageFormat(text, language, undefined, { ignoreTag: true })
    )
  )

describe('i18n interpolation', () => {
  // i18next-icu prints a string raw when this parser rejects it
  it.each(Record.keys(resources))('%s strings all parse as ICU', (language) => {
    expect(
      Array.filter(
        getStrings(resources[language]),
        Predicate.not(parses(language))
      )
    ).toEqual([])
  })

  it.each([
    [
      'en',
      'vacation:scheduled.description',
      { start: 'Mon, Jun 17', end: 'Thu, Jun 20' },
      'Reminders will pause automatically from Mon, Jun 17 to Thu, Jun 20.',
    ],
    [
      'en',
      'vacation:active.description',
      { end: 'Thu, Jun 20' },
      'Care reminders are paused until Thu, Jun 20. When your vacation ends, due dates are moved forward so you can ease back in.',
    ],
    [
      'en',
      'vacation:active.startLocked',
      { start: 'Mon, Jun 17' },
      'Started Mon, Jun 17 — only the return date can change.',
    ],
    [
      'en',
      'settings:notifications.vacationActiveUntil',
      { date: 'Thu, Jun 20' },
      'Until Thu, Jun 20',
    ],
    [
      'fr',
      'vacation:scheduled.description',
      { start: 'lun. 17 juin', end: 'jeu. 20 juin' },
      'Les rappels seront automatiquement en pause du lun. 17 juin au jeu. 20 juin.',
    ],
    [
      'fr',
      'vacation:active.description',
      { end: 'jeu. 20 juin' },
      'Les rappels d’entretien sont en pause jusqu’au jeu. 20 juin. À la fin de vos vacances, les échéances sont décalées pour reprendre en douceur.',
    ],
    [
      'fr',
      'vacation:active.startLocked',
      { start: 'lun. 17 juin' },
      'Commencées le lun. 17 juin — seule la date de retour peut changer.',
    ],
    [
      'fr',
      'settings:notifications.vacationActiveUntil',
      { date: 'jeu. 20 juin' },
      'Jusqu’au jeu. 20 juin',
    ],
  ])('%s %s prints the day', (lng, key, values, sentence) => {
    expect(i18n.t(key, { ...values, lng })).toBe(sentence)
  })
})
