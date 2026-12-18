// Expression language for calculated fields.
//
// User text never reaches SQL directly: it is tokenized and parsed into an AST, column
// references are resolved against the dataset, functions are looked up in a whitelist,
// and SQL is emitted from the AST with every identifier quoted and every literal escaped.
// Anything outside the grammar (semicolons, comments, subqueries, unknown functions) is
// rejected with a message that points at the offending character.

export const MAX_EXPRESSION_LENGTH = 4000
export const MAX_NAME_LENGTH = 64
const MAX_TOKENS = 1000
const MAX_DEPTH = 40
const MAX_SQL_LENGTH = 50_000

export class CalcError extends Error {
  /** 0-based character offset in the expression, when the error has a location. */
  readonly at?: number
  constructor(message: string, at?: number) {
    super(message)
    this.at = at
  }
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

type TokenType = 'num' | 'str' | 'ident' | 'name' | 'op' | 'eof'

interface Token {
  type: TokenType
  /** Source text for numbers/operators; the unescaped value for strings and names. */
  value: string
  at: number
  /** Opening quote of a quoted field name. */
  quote?: string
}

const OPERATORS = ['<=', '>=', '<>', '!=', '==', '||', '+', '-', '*', '/', '%', '(', ')', ',', '=', '<', '>']
const NUMBER = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/
const WORD = /^[\p{L}_][\p{L}\p{N}_]*/u

function tokenize(src: string): Token[] {
  const out: Token[] = []
  let i = 0
  const push = (type: TokenType, value: string, at: number, quote?: string): void => {
    out.push({ type, value, at, quote })
    if (out.length > MAX_TOKENS) throw new CalcError(`The expression is too long (more than ${MAX_TOKENS} parts)`, at)
  }
  while (i < src.length) {
    const ch = src[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    const rest = src.slice(i, i + 64)
    if (rest.startsWith('--') || rest.startsWith('/*') || ch === '#') throw new CalcError('Comments are not allowed in a calculated field', i)
    if (ch === ';') throw new CalcError('Semicolons are not allowed: a calculated field is a single expression', i)
    const n = NUMBER.exec(rest)
    if (n) {
      if (WORD.test(src.slice(i + n[0].length, i + n[0].length + 1))) throw new CalcError(`Unexpected "${src.slice(i, i + n[0].length + 1)}": put a space between a number and a name`, i)
      push('num', n[0], i)
      i += n[0].length
      continue
    }
    if (ch === "'") {
      const [value, end] = quoted(src, i, "'", 'text value')
      push('str', value, i)
      i = end
      continue
    }
    if (ch === '"' || ch === '[') {
      const [value, end] = quoted(src, i, ch === '[' ? ']' : '"', 'field name')
      if (value.trim() === '') throw new CalcError('Empty field name', i)
      push('name', value, i, ch)
      i = end
      continue
    }
    const w = WORD.exec(src.slice(i))
    if (w) {
      push('ident', w[0], i)
      i += w[0].length
      continue
    }
    const op = OPERATORS.find((o) => src.startsWith(o, i))
    if (op) {
      push('op', op, i)
      i += op.length
      continue
    }
    if (ch === '`') throw new CalcError('Use [square brackets] around field names that contain spaces', i)
    if (ch === '&') throw new CalcError('Use AND to combine conditions', i)
    if (ch === '|') throw new CalcError('Use OR to combine conditions, or || to join text', i)
    if (ch === ':') throw new CalcError('":" is not supported; use NUMBER(), TEXT() or DATE() to convert values', i)
    throw new CalcError(`Unexpected character "${ch}"`, i)
  }
  push('eof', '', src.length)
  return out
}

/** Reads a quoted run starting at `start`; a doubled closing quote stands for itself. Returns [value, index after it]. */
function quoted(src: string, start: number, close: string, what: string): [string, number] {
  let value = ''
  let i = start + 1
  while (i < src.length) {
    if (src[i] === close) {
      if (src[i + 1] === close) {
        value += close
        i += 2
        continue
      }
      return [value, i + 1]
    }
    value += src[i]
    i++
  }
  throw new CalcError(`Unterminated ${what}: missing closing ${close}`, start)
}

// ---------------------------------------------------------------------------
// AST and parser
// ---------------------------------------------------------------------------

export type Node =
  | { t: 'num'; v: string }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'null' }
  | { t: 'col'; name: string }
  | { t: 'neg'; e: Node }
  | { t: 'not'; e: Node }
  | { t: 'bin'; op: string; l: Node; r: Node }
  | { t: 'isnull'; e: Node; not: boolean }
  | { t: 'in'; e: Node; list: Node[]; not: boolean }
  | { t: 'call'; fn: string; args: Node[]; at: number }
  | { t: 'case'; subject?: Node; whens: [Node, Node][]; otherwise?: Node }

const KEYWORDS = new Set(['AND', 'OR', 'NOT', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'IS', 'NULL', 'TRUE', 'FALSE', 'IN'])
// SQL words that signal an attempt at a statement or subquery rather than an expression.
const SQL_WORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'DROP', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'ALTER', 'UNION', 'JOIN', 'ATTACH',
  'DETACH', 'COPY', 'PRAGMA', 'INTO', 'WITH', 'TABLE', 'CALL', 'INSTALL', 'LOAD', 'SET', 'EXPORT', 'IMPORT',
  'EXECUTE', 'PREPARE', 'GRANT', 'TRUNCATE', 'VACUUM', 'CHECKPOINT', 'DESCRIBE', 'SHOW', 'SUMMARIZE', 'EXISTS'
])
const COMPARE: Record<string, string> = { '=': '=', '==': '=', '!=': '<>', '<>': '<>', '<': '<', '<=': '<=', '>': '>', '>=': '>=' }

