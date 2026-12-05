import { type Locale, messagesFor } from '@/i18n'
import { breadcrumbs, seo } from './seo'

type DocKey = 'About' | 'Team' | 'Privacy' | 'Terms' | 'Support' | 'Mcp'

// Content pages share one head shape: "<heading> — Lily" unless the page names its own title, a breadcrumb from home, and optional extra JSON-LD.
export const docHead = (
  locale: Locale,
  key: DocKey,
  path: string,
  jsonLd: ReadonlyArray<object> = []
) => {
  const page = messagesFor(locale)[key]
  const { heading, metaDescription } = page
  return seo({
    locale,
    path,
    title: 'title' in page ? page.title : `${heading} — Lily`,
    description: metaDescription,
    imageAlt: `Lily — ${heading}`,
    jsonLd: [
      breadcrumbs(locale, [
        ['Lily', ''],
        [heading, path],
      ]),
      ...jsonLd,
    ],
  })
}
