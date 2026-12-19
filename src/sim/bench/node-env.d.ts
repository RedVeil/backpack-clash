declare const process: {
  env: Record<string, string | undefined>
  version: string
  platform: string
  arch: string
  versions: { node: string; v8: string }
}

declare module 'node:os' {
  export function cpus(): { model: string }[]
  export function totalmem(): number
}

declare module 'node:fs' {
  export function writeFileSync(path: string, data: string): void
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function readdirSync(path: string): string[]
  export function statSync(path: string): { isDirectory(): boolean }
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void
}
