export type RegisteredSceneKey =
  | 'build'
  | 'fight'
  | 'procedural-play'
  | 'combat-demo'
  | 'territory-dev'

/** Pure route resolution: every key appears at most once. */
export function resolveRegisteredSceneKeys(
  searchParams: URLSearchParams,
  dev: boolean,
): RegisteredSceneKey[] {
  const replay = searchParams.get('battle-replay')
  const fixture = dev && searchParams.get('procedural-combat') === '1'
  const territory = dev ? searchParams.get('procedural-territory') : null
  const proceduralPlay = dev && searchParams.get('procedural-play') === '1'

  const keys: RegisteredSceneKey[] = []

  if (fixture || replay !== null) {
    keys.push('combat-demo')
  } else if (proceduralPlay) {
    keys.push('procedural-play')
  } else if (territory === '1' || territory === 'small' || territory === 'expanded') {
    keys.push('territory-dev')
  } else {
    keys.push('build')
  }

  keys.push('fight')

  if (!proceduralPlay) {
    keys.push('procedural-play')
  }

  return keys
}