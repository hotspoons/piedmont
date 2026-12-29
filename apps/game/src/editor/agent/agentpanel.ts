// The agent, in the editor: which one, what it is doing, and what it wants to change.
//
// Rich, 2026-09-28: "embed the patapsco remote client (specifically the agent picker, session
// manager, ACP client, and editor controls) into the world and asset editor itself, providing the
// files over the editor tools."
//
// Four things, and each is a separate failure if it is missing:
//
//   the picker    which agent deployment to talk to — without it there is a hard-coded name
//   the session   connect, prompt, cancel, close — the thing that has a transcript
//   the tools     the shell IS the editor tools: an agent's read of worlds/x.json is the
//                 projection's read and its write is a live edit
//   permission    a dialog, because the thing on the other end is about to change a world
//
// THE TOKEN IS NOT HERE. The platform credential lives on the service, which mints the tunnel's
// one-time token and opens the upstream socket — a browser's WebSocket cannot send the header the
// platform's contract needs. See services/worldeditor/agentws.mjs.
import { api } from '../worldedit/api'
import { Session, type Entry } from '../../agent/session'
import type { Shell } from '../../agent/shell'
import { badge, bodyOf, callout, emptyState, focusField, group, setFieldError, textField } from '../../ui/controls'
import { Dialog, button, confirm, el, toast } from '../../ui/shell'

export interface AgentDeployment {
  name: string
  namespace?: string
  phase?: string
  agent?: string
  workspace?: string
}

export interface AgentPanelOpts {
  host: HTMLElement
  /** the transcript's pane; the picker and the controls go in the sidebar */
  transcriptHost: HTMLElement
  /** the shell that answers the agent's fs/* and terminal/* — the editor tools */
  shell: () => Shell | null
  /**
   * Anything else the sidebar should carry, drawn last.
   *
   * A hook rather than an import so this panel keeps knowing only about the session: the MCP
   * section (ui/mcppanel.ts, agentmcp lane) is about an agent that is NOT in this transcript, and
   * wiring it in here would make this file own both.
   */
  extraSections?: (host: HTMLElement) => void
}

export class AgentPanel {
  private readonly o: AgentPanelOpts
  private platform: { set: boolean; base: string | null; user: string | null } | null = null
  private agents: AgentDeployment[] = []
  private agentsFailed = ''
  private chosen: AgentDeployment | null = null
  private session: Session | null = null
  private state: string = 'closed'
  private detail = ''
  private entries: Entry[] = []
  private out: HTMLElement | null = null
  private base = ''
  /** what is being typed to the agent: kept across a redraw */
  private typed = ''
  private mcp: { servers: { name: string }[]; url: string; why?: string } | null = null

  constructor(o: AgentPanelOpts) {
    this.o = o
  }

  async render(): Promise<void> {
    this.platform = await api.agentPlatform().catch(() => null)
    if (this.platform?.set && !this.agents.length) {
      await this.readAgents()
    }
    this.mcp ??= await api.agentMcp().catch(() => null)
    this.draw()
  }

  private async readAgents(): Promise<void> {
    try {
      this.agents = (await api.agentDeployments()).agents
      this.agentsFailed = ''
    } catch (e) {
      this.agentsFailed = (e as Error).message
    }
  }

  private get on(): boolean {
    return !!this.session && this.state !== 'closed' && this.state !== 'failed'
  }

  private draw(): void {
    this.drawChat()
    this.drawSidebar()
  }

  private drawChat(): void {
    const host = this.o.host
    const bar = el('div', 'panel-bar')
    bar.append(el('span', 'panel-title', this.chosen ? this.chosen.name : 'Agent'))
    const acts = el('div', 'panel-bar-actions')
    if (this.on) {
      acts.append(
        ...(this.state === 'thinking' ? [button({ label: 'Stop', icon: 'stop', title: 'Ask it to stop what it is doing', onClick: () => this.session?.cancel() })] : []),
        button({ label: 'Disconnect', icon: 'x-mark', variant: 'ghost', onClick: () => { this.session?.close(); this.session = null; this.draw() } }),
      )
    }
    bar.append(acts)

    if (!this.on && !this.entries.length) {
      const none = emptyState({ icon: 'sparkles', title: 'Have an agent work for you', text: 'Tell it what you want in words: a level, a program, a change to a world. It works in this editor, and what it writes is saved at once.' })
      host.replaceChildren(bar, none)
      return
    }
    const term = el('div', 'term')
    this.out = el('pre', 'term-out')
    this.out.setAttribute('role', 'log')
    this.out.setAttribute('aria-label', 'What you and the agent have said')
    this.out.append(...this.entries.map((e) => this.line(e)))
    const line = el('div', 'term-line')
    line.append(el('span', 'term-prompt', this.state === 'thinking' ? '…' : '>'))
    const input = el('input', 'term-input')
    input.value = this.typed
    input.setAttribute('aria-label', 'What it should do')
    input.placeholder = !this.on ? 'Not connected' : this.state === 'thinking' ? 'It is working' : 'What should it do?'
    input.disabled = !this.on
    input.oninput = () => { this.typed = input.value }
    input.onkeydown = (e) => {
      e.stopPropagation()
      if (e.key !== 'Enter' || !input.value.trim() || this.state === 'thinking') return
      const what = input.value
      input.value = this.typed = ''
      void this.session?.prompt(what).catch((err) => toast(`The agent did not take it: ${(err as Error).message}`, 'warn', 6000))
    }
    line.append(input)
    term.append(this.out, line)
    const held = host.contains(document.activeElement)
    host.replaceChildren(bar, term)
    this.out.scrollTop = this.out.scrollHeight
    if (held || this.state === 'ready') input.focus()
  }