class Parser {
  private pos = 0
  private depth = 0
  readonly refs = new Set<string>()
  private readonly tokens: Token[]
  private readonly columns: readonly string[]

  constructor(tokens: Token[], columns: readonly string[]) {
    this.tokens = tokens
    this.columns = columns
  }

  parse(): Node {
    if (this.peek().type === 'eof') throw new CalcError('Enter an expression, for example [profit] / [sales]', 0)
    const node = this.expr()
    const t = this.peek()
    if (t.type === 'op' && t.value === ')') throw new CalcError('Unexpected ")": there is no matching "("', t.at)
    if (t.type !== 'eof') throw new CalcError(`Unexpected ${describe(t)}`, t.at)
    return node
  }

  private peek(): Token {
    return this.tokens[this.pos]
  }

  private next(): Token {
    return this.tokens[this.pos++]
  }

  private isOp(value: string): boolean {
    const t = this.peek()
    return t.type === 'op' && t.value === value
  }

  private isKw(word: string): boolean {
    const t = this.peek()
    return t.type === 'ident' && t.value.toUpperCase() === word
  }

  private expectOp(value: string): void {
    const t = this.peek()
    if (t.type !== 'op' || t.value !== value) throw new CalcError(`Expected "${value}" but found ${describe(t)}`, t.at)
    this.pos++
  }

  private expectKw(word: string): void {
    if (!this.isKw(word)) throw new CalcError(`Expected ${word} but found ${describe(this.peek())}`, this.peek().at)
    this.pos++
  }

  /** Guards every recursive step so deeply nested input fails cleanly instead of overflowing the stack. */
  private enter<T>(fn: () => T): T {
    if (++this.depth > MAX_DEPTH) throw new CalcError(`The expression is nested too deeply (more than ${MAX_DEPTH} levels)`, this.peek().at)
    try {
      return fn()
    } finally {
      this.depth--
    }
  }

  private expr(): Node {
    return this.enter(() => this.or())
  }

  private or(): Node {
    let l = this.and()
    while (this.isKw('OR')) {
      this.pos++
      l = { t: 'bin', op: 'OR', l, r: this.and() }
    }
    return l
  }

  private and(): Node {
    let l = this.not()
    while (this.isKw('AND')) {
      this.pos++
      l = { t: 'bin', op: 'AND', l, r: this.not() }
    }
    return l
  }

  private not(): Node {
    if (this.isKw('NOT')) {
      this.pos++
      return this.enter(() => ({ t: 'not', e: this.not() }))
    }
    return this.comparison()
  }

