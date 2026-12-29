// The MCP section of the Agent tab: the URL, the token, and what an outside agent can reach.
//
// Rich, 2026-09-29: "expose the agent tools through MCP with an optional auth header… autogen an
// access token and let people override it."
//
// WHAT THIS PANE IS FOR, and it is one job: producing the block of JSON that somebody pastes into
// an agent's config. Everything here serves that — the URL is the one the service believes it is
// reachable at, the token is copyable in one click, and the snippet is the finished article rather
// than three fields to assemble by hand. A configuration screen that makes you build the config is
// only half a configuration screen.
//
// THE TOKEN IS SHOWN TO AN ADMINISTRATOR, because it does whatever an administrator may. A plain user can
// still lend their window to agents, by pasting a token they were given; the service then remembers the
// browser (services/worldeditor/mcpauth.mjs). It can be read again and again, because its whole purpose is
// to be copied into a file, and a token you cannot read is one you must replace, and cut every agent off,
// each time you add a client.
import { api, type McpAccess, type McpBridgeState } from '../worldedit/api'
import type { AgentBridge, BridgeStatus } from '../../agent/bridge'
import { bodyOf, callout, focusField, group, readout, setFieldError, textField } from '../../ui/controls'
import { button, confirm, el, toast } from '../../ui/shell'

/**
 * The URL the service reports, on the scheme this page was actually opened with.
 *
 * The service answers from behind whatever terminated TLS and can only pass on what its proxy
 * told it (publicurl.mjs). When the page and the service share a host, the page's own scheme is
 * the ground truth — an https page handing out an http address is a snippet that will not
 * connect (Rich, 2026-09-30). A different host is left alone: it may really be plain http.
 */
export function sameOriginScheme(url: string, loc: { protocol: string; host: string } = location): string {
  try {
    const u = new URL(url)
    if (u.host === loc.host && u.protocol !== loc.protocol && /^https?:$/.test(loc.protocol)) u.protocol = loc.protocol
    return u.toString()
  } catch {
    return url
  }
}

export type McpConfig = McpAccess & { bridge: McpBridgeState }

/** Where the token came from, said in a way that tells you whether you may change it. */
const SOURCE_NOTE: Record<string, string> = {
  env: 'Set by PIEDMONT_EDITOR_MCP_TOKEN on the service. Change it there.',
  file: 'Kept on the editor’s volume.',
  minted: 'Made the first time the service started, and kept on the editor’s volume.',
  none: 'No token.',
}

export class McpPanel {
  private cfg: McpConfig | null = null
  private status: BridgeStatus | null = null

  private readonly host: HTMLElement
  private readonly bridge: () => AgentBridge | null

  constructor(host: HTMLElement, bridge: () => AgentBridge | null) {
    this.host = host
    this.bridge = bridge
  }

  async load(): Promise<void> {
    this.cfg = await api.mcpConfig().catch(() => null)
    this.draw()
  }

  /** Ask the service to move the MCP connection to this window. */
  private claim(): boolean {
    return this.bridge()?.claim() ?? false
  }

  /** The bridge pushes its state here so the pane can say "attached" without polling. */
  onBridge(s: BridgeStatus): void {
    const was = this.status?.own?.mine
    this.status = s
    // OWNERSHIP CHANGING REDRAWS, because the Take button has to appear and disappear with it.
    // The live line updates in place for everything else; this is the one change that alters which
    // controls exist.
    if (was !== undefined && was !== s.own?.mine) {
      if (!s.own?.mine) toast(`${s.own?.owner?.name ?? 'another window'} took the MCP connection`, 'warn', 6000)
      /*
       * ONLY ONCE THERE IS A CONFIG TO DRAW. `draw()` replaces the host and returns early when
       * `cfg` is null — "The service did not answer about MCP" — and nothing draws again after
       * that. The bridge reports ownership as soon as the socket opens, which can beat
       * `load()`'s fetch, so redrawing unconditionally replaced a perfectly good panel with that
       * message and left it there. `load()` draws when it lands, with the ownership already in
       * `this.status`.
       */
      if (this.cfg) this.draw()
      return
    }
    // Only the one line changes; redrawing the whole pane would eat a click on the token field.
    const dot = this.host.querySelector('.mcp-live')
    if (dot) dot.replaceChildren(...this.liveBits())
  }

