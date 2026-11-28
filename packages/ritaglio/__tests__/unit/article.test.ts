import { expect, test } from 'bun:test'
import { extractArticle } from 'ritaglio/article'

const url = 'https://example.org/posts/demo?lang=en'
const feed = 'https://example.org/feed.xml'
const head = '<title>Site title</title><link rel="alternate" type="application/rss+xml" href="/feed.xml">'
const page = (body: string, extraHead = '') =>
  '<html><head>' + head + extraHead + '</head><body>' + body + '</body></html>'
const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
const xml = (body: string) => new Response(body, { headers: { 'content-type': 'application/xml' } })

test('keeps prose, working links, labeled figures and exact highlighted code in reading order', async () => {
  const markup = page(
    '<header><h1>Site brand</h1></header><article><h1>Demo</h1>' +
      '<p>Read <a href="info?q=x&amp;y=z">the manual</a> now.</p>' +
      '<pre><code class="language-ts"><span class="linenos">1</span>  const s = "```"\n\n\n  print(s)\n</code></pre>' +
      '<figure><img src="data:image/png,ignore" data-src="diagram.svg" alt="Circuit"><figcaption>A closed circuit.</figcaption></figure>' +
      '<p><code>a`b</code> and <a href="javascript:void(0)">plain text</a>.</p>' +
      '<section class="related-posts"><p>Unrelated story</p></section></article><footer>Footer menu</footer>',
    '<base href="https://assets.example.org/docs/"><link rel="canonical" href="https://example.org/demo">',
  )
  const result = await extractArticle(url, { feed: 'off', fetch: async () => html(markup) })

  expect(result.title).toBe('Demo')
  expect(result.canonicalUrl).toBe('https://example.org/demo')
  expect(result.links).toEqual(['https://assets.example.org/docs/info?q=x&y=z'])
  expect(result.images).toEqual(['https://assets.example.org/docs/diagram.svg'])
  expect(result.markdown).toBe(
    [
      '# Demo',
      'Read [the manual](<https://assets.example.org/docs/info?q=x&y=z>) now.',
      '````ts\n  const s = "```"\n\n\n  print(s)\n````',
      '![Circuit](<https://assets.example.org/docs/diagram.svg>)',
      'A closed circuit.',
      '``a`b`` and plain text.\n',
    ].join('\n\n'),
  )
})

test('keeps sibling sections, nested lists, linked headings and data tables', async () => {
  const result = await extractArticle(url, {
    feed: 'off',
    fetch: async () =>
      html(
        page(
          '<main><h1>Guide</h1><section class="prose"><h2><a href="/a">Start</a> here</h2><p>First explanatory paragraph. Extra detail in the longer sibling section must never hide the shorter second section.</p>' +
            '<ul><li>Outer<ul><li>Inner</li></ul></li></ul></section><section class="prose"><p>Second explanatory paragraph.</p>' +
            '<table><caption>Measurements</caption><tr><th>Key</th><th>Value</th></tr><tr><td>A</td><td>one|two</td></tr></table></section></main>',
        ),
      ),
  })

  expect(result.markdown).toContain('## [Start](<https://example.org/a>) here')
  expect(result.markdown).toContain('  - Inner')
  expect(result.markdown).toContain('Measurements')
  expect(result.markdown).toContain('| Key | Value |\n| --- | --- |\n| A | one\\|two |')
})

const thinPage = page('<article><h1>Demo</h1><p>Preview only.</p></article>')

test.each([
  [
    'rss',
    '<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item><link>https://example.org/posts/other</link><title>Demo</title><content:encoded>Wrong story</content:encoded></item><item><link>' +
      url +
      '</link><content:encoded><![CDATA[<p>The complete story with <a href="notes">notes</a>.</p>]]></content:encoded></item></channel></rss>',
    'https://example.org/posts/notes',
  ],
  [
    'atom',
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:base="/archive/"><entry><title>Demo</title><link rel="alternate" href="/alternate-language"/><link rel="alternate" href="' +
      url +
      '"/><content type="xhtml" xml:base="docs/"><div xmlns="http://www.w3.org/1999/xhtml"><p>The complete story with <a href="notes">notes</a>.</p></div></content></entry></feed>',
    'https://example.org/archive/docs/notes',
  ],
])('uses only the matching full %s entry and resolves its links', async (_, payload, target) => {
  const requests: string[] = []
  const result = await extractArticle(url, {
    fetch: async (input) => {
      requests.push(input)
      return input === url ? html(thinPage) : xml(payload)
    },
  })

  expect(requests).toEqual([url, feed])
  expect(result).toMatchObject({ feedUrl: feed, source: 'feed', links: [target] })
  expect(result.markdown).toBe('# Demo\n\nThe complete story with [notes](<' + target + '>).\n')
})