  private comparison(): Node {
    const l = this.additive()
    const t = this.peek()
    if (t.type === 'op' && COMPARE[t.value]) {
      this.pos++
      const node: Node = { t: 'bin', op: COMPARE[t.value], l, r: this.additive() }
      const u = this.peek()
      if (u.type === 'op' && COMPARE[u.value]) throw new CalcError('Comparisons cannot be chained; combine them with AND', u.at)
      return node
    }
    if (this.isKw('IS')) {
      this.pos++
      const not = this.isKw('NOT')
      if (not) this.pos++
      this.expectKw('NULL')
      return { t: 'isnull', e: l, not }
    }
    const notIn = this.isKw('NOT') && this.tokens[this.pos + 1]?.type === 'ident' && this.tokens[this.pos + 1].value.toUpperCase() === 'IN'
    if (notIn || this.isKw('IN')) {
      this.pos += notIn ? 2 : 1
      this.expectOp('(')
      if (this.isKw('SELECT')) throw new CalcError('Subqueries are not supported', this.peek().at)
      const list = this.list()
      return { t: 'in', e: l, list, not: notIn }
    }
    return l
  }

  private additive(): Node {
    let l = this.multiplicative()
    for (;;) {
      const t = this.peek()
      if (t.type !== 'op' || !['+', '-', '||'].includes(t.value)) return l
      this.pos++
      l = { t: 'bin', op: t.value, l, r: this.multiplicative() }
    }
  }

  private multiplicative(): Node {
    let l = this.unary()
    for (;;) {
      const t = this.peek()
      if (t.type !== 'op' || !['*', '/', '%'].includes(t.value)) return l
      this.pos++
      l = { t: 'bin', op: t.value, l, r: this.unary() }
    }
  }

  private unary(): Node {
    if (this.isOp('-') || this.isOp('+')) {
      const neg = this.next().value === '-'
      return this.enter(() => {
        const e = this.unary()
        return neg ? { t: 'neg', e } : e
      })
    }
    return this.primary()
  }

  /** Comma-separated expressions up to and including the closing parenthesis. */
  private list(): Node[] {
    const items: Node[] = []
    if (this.isOp(')')) {
      this.pos++
      return items
    }
    for (;;) {
      items.push(this.expr())
      if (this.isOp(',')) {
        this.pos++
        continue
      }
      this.expectOp(')')
      return items
    }
  }

  private primary(): Node {
    const t = this.next()
    switch (t.type) {
      case 'num':
        if (!Number.isFinite(Number(t.value))) throw new CalcError(`The number ${t.value.slice(0, 20)} is too large`, t.at)
        return { t: 'num', v: t.value }
      case 'str':
        return { t: 'str', v: t.value }
      case 'name':
        return this.column(t.value, t.at, t.quote === '"')
      case 'op':
        if (t.value === '(') {
          if (this.isKw('SELECT') || this.isKw('WITH')) throw new CalcError('Subqueries are not supported', this.peek().at)
          const e = this.expr()
          this.expectOp(')')
          return e
        }
        throw new CalcError(t.value === ')' ? 'Unexpected ")": there is no matching "("' : `Unexpected "${t.value}"`, t.at)
      case 'eof':
        throw new CalcError('The expression ends too early', t.at)
      case 'ident': {
        const upper = t.value.toUpperCase()
        if (this.isOp('(')) {
          this.pos++
          if (!Object.hasOwn(FUNCTIONS, upper)) throw new CalcError(`Unknown function ${t.value}()${suggest(upper, Object.keys(FUNCTIONS), (s) => ` (did you mean ${s}()?)`)}`, t.at)
          return { t: 'call', fn: upper, args: this.list(), at: t.at }
        }
        if (upper === 'TRUE' || upper === 'FALSE') return { t: 'bool', v: upper === 'TRUE' }
        if (upper === 'NULL') return { t: 'null' }
        if (upper === 'CASE') return this.caseExpr()
        if (KEYWORDS.has(upper)) throw new CalcError(`Unexpected ${upper}`, t.at)
        if (SQL_WORDS.has(upper) && !this.columns.some((c) => c.toLowerCase() === t.value.toLowerCase())) {
          throw new CalcError(`SQL statements and subqueries are not supported ("${t.value}"). To use a field with this name, write [${t.value}]`, t.at)
        }
        return this.column(t.value, t.at)
      }
    }
  }

