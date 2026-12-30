import { expect, test } from 'bun:test'
import { extract } from 'ritaglio'
import { extractArticle } from 'ritaglio/article'

import { pdfBytes } from '../pdf-bytes'

const url = 'https://example.org/posts/demo?lang=en'
const feed = 'https://example.org/feed.xml'
const head = '<title>Site title</title><link rel="alternate" type="application/rss+xml" href="/feed.xml">'
const page = (body: string, extraHead = '') =>
  '<html><head>' + head + extraHead + '</head><body>' + body + '</body></html>'
const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
const xml = (body: string) => new Response(body, { headers: { 'content-type': 'application/xml' } })
const pdf = (...input: Parameters<typeof pdfBytes>) =>
  new Response(pdfBytes(...input), { headers: { 'content-type': 'application/pdf' } })

test('negotiates Markdown for a docs URL and returns its links and declarations', async () => {
  const result = await extract(url, {
    sources: ['article'],
    article: { preferMarkdown: true },
    fetch: async (_input, init) => {
      expect(new Headers(init?.headers).get('accept')).toStartWith('text/markdown')

      return new Response('---\ntitle: Demo\n---\n# Demo\n\nRead [the manual](./guide).\n\n![Diagram](diagram.svg)', {
        headers: {
          'content-type': 'text/markdown; charset=utf-8',
          link: '</llms.txt>; rel="llms-txt"; title="Index, primary", </api?q=a,b>; rel="api-catalog"; type="application/json"',
        },
      })
    },
  })

  expect(result).toMatchObject({
    title: 'Demo',
    bodyFrom: 'page',
    canonicalUrl: url,
    links: ['https://example.org/posts/guide'],
    images: ['https://example.org/posts/diagram.svg'],
    declaredLinks: [
      { url: 'https://example.org/llms.txt', relations: ['llms-txt'] },
      { url: 'https://example.org/api?q=a,b', relations: ['api-catalog'], type: 'application/json' },
    ],
  })
  expect(result.markdown).toStartWith('# Demo\n\nRead')
  expect(result.markdown).not.toContain('title: Demo')
})

test('retains HTML previews and merges declarations without fetching their targets', async () => {
  const result = await extractArticle(url, {
    preferMarkdown: true,
    fetch: async (input) => {
      expect(input).toBe(url)

      return new Response(
        page(
          '<article><h1>Demo</h1><p>Page body.</p></article>',
          '<meta property="og:image" content="/cover.jpg"><link rel="service-desc" href="/openapi.json">',
        ),
        {
          headers: {
            'content-type': 'text/html',
            link: '</openapi.json>; rel="describedby"; type="application/json", </wrong>; rel="describedby"; anchor="/other"',
          },
        },
      )
    },
    feed: 'off',
  })

  expect(result.thumbnailUrl).toBe('https://example.org/cover.jpg')
  expect(result.declaredLinks).toEqual([
    {
      url: 'https://example.org/openapi.json',
      relations: ['describedby', 'service-desc'],
      type: 'application/json',
    },
  ])
})

test('retries with HTML when the negotiated Markdown has no body', async () => {
  const result = await extractArticle(url, {
    preferMarkdown: true,
    feed: 'off',
    fetch: async (_input, init) =>
      new Headers(init?.headers).get('accept')?.startsWith('text/markdown')
        ? new Response('---\ntitle: Demo\n---\n', { headers: { 'content-type': 'text/markdown' } })
        : html(page('<article><h1>Full title</h1><p>Full body.</p></article>')),
  })

  expect(result.markdown).toBe('# Full title\n\nFull body.\n')
})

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
  expect(result).toMatchObject({ feedUrl: feed, bodyFrom: 'feed', links: [target] })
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

  expect(result.bodyFrom).toBe('page')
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