  /** One more line, or a line that changed. The box being typed in and the sidebar are left alone. */
  private show(e: Entry): void {
    const at = e.kind === 'tool' && e.id ? this.entries.findIndex((x) => x.kind === 'tool' && x.id === e.id) : -1
    if (at >= 0) this.entries[at] = { ...this.entries[at], ...e, text: e.text || this.entries[at].text }
    else this.entries.push(e)
    if (!this.out?.isConnected) return this.drawChat()
    const follow = this.out.scrollTop + this.out.clientHeight >= this.out.scrollHeight - 24
    if (at >= 0) this.out.children[at]?.replaceWith(this.line(this.entries[at]))
    else this.out.append(this.line(e))
    if (follow) this.out.scrollTop = this.out.scrollHeight
  }

  private line(e: Entry): HTMLElement {
    const cls = { you: 'term-echo', agent: '', thought: 'term-dim', tool: 'term-dim', plan: 'term-dim', note: 'term-dim' }[e.kind] ?? ''
    const prefix = { you: '> ', agent: '', thought: '  ', tool: '  · ', plan: '', note: '  ' }[e.kind] ?? ''
    const suffix = e.kind === 'tool' && e.status ? ` [${e.status}]` : ''
    return el('span', cls, `${prefix}${e.text}${suffix}\n`)
  }

  private drawSidebar(): void {
    const host = this.o.transcriptHost
    host.replaceChildren()
    /*
     * WHATEVER ELSE HAPPENS IN HERE, THE EXTRA SECTIONS GET DRAWN.
     *
     * This used to be one call at the very end, and every `return` above it silently skipped it —
     * including the first one, which fires whenever no platform credential is stored. So the MCP
     * pane, which the `agentmcp` lane hung on this hook, did not exist on any installation that
     * had not connected to the platform: Rich looked for it and found nothing.
     *
     * The two things are unrelated, which is what makes the gate a bug rather than a policy. The
     * platform credential is how THIS PAGE drives a hosted agent. MCP is how an OUTSIDE agent
     * drives this editor — a different direction, a different token, and useful precisely when
     * there is no hosted agent to talk to.
     *
     * `try`, because a section belonging to somebody else must not be able to take the sidebar
     * down with it.
     */
    const extras = () => {
      try {
        this.o.extraSections?.(host)
      } catch (e) {
        console.warn('agent sidebar: an extra section threw', e)
      }
    }

    /* ---- the platform credential ---- */
    if (!this.platform?.set) {
      const g = group('Connect an agent', { note: 'For agents that run on your agent platform. The token is stored where the editor runs, and nothing here can show it again.' })
      let token = ''
      const baseField = textField({ label: 'Platform address', value: this.base, stack: true, placeholder: 'https://platform.example.com', onInput: (v) => { this.base = v.trim() }, onChange: (v) => { this.base = v.trim() } })
      const tokField = textField({ label: 'Personal access token', value: '', stack: true, secret: true, onInput: (v) => { token = v.trim() }, onChange: (v) => { token = v.trim() } })
      const acts = el('div', 'panel-actions')
      acts.append(button({
        label: 'Connect',
        icon: 'lock-closed',
        variant: 'primary',
        onClick: () => {
          const noBase = /^https?:\/\/\S+$/.test(this.base) ? null : 'It starts with https://'
          setFieldError(baseField, noBase)
          setFieldError(tokField, token ? null : 'Paste the token')
          if (noBase) return focusField(baseField)
          if (!token) return focusField(tokField)
          void api.setAgentCredential({ base: this.base, token })
            .then(() => this.render())
            .catch((e) => { setFieldError(tokField, (e as Error).message) })
        },
      }))
      bodyOf(g).append(baseField, tokField, acts)
      host.append(g)
      extras()
      return
    }

    /* ---- the picker, and the session with the one that was picked ---- */
    const g = group('Your agents', { actions: [button({ icon: 'arrow-path', variant: 'ghost', small: true, title: 'Read the list again', onClick: () => void this.readAgents().then(() => this.draw()) })] })
    const b = bodyOf(g)
    // the agent's files and terminal come from the Shell; without it everything it tries fails, one
    // thing at a time, and nothing says why
    if (!this.o.shell()) b.append(callout('Open Shell once before you connect: the agent works through it.', 'warn'))
    if (this.agentsFailed) b.append(callout(`The platform did not answer: ${this.agentsFailed}`, 'danger'))
    else if (!this.agents.length) b.append(el('p', 'panel-hint', 'The platform has no agents for you. Start one there, then read the list again.'))
    const list = el('div', 'list')
    for (const a of this.agents) {
      const mine = this.chosen?.name === a.name && this.chosen?.namespace === a.namespace
      const row = el('button', `list-row${mine ? ' on' : ''}`)
      row.type = 'button'
      const main = el('span', 'list-main')
      main.append(el('span', '', a.name), el('span', 'list-sub', [a.namespace, mine ? this.detail : ''].filter(Boolean).join(', ')))
      row.append(main, mine ? badge({ connecting: 'Connecting', ready: 'Connected', thinking: 'Working', closed: 'Disconnected', failed: 'Failed' }[this.state] ?? this.state, this.state === 'ready' ? 'ok' : this.state === 'failed' ? 'danger' : this.state === 'closed' ? '' : 'accent') : badge(a.phase ?? 'Not known'))
      row.onclick = () => { if (!mine || !this.on) void this.connect(a) }
      list.append(row)
    }
    const acts = el('div', 'panel-actions')
    acts.append(button({ label: 'Forget the platform', icon: 'trash', variant: 'ghost', title: this.platform.base ?? undefined, onClick: async () => {
      if (!(await confirm({ title: 'Forget the platform?', message: `The editor deletes its token for ${this.platform?.base ?? 'it'}. To use its agents again you paste a token again.`, ok: 'Forget it', danger: true }))) return
      this.stop()
      await api.clearAgentCredential().catch((e) => toast(`Not done: ${(e as Error).message}`, 'danger'))
      this.agents = []
      await this.render()
    } }))
    b.append(list, acts)
    host.append(g)
    extras()
  }