  private caseExpr(): Node {
    return this.enter(() => {
      const subject = this.isKw('WHEN') ? undefined : this.expr()
      const whens: [Node, Node][] = []
      while (this.isKw('WHEN')) {
        this.pos++
        const cond = this.expr()
        this.expectKw('THEN')
        whens.push([cond, this.expr()])
      }
      if (whens.length === 0) throw new CalcError(`CASE needs at least one WHEN … THEN …, found ${describe(this.peek())}`, this.peek().at)
      let otherwise: Node | undefined
      if (this.isKw('ELSE')) {
        this.pos++
        otherwise = this.expr()
      }
      this.expectKw('END')
      return { t: 'case', subject, whens, otherwise }
    })
  }

  private column(raw: string, at: number, doubleQuoted = false): Node {
    const exact = this.columns.find((c) => c === raw)
    const loose = this.columns.filter((c) => c.toLowerCase() === raw.toLowerCase())
    const name = exact ?? (loose.length === 1 ? loose[0] : undefined)
    if (!name) {
      const hint = suggest(raw, this.columns, (s) => ` (did you mean [${s}]?)`)
      throw new CalcError(`Unknown field "${raw}"${hint || (doubleQuoted ? ". Text values go in single quotes, like 'West'" : '')}`, at)
    }
    this.refs.add(name)
    return { t: 'col', name }
  }
}

function describe(t: Token): string {
  switch (t.type) {
    case 'eof':
      return 'the end of the expression'
    case 'str':
      return 'a text value'
    case 'num':
      return `the number ${t.value}`
    default:
      return `"${t.value}"`
  }
}

function distance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]
    d[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j]
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = tmp
    }
  }
  return d[b.length]
}

function suggest(raw: string, options: readonly string[], fmt: (s: string) => string): string {
  if (raw.length > 64) return ''
  const lower = raw.toLowerCase()
  let best: string | undefined
  let bestD = Math.min(3, Math.max(1, Math.floor(raw.length / 2))) + 1
  for (const o of options) {
    const d = distance(lower, o.toLowerCase())
    if (d < bestD) {
      bestD = d
      best = o
    }
  }
  return best ? fmt(best) : ''
}

// ---------------------------------------------------------------------------
// Functions
// ---------------------------------------------------------------------------

const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`
const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`
const text = (sql: string): string => `CAST(${sql} AS VARCHAR)`
/** NaN and ±Infinity become NULL so aggregates, profiles and charts stay meaningful. */
const finite = (sql: string): string => `nullif(nullif(nullif(${sql}, 'NaN'::DOUBLE), 'Infinity'::DOUBLE), '-Infinity'::DOUBLE)`

const DATE_UNITS = ['year', 'quarter', 'month', 'week', 'day', 'hour', 'minute', 'second']

/** Longest regular expression or other literal-only text argument. */
const MAX_LITERAL = 300
/** Largest whole number a literal-only number argument (a pad width, a regex group) may be. */
const MAX_LITERAL_NUMBER = 1000

/** How far DATEADD may move a date, per unit: far enough for any real date, small enough that the date never overflows. */
const DATEADD_UNITS: Record<string, { add: string; per: number; limit: number }> = {
  year: { add: 'to_years', per: 1, limit: 10_000 },
  quarter: { add: 'to_months', per: 3, limit: 40_000 },
  month: { add: 'to_months', per: 1, limit: 120_000 },
  week: { add: 'to_days', per: 7, limit: 520_000 },
  day: { add: 'to_days', per: 1, limit: 3_650_000 },
  hour: { add: 'to_hours', per: 1, limit: 100_000_000 },
  minute: { add: 'to_minutes', per: 1, limit: 1_000_000_000 },
  second: { add: 'to_seconds', per: 1, limit: 2_000_000_000 }
}

interface Fn {
  min: number
  max: number
  /**
   * Per-argument handling; the last letter repeats. t = cast to text, u = date unit literal, x = as is,
   * l = text literal (a pattern; never computed from a field), n = whole-number literal.
   */
  args?: string
  sql: (a: string[]) => string
  help: string
}

