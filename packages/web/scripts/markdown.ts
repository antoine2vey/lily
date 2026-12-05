import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Array, Option, pipe } from 'effect'
import type { Element, ElementContent, Root, RootContent } from 'hast'
import rehypeParse from 'rehype-parse'
import rehypeRemark from 'rehype-remark'
import remarkGfm from 'remark-gfm'
import remarkStringify from 'remark-stringify'
import { unified } from 'unified'

// usage: bun scripts/markdown.ts [dist=dist/client]
// Writes <page>.md next to every <page>.html that sitemap.xml lists. nginx serves it to a request that accepts
// text/markdown, and to a request for the .md path itself.

// Elements an agent reading the page cannot use: code, icons, controls and drawing surfaces.
const DROPPED_TAGS = new Set([
  'script',
  'style',
  'svg',
  'noscript',
  'template',
  'canvas',
  'button',
  'form',
  'input',
  'select',
  'textarea',
  'video',
  'audio',
  'iframe',
])

// The home page draws the app out of plain elements: phones, cards, chat bubbles and avatars. Their text is the mock
// app's, not the page's, and the hints tell a visitor to tap that mock.
const DROPPED_ROLES = new Set(['slider', 'img', 'presentation'])
const DROPPED_CLASSES = new Set([
  'film',
  'dock',
  'hud',
  'hint',
  'phone',
  'm-phone',
  'm-try',
  'm-chat',
  'm-log',
  'm-grave',
  'm-rooms',
  'm-app',
  'm-invite',
  'm-card',
  'm-av',
  'm-qnav',
])

export interface PageHead {
  readonly title: string
  readonly description: string
  readonly url: string
}

const isElement = (node: RootContent): node is Element =>
  node.type === 'element'

const classes = (el: Element): ReadonlyArray<string> => {
  const value = el.properties.className
  return globalThis.Array.isArray(value) ? Array.map(value, String) : []
}

const isDropped = (el: Element): boolean =>
  DROPPED_TAGS.has(el.tagName) ||
  el.properties.hidden !== undefined ||
  el.properties.ariaHidden === 'true' ||
  DROPPED_ROLES.has(String(el.properties.role ?? '')) ||
  Array.some(classes(el), (c) => DROPPED_CLASSES.has(c)) ||
  (el.tagName === 'img' && !el.properties.alt)

// Inline boxes the page lays out side by side, such as a number and its label, carry no space between them in the
// HTML. Without one their words run together in the markdown.
const PHRASING = new Set([
  'a',
  'b',
  'strong',
  'em',
  'i',
  'span',
  'small',
  'time',
])
const isPhrasing = (node: ElementContent): node is Element =>
  isElement(node) && PHRASING.has(node.tagName)

const needsGap = (left: ElementContent, right: ElementContent): boolean =>
  isPhrasing(left) &&
  (isPhrasing(right) ||
    (right.type === 'text' &&
      classes(left).length > 0 &&
      /^[\p{L}\p{N}]/u.test(right.value)))

const withGaps = (
  children: ReadonlyArray<ElementContent>
): Array<ElementContent> =>
  Array.flatMap(children, (child, i) => {
    const left = i > 0 ? children[i - 1] : undefined
    return left && needsGap(left, child)
      ? [{ type: 'text' as const, value: ' ' }, child]
      : [child]
  })

const absolute = (value: unknown, base: string) =>
  typeof value === 'string' ? new URL(value, base).href : undefined

const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])

