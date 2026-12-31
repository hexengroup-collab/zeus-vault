const ESCAPES = { '<': '\\u003C', '>': '\\u003E', '/': '\\u002F', '\u2028': '\\u2028', '\u2029': '\\u2029' }

/** A JavaScript string literal for `value` that is safe to place inside generated code. */
export const jsString = (value) => JSON.stringify(String(value)).replace(/[<>/\u2028\u2029]/g, (c) => ESCAPES[c])
