import { expect, test } from 'bun:test'
import { parseAST } from 'md4x/napi'
import { extract } from 'ritaglio'
import { extractArxiv } from 'ritaglio/arxiv'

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
const pdfUrl = 'https://arxiv.org/pdf/2506.11992v1'
const html = (value: string) => new Response(value, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } })
const missing = () => new Response(null, { status: 404 })

/** A PDF with one page per entry, each holding one line of text. An empty entry is a page without text. */
function pdfBytes(pages: string[]): Uint8Array<ArrayBuffer> {
  const font = '<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>'
  const kids = pages.map((_page, index) => 3 + index * 2 + ' 0 R').join(' ')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + kids + '] /Count ' + pages.length + ' >>',
  ]

  for (const [index, text] of pages.entries()) {
    const stream = text ? 'BT /F1 12 Tf 72 720 Td (' + text + ') Tj ET' : ''

    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ' +
        (4 + index * 2) +
        ' 0 R /Resources ' +
        font +
        ' >>',
      '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
    )
  }

  let file = '%PDF-1.4\n'
  const offsets: number[] = []

  for (const [index, object] of objects.entries()) {
    offsets.push(file.length)
    file += index + 1 + ' 0 obj\n' + object + '\nendobj\n'
  }

  const xref = file.length

  file += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n'
  file += offsets.map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('')
  file += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n'

  return new TextEncoder().encode(file)
}

