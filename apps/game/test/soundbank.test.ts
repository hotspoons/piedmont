// The sound bank's arithmetic, with no AudioContext in sight: which clip a slot resolves to under
// a document's overrides, that a slot never repeats itself, how a
// crash is graded, and what the validator refuses.

import { describe, expect, it } from 'vitest'
import { crashSlot, SLOT_HELP, SOUND_SLOTS, SoundBank, validateSoundOverrides, type BankManifest } from '../src/game/audio/soundbank'
import bankJson from '../public/sounds/bank.json'
import marks from '../../../pipelines/sounds/marks.json'

const manifest: BankManifest = {
  version: 1,
  formats: ['ogg', 'mp3'],
  slots: {
    'gun.fire': { desc: 'a round', clips: [{ file: 'gun-fire/a.ogg', s: 0.4 }, { file: 'gun-fire/b.ogg', s: 0.4 }, { file: 'gun-fire/c.ogg', s: 0.4 }] },
    'gun.fire.shotgun': { desc: 'a blast', clips: [{ file: 'gun-fire-shotgun/s.ogg', s: 0.8 }] },
    'tire.squeal.loop': { desc: 'squeal', loop: true, ordered: true, clips: [{ file: 'tire-squeal-loop/l.ogg', s: 2.5 }, { file: 'tire-squeal-loop/h.ogg', s: 2.5 }] },
    'crash.heavy': { desc: 'a wreck', clips: [{ file: 'crash-heavy/slam-1.ogg', s: 1 }] },
  },
}
const bank = () => new SoundBank(manifest, { ext: 'ogg', assetUrl: (id, f) => `/assetsvc/catalog/${id}/file/sounds/${f}` })

describe('the shipped bank', () => {
  it('has every slot the game plays, each with at least one clip', () => {
    const b = bankJson as BankManifest
    for (const slot of SOUND_SLOTS) {
      expect(b.slots[slot], slot).toBeDefined()
      expect(b.slots[slot].clips.length, slot).toBeGreaterThan(0)
      for (const c of b.slots[slot].clips) expect(c.file, `${slot} ${c.file}`).toMatch(/^[a-z0-9-]+\/[A-Za-z0-9_.-]+\.ogg$/)
    }
    expect(b.slots['tire.squeal.loop'].loop).toBe(true)
    expect(b.slots['tire.squeal.loop'].ordered).toBe(true)
    // three levels, each with takes of its own
    expect(new Set(b.slots['tire.squeal.loop'].clips.map((c) => c.level))).toEqual(new Set([0, 1, 2]))
  })
  it('has the owner\'s recordings for the tires on dry road, long enough not to beat, and nothing he marked', () => {
    const b = bankJson as BankManifest
    for (const slot of ['tire.squeal.loop', 'tire.howl.loop', 'tire.lock.loop', 'tire.spin.loop']) for (const c of b.slots[slot].clips) {
      expect(c.file).toMatch(/\/own-/)
      expect(c.s).toBeGreaterThan(5)
    }
    const files = new Set(Object.values(b.slots).flatMap((s) => s.clips.map((c) => c.file.replace(/\.ogg$/, ''))))
    for (const k of Object.keys(marks)) expect(files.has(k), k).toBe(false)
  })
  it('describes every slot', () => {
    for (const slot of SOUND_SLOTS) expect(SLOT_HELP[slot].length).toBeGreaterThan(10)
  })
})

