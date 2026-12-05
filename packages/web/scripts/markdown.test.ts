import { describe, expect, test } from 'bun:test'
import { htmlToMarkdown } from './markdown'

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<title>Watering guide | Lily</title>
<meta name="description" content="When to water: a guide.">
<link rel="canonical" href="https://withlily.app/en/blog/watering-guide">
<script>window.headSecret = 1</script>
</head>
<body>
<header><a href="/en">Header nav</a></header>
<main>
<h1>Watering<br><em>guide</em></h1>
<p>Read the <a href="/en/blog/pothos-care-guide">pothos guide</a> or the <a href="#faq">FAQ</a>.</p>
<script>window.bodySecret = 1</script>
<style>.secret { color: red }</style>
<svg><text>svg-secret</text></svg>
<noscript>noscript-secret</noscript>
<template><p>template-secret</p></template>
<div aria-hidden="true">aria-hidden-secret</div>
<div hidden>hidden-secret</div>
<figure class="phone"><p>mock-app-secret</p></figure>
<button type="button">button-secret</button>
<img src="/deco.webp" alt="">
<img src="/plant.webp" alt="A pothos on a shelf">
<p><span class="n">01</span>Question</p>
<table>
<thead><tr><th>Need</th><th>What it wants</th></tr></thead>
<tbody><tr><td>Light</td><td>Bright indirect</td></tr></tbody>
</table>
</main>
<footer>Footer-secret</footer>
</body>
</html>`

describe('htmlToMarkdown', () => {
  const markdown = htmlToMarkdown(PAGE)

  test('starts with front matter from the page head', () => {
    expect(
      markdown.startsWith(
        [
          '---',
          'title: "Watering guide | Lily"',
          'description: "When to water: a guide."',
          'url: "https://withlily.app/en/blog/watering-guide"',
          '---',
        ].join('\n')
      )
    ).toBe(true)
  })

  test('keeps the heading on one ATX line', () => {
    expect(markdown).toContain('# Watering *guide*')
  })

  test('makes links and images absolute against the canonical URL', () => {
    expect(markdown).toContain(
      '[pothos guide](https://withlily.app/en/blog/pothos-care-guide)'
    )
    expect(markdown).toContain(
      '[FAQ](https://withlily.app/en/blog/watering-guide#faq)'
    )
    expect(markdown).toContain(
      '![A pothos on a shelf](https://withlily.app/plant.webp)'
    )
  })

  test('keeps a table as a GFM table', () => {
    expect(markdown).toMatch(/\| Need +\| What it wants +\|/)
    expect(markdown).toMatch(/\| Light +\| Bright indirect +\|/)
  })

  test('separates inline boxes the page lays out side by side', () => {
    expect(markdown).toContain('01 Question')
  })

  test('drops code, hidden content, mock app UI and everything outside <main>', () => {
    for (const secret of [
      'headSecret',
      'bodySecret',
      '.secret',
      'svg-secret',
      'noscript-secret',
      'template-secret',
      'aria-hidden-secret',
      'hidden-secret',
      'mock-app-secret',
      'button-secret',
      'deco.webp',
      'Header nav',
      'Footer-secret',
    ]) {
      expect(markdown).not.toContain(secret)
    }
  })

  test('fails on a page without <main>', () => {
    expect(() => htmlToMarkdown('<html><body><p>x</p></body></html>')).toThrow(
      'has no <main>'
    )
  })
})