const call = (name: string) => (a: string[]) => `${name}(${a.join(', ')})`
const fn = (min: number, max: number, sql: (a: string[]) => string, help: string, args?: string): Fn => ({ min, max, sql, help, args })

const FUNCTIONS: Record<string, Fn> = {
  // Numbers
  ABS: fn(1, 1, call('abs'), 'ABS(x)'),
  ROUND: fn(1, 2, (a) => (a.length === 1 ? `round(${a[0]})` : `round(${a[0]}, CAST(${a[1]} AS INTEGER))`), 'ROUND(x, digits)'),
  CEIL: fn(1, 1, call('ceil'), 'CEIL(x)'),
  CEILING: fn(1, 1, call('ceil'), 'CEILING(x)'),
  FLOOR: fn(1, 1, call('floor'), 'FLOOR(x)'),
  SIGN: fn(1, 1, call('sign'), 'SIGN(x)'),
  SQRT: fn(1, 1, (a) => finite(`sqrt(${a[0]})`), 'SQRT(x)'),
  LN: fn(1, 1, (a) => finite(`ln(${a[0]})`), 'LN(x)'),
  LOG: fn(1, 1, (a) => finite(`log10(${a[0]})`), 'LOG(x), base 10'),
  EXP: fn(1, 1, (a) => finite(`exp(${a[0]})`), 'EXP(x)'),
  POWER: fn(2, 2, (a) => finite(`pow(${a[0]}, ${a[1]})`), 'POWER(x, y)'),
  GREATEST: fn(1, 50, call('greatest'), 'GREATEST(a, b, …)'),
  LEAST: fn(1, 50, call('least'), 'LEAST(a, b, …)'),
  MOD: fn(2, 2, (a) => `((${a[0]}) % NULLIF(${a[1]}, 0))`, 'MOD(x, y), remainder'),
  TRUNC: fn(
    1,
    2,
    (a) => (a.length === 1 ? `trunc(${a[0]})` : finite(`trunc((${a[0]}) * pow(10, CAST(${a[1]} AS INTEGER))) / pow(10, CAST(${a[1]} AS INTEGER))`)),
    'TRUNC(x, digits), cut off without rounding'
  ),
  PI: fn(0, 0, () => 'pi()', 'PI()'),
  SIN: fn(1, 1, (a) => finite(`sin(${a[0]})`), 'SIN(radians)'),
  COS: fn(1, 1, (a) => finite(`cos(${a[0]})`), 'COS(radians)'),
  TAN: fn(1, 1, (a) => finite(`tan(${a[0]})`), 'TAN(radians)'),
  ASIN: fn(1, 1, (a) => finite(`asin(${a[0]})`), 'ASIN(x), x from -1 to 1'),
  ACOS: fn(1, 1, (a) => finite(`acos(${a[0]})`), 'ACOS(x), x from -1 to 1'),
  ATAN: fn(1, 1, (a) => finite(`atan(${a[0]})`), 'ATAN(x)'),
  ATAN2: fn(2, 2, (a) => finite(`atan2(${a[0]}, ${a[1]})`), 'ATAN2(y, x)'),
  DEGREES: fn(1, 1, (a) => finite(`degrees(${a[0]})`), 'DEGREES(radians)'),
  RADIANS: fn(1, 1, (a) => finite(`radians(${a[0]})`), 'RADIANS(degrees)'),
  BIN: fn(2, 2, (a) => finite(`floor((${a[0]}) / NULLIF(${a[1]}, 0)) * (${a[1]})`), 'BIN(x, size), start of the bucket x falls in'),
  CLAMP: fn(3, 3, (a) => `(CASE WHEN (${a[0]}) IS NULL THEN NULL ELSE greatest(${a[1]}, least(${a[0]}, ${a[2]})) END)`, 'CLAMP(x, low, high)'),
  // Nulls and logic
  COALESCE: fn(1, 50, call('coalesce'), 'COALESCE(a, b, …)'),
  IFNULL: fn(2, 2, call('coalesce'), 'IFNULL(x, fallback)'),
  ZN: fn(1, 1, (a) => `coalesce(${a[0]}, 0)`, 'ZN(x), null as 0'),
  NULLIF: fn(2, 2, call('nullif'), 'NULLIF(x, y)'),
  ISNULL: fn(1, 1, (a) => `(${a[0]} IS NULL)`, 'ISNULL(x)'),
  IF: fn(2, 3, (a) => `(CASE WHEN ${a[0]} THEN ${a[1]}${a[2] ? ` ELSE ${a[2]}` : ''} END)`, 'IF(test, then, else)'),
  IIF: fn(2, 3, (a) => `(CASE WHEN ${a[0]} THEN ${a[1]}${a[2] ? ` ELSE ${a[2]}` : ''} END)`, 'IIF(test, then, else)'),
  // Text
  UPPER: fn(1, 1, call('upper'), 'UPPER(s)', 't'),
  LOWER: fn(1, 1, call('lower'), 'LOWER(s)', 't'),
  TRIM: fn(1, 1, call('trim'), 'TRIM(s)', 't'),
  LTRIM: fn(1, 1, call('ltrim'), 'LTRIM(s)', 't'),
  RTRIM: fn(1, 1, call('rtrim'), 'RTRIM(s)', 't'),
  LENGTH: fn(1, 1, call('length'), 'LENGTH(s)', 't'),
  LEN: fn(1, 1, call('length'), 'LEN(s)', 't'),
  SUBSTR: fn(2, 3, call('substr'), 'SUBSTR(s, start, length)', 'tx'),
  SUBSTRING: fn(2, 3, call('substr'), 'SUBSTRING(s, start, length)', 'tx'),
  MID: fn(2, 3, call('substr'), 'MID(s, start, length)', 'tx'),
  LEFT: fn(2, 2, call('"left"'), 'LEFT(s, n)', 'tx'),
  RIGHT: fn(2, 2, call('"right"'), 'RIGHT(s, n)', 'tx'),
  REPLACE: fn(3, 3, call('replace'), 'REPLACE(s, find, with)', 't'),
  CONTAINS: fn(2, 2, call('contains'), 'CONTAINS(s, part)', 't'),
  STARTSWITH: fn(2, 2, call('starts_with'), 'STARTSWITH(s, part)', 't'),
  ENDSWITH: fn(2, 2, call('ends_with'), 'ENDSWITH(s, part)', 't'),
  FIND: fn(2, 2, call('strpos'), 'FIND(s, part), 0 if absent', 't'),
  SPLIT: fn(3, 3, call('split_part'), 'SPLIT(s, delimiter, n)', 'ttx'),
  CONCAT: fn(1, 50, call('concat'), 'CONCAT(a, b, …)', 't'),
  LPAD: fn(2, 3, (a) => `lpad(${a[0]}, ${a[1]}, ${a[2] ?? "' '"})`, "LPAD(s, width, fill), e.g. LPAD(code, 5, '0')", 'tnt'),
  RPAD: fn(2, 3, (a) => `rpad(${a[0]}, ${a[1]}, ${a[2] ?? "' '"})`, 'RPAD(s, width, fill)', 'tnt'),
  REVERSE: fn(1, 1, call('reverse'), 'REVERSE(s)', 't'),
  // Regular expressions (RE2: no backtracking, so a pattern cannot hang the app); patterns are quoted text, not fields.
  // Add (?i) at the start of a pattern to ignore case.
  REGEXP_MATCH: fn(2, 2, call('regexp_matches'), "REGEXP_MATCH(s, 'pattern'), true if s contains a match", 'tl'),
  REGEXP_EXTRACT: fn(
    2,
    3,
    (a) => `nullif(regexp_extract(${a[0]}, ${a[1]}, ${a[2] ?? '0'}), '')`,
    "REGEXP_EXTRACT(s, 'pattern', group), the first match, or its (group); empty if none",
    'tln'
  ),
  REGEXP_REPLACE: fn(3, 3, (a) => `regexp_replace(${a[0]}, ${a[1]}, ${a[2]}, 'g')`, "REGEXP_REPLACE(s, 'pattern', with), every match; \\1 is a group", 'tlt'),
  // Dates
  YEAR: fn(1, 1, call('year'), 'YEAR(d)'),
  QUARTER: fn(1, 1, call('quarter'), 'QUARTER(d)'),
  MONTH: fn(1, 1, call('month'), 'MONTH(d)'),
  WEEK: fn(1, 1, call('week'), 'WEEK(d)'),
  DAY: fn(1, 1, call('day'), 'DAY(d)'),
  WEEKDAY: fn(1, 1, call('dayofweek'), 'WEEKDAY(d), 0 = Sunday'),
  HOUR: fn(1, 1, call('hour'), 'HOUR(d)'),
  MONTHNAME: fn(1, 1, call('monthname'), 'MONTHNAME(d)'),
  DAYNAME: fn(1, 1, call('dayname'), 'DAYNAME(d)'),
  DATETRUNC: fn(2, 2, call('date_trunc'), "DATETRUNC('month', d)", 'ux'),
  DATEPART: fn(2, 2, call('date_part'), "DATEPART('year', d)", 'ux'),
  DATEDIFF: fn(3, 3, call('date_diff'), "DATEDIFF('day', start, end)", 'uxx'),
  TODAY: fn(0, 0, () => 'current_date', 'TODAY()'),
  NOW: fn(0, 0, () => 'current_localtimestamp()', 'NOW(), date and time'),
  DATEADD: fn(
    3,
    3,
    (a) => {
      const unit = DATEADD_UNITS[a[0].slice(1, -1)]
      const n = `TRY_CAST(${a[1]} AS INTEGER)`
      const moved = `CAST(${a[2]} AS TIMESTAMP) + ${unit.add}(${n}${unit.per === 1 ? '' : ` * ${unit.per}`})`
      // Year to day units give a date; hour, minute and second keep the time of day.
      const result = ['hour', 'minute', 'second'].includes(a[0].slice(1, -1)) ? `(${moved})` : `CAST(${moved} AS DATE)`
      return `(CASE WHEN abs(${n}) <= ${unit.limit} THEN ${result} END)`
    },
    "DATEADD('month', 3, d), a later date (negative for earlier)",
    'uxx'
  ),
  MAKEDATE: fn(
    3,
    3,
    (a) => `TRY_CAST(printf('%04d-%02d-%02d', ${a.map((x) => `TRY_CAST(${x} AS BIGINT)`).join(', ')}) AS DATE)`,
    'MAKEDATE(year, month, day), empty if there is no such day',
    'x'
  ),
  ENDOFMONTH: fn(1, 1, (a) => `last_day(${a[0]})`, 'ENDOFMONTH(d), last day of its month'),
  ISDATE: fn(1, 1, (a) => `(TRY_CAST(${a[0]} AS DATE) IS NOT NULL)`, 'ISDATE(x), true if x reads as a date'),
  ISNUMBER: fn(1, 1, (a) => `(${finite(`TRY_CAST(${a[0]} AS DOUBLE)`)} IS NOT NULL)`, 'ISNUMBER(x), true if x reads as a number'),
  // Conversion: failed conversions become NULL rather than errors
  NUMBER: fn(1, 1, (a) => finite(`TRY_CAST(${a[0]} AS DOUBLE)`), 'NUMBER(x)'),
  TEXT: fn(1, 1, (a) => text(a[0]), 'TEXT(x)'),
  DATE: fn(1, 1, (a) => `TRY_CAST(${a[0]} AS DATE)`, 'DATE(x)')
}

