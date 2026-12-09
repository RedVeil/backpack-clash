import type { Cell } from './footprint'

/** Local cells of a picture: `#` is occupied, anything else is empty. Row-major. */
export function draw(rows: readonly string[]): Cell[] {
  const cells: Cell[] = []
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === '#') cells.push({ x, y })
  })
  return cells
}

/** Representative shapes for tests: the approved L, T, S, cross, elongated and concave families. */
export const SHAPES = {
  rect: ['##', '##', '##'],
  elongated: ['####'],
  L: ['#.', '#.', '##'],
  T: ['###', '.#.'],
  S: ['.##', '##.'],
  cross: ['.#.', '###', '.#.'],
  U: ['#.#', '###'],
  stair: ['#..', '##.', '.##'],
} as const satisfies Record<string, readonly string[]>

export function cellsOf(rows: readonly string[]): Cell[] {
  return draw(rows)
}