test('reads a URL that answers with a PDF as the text of its pages', async () => {
  const accepts: (string | null)[] = []
  const result = await extract(url, {
    fetch: async (_input, init) => {
      accepts.push(new Headers(init?.headers).get('accept'))

      return pdf(['First page.', '', '# Not a heading'], {
        title: 'Notes on   sets',
        author: 'Ada Lovelace, Alan Turing',
        creationDate: "D:20241203101500+01'00'",
      })
    },
  })

  expect(accepts).toEqual(['text/html, application/xhtml+xml', 'application/pdf'])
  expect(result).toEqual({
    source: 'article',
    canonicalUrl: url,
    citationUrl: url,
    title: 'Notes on sets',
    markdown: '# Notes on sets\n\n<!-- page 1 -->\n\nFirst page.\n\n<!-- page 3 -->\n\n\\# Not a heading\n',
    links: [],
    images: [],
    authors: ['Ada Lovelace', 'Alan Turing'],
    publishedAt: '2024-12-03T09:15:00.000Z',
    bodyFrom: 'pdf',
    pageCount: 3,
    pagesRead: 3,
  })
})
test('titles a PDF that declares no title by its file name', async () => {
  const result = await extractArticle('https://example.org/books/Real%20analysis.PDF?v=50', {
    fetch: async () => pdf(['Only page.']),
  })

  expect(result).toMatchObject({ title: 'Real analysis', authors: [], bodyFrom: 'pdf', pageCount: 1, pagesRead: 1 })
  expect(result.publishedAt).toBeUndefined()
})
test('returns the pages of a PDF read so far when the deadline is near', async () => {
  const result = await extractArticle(url, {
    timeoutMs: 450,
    fetch: async () => pdf(['First page.', 'Second page.', 'Third page.']),
  })

  expect(result).toMatchObject({ bodyFrom: 'pdf', pageCount: 3, pagesRead: 1 })
  expect(result.markdown).toBe('# demo\n\n<!-- page 1 -->\n\nFirst page.\n')
})
test('does not download a PDF when pdf is off', async () => {
  let requests = 0
  const error = await failure(
    extractArticle(url, {
      pdf: false,
      fetch: async () => {
        requests += 1
        return pdf(['Unused.'])
      },
    }),
  )

  expect(error).toMatchObject({ code: 'invalidDocument', status: 200, contentType: 'application/pdf' })
  expect(requests).toBe(1)
})
test.each([
  ['a PDF without text', () => pdf(['', '']), 'invalidDocument'],
  [
    'bytes that are not a PDF',
    () => new Response('nope', { headers: { 'content-type': 'application/pdf' } }),
    'invalidDocument',
  ],
  [
    'a PDF over the size limit',
    () =>
      new Response('x', { headers: { 'content-type': 'application/pdf', 'content-length': String(33 * 1024 * 1024) } }),
    'responseTooLarge',
  ],
] as const)('reports %s', async (_name, respond, code) => {
  const error = await failure(extractArticle(url, { fetch: async () => respond() }))

  expect(error).toMatchObject({ code, moduleName: 'ritaglio/article', status: 200 })
  expect(error).toMatchObject(code === 'invalidDocument' ? { contentType: 'application/pdf' } : {})
})

test('rejects unsupported URLs, non-HTML resources and pages without readable content', async () => {
  expect(await failure(extractArticle('file:///test'))).toMatchObject({ code: 'invalidUrl' })
  expect(
    await failure(
      extractArticle(url, {
        fetch: async () => new Response('pdf', { headers: { 'content-type': 'Application/PDF; qs=0.9' } }),
      }),
    ),
  ).toMatchObject({ code: 'invalidDocument', status: 200, contentType: 'application/pdf' })

  const serialized = await failure(
    extractArticle(url, {
      fetch: async () => new Response('pdf', { headers: { 'content-type': 'application/pdf' } }),
    }),
  )

  expect(JSON.parse(JSON.stringify(serialized))).toMatchObject({ contentType: 'application/pdf' })
  expect(
    await failure(
      extractArticle(url, { fetch: async () => html('<body><nav>Links</nav><script>load()</script></body>') }),
    ),
  ).toMatchObject({ code: 'invalidDocument' })
})

const card =
  '<meta property="og:title" content="A paid story"><meta name="twitter:description" content="What it is about.">' +
  '<meta property="og:image" content="/cover.png">'
const refusal = (status: number, body: string | null) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })

test.each([401, 402, 403])('keeps the preview card of a page that answers HTTP %i', async (status) => {
  const error = await failure(
    extractArticle(url, { fetch: async () => refusal(status, page('<p>Subscribe.</p>', card)) }),
  )

  expect(error).toMatchObject({
    name: 'ArticleError',
    code: status === 402 ? 'upstreamFailure' : 'accessDenied',
    status,
    page: {
      title: 'A paid story',
      description: 'What it is about.',
      thumbnailUrl: 'https://example.org/cover.png',
    },
  })
  expect(JSON.parse(JSON.stringify(error))).toMatchObject({ status, page: { title: 'A paid story' } })
})