const pdf = (pages: string[]) => new Response(pdfBytes(pages), { headers: { 'Content-Type': 'application/pdf' } })
test.each([
  'https://arxiv.org.evil.org/abs/2506.11992',
  'http://arxiv.org/abs/2506.11992',
  'https://user@arxiv.org/abs/2506.11992',
  'https://arxiv.org/abs/2506.11992v0',
  'https://arxiv.org/pdf/2500.11992',
  'https://arxiv.org/abs/2506.11992.pdf',
])('rejects %s before fetching', async (input) => {
  const result = await extractArxiv(input, {
    fetch: async () => {
      throw new Error('Unexpected request')
    },
  }).catch((error: unknown) => error)

  expect(result).toMatchObject({ code: 'invalidUrl', moduleName: 'ritaglio/arxiv' })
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
    skipped: [],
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
test.each([false, true])('reads the PDF when arXiv has no HTML rendering (advertised %p)', async (advertised) => {
  const requests: string[] = []
  const paper = await extractArxiv(abstractUrl, {
    fetch: async (url) => {
      requests.push(url)
      return url === abstractUrl
        ? html(meta + (advertised ? link : ''))
        : url === pdfUrl
          ? pdf(['First page.', '', '# Not a heading'])
          : missing()
    },
  })

  expect(requests).toEqual(advertised ? [abstractUrl, htmlUrl, pdfUrl] : [abstractUrl, pdfUrl])
  expect(paper).toMatchObject({
    format: 'pdf',
    pageCount: 3,
    pdfUrl,
    formulas: [],
    skipped: [{ format: 'html', reason: 'missing' }],
  })
  expect(paper.htmlUrl).toBeUndefined()
  expect(paper.markdown).toBe(
    [
      '# Bounds & sets',
      'Xu, Changming · Singh, Gagandeep',
      '## Abstract',
      'A short abstract.',
      '<!-- page 1 -->',
      'First page.',
      '<!-- page 3 -->',
      '\\# Not a heading',
      '[arXiv](<' + abstractUrl + 'v1>) · [PDF](<' + pdfUrl + '>)',
    ].join('\n\n') + '\n',
  )
  expect(
    parseAST(paper.markdown).nodes.filter((node) => Array.isArray(node) && /^h\d$/.test(String(node[0]))),
  ).toHaveLength(2)
})
test('reads the PDF of a paper that has an HTML rendering when only pdf is requested', async () => {
  const requests: string[] = []
  const paper = await extractArxiv(htmlUrl, {
    formats: ['pdf'],
    fetch: async (url) => {
      requests.push(url)
      return url === abstractUrl + 'v1' ? html(meta + link) : url === pdfUrl ? pdf(['Only page.']) : html(markup)
    },
  })
  const format: 'pdf' = paper.format
  const pageCount: number = paper.pageCount

  expect(requests).toEqual([abstractUrl + 'v1', pdfUrl])
  expect({ format, pageCount, skipped: paper.skipped }).toEqual({ format: 'pdf', pageCount: 1, skipped: [] })
})
test('follows the order of formats and never downloads a PDF that is not listed', async () => {
  const requests: string[] = []
  const paper = await extractArxiv(abstractUrl, {
    formats: ['html', 'abstract'],
    fetch: async (url) => {
      requests.push(url)
      return url === abstractUrl ? html(meta) : pdf(['Unused.'])
    },
  })

  expect(requests).toEqual([abstractUrl])
  expect(paper).toMatchObject({ format: 'abstract', pdfUrl, skipped: [{ format: 'html', reason: 'missing' }] })
  expect(paper.markdown).toContain('A short abstract.')
})
test('reads the abstract first when it is listed first', async () => {
  const paper = await extractArxiv(abstractUrl, {
    formats: ['abstract', 'html'],
    fetch: async (url) => html(url === abstractUrl ? meta + link : markup),
  })

  expect(paper).toMatchObject({ format: 'abstract', skipped: [] })
})
test.each([
  ['a missing PDF', missing, 'missing'],
  [
    'bytes that are not a PDF',
    () => new Response('nope', { headers: { 'Content-Type': 'application/pdf' } }),
    'invalidDocument',
  ],
  ['another media type', () => html('<p>Try again</p>'), 'invalidDocument'],
  ['a PDF without text', () => pdf(['', '']), 'invalidDocument'],
  [
    'a PDF over the size limit',
    () => new Response('x', { headers: { 'Content-Length': String(33 * 1024 * 1024) } }),
    'responseTooLarge',
  ],
] as const)('falls back to the abstract on %s', async (_name, respond, reason) => {
  const fetch = async (url: string) => (url === abstractUrl ? html(meta) : respond())
  const paper = await extractArxiv(abstractUrl, { fetch })

  expect(paper).toMatchObject({
    format: 'abstract',
    skipped: [
      { format: 'html', reason: 'missing' },
      { format: 'pdf', reason },
    ],
  })

  const forced = await extractArxiv(abstractUrl, { formats: ['pdf'], fetch }).catch((error: unknown) => error)

  expect(forced).toMatchObject({ code: 'unavailable', moduleName: 'ritaglio/arxiv' })
  expect(forced instanceof Error ? forced.message : '').toContain('pdf (' + reason + ')')
})
test('a rate limit on the PDF is surfaced', async () => {
  const result = await extractArxiv(abstractUrl, {
    fetch: async (url) => (url === abstractUrl ? html(meta) : new Response(null, { status: 429 })),
  }).catch((error: unknown) => error)

  expect(result).toMatchObject({ code: 'rateLimited' })
})
test.each([[[]], [['docx']], [['pdf', 'pdf']], ['pdf']])('rejects formats %j before fetching', async (formats) => {
  const result = await extractArxiv(abstractUrl, {
    // @ts-expect-error -- A list the types reject is the input under test.
    formats,
    fetch: async () => {
      throw new Error('Unexpected request')
    },
  }).catch((error: unknown) => error)

  expect(result).toMatchObject({ code: 'invalidOptions', moduleName: 'ritaglio/arxiv' })
})
test('the router passes arxiv settings to the source', async () => {
  const requests: string[] = []
  const paper = await extract(abstractUrl, {
    sources: ['arxiv'],
    arxiv: { formats: ['abstract'] },
    fetch: async (url) => {
      requests.push(url)
      return html(meta + link)
    },
  })

  expect(requests).toEqual([abstractUrl])
  expect(paper.format).toBe('abstract')
})
test('rejects a response for another revision', async () => {
  const result = await extractArxiv(abstractUrl + 'v2', { fetch: async () => html(meta + link) }).catch(
    (error: unknown) => error,
  )

  expect(result).toMatchObject({ code: 'invalidDocument' })
})
test.each([
  [404, 'unavailable'],
  [429, 'rateLimited'],
  [503, 'upstreamFailure'],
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

  expect(result).toMatchObject({ code: 'rateLimited' })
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
  'skips an empty or malformed successful HTML response',
  async (body) => {
    const fetch = async (url: string) =>
      url === abstractUrl ? html(meta + link) : url === htmlUrl ? html(body) : missing()
    const paper = await extractArxiv(abstractUrl, { fetch })

    expect(paper).toMatchObject({
      format: 'abstract',
      skipped: [
        { format: 'html', reason: 'invalidDocument' },
        { format: 'pdf', reason: 'missing' },
      ],
    })

    const forced = await extractArxiv(abstractUrl, { formats: ['html'], fetch }).catch((error: unknown) => error)

    expect(forced).toMatchObject({ code: 'unavailable', cause: { code: 'invalidDocument' } })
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

const equationCell = (tex: string) => '<td class="ltx_eqn_cell"><math alttext="' + tex + '"></math></td>'

test('joins the cells of an equation row into one formula with its number', async () => {
  const pad = '<td class="ltx_eqn_cell ltx_eqn_center_padleft"></td>\n'
  const number = '<td class="ltx_eqn_cell ltx_eqn_eqno"><span class="ltx_tag ltx_tag_equation">(3.1)</span></td>'
  const row = (cells: string) => '<tr class="ltx_equation ltx_eqn_row">' + pad + cells + '</tr>'
  const article =
    '<article class="ltx_document"><table>' +
    row(equationCell('a') + '\n' + equationCell('= b') + '\n' + number) +
    row(equationCell('= c')) +
    '</table></article>'
  const paper = await extractArxiv(abstractUrl, {
    fetch: async (url) => html(url === abstractUrl ? meta + link : article),
  })

  expect(renderMarkdownMath(paper.markdown)).toEqual([
    { tex: 'a = b \\tag{3.1}', display: true },
    { tex: '= c', display: true },
  ])
  expect(paper.markdown).not.toMatch(/^ +\(3\.1\)/m)
})

const itemTag = (label: string) => '<span class="ltx_tag ltx_tag_item">' + label + '</span>\n'

test('gives a list item one marker and keeps its paragraphs and nested list inside it', async () => {
  const article =
    '<article class="ltx_document"><ul>' +
    `<li>${itemTag('•')}<div><p>First.</p><p>More.</p></div><ul><li>${itemTag('–')}<p>Nested.</p></li></ul></li>` +
    `<li>${itemTag('(a)')}<p>Labeled.</p></li></ul></article>`
  const paper = await extractArxiv(abstractUrl, {
    fetch: async (url) => html(url === abstractUrl ? meta + link : article),
  })

  expect(paper.markdown).toContain('- First.\n\n  More.\n\n  - Nested.\n- (a)')
})

test('falls back when the HTML only points to an attached PDF', async () => {
  const article =
    '<article class="ltx_document"><p>See pages 1-last of <a href="https://0_main.pdf">0_main.pdf</a></p></article>'
  const paper = await extractArxiv(abstractUrl, {
    formats: ['html', 'abstract'],
    fetch: async (url) => html(url === abstractUrl ? meta + link : article),
  })

  expect(paper).toMatchObject({ format: 'abstract', skipped: [{ format: 'html', reason: 'invalidDocument' }] })
})

test('turns a footnote into a Markdown footnote', async () => {
  const note =
    '<span class="ltx_note ltx_role_footnote"><sup class="ltx_note_mark">1</sup><span class="ltx_note_outer"><span class="ltx_note_content"><sup class="ltx_note_mark">1</sup><span class="ltx_tag ltx_tag_note">1</span> Why they <a href="#S1">grow</a>.</span></span></span>'
  const article = '<article class="ltx_document"><p>Small gradients' + note + '. Next.</p><p>End.</p></article>'
  const paper = await extractArxiv(abstractUrl, {
    fetch: async (url) => html(url === abstractUrl ? meta + link : article),
  })

  expect(paper.markdown).toContain('Small gradients[^1]. Next.\n\nEnd.\n\n[^1]: Why they [grow](<' + htmlUrl + '#S1>).')
})
