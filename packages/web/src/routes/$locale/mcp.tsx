import { createFileRoute } from '@tanstack/react-router'
import { Array } from 'effect'
import { DocPage, Section } from '@/components/site/Doc'
import { useI18n } from '@/i18n'
import { author } from '@/lib/authors'
import { docHead } from '@/lib/page-seo'
import { MCP_SERVER_URL } from '@/lib/site'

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
      <Section section={t.auth} />
      <section>
        <h2 className="mb-4 text-2xl font-bold tracking-tight text-ink">
          {t.tools.heading}
        </h2>
        <p className="mb-4">{t.tools.intro}</p>
        <div className="overflow-x-auto rounded-2xl ring-1 ring-line">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface text-ink">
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
                <tr key={row.tool}>
                  <td className="px-4 py-3 align-top">
                    <code className={CODE}>{row.tool}</code>
                  </td>
                  <td className="px-4 py-3 align-top whitespace-nowrap">
                    <code className={CODE}>{row.scope}</code>
                  </td>
                  <td className="px-4 py-3 align-top">{row.does}</td>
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
    </DocPage>
  )
}