test.each([
  ['a block page with only a title', 403, page('<p>Checking your browser.</p>')],
  ['a response without a body', 403, null],
  ['a missing page that declares a card', 404, page('<p>Not found.</p>', card)],
  ['a server error that declares a card', 503, page('<p>Down.</p>', card)],
] as const)('sets no page for %s', async (_name, status, body) => {
  const error = await failure(extractArticle(url, { fetch: async () => refusal(status, body) }))

  expect(error).toMatchObject({ name: 'ArticleError', status })
  expect(error).toHaveProperty('page', undefined)
  expect(JSON.parse(JSON.stringify(error))).not.toHaveProperty('page')
})

test('reads only the start of a refused page', async () => {
  let pulled = 0
  const chunk = new TextEncoder().encode('<p>' + 'x'.repeat(64 * 1024) + '</p>')
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(new TextEncoder().encode('<html><head>' + card + '</head><body>')),
    pull: (controller) => {
      pulled++
      controller.enqueue(chunk)
    },
  })
  const error = await failure(
    extractArticle(url, {
      fetch: async () => new Response(body, { status: 403, headers: { 'content-type': 'text/html' } }),
    }),
  )

  expect(error).toMatchObject({ code: 'accessDenied', page: { title: 'A paid story' } })
  expect(pulled).toBeLessThan(12)
})

test('reports a refusal whose page never arrives', async () => {
  const stalled = new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(new TextEncoder().encode('<html><head>' + card)),
  })
  const started = Date.now()
  const error = await failure(
    extractArticle(url, {
      fetch: async () => new Response(stalled, { status: 403, headers: { 'content-type': 'text/html' } }),
    }),
  )

  expect(error).toMatchObject({ code: 'accessDenied', status: 403, page: { title: 'A paid story' } })
  expect(Date.now() - started).toBeLessThan(4000)
})

test('keeps the title and image of a page without a readable body', async () => {
  const error = await failure(
    extractArticle(url, {
      feed: 'off',
      fetch: async () =>
        html(page('<nav>Links</nav><script>load()</script>', '<meta property="og:image" content="/cover.png">')),
    }),
  )

  expect(error).toMatchObject({
    code: 'invalidDocument',
    page: { title: 'Site title', thumbnailUrl: 'https://example.org/cover.png' },
  })
  expect(error).not.toHaveProperty('page.description')
})

