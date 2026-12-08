/** A small DOM stand-in for explorer mount tests. It is not used by the game. */

const VOID_TAGS = new Set(['INPUT', 'BR', 'IMG', 'META', 'LINK'])

export class MiniEl {
  readonly tagName: string
  readonly attrs = new Map<string, string>()
  readonly children: MiniEl[] = []
  parent: MiniEl | null = null
  textContent = ''
  files: FileList | null = null
  private html = ''
  private readonly listeners = new Map<string, Set<(event: Event) => void>>()
  readonly dataset: { [key: string]: string | undefined }

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase()
    const attrs = this.attrs
    this.dataset = new Proxy({} as { [key: string]: string | undefined }, {
      get(_target, prop) {
        if (typeof prop !== 'string') return undefined
        return attrs.get(dataAttr(prop))
      },
      set(_target, prop, value) {
        if (typeof prop !== 'string') return false
        attrs.set(dataAttr(prop), String(value))
        return true
      },
    })
  }

  get id(): string {
    return this.attrs.get('id') ?? ''
  }

  get hidden(): boolean {
    return this.attrs.has('hidden')
  }

  set hidden(value: boolean) {
    if (value) this.attrs.set('hidden', '')
    else this.attrs.delete('hidden')
  }

  get value(): string {
    if (this.tagName === 'SELECT') {
      const options = this.querySelectorAll('option')
      const selected = options.find((option) => option.attrs.has('selected')) ?? options[0]
      return selected?.attrs.get('value') ?? ''
    }
    return this.attrs.get('value') ?? ''
  }

  set value(value: string) {
    if (this.tagName === 'SELECT') {
      for (const option of this.querySelectorAll('option')) {
        if ((option.attrs.get('value') ?? '') === value) option.attrs.set('selected', '')
        else option.attrs.delete('selected')
      }
      return
    }
    this.attrs.set('value', value)
  }

  get elements(): { namedItem: (name: string) => MiniEl | null } {
    return { namedItem: (name: string) => this.querySelector(`[name="${name}"]`) }
  }

  set innerHTML(value: string) {
    this.html = value
    this.children.length = 0
    for (const child of parseChildren(value)) {
      child.parent = this
      this.children.push(child)
    }
  }

  get innerHTML(): string {
    return this.html
  }

  replaceChildren(): void {
    this.innerHTML = ''
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value)
  }

  querySelector(selector: string): MiniEl | null {
    for (const child of this.children) {
      if (child.matches(selector)) return child
      const nested = child.querySelector(selector)
      if (nested) return nested
    }
    return null
  }

  querySelectorAll(selector: string): MiniEl[] {
    const found: MiniEl[] = []
    for (const child of this.children) {
      if (child.matches(selector)) found.push(child)
      found.push(...child.querySelectorAll(selector))
    }
    return found
  }

  closest(selector: string): MiniEl | null {
    let node: MiniEl | null = this
    while (node) {
      if (node.matches(selector)) return node
      node = node.parent
    }
    return null
  }

  matches(selector: string): boolean {
    if (selector.startsWith('#')) return this.id === selector.slice(1)
    const attr = /^\[([^\]]+)="([^"]*)"\]$/.exec(selector)
    if (attr) return (this.attrs.get(attr[1] ?? '') ?? '') === attr[2]
    return selector.toLowerCase() === this.tagName.toLowerCase()
  }

  addEventListener(type: string, listener: (event: Event) => void): void {
    const set = this.listeners.get(type) ?? new Set<(event: Event) => void>()
    set.add(listener)
    this.listeners.set(type, set)
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.get(type)?.delete(listener)
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0
  }

  click(): void {
    if (this.attrs.has('disabled')) return
    this.dispatch('click')
  }

  dispatch(type: string): void {
    const event = { type, target: this } as unknown as Event
    const chain: MiniEl[] = []
    let node: MiniEl | null = this
    while (node) {
      chain.push(node)
      node = node.parent
    }
    for (const current of chain) {
      const listeners = current.listeners.get(type)
      if (!listeners) continue
      for (const listener of [...listeners]) listener(event)
    }
  }
}

export function createMiniRoot(): MiniEl {
  return new MiniEl('div')
}

function dataAttr(prop: string): string {
  return `data-${prop.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`
}

function parseChildren(html: string): MiniEl[] {
  const root = new MiniEl('div')
  const stack = [root]
  const re = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9]+)>|<([a-zA-Z0-9]+)([^>]*?)(\/?)>|([^<]+)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(html))) {
    if (match[0].startsWith('<!--')) continue
    if (match[1]) {
      const name = match[1].toUpperCase()
      while (stack.length > 1 && stack[stack.length - 1]?.tagName !== name) stack.pop()
      if (stack.length > 1) stack.pop()
      continue
    }
    if (match[2]) {
      const el = new MiniEl(match[2])
      parseAttrs(match[3] ?? '', el)
      const parent = stack[stack.length - 1]
      if (!parent) continue
      parent.children.push(el)
      el.parent = parent
      if (!match[4] && !VOID_TAGS.has(el.tagName)) stack.push(el)
      continue
    }
  }
  return root.children
}

function parseAttrs(source: string, el: MiniEl): void {
  const re = /([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+)))?/g
  let match: RegExpExecArray | null
  while ((match = re.exec(source))) {
    const name = match[1]
    if (!name) continue
    el.attrs.set(name, match[2] ?? match[3] ?? match[4] ?? '')
  }
}
