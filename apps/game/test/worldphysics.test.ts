// What the world editor takes for the game's own numbers has to be what the game comes with: a slider that stands on
// "as it comes" writes nothing.
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { PHYSICS } from '../src/editor/worldedit/define'

it('the physics a world starts from is the engine\'s', () => {
  const read = (f: string) => readFileSync(new URL(`../../../rust/crates/engine/src/${f}`, import.meta.url), 'utf8')
  const steep = /impl Default for Steep .*slow: ([\d.]+), most: ([\d.]+), slides: ([\d.]+)/.exec(read('modes/mod.rs'))!
  const harm = /impl Default for Harm .*Harm\(([\d.]+)\)/.exec(read('rides.rs'))!
  expect(Object.values(PHYSICS)).toEqual([...steep.slice(1), harm[1]].map(Number))
})