// ---------------------------------------------------------------------------
// SQL emission
// ---------------------------------------------------------------------------

function emit(node: Node): string {
  const sql = emitNode(node)
  if (sql.length > MAX_SQL_LENGTH) throw new CalcError('The expression is too complex')
  return sql
}

function emitNode(node: Node): string {
  switch (node.t) {
    case 'num':
      return node.v
    case 'str':
      return lit(node.v)
    case 'bool':
      return node.v ? 'TRUE' : 'FALSE'
    case 'null':
      return 'NULL'
    case 'col':
      return ident(node.name)
    case 'neg':
      return `(-(${emit(node.e)}))`
    case 'not':
      return `(NOT (${emit(node.e)}))`
    case 'isnull':
      return `((${emit(node.e)}) IS ${node.not ? 'NOT ' : ''}NULL)`
    case 'in':
      return `((${emit(node.e)}) ${node.not ? 'NOT ' : ''}IN (${node.list.map(emit).join(', ')}))`
    case 'bin': {
      const l = emit(node.l)
      const r = emit(node.r)
      // Division and remainder by zero give NULL instead of an error or Infinity.
      if (node.op === '/') return finite(`(${l}) / NULLIF(${r}, 0)`)
      if (node.op === '%') return `((${l}) % NULLIF(${r}, 0))`
      if (node.op === '||') return `(${text(l)} || ${text(r)})`
      return `((${l}) ${node.op} (${r}))`
    }
    case 'case': {
      const parts = ['(CASE']
      if (node.subject) parts.push(emit(node.subject))
      for (const [w, t] of node.whens) parts.push(`WHEN ${emit(w)} THEN ${emit(t)}`)
      if (node.otherwise) parts.push(`ELSE ${emit(node.otherwise)}`)
      parts.push('END)')
      return parts.join(' ')
    }
    case 'call': {
      const f = FUNCTIONS[node.fn]
      if (node.args.length < f.min || node.args.length > f.max) {
        const n = f.min === f.max ? `${f.min}` : f.max >= 50 ? `at least ${f.min}` : `${f.min} or ${f.max}`
        throw new CalcError(`${node.fn}() takes ${n} argument${n === '1' ? '' : 's'}: ${f.help}`, node.at)
      }
      const kinds = f.args ?? 'x'
      const args = node.args.map((a, i) => {
        const k = kinds[Math.min(i, kinds.length - 1)]
        if (k === 'u') {
          const unit = a.t === 'str' ? a.v.toLowerCase() : ''
          if (!DATE_UNITS.includes(unit)) throw new CalcError(`${node.fn}() needs a unit in quotes as its first argument: ${DATE_UNITS.map((u) => `'${u}'`).join(', ')}`, node.at)
          return lit(unit)
        }
        if (k === 'l') {
          if (a.t !== 'str') throw new CalcError(`${node.fn}() needs its pattern as text in quotes, like 'abc'; it cannot be a field`, node.at)
          if (a.v.length > MAX_LITERAL) throw new CalcError(`${node.fn}() pattern is too long (over ${MAX_LITERAL} characters)`, node.at)
          return lit(a.v)
        }
        if (k === 'n') {
          const n = a.t === 'num' ? Number(a.v) : NaN
          if (!Number.isInteger(n) || n < 0 || n > MAX_LITERAL_NUMBER) throw new CalcError(`${node.fn}() needs a whole number from 0 to ${MAX_LITERAL_NUMBER} here, written out, like 3`, node.at)
          return String(n)
        }
        const sql = emit(a)
        return k === 't' ? text(sql) : sql
      })
      return f.sql(args)
    }
  }
}

