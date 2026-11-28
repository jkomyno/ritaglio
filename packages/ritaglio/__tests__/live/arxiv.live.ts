import { expect, test } from 'bun:test'
import { extractArxiv } from 'ritaglio/arxiv'

const papers = [
  {
    id: '2601.19595',
    title: 'Intersectional Fairness via Mixed-Integer Optimization',
    author: 'Němeček, Jiří',
    section: 'Background and Related Work',
    tex: '\\gamma',
  },
  {
    id: '2506.11992',
    title: 'Compression Aware Certified Training',
    author: 'Xu, Changming',
    section: 'Related Work',
    tex: '\\theta',
  },
  {
    id: '2004.03170',
    title: 'Decidability and Synthesis of Abstract Inductive Invariants',
    author: 'Ranzato, Francesco',
    section: 'Abstract Inductive Invariants',
    tex: '\\lfp',
  },
]

test.each(papers)(
  'extracts $id with a citable display equation',
  async ({ id, title, author, section, tex }) => {
    const paper = await extractArxiv('https://arxiv.org/abs/' + id)

    expect(paper.format).toBe('html')
    expect(paper.title).toBe(title)
    expect(paper.authors).toContain(author)
    expect(paper.markdown).toContain(section)
    const formula = paper.formulas.find((item) => item.display && item.tex?.includes(tex))

    expect(formula?.sourceUrl).toStartWith('https://arxiv.org/html/' + id + 'v' + paper.version + '#')
    expect(formula?.mathml).toStartWith('<math')
    expect(paper.markdown).toContain('$$\n' + formula?.tex + '\n$$\n')
  },
  30000,
)
