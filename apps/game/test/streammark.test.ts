// The frame's alpha tells the reflection pass what is a mirror. A leaf's soft edge must never say so.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { STREAM_MARK, streamMirrorMaterial } from '../src/visuals/streamMirror'
import { readFileSync } from 'node:fs'

describe('the mark a stream leaves in the frame', () => {
  it('is out of reach of coverage, which is 0 to 1', () => {
    // the least reflectance that matters, 2 %, is already under nought
    expect(1 - STREAM_MARK * 0.02).toBeLessThan(0)
    // read as a stream's, a leaf edge of any coverage would be a mirror of under 2 %
    expect(1 / STREAM_MARK).toBeLessThan(0.02)
  })
  it('is what the draw writes and what the pass looks for', () => {
    const m = streamMirrorMaterial(new THREE.MeshStandardMaterial(), {} as never)
    expect(m.fragmentShader).toContain(`1.0 - ${STREAM_MARK.toFixed(1)} * clamp(mirror`)
    const pass = readFileSync(new URL('../src/visuals/ssr.ts', import.meta.url), 'utf8')
    expect(pass).toContain('bool stream = mark < 0.0;')
    expect(pass).toContain('if (!stream && mark < 1.002) return;')
  })
})
