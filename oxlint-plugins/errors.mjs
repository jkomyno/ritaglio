const BARE_ERRORS = new Set([
  'Error',
  'RangeError',
  'TypeError',
  'SyntaxError',
  'EvalError',
  'URIError',
  'ReferenceError',
])

/** @type {Parameters<import('oxlint/plugins-dev').RuleTester['run']>[1]} */
const noBareError = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Extraction failures carry a typed error code.',
    },
    schema: [],
    messages: {
      bare: 'Use a typed extraction error for this {{name}}.',
    },
  },
  create(context) {
    return {
      ThrowStatement(node) {
        const argument = node.argument

        // `throw Error('x')` and `throw new Error('x')` are the same throw; both
        // are the bare platform error this rule refuses.
        if (argument?.type !== 'NewExpression' && argument?.type !== 'CallExpression') {
          return
        }

        const name = argument.callee?.type === 'Identifier' ? argument.callee.name : undefined

        if (name !== undefined && BARE_ERRORS.has(name)) {
          context.report({ node, messageId: 'bare', data: { name } })
        }
      },
    }
  },
}

export default { meta: { name: 'ritaglio' }, rules: { 'no-bare-error': noBareError } }