  private async connect(a: AgentDeployment): Promise<void> {
    const shell = this.o.shell()
    if (!shell) {
      toast('Open Shell first: the agent works through it', 'warn', 6000)
      return
    }
    if (this.on && !(await confirm({ title: `Change to ${a.name}?`, message: `The session with ${this.chosen?.name} ends.`, ok: 'Change' }))) return
    this.session?.close()
    this.chosen = a
    this.entries = []
    this.session = new Session({
      shell,
      onEntry: (e) => this.show(e),
      onState: (s, d) => { this.state = s; this.detail = d ?? ''; this.draw() },
      ask: (q) => this.permission(q),
      mcpServers: () => api.agentMcp().then((r) => r.servers).catch(() => []),
    })
    try {
      await this.session.connect({ kind: 'agent', namespace: a.namespace ?? '', name: a.name })
    } catch (e) {
      this.state = 'closed'
      this.draw()
      toast(`Not connected: ${(e as Error).message}`, 'danger', 8000)
    }
  }

  /**
   * The permission dialog.
   *
   * It names the tool and shows what it was given, because "the agent wants to edit a file" is not
   * a question anybody can answer — WHICH file is the whole of it.
   */
  private permission(q: { title: string; detail: string; options: { id: string; name: string; kind: string }[] }): Promise<string | null> {
    return new Promise((resolve) => {
      let chosen: string | null = null
      // closing it is not a yes: the agent is told that nothing was chosen
      const d = new Dialog({ title: 'The agent asks', icon: 'exclamation-triangle', size: 'md', onClose: () => resolve(chosen) })
      const what = el('pre', 'run-log', q.detail === '{}' ? '' : q.detail)
      what.tabIndex = 0
      what.setAttribute('aria-label', 'What it would do')
      what.hidden = !what.textContent
      d.body.append(el('p', 'dialog-message', q.title), what)
      const kind = (o: { kind: string }) => (o.kind === 'allow_once' ? 'primary' as const : 'default' as const)
      // no first, once last and lit: the lasting yes is never where the hand goes by itself
      const rank = (o: { kind: string }) => ['reject_always', 'reject_once', 'allow_always', 'allow_once'].indexOf(o.kind)
      d.footer(...[...q.options].sort((a, b) => rank(a) - rank(b)).map((o) => button({ label: o.name, variant: kind(o), onClick: () => { chosen = o.id; d.close() } }))).open()
    })
  }

  stop(): void {
    this.session?.close()
    this.session = null
  }
}
