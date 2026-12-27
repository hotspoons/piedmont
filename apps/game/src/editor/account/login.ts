// The page in front of the editor: sign in, or make the first administrator from the setup link.
import { callout } from '../../ui/controls'
import { button, el } from '../../ui/shell'
import { accountCall, nameField, pageAfter, passwordField, signInForm, smallForm, whoAmI, type Who } from './signin'
import { Refused } from './signin'

/** what the service means by the one word it puts in the address when a sign-in elsewhere fails */
const FAILED: Record<string, string> = {
  again: 'That sign-in took too long, or was started in another window. Try again.',
  refused: 'The other service did not confirm who you are. Try again.',
  uninvited: 'You are signed in there, but you have not been given access to this editor. Ask an administrator.',
}

try {
  document.documentElement.dataset.theme = localStorage.getItem('piedmont.theme') === 'light' ? 'light' : 'dark'
} catch { /* no storage: dark */ }

const card = document.querySelector<HTMLElement>('#card')!
const q = new URLSearchParams(location.search)
const setupToken = new URLSearchParams(location.hash.slice(1)).get('setup')
const next = pageAfter(q.get('next'), setupToken ? '' : location.hash)
// the link is a key: not left in the address bar or the history
if (setupToken) history.replaceState(null, '', location.pathname)

const goOn = () => location.replace(next)
const show = (title: string, ...what: (HTMLElement | string)[]) => {
  document.title = `${title} · Piedmont`
  card.replaceChildren(el('h1', 'login-title', title), ...what)
  card.querySelector<HTMLInputElement>('input')?.focus()
}

function drawSetup(token: string) {
  const name = nameField()
  const one = passwordField('Password', 'new-password', 'At least 12 characters. A few words in a row are easy to remember.')
  const two = passwordField('The same again', 'new-password')
  show(
    'Set up this editor',
    el('p', 'login-text', 'You are the first here. Choose a user name and a password: you will be the administrator, and you can add others in Settings.'),
    smallForm({
      fields: [{ name: 'username', field: name.field }, { name: 'password', field: one.field }, { name: 'again', field: two.field }],
      ok: 'Create the administrator',
      send: async () => {
        if (one.input.value !== two.input.value) throw new Refused('The two passwords are not the same.', 'again')
        await accountCall('POST', '/api/auth/setup', { token, username: name.input.value, password: one.input.value })
        goOn()
      },
    }),
  )
}

function draw(who: Who) {
  if (who.off || who.signedIn) return goOn()
  if (who.setup && setupToken) return drawSetup(setupToken)
  if (who.setup) {
    const p = el('p', 'login-text', 'This editor has no users yet. Its log shows a setup link: open that link to make the first administrator.')
    const c = el('p', 'login-text', 'Or run this where the editor runs:')
    return show('Not set up yet', p, c, el('code', 'login-code', 'node services/worldeditor/usercli.mjs add <name> --admin'), button({ label: 'Try again', onClick: () => void start() }))
  }
  const failed = FAILED[q.get('error') ?? '']
  show(
    'Sign in',
    ...(setupToken ? [callout('This editor is set up already. Sign in with the user that was made.')] : failed ? [callout(failed, 'warn')] : []),
    signInForm({ providers: who.providers, next, done: goOn }),
  )
}

async function start() {
  try {
    draw(await whoAmI())
  } catch (e) {
    show('Sign in', callout((e as Error).message, 'danger'), button({ label: 'Try again', onClick: () => void start() }))
  }
}
void start()