test('keeps line-based code and adjacent paragraphs in an HTML fragment', async () => {
  const result = await extractArticle(url, {
    fetch: async () =>
      html(
        '<p>Before.</p><pre><code><span class="line">  one</span><span class="line"></span><span class="line">two</span>\n<span class="line">three</span></code></pre><p>After.</p>',
      ),
  })
  const terminated = await extractArticle(url, {
    fetch: async () => html('<pre><div>one\n</div><div>two\n</div></pre>'),
  })

  expect(terminated.markdown).toBe('```\none\ntwo\n```\n')
  expect(result.markdown).toBe('Before.\n\n```\n  one\n\ntwo\nthree\n```\n\nAfter.\n')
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

test('keeps labeled tab panels and collapsed FAQ answers with their controls in reading order', async () => {
  const markup =
    '<article><h1>Guide</h1><div role="tablist"><button role="tab" id="t">CLI</button></div>' +
    '<div role="tabpanel" aria-labelledby="t" hidden>Run this command.<button>Copy</button></div>' +
    '<h2><button aria-controls="answer" aria-expanded="false">Why?</button></h2>' +
    '<div id="answer" role="region" hidden>For repeatability.</div>' +
    '<div hidden><div role="tabpanel" aria-label="Archived">Stale answer.</div></div><h3><button>Settings</button></h3></article>'
  const doc = await extractArticle(url, { fetch: async () => html(markup) })

  expect(doc.markdown).toBe('# Guide\n\n**CLI**\n\nRun this command.\n\n## Why?\n\nFor repeatability.\n')
})

test('pairs repeated note references, indents the definition and retains unpaired and external links', async () => {
  const markup =
    '<article><p>One<a id="r1" role="doc-noteref" href="#fn-a">a</a> and two<a role="doc-noteref" href="#fn-a">a</a>.</p>' +
    '<ol><li id="fn-a"><p>First paragraph.</p><p>See <a href="/paper">paper</a>.<a role="doc-backlink" href="#r1">Back</a></p></li></ol>' +
    '<p><a role="doc-noteref" href="#missing">Unpaired</a></p></article>'
  const doc = await extractArticle(url, { fetch: async () => html(markup) })

  expect(doc.markdown).toBe(
    'One[^1] and two[^1].\n\n[Unpaired](<' +
      url +
      '#missing>)\n\n[^1]: First paragraph.\n    \n    See [paper](<https://example.org/paper>).\n',
  )
  expect(doc.links).toEqual([url + '#missing', 'https://example.org/paper'])

  const external = await extractArticle(url, {
    feed: 'off',
    fetch: async () => html(page(markup, '<base href="https://elsewhere.example/">')),
  })

  expect(external.markdown).toContain('[a](<https://elsewhere.example/#fn-a>)')
  expect(external.markdown).not.toContain('[^1]')
})

test('preserves declared chart readings with units, precision and an original figure link', async () => {
  const doc = await extractArticle(url, {
    fetch: async () =>
      html(
        '<figure id="loss"><svg><title>Loss</title>' +
          '<desc>Bits per byte</desc><g><title>Model A: 0.206 bpb</title></g><g><title>Model A: 0.206 bpb</title></g>' +
          '<path d="M 123 456"/></svg><figcaption>Validation set</figcaption></figure>',
      ),
  })

  expect(doc.markdown).toBe('[Loss](<' + url + '#loss>)\n\nBits per byte\n\n- Model A: 0.206 bpb\n\nValidation set\n')
})

test('selects the article entity for this page and resolves its author references', async () => {
  const graph = [
    { '@type': 'WebPage', url, author: 'Site staff' },
    { '@type': 'Article', url: '/elsewhere', author: 'Related author' },
    { '@type': 'Person', '@id': '#writer', name: 'A. Writer' },
    {
      '@type': 'Article',
      mainEntityOfPage: { '@id': url },
      author: [{ '@id': '#writer' }, 'B. Writer'],
      datePublished: '2026-03',
      dateModified: '2026-11',
    },
  ]
  const markup = page(
    '<article><h1>Story</h1><p>Body.</p></article>',
    '<script type="application/ld+json">{</script><script type="application/ld+json">' +
      JSON.stringify({ '@graph': graph }) +
      '</script><meta name="description" content="Summary">',
  ).replace('<html>', '<html lang="it">')
  const doc = await extractArticle(url, { fetch: async () => html(markup), feed: 'off' })

  expect(doc).toMatchObject({
    authors: ['A. Writer', 'B. Writer'],
    publishedAt: '2026-03',
    language: 'it',
    description: 'Summary',
  })
})

test('extracts the newspaper byline and preview image while removing labeled ads and banners from the story', async () => {
  const markup = page(
    '<article><h1>Local news</h1><p>Readers asked about the advertisement.</p>' +
      '<div class="ad-slot"><a href="/offer">Buy now</a></div><aside class="cookie-banner">Set preferences</aside></article>',
    '<meta property="article:author" content="https://example.org/social">' +
      '<meta property="og:image" content="javascript:void(0)"><script type="application/ld+json">' +
      JSON.stringify({
        '@type': 'ReportageNewsArticle',
        url,
        author: { name: 'Lee Fox' },
        image: { url: '/photo.jpg' },
      }) +
      '</script>',
  )
  const doc = await extractArticle(url, { fetch: async () => html(markup), feed: 'off' })

  expect(doc.authors).toEqual(['Lee Fox'])
  expect(doc.thumbnailUrl).toBe('https://example.org/photo.jpg')
  expect(doc.markdown).toBe('# Local news\n\nReaders asked about the advertisement.\n')
  expect(doc.links).toEqual([])
})

const latin1 = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0))

