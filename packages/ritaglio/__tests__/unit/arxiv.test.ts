import { expect, test } from 'bun:test'
import { parseAST } from 'md4x/napi'
import { extractArxiv, parseArxivUrl } from 'ritaglio/arxiv'

import { renderMarkdownMath } from '../render-math'

const abstractUrl = 'https://arxiv.org/abs/2506.11992'
const htmlUrl = 'https://arxiv.org/html/2506.11992v1'
const meta = `<meta content="${abstractUrl}v1" property="og:url">
<meta name="citation_title" content="Bounds &amp; sets">
<meta name="citation_author" content="Xu, Changming"><meta name="citation_author" content="Singh, Gagandeep">
<meta name="citation_abstract" content="A short abstract.">`
const link = '<a href="/html/2506.11992v1">HTML</a>'
const inline =
  '<math id="S1.m1" alttext="fallback"><semantics><mi>x</mi><annotation encoding="application/x-tex">x &lt; y</annotation></semantics></math>'
const display = '<math display="block" id="eq2" alttext="a+b"></math>'
const markup = `<nav>skip navigation</nav><article class="ltx_document"><h1 class="ltx_title_document">Bounds &amp; sets</h1><section id="S1"><h2>Bounds</h2><p>Define ${inline} here.</p><table><tr><td>${display}</td><td>(1)</td></tr></table><p>See <a href="#eq2">the equation</a>.</p><figure><img src="2506.11992v1/plot.png" alt="A plot"><figcaption>Interval bounds</figcaption></figure></section></article><footer>skip footer</footer>`
const html = (value: string) => new Response(value, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } })
test('resolves a shared paper identity for abstract, PDF, HTML and legacy URLs', () => {
  for (const path of ['abs/2506.11992v1', 'html/2506.11992v1#S2', 'pdf/2506.11992v1.pdf?download=1']) {
    expect(parseArxivUrl('https://www.arxiv.org/' + path)).toEqual({
      id: '2506.11992',
      version: 1,
      abstractUrl: abstractUrl + 'v1',
    })
  }

  expect(parseArxivUrl('https://arxiv.org/pdf/hep-th/9901001v2')).toEqual({
    id: 'hep-th/9901001',
    version: 2,
    abstractUrl: 'https://arxiv.org/abs/hep-th/9901001v2',
  })
})
test.each([
  'https://arxiv.org.evil.org/abs/2506.11992',
  'http://arxiv.org/abs/2506.11992',
  'https://user@arxiv.org/abs/2506.11992',
  'https://arxiv.org/abs/2506.11992v0',
  'https://arxiv.org/pdf/2500.11992',
  'https://arxiv.org/abs/2506.11992.pdf',
])('rejects %s', (input) => {
  expect(() => parseArxivUrl(input)).toThrow(expect.objectContaining({ code: 'invalid_url' }))
})
test('pins the retrieved version and keeps equations, locations, caption and surrounding prose', async () => {
  const requests: string[] = []
  const paper = await extractArxiv('https://arxiv.org/pdf/2506.11992.pdf', {
    fetch: async (url) => {
      requests.push(url)
      return html(url === abstractUrl ? meta + link : markup)
    },
  })

  expect(requests).toEqual([abstractUrl, htmlUrl])
  expect(paper).toMatchObject({
    format: 'html',
    title: 'Bounds & sets',
    authors: ['Xu, Changming', 'Singh, Gagandeep'],
    version: 1,
    pdfUrl: 'https://arxiv.org/pdf/2506.11992v1',
    htmlUrl,
  })
  expect(paper.formulas).toEqual([
    {
      tex: 'x < y',
      markdownTex: 'x < y',
      mathml: inline,
      display: false,
      section: 'S1',
      sourceUrl: htmlUrl + '#S1.m1',
    },
    { tex: 'a+b', markdownTex: 'a+b', mathml: display, display: true, section: 'S1', sourceUrl: htmlUrl + '#eq2' },
  ])
  expect(paper.markdown).toContain('Define $x < y$ here.')
  expect(paper.markdown).toMatch(/\$\$\na\+b\n\$\$[ \t]*\n/)
  expect(paper.markdown).toContain('![A plot](<https://arxiv.org/html/2506.11992v1/plot.png>)')
  expect(paper.markdown).toContain('Interval bounds')
  expect(paper.markdown).not.toContain('skip')
  expect(paper.links).toContain(htmlUrl + '#eq2')
  expect(parseAST(paper.markdown).nodes[0]).toEqual(['h1', { id: 'bounds--sets' }, 'Bounds & sets'])
})
test.each([false, true])(
  'returns the abstract and a pinned backend PDF URL on missing HTML (advertised %p)',
  async (advertised) => {
    const requests: string[] = []
    const paper = await extractArxiv(abstractUrl, {
      fetch: async (url) => {
        requests.push(url)
        return url === abstractUrl ? html(meta + (advertised ? link : '')) : new Response(null, { status: 404 })
      },
    })

    expect(requests).toEqual(advertised ? [abstractUrl, htmlUrl] : [abstractUrl])
    expect(paper).toMatchObject({ format: 'abstract', pdfUrl: 'https://arxiv.org/pdf/2506.11992v1', formulas: [] })
    expect(paper.markdown).toContain('A short abstract.')
  },
)
test('rejects a response for another revision', async () => {
  const result = await extractArxiv(abstractUrl + 'v2', { fetch: async () => html(meta + link) }).catch(
    (error: unknown) => error,
  )

  expect(result).toMatchObject({ code: 'invalid_document' })
})
test.each([
  [404, 'paper_unavailable'],
  [429, 'rate_limited'],
  [503, 'upstream_failure'],
] as const)('reports HTTP %i', async (status, code) => {
  expect(
    await extractArxiv(abstractUrl, { fetch: async () => new Response(null, { status }) }).catch(
      (error: unknown) => error,
    ),
  ).toMatchObject({ code })
})
test('a rate limit on the paper body is surfaced', async () => {
  const result = await extractArxiv(abstractUrl, {
    fetch: async (url) => (url === abstractUrl ? html(meta + link) : new Response(null, { status: 429 })),
  }).catch((error: unknown) => error)

  expect(result).toMatchObject({ code: 'rate_limited' })
})

