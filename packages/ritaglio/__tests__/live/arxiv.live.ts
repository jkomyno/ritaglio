import { expect, test } from 'bun:test'
import { extractArxiv } from 'ritaglio/arxiv'

import { renderMarkdownMath } from '../render-math'

const papers = [
  {
    id: '2601.19595v2',
    count: 360,
    title: 'Intersectional Fairness via Mixed-Integer Optimization',
    author: 'Němeček, Jiří',
    section: 'Background and Related Work',
    tex: '\\gamma',
  },
  {
    id: '2506.11992v1',
    count: 312,
    title: 'Compression Aware Certified Training',
    author: 'Xu, Changming',
    section: 'Related Work',
    tex: '\\theta',
  },
  {
    id: '2004.03170v2',
    count: 1222,
    title: 'Decidability and Synthesis of Abstract Inductive Invariants',
    author: 'Ranzato, Francesco',
    section: 'Abstract Inductive Invariants',
    tex: '\\lfp',
  },
  {
    id: '2611.33896v1',
    path: 'pdf',
    count: 789,
    title: 'Looped Models are Fast Multi-Token Predictors',
    author: 'Suleymanzade, Ayhan',
    section: 'Floodgates',
    tex: '\\mathsf{loop}',
  },
  {
    id: '2404.02258v1',
    count: 74,
    title: 'Mixture-of-Depths: Dynamically allocating compute in transformer-based language models',
    author: 'Raposo, David',
    section: 'Implementing Mixture-of-Depths Transformers',
    tex: '\\begin{cases}',
  },
]

test.each(papers)(
  'extracts $id with a citable display equation',
  async ({ id, title, author, section, tex, count, path = 'abs' }) => {
    const paper = await extractArxiv('https://arxiv.org/' + path + '/' + id)

    expect(paper.format).toBe('html')
    expect(paper.title).toBe(title)
    expect(paper.authors).toContain(author)
    expect(paper.markdown).toContain(section)
    const formula = paper.formulas.find((item) => item.display && item.tex?.includes(tex))

    expect(formula?.sourceUrl).toStartWith('https://arxiv.org/html/' + id + '#')
    expect(formula?.mathml).toStartWith('<math')
    expect(paper.formulas).toHaveLength(count)

    // Every formula in the Markdown renders. The cells of an aligned equation, which are formulas of their own, share
    // one display block there, with the equation number as `\tag`.
    const rendered = renderMarkdownMath(paper.markdown)
    const blocks = rendered.filter((item) => item.display).map((item) => item.tex)

    expect(blocks.some((block) => block.includes(formula?.markdownTex?.trim().replace(/\s+/g, ' ') ?? '-'))).toBe(true)

    for (const item of paper.formulas.filter((entry) => entry.markdownTex)) {
      const cell = item.markdownTex?.trim().replace(/\s+/g, ' ') ?? ''

      expect(rendered.some((entry) => entry.tex.includes(cell))).toBe(true)
    }
  },
  30000,
)

test('reads a paper without an HTML rendering from its PDF', async () => {
  const paper = await extractArxiv('https://arxiv.org/abs/hep-th/9711200v3', { timeoutMs: 30000 })

  expect(paper).toMatchObject({
    format: 'pdf',
    pageCount: 22,
    title: 'The Large N Limit of Superconformal Field Theories and Supergravity',
    skipped: [{ format: 'html', reason: 'missing' }],
  })
  expect(paper.markdown).toContain('<!-- page 22 -->')
  expect(paper.markdown).toContain('Anti-deSitter spacetimes')
}, 30000)

test('reads the PDF of a paper that has an HTML rendering on request', async () => {
  const paper = await extractArxiv('https://arxiv.org/abs/2506.11992v1', { formats: ['pdf'], timeoutMs: 30000 })

  expect(paper).toMatchObject({ format: 'pdf', pageCount: 19, skipped: [] })
}, 30000)