describe('resolving a slot', () => {
  it('falls through to the bank, in the browser’s format', () => {
    const b = bank()
    expect(b.resolve('gun.fire').map((c) => c.url)).toEqual(['/sounds/gun-fire/a.ogg', '/sounds/gun-fire/b.ogg', '/sounds/gun-fire/c.ogg'])
    expect(new SoundBank(manifest, { ext: 'mp3' }).resolve('gun.fire')[0].url).toBe('/sounds/gun-fire/a.mp3')
    expect(b.resolve('tire.squeal.loop').every((c) => c.loop)).toBe(true)
    expect(b.resolve('nothing.here')).toEqual([])
  })
  it('the nearest scope that mentions the slot wins, even with nothing in it', () => {
    const b = bank()
    const car = { 'gun.fire': ['slot:gun.fire.shotgun'] }
    const world = { 'gun.fire': ['crash-heavy/slam-1'], 'crash.heavy': [] as string[] }
    expect(b.resolve('gun.fire', [car, world]).map((c) => c.url)).toEqual(['/sounds/gun-fire-shotgun/s.ogg'])
    expect(b.resolve('gun.fire', [null, world]).map((c) => c.url)).toEqual(['/sounds/crash-heavy/slam-1.ogg'])
    expect(b.resolve('crash.heavy', [car, world])).toEqual([])
    expect(b.pick('crash.heavy', [car, world])).toBeNull()
  })
  it('reads every entry form', () => {
    const b = bank()
    const sc = { 'gun.fire': ['gun-fire/b', 'gun-fire/c.ogg', 'asset:kestrel/bang.wav', 'https://x.test/y.mp3', '/sounds/z.ogg', 'asset:broken'] }
    expect(b.resolve('gun.fire', [sc]).map((c) => c.url)).toEqual([
      '/sounds/gun-fire/b.ogg', '/sounds/gun-fire/c.ogg', '/assetsvc/catalog/kestrel/file/sounds/bang.wav', 'https://x.test/y.mp3', '/sounds/z.ogg',
    ])
    // a bank clip keeps its length from the manifest; a foreign one does not know it
    expect(b.resolve('gun.fire', [sc])[0].s).toBe(0.4)
    expect(b.resolve('gun.fire', [sc])[2].s).toBe(0)
  })
  it('a slot pointing at itself ends', () => {
    // naming itself means the next one out: the world's own, then the bank's
    expect(bank().resolve('gun.fire', [{ 'gun.fire': ['slot:gun.fire'] }])).toEqual(bank().resolve('gun.fire'))
    expect(bank().resolve('gun.fire', [{ 'gun.fire': ['slot:gun.fire'] }, { 'gun.fire': ['slot:gun.fire.shotgun'] }])).toEqual(bank().resolve('gun.fire.shotgun').map((c) => ({ ...c })))
    // two that name each other never end, and are silent
    expect(bank().resolve('gun.fire', [{ 'gun.fire': ['slot:crash.heavy'], 'crash.heavy': ['slot:gun.fire'] }])).toEqual([])
  })
  it('never picks the same clip twice running, per slot', () => {
    const b = bank()
    let prev = b.pick('gun.fire')!.url
    for (let i = 0; i < 200; i++) {
      const c = b.pick('gun.fire')!.url
      expect(c).not.toBe(prev)
      prev = c
    }
    // a single-clip slot has no choice
    expect(b.pick('gun.fire.shotgun')!.url).toBe(b.pick('gun.fire.shotgun')!.url)
  })
  it('cycles a slot marked cycle, and plays only the first N of a slot marked first', () => {
    const m: BankManifest = { ...manifest, slots: { ...manifest.slots,
      'gun.fire': { desc: 'a round', cycle: true, clips: manifest.slots['gun.fire'].clips },
      'missile.launch': { desc: 'a launch', first: 1, clips: [{ file: 'missile-launch/launch-thruster.ogg', s: 1.4 }, { file: 'missile-launch/launch-0.ogg', s: 1.6 }] },
    } }
    const b = new SoundBank(m, { ext: 'ogg' })
    expect([1, 2, 3, 4].map(() => b.pick('gun.fire')!.url)).toEqual(['/sounds/gun-fire/a.ogg', '/sounds/gun-fire/b.ogg', '/sounds/gun-fire/c.ogg', '/sounds/gun-fire/a.ogg'])
    expect(b.resolve('missile.launch').map((c) => c.url)).toEqual(['/sounds/missile-launch/launch-thruster.ogg'])
    // an override may still name the rest
    expect(b.resolve('missile.launch', [{ 'missile.launch': ['missile-launch/launch-0'] }])[0].url).toBe('/sounds/missile-launch/launch-0.ogg')
  })
  it('lists the bank’s entries for the editor without their extension', () => {
    expect(bank().bankEntries('gun.fire')).toEqual(['gun-fire/a', 'gun-fire/b', 'gun-fire/c'])
    expect(bank().slots().find((s) => s.slot === 'tire.squeal.loop')).toMatchObject({ clips: 2, loop: true })
  })
})