  private liveBits(): HTMLElement[] {
    const s = this.status
    const state = s?.state ?? 'off'
    const own = s?.own
    const label =
      // WHICH WINDOW THIS IS, once the service has named it. Two editors open used to be
      // indistinguishable from one, and the browser tools went to whichever attached first.
      state === 'attached' && own?.me
        ? own.mine
          ? `${own.me.name} — this window has the MCP connection · ${s?.tools ?? 0} tools, ${s?.calls ?? 0} calls`
          : `${own.me.name} — attached, but ${own.owner?.name ?? 'another window'} has the MCP connection`
      : state === 'attached' ? `this page is attached — ${s?.tools ?? 0} tools, ${s?.calls ?? 0} calls`
      : state === 'connecting' ? 'connecting…'
      : state === 'retrying' ? (s?.detail ?? 'retrying')
      : state === 'refused' ? (s?.detail ?? 'refused')
      : 'not attached'
    // amber, not green, when this window is attached but somebody else answers the tools: it is
    // working and it is not the one an agent is talking to, and those are different things
    const tone = state === 'refused' ? 'bad'
      : state !== 'attached' ? 'off'
      : own && !own.mine ? 'warn'
      : 'ok'
    return [el('span', `dot ${tone}`), el('span', '', label)]
  }

  draw(): void {
    this.host.replaceChildren()
    const cfg = this.cfg
    if (!cfg) {
      this.host.append(el('p', 'note', 'The service did not answer about MCP. It may be an older build.'))
      return
    }

    const g = group('Outside agents (MCP)', { collapsed: false })
    const b = bodyOf(g)

    b.append(
      el(
        'p',
        'note',
        'Claude Code, or any agent that speaks MCP, can drive this editor through one address: worlds, levels, programs, assets, bakes and captures. '
        + 'The shell and the code checker need an editor window open, because they run in it.',
      ),
    )
    b.append(readout('Address', sameOriginScheme(cfg.url), true))
    if (!cfg.auth.required) {
      b.append(callout('No token is asked for. Anyone who can reach this address can change your worlds and run commands.', 'warn'))
    }

    if (cfg.auth.authorised) this.drawToken(b, cfg)
    else this.drawSignIn(b, cfg)

    /* ---- what is attached ---- */
    const live = el('div', 'mcp-live')
    live.append(...this.liveBits())
    b.append(el('span', 'field-label', 'This window'), live)
    /*
     * TAKING IT. Rich, 2026-09-29: "on other tabs or windows connected to the same back end we
     * offer the option to take the MCP connection and disconnect from the other one."
     *
     * No asking the current owner: the case this exists for is a window nobody is watching holding
     * the connection, and a prompt there would never be answered. The window that loses it says so
     * immediately, which is the honest half of that trade.
     */
    const own = this.status?.own
    if (own && !own.mine && own.owner) {
      b.append(button({
        label: `Take the connection from ${own.owner.name}`,
        icon: 'arrow-top-right-on-square',
        variant: 'primary',
        onClick: () => {
          if (this.claim()) toast(`${own.me?.name ?? 'this window'} now has the MCP connection`, 'ok')
          else toast('this window is not attached yet', 'warn')
        },
      }))
    }
    if (own && own.others.length) {
      b.append(el('p', 'note', `Also attached: ${own.others.map((o) => o.name).join(', ')}. Browser tools — the shell and the TypeScript service — run only in the window that has the connection.`))
    }

    this.host.append(g)
  }

