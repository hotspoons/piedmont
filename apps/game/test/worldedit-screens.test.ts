// What the Captures, Deploy and Settings screens refuse before anything is sent, and what they name.
import { describe, expect, it } from 'vitest'
import { cameraProblem, fileProblem } from '../src/editor/worldedit/splats'
import { fullHost, liveSites, siteNameProblem } from '../src/editor/worldedit/deploy'
import { remoteProblem } from '../src/editor/worldedit/gitpanel'
import { refusedRow } from '../src/editor/worldedit/settingspanel'
import type { DeployRecord } from '../src/editor/worldedit/api'
import { validRemote } from '../../../services/worldeditor/gitrepo.mjs'

describe('captures', () => {
  it('refuses what the service would refuse, by name', () => {
    expect(fileProblem('GS010002.360')).toBeNull()
    expect(fileProblem('my video.mp4')).toMatch(/Rename/)
    expect(fileProblem('notes.txt')).toMatch(/not a video/)
    expect(cameraProblem('front-left')).toBeNull()
    for (const bad of ['', 'Front', 'a', 'x y']) expect(cameraProblem(bad)).toBeTruthy()
  })
})

describe('deploy', () => {
  it('makes one host of what was typed', () => {
    expect(fullHost('play', 'example.com')).toBe('play.example.com')
    expect(fullHost('https://Play.example.com/', 'example.com')).toBe('play.example.com')
    expect(fullHost('', 'example.com')).toBe('example.com')
    // it ends in the same letters and is another domain
    expect(fullHost('myexample.com', 'example.com')).toBe('myexample.com.example.com')
  })
  it('checks a site name', () => {
    expect(siteNameProblem('piedmont-dc')).toBeNull()
    for (const bad of ['', 'Dc', '-dc', 'dc-', 'a b']) expect(siteNameProblem(bad)).toBeTruthy()
  })
  it('calls only the newest finished deploy of each site online', () => {
    const d = (id: string, name: string, state: DeployRecord['state']) => ({ id, state, account: 'a', worker: { name } }) as DeployRecord
    expect(liveSites([d('4', 'x', 'failed'), d('3', 'x', 'done'), d('2', 'y', 'done'), d('1', 'x', 'done')]).map((x) => x.id)).toEqual(['3', '2'])
  })
})

describe('settings', () => {
  it('takes no git address that the service refuses', () => {
    for (const url of ['https://github.com/me/w.git', 'git@github.com:me/w.git', 'ssh://git@h/w', 'http://h/w', 'ext::sh -c x', 'https://me:tok@h/w', '']) {
      if (!remoteProblem(url)) expect(validRemote(url), url).toBeNull()
    }
    expect(remoteProblem('https://github.com/me/w.git')).toBeNull()
    expect(remoteProblem('git@github.com:me/w.git')).toBeNull()
    expect(remoteProblem('https://me:tok@github.com/w')).toMatch(/token/)
  })
  it('finds the row a refusal is about, the longest name first', () => {
    const rows = [{ key: 'overpass.url', label: 'Overpass' }, { key: 'overpass.regions', label: 'Overpass regions' }]
    expect(refusedRow(rows, 'Overpass regions: "x" is not a region')).toBe('overpass.regions')
    expect(refusedRow(rows, 'the disk is full')).toBeNull()
  })
})