export interface Compiled {
  sql: string
  /** Fields the expression reads, in the dataset's spelling. */
  refs: string[]
}

/** Parses an expression against the given field names and returns the SQL for it. Throws CalcError. */
export function compile(expression: string, columns: readonly string[]): Compiled {
  if (typeof expression !== 'string') throw new CalcError('The expression must be text')
  if (expression.length > MAX_EXPRESSION_LENGTH) throw new CalcError(`The expression is too long (over ${MAX_EXPRESSION_LENGTH} characters)`)
  const parser = new Parser(tokenize(expression), columns)
  const ast = parser.parse()
  return { sql: emit(ast), refs: [...parser.refs] }
}

/** Checks a calculated field name; returns the cleaned name. Throws CalcError. */
export function checkName(name: unknown, taken: readonly string[]): string {
  if (typeof name !== 'string' || name.trim() === '') throw new CalcError('Give the field a name')
  const clean = name.trim()
  if (clean.length > MAX_NAME_LENGTH) throw new CalcError(`The name is too long (over ${MAX_NAME_LENGTH} characters)`)
  if (/[\u0000-\u001f\u007f]/.test(clean)) throw new CalcError('The name contains control characters')
  const clash = taken.find((t) => t.toLowerCase() === clean.toLowerCase())
  if (clash) throw new CalcError(`A field named "${clash}" already exists`)
  return clean
}
