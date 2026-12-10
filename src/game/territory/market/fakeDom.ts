// @ts-nocheck
/** Minimal DOM for headless territory module tests. */
export function installFakeDom(): void {
  if (typeof globalThis.document !== 'undefined' && typeof globalThis.document.createElement === 'function') {
    const probe = globalThis.document.createElement('div')
    if (probe && typeof probe.append === 'function') return
  }

  class FakeElement extends EventTarget {
    className = ''
    textContent = ''
    disabled = false
    type = ''
    role = ''
    dataset: Record<string, string> = {}
    readonly style: Record<string, string> & {
      setProperty(name: string, value: string): void
      getPropertyValue(name: string): string
    } = Object.assign(
      { gridColumn: '', gridRow: '', backgroundColor: '' },
      {
        setProperty(name: string, value: string) {
          this[name] = value
        },
        getPropertyValue(name: string) {
          return this[name] ?? ''
        },
      },
    )

    readonly classList = {
      add: (...tokens: string[]) => {
        this.className = [...new Set(`${this.className} ${tokens.join(' ')}`.trim().split(/\s+/))].join(' ')
      },
      contains: (token: string) => this.className.split(/\s+/).includes(token),
    }

    private kids: FakeElement[] = []

    get children(): ReadonlyArray<FakeElement> {
      return this.kids
    }

    append(...nodes: FakeElement[]) {
      this.kids.push(...nodes)
    }

    replaceChildren() {
      this.kids = []
    }

    remove() {
      this.kids = []
    }

    setAttribute(name: string, value: string) {
      if (name === 'aria-pressed') this.dataset.pressed = value
      if (name === 'aria-label') this.dataset.label = value
      if (name === 'role') this.role = value
    }

    getAttribute(name: string) {
      if (name === 'aria-pressed') return this.dataset.pressed ?? null
      return null
    }

    querySelector(selector: string): FakeElement | null {
      if (selector === '.market-offers') return this.kids.find((kid) => kid.className.includes('market-offers')) ?? null
      return null
    }

    querySelectorAll(selector: string): FakeElement[] {
      if (selector === '.market-miniature-tile') {
        return this.collect((node) => node.classList.contains('market-miniature-tile'))
      }
      return []
    }

    private collect(match: (node: FakeElement) => boolean): FakeElement[] {
      const out: FakeElement[] = []
      const walk = (node: FakeElement) => {
        if (match(node)) out.push(node)
        for (const kid of node.kids) walk(kid)
      }
      walk(this)
      return out
    }

    addEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions) {
      super.addEventListener(type, listener)
      options?.signal?.addEventListener('abort', () => super.removeEventListener(type, listener))
    }
  }

  const roots: FakeElement[] = []
  globalThis.document = {
    createElement: () => {
      const node = new FakeElement()
      roots.push(node)
      return node as unknown as HTMLElement
    },
    querySelector: (selector: string) => {
      for (const root of roots) {
        if (selector === '[data-slot="panel"]' && root.dataset.slot === 'panel') return root as unknown as HTMLElement
        if (selector === '.market-module-tools button') {
          const hit = root.className.includes('market-module-tools') ? root : null
          if (hit) return hit.children[0] as unknown as HTMLElement
        }
      }
      return null
    },
  } as unknown as Document
}