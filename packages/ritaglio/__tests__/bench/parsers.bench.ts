// Times the parsers through the public subpaths with an injected fetch. Not part of `bun run test`.
// Bun, from source: `bun run bench`. Node.js, from the build: `bun run build && node packages/ritaglio/__tests__/bench/parsers.bench.ts`.
import { extractArticle } from 'ritaglio/article'
import { extractArxiv } from 'ritaglio/arxiv'
import { extractX } from 'ritaglio/x'

const runtime = 'Bun' in globalThis ? 'Bun' : 'Node.js ' + process.versions.node
const html = (body: string) => new Response(body, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } })
const abstractUrl = 'https://arxiv.org/abs/2506.11992'
const landing =
  '<meta content="' +
  abstractUrl +
  'v1" property="og:url"><meta name="citation_title" content="T"><meta name="citation_author" content="A">' +
  '<meta name="citation_abstract" content="B."><a href="/html/2506.11992v1">HTML</a>'
const formula = (index: number) =>
  '<math id="m' +
  index +
  '"><semantics><mi>x</mi><annotation encoding="application/x-tex">x_{' +
  index +
  '}</annotation></semantics></math>'
const options = { timeoutMs: Infinity }
const results: { case: string; ms: number }[] = []

/** Records the median of five runs, after one warm-up run. */
async function time(label: string, run: () => Promise<unknown>): Promise<void> {
  const samples: number[] = []

  await run()

  for (let sample = 0; sample < 5; sample++) {
    const started = performance.now()

    // eslint-disable-next-line no-await-in-loop -- Samples must not overlap.
    await run()
    samples.push(performance.now() - started)
  }

  const median = samples.toSorted((left, right) => left - right)[2] ?? 0

  results.push({ case: label, ms: Math.round(median * 10) / 10 })
}

const cases: [string, () => Promise<unknown>][] = []

function arxiv(label: string, article: string): void {
  cases.push([
    label,
    async () =>
      extractArxiv(abstractUrl, { ...options, fetch: async (url) => html(url === abstractUrl ? landing : article) }),
  ])
}

for (const count of [4000, 16_000]) {
  const paragraphs = (body: (index: number) => string) =>
    Array.from({ length: count }, (_, index) => '<p>Some prose number ' + index + body(index) + ' inside.</p>').join('')

  arxiv(
    'arxiv: ' + count + ' paragraphs, 1 formula each, one section',
    '<article class="ltx_document"><section id="S1">' +
      paragraphs((index) => ' with ' + formula(index)) +
      '</section></article>',
  )
  arxiv(
    'arxiv: ' + count + ' paragraphs, no formulas, one section',
    '<article class="ltx_document"><section id="S1">' + paragraphs(() => '') + '</section></article>',
  )
  arxiv(
    'arxiv: one <p> with ' + count + ' inline formulas',
    '<article class="ltx_document"><section id="S1"><p>' +
      Array.from({ length: count }, (_, index) => 'word ' + formula(index)).join(' ') +
      '</p></section></article>',
  )
}

for (const count of [2000, 8000, 32_000]) {
  const page =
    '<html><body><article><h1>T</h1>' +
    Array.from(
      { length: count },
      (_, index) =>
        '<p>Paragraph <b>' + index + '</b> with <a href="/l' + index + '">a link</a> and <code>x</code>.</p>',
    ).join('') +
    '</article></body></html>'

  cases.push([
    'article: ' + count + ' paragraphs flat',
    async () => extractArticle('https://example.org/a', { ...options, feed: 'off', fetch: async () => html(page) }),
  ])
}

for (const count of [500, 2000, 8000]) {
  const text = Array.from(
    { length: count },
    (_, index) => 'Para ' + index + ' see https://example.org/p/' + index + ' ok',
  ).join('\n\n')
  const status = { id: '1', author: { screen_name: 'writer', id: '9' }, text }

  cases.push([
    'x: post with ' + count + ' paragraphs and links',
    async () =>
      extractX('https://x.com/i/status/1', {
        ...options,
        mode: 'post',
        fetch: async () => Response.json({ code: 200, status }),
      }),
  ])
}

for (const [label, run] of cases) {
  // eslint-disable-next-line no-await-in-loop -- Cases must not overlap.
  await time(label, run)
}

console.info(runtime)
console.table(results)