test.each([
  ['the Content-Type charset', { 'content-type': 'text/html; charset=iso-8859-1' }, ''],
  ['a meta charset', { 'content-type': 'text/html' }, '<meta charset="iso-8859-1">'],
  [
    'an http-equiv meta',
    { 'content-type': 'text/html' },
    '<meta http-equiv="Content-Type" content="text/html; charset=windows-1252">',
  ],
])('decodes a legacy page by %s', async (_, headers, declaration) => {
  const body = latin1(
    '<html><head>' +
      declaration +
      '<title>Caf\u00e9</title></head><body><p>Cr\u00e8me br\u00fbl\u00e9e.</p></body></html>',
  )
  const doc = await extractArticle(url, { feed: 'off', fetch: async () => new Response(body, { headers }) })

  expect(doc.title).toBe('Caf\u00e9')
  expect(doc.markdown).toBe('# Caf\u00e9\n\nCr\u00e8me br\u00fbl\u00e9e.\n')
})

test('decodes a feed by its XML encoding declaration', async () => {
  const entry =
    '<?xml version="1.0" encoding="ISO-8859-1"?><rss><channel><item><link>' +
    url +
    '</link><title>Demo</title><description>&lt;p&gt;The complete caf\u00e9 story.&lt;/p&gt;</description>' +
    '<content:encoded>&lt;p&gt;The complete caf\u00e9 story, at length.&lt;/p&gt;</content:encoded></item></channel></rss>'
  const doc = await extractArticle(url, {
    feed: 'prefer',
    fetch: async (input) =>
      input === url
        ? html(thinPage)
        : new Response(latin1(entry), { headers: { 'content-type': 'application/rss+xml' } }),
  })

  expect(doc.bodyFrom).toBe('feed')
  expect(doc.markdown).toContain('caf\u00e9 story, at length.')
})

test.each([
  [
    'an unknown label',
    { 'content-type': 'text/html; charset=x-unknown' },
    new TextEncoder().encode('<p>Caf\u00e9</p>'),
  ],
  [
    'a UTF-8 byte order mark',
    { 'content-type': 'text/html; charset=iso-8859-1' },
    Uint8Array.from([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('<p>Caf\u00e9</p>')]),
  ],
])('falls back to UTF-8 for %s', async (_, headers, body) => {
  const doc = await extractArticle(url, { feed: 'off', fetch: async () => new Response(body, { headers }) })

  expect(doc.markdown).toBe('Caf\u00e9\n')
})

test('follows a cross-origin redirect hop by hop through the injected fetch', async () => {
  const hops: { url: string; redirect?: RequestRedirect; credentials?: RequestCredentials }[] = []
  const doc = await extractArticle('https://example.org/short', {
    feed: 'off',
    fetch: async (input, init) => {
      hops.push({ url: input, redirect: init?.redirect, credentials: init?.credentials })

      if (input === 'https://example.org/short') {
        return new Response(null, { status: 301, headers: { Location: 'https://www.example.com/long' } })
      }

      if (input === 'https://www.example.com/long') {
        return new Response(null, { status: 302, headers: { Location: '/final?x=1' } })
      }

      return html('<article><h1>Moved</h1><p>Read <a href="next">on</a>.</p></article>')
    },
  })

  expect(hops).toEqual([
    { url: 'https://example.org/short', redirect: 'manual', credentials: 'omit' },
    { url: 'https://www.example.com/long', redirect: 'manual', credentials: 'omit' },
    { url: 'https://www.example.com/final?x=1', redirect: 'manual', credentials: 'omit' },
  ])
  expect(doc.canonicalUrl).toBe('https://www.example.com/final?x=1')
  expect(doc.links).toEqual(['https://www.example.com/next'])
})

test.each([
  ['six hops', (hop: number) => ({ Location: 'https://hop' + hop + '.example/' })],
  ['a redirect without Location', () => ({})],
  ['a Location with userinfo', () => ({ Location: 'https://user:secret@example.com/' })],
  ['a Location with another scheme', () => ({ Location: 'file:///etc/passwd' })],
] as const)('rejects %s as upstreamFailure', async (_, location) => {
  let hops = 0
  const error = await extractArticle(url, {
    fetch: async () => new Response(null, { status: 302, headers: location(++hops) }),
  }).catch((reason: unknown) => reason)

  expect(error).toMatchObject({ code: 'upstreamFailure', moduleName: 'ritaglio/article' })
  expect(hops).toBeLessThanOrEqual(6)
})

test('titles an untitled page with its URL without adding a heading', async () => {
  const doc = await extractArticle(url, { feed: 'off', fetch: async () => html('<p>Just prose.</p>') })

  expect(doc).toMatchObject({ source: 'article', title: url, citationUrl: url, bodyFrom: 'page' })
  expect(doc.markdown).toBe('Just prose.\n')
})

