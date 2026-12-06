import { createFileRoute } from '@tanstack/react-router'
import { Array, Record } from 'effect'
import { DocPage, Section } from '@/components/site/Doc'
import { useI18n } from '@/i18n'
import { author } from '@/lib/authors'
import { docHead } from '@/lib/page-seo'
import { MCP_METADATA, MCP_SERVER_URL } from '@/lib/site'

export const Route = createFileRoute('/$locale/mcp')({
  head: ({ params }) => docHead(params.locale, 'Mcp', '/mcp'),
  component: Mcp,
})

const CODE = 'rounded bg-tint px-1.5 py-0.5 font-mono text-sm text-ink'

function Mcp() {
  const { m } = useI18n()
  const t = m.Mcp
  return (
    <DocPage title={t.heading} lead={t.intro}>
      <Section section={t.server}>
        <pre className="overflow-x-auto rounded-2xl bg-surface p-4 font-mono text-sm text-ink ring-1 ring-line">
          <code>{MCP_SERVER_URL}</code>
        </pre>
      </Section>
      <Section section={t.auth}>
        <p>{t.metadata.intro}</p>
        <ul className="list-disc space-y-2 pl-6 marker:text-primary">
          {Array.map(Record.toEntries(t.metadata.links), ([key, label]) => (
            <li key={key}>
              <a
                href={MCP_METADATA[key]}
                className="font-medium text-primary-dark underline-offset-2 hover:underline dark:text-primary"
              >
                {label}
              </a>
            </li>
          ))}
        </ul>
      </Section>
      <section>
        <h2 className="mb-4 text-2xl font-bold tracking-tight text-ink">
          {t.tools.heading}
        </h2>
        <p className="mb-4">{t.tools.intro}</p>
        {/* Below sm each row stacks: the tool and its scope on one line, what it does under them. */}
        <div className="overflow-hidden rounded-2xl ring-1 ring-line">
          <table className="w-full text-left text-sm">
            <thead className="hidden bg-surface text-ink sm:table-header-group">
              <tr>
                <th className="px-4 py-3 font-semibold">
                  {t.tools.columns.tool}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {t.tools.columns.scope}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {t.tools.columns.does}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {Array.map(t.tools.rows, (row) => (
                <tr key={row.tool} className="block py-3 sm:table-row sm:py-0">
                  <td className="inline-block px-4 align-top sm:table-cell sm:py-3">
                    <code className={CODE}>{row.tool}</code>
                  </td>
                  <td className="inline-block pr-4 align-top whitespace-nowrap sm:table-cell sm:px-4 sm:py-3">
                    <code className={CODE}>{row.scope}</code>
                  </td>
                  <td className="block px-4 pt-2 align-top sm:table-cell sm:py-3">
                    {row.does}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <Section section={t.connect} />
      <Section section={t.account} />
      <Section section={t.developers}>
        <a
          href={author.source}
          className="inline-block font-semibold text-primary-dark hover:underline dark:text-primary"
        >
          {t.sourceLink}
        </a>
      </Section>
      <Section section={t.versioning} />
    </DocPage>
  )
}
