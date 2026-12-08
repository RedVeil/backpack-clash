import { ConfigValidationError, type ConfigIssueCode } from './errors'

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9]{0,63}$/
const MAX_DEPTH = 40

/**
 * Parse JSON, rejecting duplicate keys and identifier-illegal object keys.
 * The returned value is `JSON.parse` of the same text, so numbers match
 * ordinary JSON. Semantic config checks live in `validateConfig`.
 */
export function parseStrictJson(text: string): unknown {
  const scanner = new Scanner(text)
  scanner.scan()
  try {
    return JSON.parse(text) as unknown
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Configuration JSON could not be parsed.'
    throw issue('syntax', '$', message)
  }
}

class Scanner {
  private index = 0
  private path = '$'
  private depth = 0

  constructor(private readonly text: string) {}

  scan(): void {
    this.parseValue()
    this.skipWs()
    if (!this.eof()) this.fail('syntax', 'Unexpected trailing data.')
  }

  private parseValue(): void {
    this.skipWs()
    if (this.eof()) this.fail('syntax', 'Unexpected end of JSON.')
    if (this.depth > MAX_DEPTH) this.fail('syntax', 'Configuration JSON is nested too deeply.')
    const char = this.peek()
    if (char === '{') {
      this.parseObject()
      return
    }
    if (char === '[') {
      this.parseArray()
      return
    }
    if (char === '"') {
      this.parseString()
      return
    }
    if (char === 't') {
      this.consumeLiteral('true')
      return
    }
    if (char === 'f') {
      this.consumeLiteral('false')
      return
    }
    if (char === 'n') {
      this.consumeLiteral('null')
      return
    }
    if (char === '-' || this.isDigit(char)) {
      this.skipNumber()
      return
    }
    this.fail('syntax', 'Unexpected token.')
  }

  private parseObject(): void {
    this.consume('{')
    this.depth += 1
    this.skipWs()
    const seen = new Set<string>()
    if (this.peek() === '}') {
      this.consume('}')
      this.depth -= 1
      return
    }
    const parent = this.path
    for (;;) {
      this.skipWs()
      if (this.peek() !== '"') this.fail('syntax', 'Expected an object key.')
      const key = this.parseString()
      this.path = parent === '$' ? key : `${parent}.${key}`
      if (!IDENTIFIER.test(key)) {
        this.fail('type', `Key ${JSON.stringify(key)} must be an identifier of letters and digits, starting with a letter.`)
      }
      if (seen.has(key)) this.fail('duplicate', `Duplicate key ${JSON.stringify(key)}.`)
      seen.add(key)
      this.skipWs()
      if (this.peek() !== ':') this.fail('syntax', 'Expected ":" after an object key.')
      this.consume(':')
      this.parseValue()
      this.path = parent
      this.skipWs()
      if (this.peek() === ',') {
        this.consume(',')
        continue
      }
      if (this.peek() === '}') {
        this.consume('}')
        this.depth -= 1
        return
      }
      this.fail('syntax', 'Expected "," or "}" in an object.')
    }
  }

  private parseArray(): void {
    this.consume('[')
    this.depth += 1
    this.skipWs()
    if (this.peek() === ']') {
      this.consume(']')
      this.depth -= 1
      return
    }
    const parent = this.path
    let index = 0
    for (;;) {
      this.path = `${parent}[${index}]`
      this.parseValue()
      this.path = parent
      index += 1
      this.skipWs()
      if (this.peek() === ',') {
        this.consume(',')
        continue
      }
      if (this.peek() === ']') {
        this.consume(']')
        this.depth -= 1
        return
      }
      this.fail('syntax', 'Expected "," or "]" in an array.')
    }
  }

  private parseString(): string {
    this.consume('"')
    let value = ''
    while (!this.eof()) {
      const char = this.peek()
      if (char === '"') {
        this.index += 1
        return value
      }
      if (char === '\\') {
        this.index += 1
        value += this.parseEscape()
        continue
      }
      if (char.charCodeAt(0) < 0x20) this.fail('syntax', 'Unescaped control character in a string.')
      value += char
      this.index += 1
    }
    this.fail('syntax', 'Unterminated string.')
  }

  private parseEscape(): string {
    if (this.eof()) this.fail('syntax', 'Unterminated string escape.')
    const char = this.peek()
    this.index += 1
    if (char === '"' || char === '\\' || char === '/') return char
    if (char === 'b') return '\b'
    if (char === 'f') return '\f'
    if (char === 'n') return '\n'
    if (char === 'r') return '\r'
    if (char === 't') return '\t'
    if (char === 'u') {
      const hex = this.text.slice(this.index, this.index + 4)
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail('syntax', 'Invalid Unicode escape.')
      this.index += 4
      return String.fromCharCode(Number.parseInt(hex, 16))
    }
    this.fail('syntax', 'Invalid string escape.')
  }

  private skipNumber(): void {
    if (this.peek() === '-') this.index += 1
    if (this.peek() === '0') {
      this.index += 1
    } else if (this.isDigit(this.peek())) {
      while (this.isDigit(this.peek())) this.index += 1
    } else {
      this.fail('syntax', 'Invalid number.')
    }
    if (this.peek() === '.') {
      this.index += 1
      if (!this.isDigit(this.peek())) this.fail('syntax', 'Invalid number.')
      while (this.isDigit(this.peek())) this.index += 1
    }
    if (this.peek() === 'e' || this.peek() === 'E') {
      this.index += 1
      if (this.peek() === '+' || this.peek() === '-') this.index += 1
      if (!this.isDigit(this.peek())) this.fail('syntax', 'Invalid number.')
      while (this.isDigit(this.peek())) this.index += 1
    }
  }

  private consumeLiteral(literal: string): void {
    if (!this.text.startsWith(literal, this.index)) this.fail('syntax', 'Unexpected token.')
    const next = this.text[this.index + literal.length]
    if (next !== undefined && /[A-Za-z0-9_]/.test(next)) this.fail('syntax', 'Unexpected token.')
    this.index += literal.length
  }

  private consume(char: string): void {
    if (this.peek() !== char) this.fail('syntax', `Expected ${JSON.stringify(char)}.`)
    this.index += 1
  }

  private skipWs(): void {
    while (!this.eof()) {
      const char = this.peek()
      if (char !== ' ' && char !== '\n' && char !== '\r' && char !== '\t') return
      this.index += 1
    }
  }

  private peek(): string {
    return this.text[this.index] ?? ''
  }

  private eof(): boolean {
    return this.index >= this.text.length
  }

  private isDigit(char: string): boolean {
    return char >= '0' && char <= '9'
  }

  private fail(code: ConfigIssueCode, message: string): never {
    throw issue(code, this.path || '$', message)
  }
}

function issue(code: ConfigIssueCode, path: string, message: string): ConfigValidationError {
  return new ConfigValidationError([{ code, path, message }])
}
