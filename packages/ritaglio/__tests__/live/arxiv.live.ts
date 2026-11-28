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
]

test.each(papers)(
  'extracts $id with a citable display equation',
  async ({ id, title, author, section, tex, count }) => {
    const paper = await extractArxiv('https://arxiv.org/abs/' + id)

    expect(paper.format).toBe('html')
    expect(paper.title).toBe(title)
    expect(paper.authors).toContain(author)
    expect(paper.markdown).toContain(section)
    const formula = paper.formulas.find((item) => item.display && item.tex?.includes(tex))

    expect(formula?.sourceUrl).toStartWith('https://arxiv.org/html/' + id + '#')
    expect(formula?.mathml).toStartWith('<math')
    expect(paper.markdown).toContain('$$\n' + formula?.markdownTex + '\n$$\n')
    expect(paper.formulas).toHaveLength(count)
    expect(
      paper.formulas.map((item) => ({
        tex: item.markdownTex?.trim().replace(/\s+/g, ' '),
        display: item.display,
      })),
    ).toEqual(renderMarkdownMath(paper.markdown))
  },
  30000,
)