test.each([
  [
    'summary',
    () =>
      xml(
        '<rss><channel><item><link>' +
          url +
          '</link><description>Shorter summary.</description></item></channel></rss>',
      ),
  ],
  [
    'different URL',
    () =>
      xml(
        '<feed><entry><title>Demo</title><link href="/posts/demo?lang=it"/><content type="html">Wrong language.</content></entry></feed>',
      ),
  ],
  ['unavailable feed', () => new Response(null, { status: 503 })],
] as const)('keeps the page on %s', async (_, response) => {
  const result = await extractArticle(url, {
    feed: 'prefer',
    fetch: async (input) => (input === url ? html(thinPage) : response()),
  })

  expect(result.source).toBe('page')
  expect(result.markdown).toBe('# Demo\n\nPreview only.\n')
})

test('uses one request for a complete page even when a feed is advertised', async () => {
  const calls: string[] = []

  await extractArticle(url, {
    fetch: async (input) => {
      calls.push(input)
      return html(page('<main><p>' + 'Complete readable prose. '.repeat(25) + '</p></main>'))
    },
  })

  expect(calls).toEqual([url])
})

const failure = (promise: ReturnType<typeof extractArticle>) => promise.catch((error: unknown) => error)

test('rejects unsupported URLs, non-HTML resources and pages without readable content', async () => {
  expect(await failure(extractArticle('file:///test'))).toMatchObject({ code: 'invalid_url' })
  expect(
    await failure(
      extractArticle(url, {
        fetch: async () => new Response('pdf', { headers: { 'content-type': 'application/pdf' } }),
      }),
    ),
  ).toMatchObject({ code: 'invalid_document' })
  expect(
    await failure(
      extractArticle(url, { fetch: async () => html('<body><nav>Links</nav><script>load()</script></body>') }),
    ),
  ).toMatchObject({ code: 'invalid_document' })
})

test('keeps line-based code and adjacent paragraphs in an HTML fragment', async () => {
  const result = await extractArticle(url, {
    fetch: async () =>
      html(
        '<p>Before.</p><pre><code><span class="line">  one</span><span class="line">two</span>\n<span class="line">three</span></code></pre><p>After.</p>',
      ),
  })

  expect(result.markdown).toBe('Before.\n\n```\n  one\ntwo\nthree\n```\n\nAfter.\n')
})

test('omits responsive duplicate table rows and hidden groups before selecting the Markdown header', async () => {
  const doc = await extractArticle(url, {
    fetch: async () =>
      html(
        page(
          '<article><h1>Benchmarks</h1><table><thead><tr><th>Benchmark</th><th>Score</th></tr></thead>' +
            '<tbody hidden><tr><td>Archived</td><td>1</td></tr></tbody><tbody><tr aria-hidden="true"><th>Quality</th><td></td></tr>' +
            '<tr><th scope="row">Quality</th><td hidden>Mobile</td><td>82</td></tr></tbody></table></article>',
        ),
      ),
    feed: 'off',
  })

  expect(doc.markdown).toBe('# Benchmarks\n\n| Benchmark | Score |\n| --- | --- |\n| Quality | 82 |\n')
})

test.each([false, true])(
  'distinguishes recommendation cards from a closing section with prose (%s)',
  async (keepProse) => {
    const ending =
      '<div><div><h2>Keep reading</h2></div>' +
      (keepProse ? '<p>An editorial explanation.</p>' : '') +
      '<a href="/one">Other post</a><a href="/two">Second post</a></div>'
    const doc = await extractArticle(url, {
      fetch: async () =>
        html(
          page(
            '<article><h1>Report</h1><p>The article cites <a href="/source">this source</a>.</p>' +
              ending +
              '</article>',
          ),
        ),
      feed: 'off',
    })

    expect(doc.markdown.includes('## Keep reading')).toBe(keepProse)
    expect(doc.links).toEqual(
      (keepProse ? ['/source', '/one', '/two'] : ['/source']).map((path) => new URL(path, url).href),
    )
  },
)

test('reads the OpenKernel rules when the caller supplies rendered HTML', async () => {
  const rulesUrl = 'https://openkernelchallenge.dev/rules'
  // Reduced from the public page after rendering, including its section anchors and relative terms link.
  const rendered =
    '<main id="main"><section class="rail-page rules"><article class="rail-page__main rules__body prose">' +
    '<h1>Rules</h1><h2 id="environment">Environment</h2><p>Kernel submissions run inside the <code>lmsysorg/sglang:dev-muse-spark-open</code> image.</p>' +
    '<h2 id="validation">Validation</h2><h2 id="terms">Terms</h2><p><a href="/terms.pdf">terms</a></p></article></section></main>'
  const doc = await extractArticle(rulesUrl, { fetch: async () => html(rendered) })

  expect(doc.title).toBe('Rules')
  expect(doc.markdown).toContain('## Environment')
  expect(doc.markdown).toContain('`lmsysorg/sglang:dev-muse-spark-open`')
  expect(doc.markdown).toContain('## Validation')
  expect(doc.links).toEqual(['https://openkernelchallenge.dev/terms.pdf'])
})
