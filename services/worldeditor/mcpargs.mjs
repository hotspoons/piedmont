// What an agent handed a tool, checked against what the tool said it takes; and the question asked
// before anything is destroyed.
//
// WHY THE ARGUMENTS ARE CHECKED HERE. A tool's inputSchema is advice to the client, and not every
// client enforces it. An argument spelled wrong used to be dropped without a word, so
// `run_bake { slug, sharder: false }` baked sharded and nothing said why. The answer now names the
// argument, what was expected, and what the tool does take.
//
// WHY DELETING ASKS. An agent has no dialog to press Cancel in. A tool that destroys, publishes or
// overwrites answers a first call with what WOULD happen, and does it when called again with
// `confirm: true`. The first call changes nothing, so it is a dry run as well.

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v)

function fits(v, type) {
  const t = typeOf(v)
  return t === type || (type === 'number' && t === 'integer')
}

/** Every way `v` is not what `schema` asks for, each naming where. The parts of JSON Schema our tools use. */
export function problems(v, schema, at = '') {
  if (!schema || v === undefined) return []
  const here = at || 'the arguments'
  if (schema.anyOf) {
    const tries = schema.anyOf.map((s) => problems(v, s, at))
    return tries.some((t) => !t.length) ? [] : tries[0]
  }
  if (schema.type && !fits(v, schema.type)) return [`${here} should be ${/^[aeio]/.test(schema.type) ? 'an' : 'a'} ${schema.type}, not ${typeOf(v)}`]
  const out = []
  if (schema.enum && !schema.enum.includes(v)) out.push(`${here} should be one of ${schema.enum.join(', ')}, not ${JSON.stringify(v)}`)
  if (Array.isArray(v)) {
    if (schema.minItems !== undefined && v.length < schema.minItems) out.push(`${here} needs at least ${schema.minItems} item${schema.minItems === 1 ? '' : 's'}`)
    if (schema.maxItems !== undefined && v.length > schema.maxItems) out.push(`${here} takes at most ${schema.maxItems} item${schema.maxItems === 1 ? '' : 's'}`)
    if (schema.items) v.forEach((x, i) => out.push(...problems(x, schema.items, `${at || 'item'}[${i}]`)))
  } else if (v && typeof v === 'object') {
    const props = schema.properties ?? {}
    for (const k of schema.required ?? []) if (v[k] === undefined || v[k] === null || v[k] === '') out.push(`${at ? `${at}.` : ''}${k} is required${props[k]?.description ? ` (${props[k].description})` : ''}`)
    for (const [k, x] of Object.entries(v)) {
      if (props[k]) out.push(...problems(x, props[k], at ? `${at}.${k}` : k))
      else if (schema.additionalProperties === false) out.push(`there is no argument "${at ? `${at}.` : ''}${k}"`)
    }
  }
  return out.slice(0, 12)
}

/** The sentence an agent reads when it called a tool wrongly. Null when it did not. */
export function refusal(tool, args) {
  const bad = problems(args, tool.inputSchema)
  if (!bad.length) return null
  const takes = Object.keys(tool.inputSchema.properties ?? {})
  return `${tool.name} was not run:\n- ${bad.join('\n- ')}\n${takes.length ? `It takes: ${takes.join(', ')}.` : 'It takes no arguments.'}`
}

/**
 * Put the question in front of a tool.
 *
 * @param {object} tool
 * @param {(a: object) => string} would   what would happen, in one sentence
 * @param {{ look?: (a: object) => Promise<unknown>, when?: (a: object) => boolean }} [o]
 *   `look` fetches what is about to be lost, so the answer shows it; `when` is for a tool that only
 *   sometimes needs asking.
 */
export function asks(tool, would, { look, when } = {}) {
  return {
    ...tool,
    destructive: true,
    description: `${tool.description} Asks first: without confirm it changes nothing and says what it would do.`,
    inputSchema: { ...tool.inputSchema, properties: { ...tool.inputSchema.properties, confirm: { type: 'boolean', description: 'true to really do it' } } },
    run: async ({ confirm, ...a }) => {
      if (confirm === true || (when && !when(a))) return tool.run(a)
      // a look that fails is an answer too: nothing to delete is worth knowing before confirming
      const found = look ? await look(a).catch((e) => ({ error: String(e.message ?? e) })) : undefined
      return { done: false, would: would(a), ...(found === undefined ? {} : { now: found }), next: `call ${tool.name} again with the same arguments and confirm: true to do it` }
    },
  }
}