test('preserves original MathML and a section locator when no TeX is available', async () => {
  const mathml = '<math><mi>x</mi></math>'
  const article = '<article class="ltx_document"><section id="S2"><p>See ' + mathml + '</p></section></article>'
  const paper = await extractArxiv(abstractUrl, {
    fetch: async (url) => html(url === abstractUrl ? meta + link : article),
  })

  expect(paper.formulas).toEqual([
    { mathml, markdownTex: 'x', display: false, sourceUrl: htmlUrl + '#S2', section: 'S2', tex: undefined },
  ])
  expect(renderMarkdownMath(paper.markdown)).toEqual([{ tex: 'x', display: false }])
})

test.each(['', '<main>Try again</main>', '<article class="ltx_document"></article>'])(
  'rejects an empty or malformed successful HTML response',
  async (body) => {
    const result = await extractArxiv(abstractUrl, {
      fetch: async (url) => html(url === abstractUrl ? meta + link : body),
    }).catch((error: unknown) => error)

    expect(result).toMatchObject({ code: 'invalid_document' })
  },
)

test('honors a pre-aborted request without fetching', async () => {
  let requests = 0
  const reason = new Error('cancelled')
  const result = await extractArxiv(abstractUrl, {
    signal: AbortSignal.abort(reason),
    fetch: async () => {
      requests++
      return html(meta)
    },
  }).catch((error: unknown) => error)

  expect(requests).toBe(0)
  expect(result).toBe(reason)
})