describe('what a loop plays', () => {
  const m: BankManifest = { ...manifest, slots: { ...manifest.slots, 'tire.squeal.loop': { desc: 'squeal', loop: true, ordered: true, clips: [
    { file: 't/l0a.ogg', s: 2, level: 0 }, { file: 't/l0b.ogg', s: 2, level: 0 }, { file: 't/l1a.ogg', s: 2, level: 1 }, { file: 't/l2a.ogg', s: 2, level: 2 }, { file: 't/l2b.ogg', s: 2, level: 2 }] } } }
  const b = new SoundBank(m, { ext: 'ogg' })
  it('takes one of each level, lightest first', () => {
    expect(b.loopClips('tire.squeal.loop', [], () => 0).map((c) => c.url)).toEqual(['/sounds/t/l0a.ogg', '/sounds/t/l1a.ogg', '/sounds/t/l2a.ogg'])
    expect(b.loopClips('tire.squeal.loop', [], () => 0.99).map((c) => c.url)).toEqual(['/sounds/t/l0b.ogg', '/sounds/t/l1a.ogg', '/sounds/t/l2b.ogg'])
  })
  it('reads a document\'s own list as levels in order, and any other slot as one clip', () => {
    expect(b.loopClips('tire.squeal.loop', [{ 'tire.squeal.loop': ['a/x', 'a/y'] }]).map((c) => c.url)).toEqual(['/sounds/a/x.ogg', '/sounds/a/y.ogg'])
    expect(b.loopClips('gun.fire').length).toBe(1)
    expect(b.loopClips('gun.fire', [{ 'gun.fire': [] }])).toEqual([])
  })
})

describe('grading a crash', () => {
  it('nothing, a tap, a hit, a wreck, glass', () => {
    expect(crashSlot(100, 1200, 6000)).toBeNull()
    expect(crashSlot(NaN, 1200, 6000)).toBeNull()
    expect(crashSlot(600, 1200, 6000)).toMatchObject({ slot: 'crash.light', glass: false })
    expect(crashSlot(3000, 1200, 6000)).toMatchObject({ slot: 'crash.medium', glass: false })
    expect(crashSlot(7000, 1200, 6000)).toMatchObject({ slot: 'crash.heavy', glass: false })
    expect(crashSlot(12000, 1200, 6000)).toMatchObject({ slot: 'crash.heavy', glass: true })
    expect(crashSlot(1199, 1200, 6000)!.gain).toBeLessThanOrEqual(1)
  })
})

describe('validating overrides', () => {
  it('accepts a good record and nothing at all', () => {
    expect(validateSoundOverrides(undefined)).toEqual([])
    expect(validateSoundOverrides({ 'gun.fire': ['gun-fire/a', 'slot:gun.fire.shotgun'], 'crash.heavy': [] })).toEqual([])
  })
  it('names the slot it does not know and the entry that is not a clip', () => {
    const errs = validateSoundOverrides({ 'horn': ['x'], 'gun.fire': [3, ''] })
    expect(errs.some((e) => e.includes('sounds.horn is not a sound slot'))).toBe(true)
    expect(errs.filter((e) => e.startsWith('sounds.gun.fire[')).length).toBe(2)
    expect(validateSoundOverrides([])).toEqual(['sounds must be an object of slot → clips'])
    expect(validateSoundOverrides({ 'gun.fire': 'gun-fire/a' })).toEqual(['sounds.gun.fire must be a list of clips'])
  })
})