const jobPage = async (name: string) =>
  html(await Bun.file(new URL('../fixtures/article/' + name, import.meta.url)).text())
const rope =
  'A rope keeps a document as a tree of short strings, so an edit in the middle of a long file touches a few nodes and not the whole text. '
const shell = (headTags: string) =>
  '<html><head><title>Jobs</title>' + headTags + '</head><body><div id="root"></div></body></html>'

test('reads a job posting that JavaScript draws from its JobPosting, with the company as author', async () => {
  const posting = 'https://jobs.ashbyhq.com/black-forest-labs/b43721bf-db43-4741-a9b7-1c8363e2931d'
  const requested: string[] = []
  const result = await extractArticle(posting, {
    feed: 'off',
    fetch: async (input) => {
      requested.push(input)

      return jobPage('ashby-job-posting.html')
    },
  })

  expect(result).toMatchObject({
    title: 'Member of Technical Staff - Post Training',
    authors: ['Black Forest Labs'],
    publishedAt: '2026-04-20',
    bodyFrom: 'declared',
  })
  expect(result.markdown).toStartWith('# Member of Technical Staff - Post Training\n')
  expect(result.markdown).toContain('Post-training is where a foundation model becomes a product.')
  expect(result.markdown).toContain('\n- Own the full post-training pipeline end to end')
  expect(result.markdown).not.toContain('<p')
  expect(requested).toEqual([posting])
})

test('finds a JobPosting inside an array or a graph of JSON-LD', async () => {
  const linked = [
    { '@type': 'WebSite', name: 'Jobs' },
    {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': ['JobPosting'],
          title: 'Compiler Engineer',
          description: '<p>' + rope + '</p><ul><li>Rust</li><li>LLVM</li></ul>',
          hiringOrganization: { '@type': 'Organization', name: 'Example Labs' },
        },
      ],
    },
  ]
  const result = await extractArticle('https://jobs.example/compiler', {
    feed: 'off',
    fetch: async () => html(shell('<script type="application/ld+json">' + JSON.stringify(linked) + '</script>')),
  })

  expect(result).toMatchObject({ title: 'Compiler Engineer', authors: ['Example Labs'], bodyFrom: 'declared' })
  expect(result.publishedAt).toBeUndefined()
  expect(result.markdown).toContain('A rope keeps a document')
  expect(result.markdown).toContain('- Rust\n- LLVM')
})

test('prefers a complete JobPosting over a page body with its header and application form', async () => {
  const linked = {
    '@type': 'JobPosting',
    title: 'Compiler Engineer',
    description: '<h2>About the role</h2><p>' + rope.repeat(3) + '</p>',
    datePosted: '2026-12-09',
    hiringOrganization: { '@type': 'Organization', name: 'Example Labs' },
  }
  const result = await extractArticle('https://jobs.example/compiler', {
    feed: 'off',
    fetch: async () =>
      html(
        '<html><head><script type="application/ld+json">' +
          JSON.stringify(linked) +
          '</script></head><body><main><h1>Compiler Engineer</h1><ol><li><a href="/careers">Careers /</a></li><li>Engineering</li></ol><h2>About the role</h2><p>' +
          rope.repeat(3) +
          '</p><h2>Apply now.</h2><p>Tell us why you would be a good fit for the Compiler Engineer role.</p></main></body></html>',
      ),
  })

  expect(result).toMatchObject({
    title: 'Compiler Engineer',
    authors: ['Example Labs'],
    publishedAt: '2026-12-09',
    bodyFrom: 'declared',
  })
  expect(result.markdown).toStartWith('# Compiler Engineer\n\n## About the role\n\nA rope keeps')
  expect(result.markdown).not.toContain('Careers')
  expect(result.markdown).not.toContain('Apply now')
})

test('keeps a page body over a JobPosting that only summarizes it, and the posting still names the company', async () => {
  const linked = {
    '@type': 'JobPosting',
    title: 'Compiler Engineer',
    description: '<p>Declared.</p>',
    hiringOrganization: { name: 'Example Labs' },
  }
  const result = await extractArticle('https://jobs.example/compiler', {
    feed: 'off',
    fetch: async () =>
      html(
        '<html><head><script type="application/ld+json">' +
          JSON.stringify(linked) +
          '</script></head><body><article><h1>Compiler Engineer</h1><p>' +
          rope.repeat(4) +
          '</p></article></body></html>',
      ),
  })

  expect(result).toMatchObject({ bodyFrom: 'page', authors: ['Example Labs'] })
  expect(result.markdown).not.toContain('Declared.')
})