test('exports the operator and scripts shown in each formula, including adjacent math and prose', async () => {
  const operator = '<mi>𝗅𝖿𝗉</mi><mo>⁡</mo><mo>(</mo><mi>f</mi><mo>)</mo>'
  const indexed = '<msup><mi>Fix</mi><mo>≤</mo></msup>'
  const root = '<mroot><mfrac><mi>a</mi><mi>b</mi></mfrac><mn>3</mn></mroot>'
  const body = [operator, indexed, root]
    .map((tree) => '<math alttext="\\custom"><semantics><mrow>' + tree + '</mrow></semantics></math>')
    .join('')
  const article = '<article class="ltx_document"><p>Price $5. Apply' + body + 's.</p><pre>$skip$</pre></article>'
  const paper = await extractArxiv(abstractUrl, {
    fetch: async (url) => html(url === abstractUrl ? meta + link : article),
  })

  expect(paper.formulas.map((item) => item.tex)).toEqual(['\\custom', '\\custom', '\\custom'])
  expect(renderMarkdownMath(paper.markdown)).toEqual([
    { tex: '\\operatorname{\\mathsf{lfp}} ( f )', display: false },
    { tex: '{\\operatorname{Fix}}^{≤}', display: false },
    { tex: '\\sqrt[{3}]{\\frac{a}{b}}', display: false },
  ])
})

test('keeps the source of an unsupported formula and links to its location', async () => {
  const mathml = '<math id="eq" alttext="\\local"><menclose notation="longdiv"><mi>x</mi></menclose></math>'
  const paper = await extractArxiv(abstractUrl, {
    fetch: async (url) =>
      html(url === abstractUrl ? meta + link : '<article class="ltx_document">' + mathml + '</article>'),
  })

  expect(paper.formulas[0]).toMatchObject({ tex: '\\local', mathml, sourceUrl: htmlUrl + '#eq' })
  expect(paper.formulas[0].markdownTex).toBeUndefined()
  expect(paper.markdown).toContain('[Formula](<' + htmlUrl + '#eq>)')
  expect(renderMarkdownMath(paper.markdown)).toEqual([])
})

test('renders portable abstract math and preserves an unavailable macro as code', async () => {
  const abstract = 'Let $x_{i}$ cost \\$5 and apply $\\custom(x)$.'
  const paper = await extractArxiv(abstractUrl, {
    fetch: async () => html(meta.replace('A short abstract.', abstract)),
  })

  expect(paper.abstract).toBe(abstract)
  expect(renderMarkdownMath(paper.markdown)).toEqual([{ tex: 'x_{i}', display: false }])
  expect(paper.markdown).toContain('\x60\\custom(x)\x60')
})

test('keeps the stack of a binomial coefficient when the source command needs a missing argument', async () => {
  const mathml =
    '<math alttext="\\frac"><mfenced><mfrac linethickness="0"><mi>n</mi><mi>k</mi></mfrac></mfenced></math>'
  const article = '<article class="ltx_document">' + mathml + '</article>'
  const paper = await extractArxiv(abstractUrl, {
    fetch: async (url) => html(url === abstractUrl ? meta + link : article),
  })

  expect(renderMarkdownMath(paper.markdown)).toEqual([{ tex: '( \\genfrac{}{}{0pt}{}{n}{k} )', display: false }])
})

test('renders MathML algorithm symbols and preserves equation-table display mode', async () => {
  const symbols = '<math alttext="\\local"><msup><mi>M</mi><mo>⋆</mo></msup><mo>⊳</mo><mo>†</mo></math>'
  const math = '<math display="inline" alttext="x"></math>'
  const row = '<tr><td class="ltx_eqn_cell"><span>' + math + '</span></td><td>' + math + '</td></tr>'
  const article = '<article class="ltx_document"><p>' + symbols + '</p><table>' + row + '</table></article>'
  const paper = await extractArxiv(abstractUrl, {
    fetch: async (url) => html(url === abstractUrl ? meta + link : article),
  })

  expect(renderMarkdownMath(paper.markdown)).toEqual([
    { tex: '{M}^{\\star} \\triangleright \\dagger', display: false },
    { tex: 'x', display: true },
    { tex: 'x', display: false },
  ])
})