// A <br> in a heading would force a setext heading in the markdown, so it becomes a space. A <summary> holds an FAQ
// question, which would otherwise read as one more paragraph.
const prune = (el: Element, base: string, inHeading = false): Element => {
  const heading = inHeading || HEADINGS.has(el.tagName)
  return {
    ...el,
    tagName: el.tagName === 'summary' ? 'strong' : el.tagName,
    properties: {
      ...el.properties,
      href: absolute(el.properties.href, base),
      src: absolute(el.properties.src, base),
    },
    children: pipe(
      el.children,
      Array.filter(
        (child) =>
          child.type !== 'comment' && (!isElement(child) || !isDropped(child))
      ),
      Array.map(
        (child): ElementContent =>
          !isElement(child)
            ? child
            : heading && child.tagName === 'br'
              ? { type: 'text', value: ' ' }
              : prune(child, base, heading)
      ),
      withGaps
    ),
  }
}

const descendants = (node: Root | Element): ReadonlyArray<Element> => {
  const children: ReadonlyArray<RootContent> = node.children
  const elements: ReadonlyArray<Element> = Array.filter(children, isElement)
  return Array.flatMap(
    elements,
    (el): ReadonlyArray<Element> => [el, ...descendants(el)]
  )
}

const text = (el: Element): string =>
  Array.join(
    Array.map(el.children, (child) =>
      child.type === 'text' ? child.value : isElement(child) ? text(child) : ''
    ),
    ''
  )

const attr = (el: Element, key: string): string => {
  const value = el.properties[key]
  return typeof value === 'string' ? value : ''
}

export const pageHead = (tree: Root): PageHead => {
  const all = descendants(tree)
  const find = (predicate: (el: Element) => boolean) =>
    Array.findFirst(all, predicate)
  return {
    title: pipe(
      find((el) => el.tagName === 'title'),
      Option.map(text),
      Option.getOrElse(() => '')
    ),
    description: pipe(
      find((el) => el.tagName === 'meta' && attr(el, 'name') === 'description'),
      Option.map((el) => attr(el, 'content')),
      Option.getOrElse(() => '')
    ),
    url: pipe(
      find(
        (el) =>
          el.tagName === 'link' &&
          Array.contains(
            Array.map(
              globalThis.Array.isArray(el.properties.rel)
                ? el.properties.rel
                : [],
              String
            ),
            'canonical'
          )
      ),
      Option.map((el) => attr(el, 'href')),
      Option.getOrElse(() => '')
    ),
  }
}

const frontMatter = (head: PageHead): string =>
  [
    '---',
    `title: ${JSON.stringify(head.title)}`,
    `description: ${JSON.stringify(head.description)}`,
    `url: ${JSON.stringify(head.url)}`,
    '---',
    '',
  ].join('\n')

// A page's <main> as GitHub-flavored markdown, after YAML front matter from its head. Relative links resolve against
// the canonical URL.
export const htmlToMarkdown = (html: string): string => {
  const tree = unified().use(rehypeParse).parse(html)
  const head = pageHead(tree)
  const main = pipe(
    Array.findFirst(descendants(tree), (el) => el.tagName === 'main'),
    Option.getOrThrowWith(() => new Error(`${head.url} has no <main>`))
  )
  const content: Root = {
    type: 'root',
    children: [prune(main, head.url)],
  }
  const processor = unified()
    .use(rehypeRemark)
    .use(remarkGfm)
    .use(remarkStringify, { bullet: '-', rule: '-' })
  return `${frontMatter(head)}\n${processor.stringify(processor.runSync(content))}`
}

const pagesOf = (sitemap: string): ReadonlyArray<string> =>
  pipe(
    Array.fromIterable(sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)),
    Array.map((m) => Option.fromNullishOr(m[1])),
    Array.getSomes,
    Array.map((loc) => new URL(loc).pathname)
  )

if (import.meta.main) {
  const [dist = 'dist/client'] = process.argv.slice(2)
  const pages = pagesOf(readFileSync(join(dist, 'sitemap.xml'), 'utf8'))
  for (const page of pages) {
    const markdown = htmlToMarkdown(
      readFileSync(join(dist, `${page}.html`), 'utf8')
    )
    writeFileSync(join(dist, `${page}.md`), markdown)
  }
  console.log(`[markdown] ${pages.length} pages in ${dist}`)
}
