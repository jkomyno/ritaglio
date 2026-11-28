import { DomUtils, ElementType } from 'htmlparser2'

type Element = NonNullable<ReturnType<typeof DomUtils.findOne>>

// Preserve source notation within this portable subset. Other commands take
// the presentation MathML path, including document-local macros.
const standard = new Set(
  (
    'alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi varpi rho sigma tau upsilon phi varphi chi psi omega ' +
    'Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega ' +
    'boldsymbol mathcal mathbf mathbb mathrm mathit mathsf mathtt mathfrak mathscr text textbf textit textsf operatorname mathop mathrel mathord ' +
    'in notin subset subseteq subsetneq supset supseteq times to hat argmax argmin neq le leq ge geq forall exists infty coloneqq prime cdot circ ' +
    'left right max min ln log exp sum prod int lim inf sup overline underline widetilde widehat ll gg odot frac dfrac tfrac binom sqrt ' +
    'big Big bigg Bigg bigl bigr Bigl Bigr dots ldots cdots ell nabla lfloor rceil lceil rfloor partial approx sim quad qquad displaystyle textstyle scriptstyle scriptscriptstyle ' +
    'pm mp langle rangle wp neg rightarrow leftarrow leftrightarrow Rightarrow Leftarrow Leftrightarrow triangleq mid vec dot vee wedge sqcup sqcap bot top ' +
    'smallsetminus setminus cup cap not mapsto sharp stackrel overset underset triangle varnothing emptyset llbracket rrbracket equiv bowtie bigwedge bigvee dim check ' +
    'sqsubseteq sqsupseteq bar arg land lor sin cos tan lVert rVert vert Vert mathbin colon hspace phantom mathstrut triangleright star dagger tilde'
  ).split(/\s+/),
)

