#!/usr/bin/env node
// The users of a world editor, from the machine it runs on: the way in when nobody can sign in.
//
//   node services/worldeditor/usercli.mjs add rich --admin      asks for the password
//   node services/worldeditor/usercli.mjs password rich         a new one; signs him out everywhere
//   node services/worldeditor/usercli.mjs list | role rich admin | disable rich | enable rich | remove rich
//
//   --data <dir>   the editor's data directory (PIEDMONT_EDITOR_DATA; default: data/)
//   --make         make a password and print it once, instead of asking
//
// Whoever can write the volume already owns the editor, so this asks for nothing. It works with the
// service running or stopped. A password is never an argument: those are in the shell's history and in
// the process list. Without a terminal it is read from standard input, one line.
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { minPassword, Users, makePassword, weak } from './users.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const flag = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 && !!args.splice(i, 1) }
const value = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args.splice(i, 2)[1] : undefined }
const data = path.resolve(value('data') ?? process.env.PIEDMONT_EDITOR_DATA ?? path.join(REPO, 'data'))
const admin = flag('admin')
const make = flag('make')
const [what, name, role] = args

/** Ask without showing what is typed. */
function ask(question) {
  if (!process.stdin.isTTY) return new Promise((done) => { const rl = createInterface({ input: process.stdin }); rl.once('line', (l) => { done(l); rl.close() }); rl.once('close', () => done('')) })
  return new Promise((done) => {
    process.stdout.write(question)
    let typed = ''
    process.stdin.setRawMode(true).resume().setEncoding('utf8')
    const on = (chunk) => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') {
          process.stdin.setRawMode(false).pause().off('data', on)
          process.stdout.write('\n')
          return done(typed)
        }
        if (c === '\u0003') { process.stdin.setRawMode(false); process.stdout.write('\n'); process.exit(130) }
        typed = c === '\u007f' || c === '\b' ? typed.slice(0, -1) : typed + c
      }
    }
    process.stdin.on('data', on)
  })
}

async function password(username) {
  if (make) return makePassword()
  const one = await ask(`Password for ${username}${minPassword() > 1 ? ` (at least ${minPassword()} characters)` : ''}: `)
  const why = weak(one, username)
  if (why) throw new Error(why)
  if (process.stdin.isTTY && (await ask('The same again: ')) !== one) throw new Error('Those two are not the same.')
  return one
}
const tell = (p) => { if (make) console.log(`password: ${p}\nIt is not shown again.`) }

try {
  // a mistyped folder would be made, given a user, and leave the editor's own as it was
  const there = await stat(data).catch(() => null)
  if (!there?.isDirectory()) throw new Error(`There is no data directory at ${data}. Say where the editor keeps its data with --data.`)
  // root would leave files that the editor's own user cannot read, and then nobody could sign in
  if (process.getuid?.() === 0 && there.uid !== 0) throw new Error(`${data} belongs to another user. Run this as that user (uid ${there.uid}), or the editor cannot read what it writes.`)
  const users = await new Users(data).init()
  const who = () => {
    const u = users.byName(name)
    if (!u) throw new Error(name ? `There is no user called ${name}.` : 'Say which user.')
    return u.id
  }
  if (what === 'list') {
    for (const u of users.list()) console.log(`${u.username}\t${u.role}${u.disabled ? '\tswitched off' : ''}${u.provider === 'local' ? '' : `\t${u.provider}`}`)
    if (users.empty) console.log(`no users yet in ${users.file}`)
  } else if (what === 'add' && name) {
    const p = await password(name)
    const u = await users.add({ username: name, password: p, role: admin || users.empty ? 'admin' : 'user' })
    console.log(`added ${u.username}, ${u.role}`)
    tell(p)
  } else if (what === 'password') {
    const id = who()
    const p = await password(name)
    await users.setPassword(id, p)
    console.log(`the password of ${name} is changed; every browser that was signed in as ${name} is signed out`)
    tell(p)
  } else if (what === 'role') console.log(`${name} is ${(await users.update(who(), { role: role ?? '' })).role}`)
  else if (what === 'disable' || what === 'enable') { await users.update(who(), { disabled: what === 'disable' }); console.log(`${name} is switched ${what === 'disable' ? 'off' : 'on'}`) }
  else if (what === 'remove') { await users.remove(who()); console.log(`removed ${name}`) }
  else {
    console.log('usercli.mjs list | add <name> [--admin] | password <name> | role <name> <admin|user> | disable <name> | enable <name> | remove <name>   [--data <dir>] [--make]')
    process.exitCode = 2
  }
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