  /** This browser has not shown the token yet: say where it is, and take it. */
  private drawSignIn(b: HTMLElement, cfg: McpConfig): void {
    const env = cfg.auth.source === 'env'
    b.append(callout('Agents cannot use this window yet. An administrator’s window needs nothing more; for yours, ask an administrator for the token and paste it here.'))
    let typed = ''
    const go = async () => {
      const token = typed.trim()
      if (!token) { setFieldError(field, 'Paste the token.'); return focusField(field) }
      try {
        const r = await api.mcpSignIn(token)
        this.cfg = { ...cfg, ...r }
        this.draw()
        toast('Agents can use this window now', 'ok')
        this.redial()
      } catch (e) {
        setFieldError(field, (e as Error).message)
        focusField(field)
      }
    }
    const field = textField({ label: 'Token', value: '', secret: true, stack: true, onInput: (v) => { typed = v; setFieldError(field, null) }, onChange: (v) => { typed = v } })
    field.querySelector('input')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void go() } })
    const where = el('p', 'note')
    where.append(env ? 'It is the value given to the service as ' : 'An administrator finds it on this page, or on the machine that runs the service in ', el('code', '', cfg.auth.where), '. You do this once in each browser.')
    b.append(field, where, button({ label: 'Let agents use this window', icon: 'check', variant: 'primary', onClick: () => void go() }))
  }

  /** The token, and the finished block to paste. Hidden on screen until asked: people share screens. */
  private drawToken(b: HTMLElement, cfg: McpConfig): void {
    const fixed = cfg.auth.source === 'env'
    const token = cfg.auth.token ?? ''
    const copy = (what: string, text: string) => void navigator.clipboard?.writeText(text).then(
      () => toast(`${what} copied`, 'ok'),
      () => toast('The browser blocked the clipboard. Show it, then select and copy.', 'warn'),
    )
    const block = (t: string) => JSON.stringify({
      mcpServers: {
        'piedmont-world-editor': {
          type: 'http',
          url: sameOriginScheme(cfg.url),
          ...(cfg.auth.required ? { headers: { Authorization: `Bearer ${t}` } } : {}),
        },
      },
    }, null, 2)
    const pre = el('pre', 'mcp-snippet')
    pre.textContent = block('••••••••')
    const field = textField({ label: 'Token', value: token, secret: true, stack: true, note: SOURCE_NOTE[cfg.auth.source], onChange: () => {} })
    const input = field.querySelector('input') as HTMLInputElement
    input.readOnly = fixed
    b.append(field)

    b.append(el('span', 'field-label', 'Settings for the agent'), pre)
    const acts = el('div', 'asset-row-actions')
    acts.append(button({ label: 'Copy token', icon: 'link', title: 'Copy the token by itself', onClick: () => copy('Token', token) }))
    acts.append(button({ label: 'Copy settings', icon: 'document-arrow-down', variant: 'primary', title: 'Copy this block, token included, to paste into the agent’s MCP settings', onClick: () => copy('Settings', block(token)) }))
    if (!fixed) {
      acts.append(
        button({ label: 'Save this token', icon: 'check', title: 'Use the token in the box instead of the present one', onClick: () => void this.replace(input.value.trim(), token) }),
        button({ label: 'Make a new token', icon: 'arrow-path', variant: 'danger', title: 'Replace the token with a new random one', onClick: () => void this.replace('', token) }),
      )
    }
    if (cfg.auth.pasted) acts.append(button({ label: 'Forget the token', title: 'Forget the token in this browser', onClick: () => void this.signOut() }))
    b.append(acts)
  }

  /** The service knows this page by its cookie, so a changed cookie needs a new connection. */
  private redial(): void {
    this.bridge()?.stop()
    this.bridge()?.start()
  }

  private async signOut(): Promise<void> {
    try {
      const r = await api.mcpSignOut()
      this.cfg = { ...(this.cfg as McpConfig), ...r }
      this.bridge()?.stop()
      if (!r.auth.required) this.bridge()?.start()
      this.draw()
    } catch (e) {
      toast((e as Error).message, 'warn', 6000)
    }
  }

  /** Replacing it cuts off everybody who has the old one, so it asks, and says so. */
  private async replace(next: string, was: string): Promise<void> {
    if (next === was) return toast('That is already the token', 'info')
    const yes = await confirm({
      title: next ? 'Use this token?' : 'Make a new token?',
      message: 'Every agent and every other browser using the present token is cut off at once, until it is given the new one.',
      ok: next ? 'Use it' : 'Make a new token',
      danger: true,
    })
    if (yes) await this.save(next)
  }

  private async save(token: string): Promise<void> {
    try {
      const r = await api.setMcpToken(token.trim())
      this.cfg = { ...(this.cfg as McpConfig), ...r }
      this.draw()
      toast('Token replaced. Give the new one to each agent.', 'ok', 6000)
      this.redial()
    } catch (e) {
      toast((e as Error).message, 'warn', 6000)
    }
  }
}