export function portableSource(tex: string): boolean {
  if (
    !tex ||
    /[\r\n]\s*[\r\n]|[\\_^]\s*$|\\(?:frac|dfrac|tfrac|sqrt|binom|operatorname|overset|underset)\s*(?:$|(?=\}))/.test(
      tex,
    )
  ) {
    return false
  }

  let depth = 0
  let fences = 0
  const environments: string[] = []

  for (const [token, environment] of tex.matchAll(/\\(?:begin|end)\s*\{([A-Za-z*]+)\}|\\(?:[A-Za-z]+|.)|[{}$%&#]/gs)) {
    if (environment) {
      if (!/^(?:aligned|gathered|cases|array|[pbBvV]?matrix|smallmatrix)$/.test(environment)) {
        return false
      }

      if (token.startsWith('\\begin')) {
        environments.push(environment)
      } else if (environments.pop() !== environment) {
        return false
      }
    } else if (token === '{') {
      depth++
    } else if (token === '}') {
      if (--depth < 0) {
        return false
      }
    } else if (token === '\\left') {
      fences++
    } else if (token === '\\right') {
      if (--fences < 0) {
        return false
      }
    } else if (token === '&' && environments.length) {
      continue
    } else if (/^\\[A-Za-z]/.test(token)) {
      if (!standard.has(token.slice(1))) {
        return false
      }
    } else if (!/^\\[\\,;:!>%#&{}_$ |]$/.test(token)) {
      return false
    }
  }

  return depth === 0 && fences === 0 && environments.length === 0
}

function entry(table: Record<string, string>, key: string): string | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined
}

const escapes: Record<string, string> = {
  '\\': '\\backslash{}',
  '{': '\\{',
  '}': '\\}',
  $: '\\$',
  '%': '\\%',
  '&': '\\&',
  '#': '\\#',
  _: '\\_',
  '^': '\\char"5E{}',
  '~': '\\sim{}',
}
const symbols: Record<string, string> = {
  '\u2061': '',
  '\u2062': '',
  '\u200b': '',
  '\u2064': '+',
  ' ': '\\;',
  '′': '\\prime',
  '″': '\\prime\\prime',
  '⊳': '\\triangleright',
  '⋆': '\\star',
  '†': '\\dagger',
  '⊥': '\\bot',
  '⊤': '\\top',
  '△': '\\triangle',
  '∅': '\\emptyset',
  '⋈̸': '\\not\\bowtie',
  '≜': '\\triangleq',
  '⟦': '\\llbracket',
  '⟧': '\\rrbracket',
  '…': '\\ldots',
  '∖': '\\setminus',
}
const fonts: Record<string, string> = {
  normal: 'mathrm',
  bold: 'mathbf',
  italic: 'mathit',
  'bold-italic': 'boldsymbol',
  script: 'mathcal',
  fraktur: 'mathfrak',
  'double-struck': 'mathbb',
  'sans-serif': 'mathsf',
  monospace: 'mathtt',
}

// LaTeXML can encode the alphabet in the Unicode glyph instead of mathvariant.
const alphabets: [number, number, string][] = [
  [0x1d400, 0x1d433, 'mathbf'],
  [0x1d434, 0x1d467, 'mathit'],
  [0x1d468, 0x1d49b, 'boldsymbol'],
  [0x1d49c, 0x1d4cf, 'mathcal'],
  [0x1d538, 0x1d56b, 'mathbb'],
  [0x1d5a0, 0x1d5d3, 'mathsf'],
  [0x1d670, 0x1d6a3, 'mathtt'],
  [0x1d7d8, 0x1d7e1, 'mathbb'],
]
const letterlike: Record<string, string> = {
  ℂ: 'mathbb',
  ℍ: 'mathbb',
  ℕ: 'mathbb',
  ℙ: 'mathbb',
  ℚ: 'mathbb',
  ℝ: 'mathbb',
  ℤ: 'mathbb',
  ℬ: 'mathcal',
  ℰ: 'mathcal',
  ℱ: 'mathcal',
  ℋ: 'mathcal',
  ℐ: 'mathcal',
  ℒ: 'mathcal',
  ℳ: 'mathcal',
  ℛ: 'mathcal',
}

function escaped(value: string): string {
  return value.replace(/[\\{}$%&#_^~]/g, (char) => escapes[char])
}

function command(name: string, value: string): string {
  return '\\' + name + '{' + value + '}'
}

function identifier(node: Element, value: string): string {
  const font = entry(fonts, node.attribs.mathvariant)
  const runs: { font?: string; value: string }[] = []

  for (const character of value) {
    const code = character.codePointAt(0) ?? 0
    const alphabet =
      entry(letterlike, character) ?? alphabets.find(([first, last]) => first <= code && code <= last)?.[2]
    const style = font ?? alphabet
    const glyph = entry(symbols, character) ?? escaped(alphabet ? character.normalize('NFKC') : character)
    const last = runs.at(-1)

    if (last && last.font === style) {
      last.value += glyph
    } else {
      runs.push({ font: style, value: glyph })
    }
  }

  const letters = runs.map((run) => (run.font ? command(run.font, run.value) : run.value)).join('')

  return /^\p{L}{2,}$/u.test(value) ? command('operatorname', letters) : letters
}

function textToken(node: Element): string {
  const value = DomUtils.textContent(node).replaceAll('\u00a0', ' ')
  const classes = (node.attribs.class ?? '').split(/\s+/)

  if (classes.includes('ltx_font_smallcaps')) {
    return Array.from(value.matchAll(/[a-z]+|[^a-z]+/g), ([part]) =>
      /^[a-z]/.test(part)
        ? '{\\small' + command('text', escaped(part.toUpperCase())) + '}'
        : command('text', escaped(part)),
    ).join('')
  }

  const style =
    classes.find((c) => c.startsWith('ltx_mathvariant_'))?.slice('ltx_mathvariant_'.length) ?? node.attribs.mathvariant
  const textFonts: Record<string, string> = {
    bold: 'textbf',
    italic: 'textit',
    'sans-serif': 'textsf',
    monospace: 'texttt',
  }

  return command(entry(textFonts, style) ?? 'text', escaped(value))
}

const accents: Record<string, string> = {
  '~': 'widetilde',
  '˜': 'widetilde',
  ˇ: 'check',
  '˙': 'dot',
  '^': 'widehat',
  ˆ: 'widehat',
  '→': 'overrightarrow',
  '¯': 'overline',
}

function presentation(node: Element): string | undefined {
  switch (node.name) {
    case 'mi':
      return identifier(node, DomUtils.textContent(node))
    case 'mo': {
      const value = DomUtils.textContent(node)

      // LaTeXML inserts these invisible fences for unmatched source delimiters.
      if (node.attribs.fence === 'true' && (value === 'OPEN' || value === 'CLOSE')) {
        return ''
      }

      return entry(symbols, value) ?? escaped(value)
    }
    case 'mn':
      return escaped(DomUtils.textContent(node))
    case 'mtext':
      return textToken(node)
    case 'mspace':
      return /^\d+(?:\.\d+)?(?:em|ex|pt|mu)$/.test(node.attribs.width ?? '')
        ? command('hspace', node.attribs.width)
        : '\\,'
  }

  const children = node.children.filter(
    (child) => child.type === ElementType.Tag && child.name !== 'annotation' && child.name !== 'annotation-xml',
  )
  const parts: string[] = []

  for (const child of children) {
    if (child.type !== ElementType.Tag) {
      return undefined
    }

    const part = presentation(child)

    if (part === undefined) {
      return undefined
    }

    parts.push(part)
  }

  const [base, sub, sup] = parts

  switch (node.name) {
    case 'math':
    case 'semantics':
    case 'mrow':
    case 'mpadded':
    case 'mtd':
      return parts.filter(Boolean).join(' ')
    case 'mstyle': {
      const style = entry(fonts, node.attribs.mathvariant)
      const body = parts.join(' ')

      return (
        '{' +
        (node.attribs.displaystyle === 'false' ? '\\textstyle ' : '') +
        (style ? command(style, body) : body) +
        '}'
      )
    }
    case 'msub':
      return parts.length === 2 ? '{' + base + '}_{' + sub + '}' : undefined
    case 'msup':
      return parts.length === 2 ? '{' + base + '}^{' + sub + '}' : undefined
    case 'msubsup':
      return parts.length === 3 ? '{' + base + '}_{' + sub + '}^{' + sup + '}' : undefined
    case 'mfrac': {
      if (parts.length !== 2) {
        return undefined
      }

      const barless = /^0(?:\.0+)?(?:em|ex|px|pt|%)?$/.test(node.attribs.linethickness ?? '')

      return (barless ? '\\genfrac{}{}{0pt}{}{' + base + '}' : command('frac', base)) + '{' + sub + '}'
    }
    case 'mfenced': {
      const separators = Array.from((node.attribs.separators ?? ',').replace(/\s+/g, ''))
      const body = parts.map((part, index) => {
        if (index === 0 || separators.length === 0) {
          return part
        }

        return escaped(separators[Math.min(index - 1, separators.length - 1)]) + ' ' + part
      })

      return [escaped(node.attribs.open ?? '('), ...body, escaped(node.attribs.close ?? ')')].join(' ')
    }
    case 'msqrt':
      return command('sqrt', parts.join(' '))
    case 'mroot':
      return parts.length === 2 ? '\\sqrt[{' + sub + '}]{' + base + '}' : undefined
    case 'mover':
    case 'munder': {
      if (parts.length !== 2) {
        return undefined
      }

      const accent =
        node.name === 'mover' && node.attribs.accent === 'true' && entry(accents, DomUtils.textContent(children[1]))

      return accent
        ? command(accent, base)
        : command(node.name === 'mover' ? 'overset' : 'underset', sub) + '{' + base + '}'
    }
    case 'munderover':
      return parts.length === 3 ? '\\overset{' + sup + '}{\\underset{' + sub + '}{' + base + '}}' : undefined
    case 'menclose':
      return node.attribs.notation === 'updiagonalstrike' ? command('cancel', parts.join(' ')) : undefined
    case 'mphantom':
      return command('phantom', parts.join(' '))
    case 'mtr':
      return parts.join(' & ')
    case 'mtable':
      return '\\begin{matrix}' + parts.join(' \\\\ ') + '\\end{matrix}'
    default:
      return undefined
  }
}

export function markdownMath(node: Element, tex: string | undefined): string | undefined {
  if (tex && portableSource(tex)) {
    return tex
  }

  // Separate nested groups so Markdown component parsers do not read them as interpolation.
  return (
    presentation(node)
      ?.replace(/\{(?=\{)/g, '{ ')
      .trim() || undefined
  )
}
