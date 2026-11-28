import { renderToString } from 'katex'
import { parseAST, type ComarkNode } from 'md4x/napi'

interface RenderedFormula {
  tex: string
  display: boolean
}

export function renderMarkdownMath(markdown: string): RenderedFormula[] {
  const formulas: RenderedFormula[] = []

  function visit(node: ComarkNode) {
    if (typeof node === 'string') {
      return
    }

    const [tag, , ...children] = node

    if (tag === 'math' || tag === 'math-display') {
      const [content] = children

      if (children.length !== 1 || typeof content !== 'string') {
        throw new Error('Expected one TeX string in a Markdown math node')
      }

      const tex = content.trim()
      const display = tag === 'math-display'

      renderToString(tex, { displayMode: display, throwOnError: true, strict: 'error', trust: false })
      formulas.push({ tex: tex.replace(/\s+/g, ' '), display })
    } else {
      children.forEach(visit)
    }
  }

  parseAST(markdown).nodes.forEach(visit)
  return formulas
}