test('reads a Greenhouse posting from its description, without the job header or the application form', async () => {
  const result = await extractArticle('https://job-boards.greenhouse.io/example/jobs/8476086', {
    feed: 'off',
    fetch: async () =>
      html(
        '<html><head><title>Job Application for Senior Systems Engineer at Example</title></head><body><main>' +
          '<div class="job__header"><a href="https://example.com/careers"><img alt="Example Logo" src="/logo.png"></a>' +
          '<h1 class="job__title">Senior Systems Engineer</h1><div class="job__location">Hybrid</div></div>' +
          '<div class="job__description"><h3>About Us</h3><p>' +
          rope.repeat(3) +
          '</p><ul><li>Rust</li><li>Go</li></ul></div>' +
          '<div class="application--container"><h2>Apply for this job</h2><p>Autofill imports your profile info into this application.</p></div>' +
          '</main></body></html>',
      ),
  })

  expect(result).toMatchObject({ title: 'Senior Systems Engineer', bodyFrom: 'page', images: [] })
  expect(result.markdown).toStartWith('# Senior Systems Engineer\n\n### About Us\n\nA rope keeps')
  expect(result.markdown).toContain('- Rust\n- Go')
  expect(result.markdown).not.toContain('Hybrid')
  expect(result.markdown).not.toContain('Apply for this job')
})

test('reads a page that puts its whole text in its description, with its sections and lists', async () => {
  const result = await extractArticle('https://jobs.gem.com/mimicrobotics-com/am9icG9zdDq1RiGgW4veff_Dl5151Em2', {
    feed: 'off',
    fetch: async () => jobPage('gem-job-posting.html'),
  })

  expect(result).toMatchObject({
    title: 'Software Engineer - AI Infrastructure',
    authors: [],
    bodyFrom: 'declared',
    thumbnailUrl: 'https://usercontent.zscdn.net/assets/8479ce2541d948f7f9d081b894cad605-1746023557.png',
  })
  expect(result.markdown).toContain(
    "\n\n## The Role\n\nAs a Software Engineer – AI Infrastructure, you'll join a small, high-impact team",
  )
  expect(result.markdown).toContain(
    "\n\n## What you might work on\n\nDepending on your background, you'll focus on one or more of these areas:\n\n- Compute platform",
  )
  expect(result.markdown).toContain('\n- Agentic systems: Build and scale LLM-based agentic workflows')
  expect(result.markdown).toContain('\n\n## Requirements\n\n- Strong software engineering fundamentals')
  expect(result.markdown).toContain('\n\n## Nice to Have\n\n- Terraform or other infrastructure-as-code.')
  expect(result.markdown).not.toContain('•')
})

test('titles no short sentence in a declared description, and numbers its numbered lines', async () => {
  const description = [
    'Join us',
    rope.repeat(5),
    'We move fast.',
    rope.repeat(5),
    'Zurich',
    'San Francisco',
    rope.repeat(4),
    '1. Send a CV',
    '2) Meet the team',
    'Thanks',
  ].join('\n')
  const result = await extractArticle('https://jobs.example/infrastructure', {
    feed: 'off',
    fetch: async () => html(shell('<meta name="description" content="' + description + '">')),
  })

  expect(result.markdown).toContain('\n\n## Join us\n\nA rope keeps')
  expect(result.markdown.match(/^## /gm)).toHaveLength(1)
  expect(result.markdown).toContain('\n\nWe move fast.\n\n')
  expect(result.markdown).toContain('\n\nZurich\n\nSan Francisco\n\n')
  expect(result.markdown).toContain('\n\n1. Send a CV\n2. Meet the team\n\nThanks')
})

test('leaves a page with no body and a short description unreadable', async () => {
  const blurb = 'Join a small team building the compute that trains our robots. '.repeat(4).trim()
  const error = await failure(
    extractArticle('https://jobs.example/infrastructure', {
      feed: 'off',
      fetch: async () => html(shell('<meta name="description" content="' + blurb + '">')),
    }),
  )

  expect(error).toMatchObject({ code: 'invalidDocument', page: { title: 'Jobs', description: blurb } })
})
