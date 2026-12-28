// Keyboard and gamepad → the car's pedals, the free camera's sticks, the menus' edges.
//
// The viewer grew up on DOM key events: a `keydown` switch for the hotkeys and a `held` set for
// the pedals. That stays for the keyboard — it is what respects a focused text field and the
// shell's own Escape — and this file adds the things a set of key codes cannot give:
//
//   bindings      an ACTION, not a key. `actionOf(code)` is what the keydown switch now asks, so
//                 rebinding a key in the Escape menu changes what the switch does.
//   the gamepad   polled once a frame from `navigator.getGamepads()` (the engine's GamepadSource);
//                 analog triggers as pedals, the stick as steering, buttons as the same actions.
//   menu edges    up/down/left/right with auto-repeat, confirm and back, for MenuStack.handle().
//   haptics       the engine's Haptics over the same pad, with the strength from settings.
//
// The keyboard tracker here is deliberately NOT the engine's KeyboardSource: that one
// preventDefaults Space and the arrows on every keydown, focused input or not, which would break
// typing a space into the search box and arrowing a slider in the settings dialog. This one
// skips fields and prevents nothing; `main.ts` already prevents what it must while driving.
import { GamepadSource } from '@apex/engine/input/GamepadSource'
import { Haptics } from '@apex/engine/input/Haptics'
import type { KeyBindings, PadBindings } from '@apex/engine/input/bindings'
import { makeUiEdges, type UiEdges } from '@apex/engine/input/UiEdges'
import { FIGHT_ACTIONS, MODE_ACTIONS, SCHEME_ACTIONS, WALK_ACTIONS, type Action } from '../session/gamesettings'
import { STILL, type Intent } from '../modes/motion'
import type { Scheme } from '../modes/registry'

/** the pedals, as `CarInput` wants them */
export interface DriveRead {
  steer: number
  throttle: number
  brake: number
  handbrake: boolean
}

/** the right stick while driving: a look round the car that lets go */
export interface LookRead {
  /** -1…1, + right */
  x: number
  /** -1…1, + up */
  y: number
  /** the stick is off centre */
  active: boolean
}

/** the D-pad, A and B as presses, for whatever a game has put on them (session/programmenu.ts) */
export type GameButton = 'up' | 'down' | 'left' | 'right' | 'confirm' | 'back'
const GAME_PAD: Record<GameButton, string> = { up: 'b12', down: 'b13', left: 'b14', right: 'b15', confirm: 'b0', back: 'b1' }
/** the keys that stand for them while a game's menu is open; Escape comes by event (main.ts) */
const GAME_KEYS: Record<GameButton, string> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', confirm: 'Enter', back: 'Backspace' }
/** everything a game's menu has to itself while it is open */
export const MENU_CONTROLS: readonly string[] = [...Object.values(GAME_PAD), ...Object.values(GAME_KEYS)]

/** the free camera's sticks: move in the camera's horizontal frame, look about the camera */
export interface FlyRead {
  fwd: number
  side: number
  up: number
  lookYaw: number
  lookPitch: number
}

/** the keys, with an edge set and `onAny` for BindingCapture; `KeyDownSource`-shaped */
export class KeyTracker {
  readonly down = new Set<string>()
  private edges = new Set<string>()
  private frameEdges = new Set<string>()
  lastCode = ''
  onAny: ((code: string) => void) | null = null

  attach(target: Window): void {
    target.addEventListener('keydown', this.onKeyDown)
    target.addEventListener('keyup', this.onKeyUp)
    target.addEventListener('blur', this.onBlur)
  }

  detach(target: Window): void {
    target.removeEventListener('keydown', this.onKeyDown)
    target.removeEventListener('keyup', this.onKeyUp)
    target.removeEventListener('blur', this.onBlur)
  }

  isDown(code: string): boolean {
    return this.down.has(code)
  }

  wasPressed(code: string): boolean {
    return this.edges.has(code) || this.frameEdges.has(code)
  }

  beginFrame(): void {
    this.frameEdges.clear()
  }

  /** any key went down this frame */
  get anyEdge(): boolean {
    return this.edges.size > 0 || this.frameEdges.size > 0
  }

  endFrame(): void {
    for (const c of this.edges) this.frameEdges.add(c)
    this.edges.clear()
  }

  /** a press from somewhere other than the DOM — a test, or the touch pads */
  press(code: string): void {
    if (!this.down.has(code)) {
      this.edges.add(code)
      this.lastCode = code
      this.onAny?.(code)
    }
    this.down.add(code)
  }

  release(code: string): void {
    this.down.delete(code)
  }

  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat || typing(e.target)) return
    this.press(e.code)
  }
  private readonly onKeyUp = (e: KeyboardEvent) => this.release(e.code)
  private readonly onBlur = () => this.down.clear()
}

/** True when the keystroke belongs to a text field, and the game should keep its hands off. */
export function typing(target: EventTarget | null): boolean {
  const t = target as HTMLElement | null
  if (!t || !t.tagName) return false
  if (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable) return true
  if (t.tagName === 'INPUT') return (t as HTMLInputElement).type !== 'range' && (t as HTMLInputElement).type !== 'checkbox'
  return false
}

/** s the stick is at rest before running is over */
const REST_S = 0.2

export class GameInput {
  readonly keyboard = new KeyTracker()
  readonly gamepad = new GamepadSource()
  readonly haptics: Haptics
  readonly ui: UiEdges = makeUiEdges()
  keys: KeyBindings
  pad: PadBindings
  /** the pad is read at all (Settings → Controls) */
  gamepadEnabled = true
  /** the menus are up: the pedals read zero and the hotkeys do not fire */
  suppressGameplay = false
  /** frames to ignore after a rebind, so the key that finished it is not also played */
  swallowFrames = 0
  private menuRepeat = 0
  private lastMenuDir = 0
  /** this frame's presses are not to be played: a rebind has only just taken one */
  private swallowed = false
  /** the last thing touched was the pad: signs on screen name its buttons */
  onPad = false
  /**
   * Keys that were already down when the menu opened. W is the throttle and also "menu up", so
   * pausing with the pedal floored had the cursor jump to the bottom of the menu before the
   * finger came off. A key held from before the menu is ignored by the menu until released.
   */
  private stale = new Set<string>()

  constructor(keys: KeyBindings, pad: PadBindings) {
    this.keys = keys
    this.pad = pad
    this.haptics = new Haptics(this.gamepad)
  }

  attach(target: Window): void {
    this.keyboard.attach(target)
    this.gamepad.attach(target)
  }

  detach(target: Window): void {
    this.keyboard.detach(target)
    this.gamepad.detach(target)
  }

  /**
   * The pad's menu directions — the D-pad buttons and the left stick's four halves — that have been
   * seen AT REST since the menu opened. A direction moves the menu only once it is in here: a stick
   * held when the menu opened, an axis that has never come home (an uninitialised or misread one),
   * or a hat stuck on a direction can never scroll it. Rich, 2026-10-08: "make sure menu scrolls are
   * 100% on purpose and not an artifact."
   */
  private padArmed = new Set<string>()

  /*
   * WHO HAS A BUTTON. While something claims a key or a pad button, no action hears it; `game()` still
   * does. When the claim ends a button that is down stays nobody's until it is let go, so the A that
   * chose from a menu is not also the handbrake.
   */
  private readonly claims = new Map<string, ReadonlySet<string>>()
  private readonly lingering = new Set<string>()
  claim(who: string, codes: readonly string[] | null): void {
    const was = this.claims.get(who)
    if (!codes) {
      if (!was) return
      this.claims.delete(who)
      for (const c of was) if (this.isDown(c)) this.lingering.add(c)
      return
    }
    if (was && was.size === codes.length && codes.every((c) => was.has(c))) return
    this.claims.set(who, new Set(codes))
    this.gameHeld = null
  }
  claimed(code: string): boolean {
    if (this.lingering.has(code)) return true
    for (const s of this.claims.values()) if (s.has(code)) return true
    return false
  }
  /** a key code or a pad binding, whoever it belongs to */
  isDown(code: string): boolean { return /^[ab]\d/.test(code) ? this.gamepadEnabled && this.gamepad.down(code) : this.keyboard.isDown(code) }
  wentDown(code: string): boolean { return !this.swallowed && (/^[ab]\d/.test(code) ? this.gamepadEnabled && this.gamepad.pressed(code) : this.keyboard.wasPressed(code)) }

  /**
   * RUNNING, for what is on its own feet: a press of `run` switches it on and the next one off. It ends
   * by itself once the stick has been at rest for a moment, which is long enough to turn about in and too
   * short to set off again at a run, and as soon as the player is in something else (`intent`, `drive`).
   */
  running = false
  private rested = 0
  private pollRun(dt: number): void {
    if (!this.suppressGameplay && (this.keyPressed('run') || this.padPressed('run'))) { this.running = !this.running; this.rested = 0 }
    const gp = this.gamepad, pad = this.gamepadEnabled && gp.connected
    const going = (['throttle', 'brake', 'steerLeft', 'steerRight'] as const).some((a) => this.keyDown(a)) || this.padValue('steerLeft') > 0.1 || this.padValue('steerRight') > 0.1
      || (pad && Math.max(gp.value('a1-'), gp.value('a1+')) > 0.1)
    this.rested = going ? 0 : this.rested + dt
    if (this.rested > REST_S) this.running = false
  }

  private readonly gameNow = new Set<GameButton>()
  private gameHeld: GameButton | null = null
  private gameRepeat = 0
  /** what a game hears this frame. Up and down repeat while they are held; `keys` too, while its menu is open */
  game(): ReadonlySet<GameButton> { return this.gameNow }
  private pollGame(dt: number): void {
    this.gameNow.clear()
    if (this.suppressGameplay || this.swallowed) { this.gameHeld = null; return }
    const keys = this.claims.has('menu')
    for (const b of Object.keys(GAME_PAD) as GameButton[]) {
      if (!this.wentDown(GAME_PAD[b]) && !(keys && this.wentDown(GAME_KEYS[b]))) continue
      this.gameNow.add(b)
      if (b === 'up' || b === 'down') { this.gameHeld = b; this.gameRepeat = 0.38 }
    }
    const h = this.gameHeld
    if (!h) return
    if (!this.isDown(GAME_PAD[h]) && !(keys && this.isDown(GAME_KEYS[h]))) { this.gameHeld = null; return }
    if (this.gameNow.has(h)) return
    this.gameRepeat -= dt
    if (this.gameRepeat <= 0) { this.gameNow.add(h); this.gameRepeat = 0.11 }
  }

  /** the menu just opened: whatever is held now is not a menu key until it is let go */
  menuOpened(): void {
    this.stale = new Set(this.keyboard.down)
    this.padArmed.clear()
  }

  /** the action a key code is bound to, if any — what the keydown switch asks */
  actionOf(code: string, opts: { driving?: boolean; scheme?: Scheme | null } = {}): Action | null {
    const hits: Action[] = []
    const own = opts.scheme ? SCHEME_ACTIONS[opts.scheme] : []
    for (const [a, codes] of Object.entries(this.keys)) if (codes.includes(code)) {
      if (own.includes(a as Action)) return this.claimed(code) ? null : a as Action
      if (!MODE_ACTIONS.includes(a as Action)) hits.push(a as Action)
    }
    if (hits.length === 0 || this.claimed(code)) return null
    if (hits.length === 1) return hits[0]
    // a key bound to both fire and interface: fire from the seat, hide the chrome from the air
    if (hits.includes('fire') && hits.includes('interface')) return opts.driving ? 'fire' : 'interface'
    return hits[0]
  }

  private keyDown(a: Action): boolean {
    for (const c of this.keys[a] ?? []) if (this.keyboard.isDown(c) && !this.claimed(c)) return true
    return false
  }
  private keyPressed(a: Action): boolean {
    for (const c of this.keys[a] ?? []) if (this.keyboard.wasPressed(c) && !this.claimed(c)) return true
    return false
  }
  private padValue(a: Action): number {
    if (!this.gamepadEnabled) return 0
    let v = 0
    for (const b of this.pad[a] ?? []) if (!this.claimed(b)) v = Math.max(v, this.gamepad.value(b))
    return v
  }
  private padPressed(a: Action, but?: ReadonlySet<string>): boolean {
    if (!this.gamepadEnabled || this.swallowed) return false
    for (const b of this.pad[a] ?? []) if (this.gamepad.pressed(b) && !this.claimed(b) && !but?.has(b)) return true
    return false
  }

  /** Once a frame, before anything reads. `dt` drives the menu auto-repeat. */
  poll(dt: number): void {
    const gp = this.gamepad
    this.keyboard.beginFrame()
    if (this.gamepadEnabled) gp.poll()
    const ui = this.ui
    const padOn = this.gamepadEnabled && gp.connected

    this.swallowed = false
    for (const c of this.lingering) if (!this.isDown(c)) this.lingering.delete(c)
    if (gp.lastPressed && padOn) this.onPad = true
    else if (this.keyboard.anyEdge || !padOn) this.onPad = false

    // Escape is the keyboard's pause and it arrives by DOM event (main.ts), where the shell's own
    // Escape — close the dialog, close the drawer — has already had its capture-phase say. Only
    // the pad's pause comes through here.
    ui.pause = padOn && this.padPressed('pause')
    ui.confirm = this.keyPressed('confirm') || this.keyboard.wasPressed('Space') || (padOn && (this.pad.confirm ?? []).some((b) => gp.pressed(b)))
    ui.back = this.keyboard.wasPressed('Backspace') || (padOn && gp.pressed('b1'))
    ui.any = this.keyboard.anyEdge || gp.lastPressed !== ''

    /*
     * A TAP IS A STEP; A HOLD IS PACED. Each distinct press moves the cursor once, at once, whatever
     * the repeat timer says — and only a key that stays down is paced (0.35 s, then every 0.12 s).
     * Measured the other way round at 1.5 frames a second under software GL: taps landed as edges
     * but the repeat window ate all but one in four, and a cursor that moves once per two seconds
     * of pressing is a menu that does not work on a slow machine.
     */
    const kb = this.keyboard
    for (const c of this.stale) if (!kb.isDown(c)) this.stale.delete(c)
    // arm each pad direction the moment it is seen at rest; a direction never seen at rest stays dead
    if (padOn) {
      for (const b of ['b12', 'b13', 'b14', 'b15']) if (!gp.down(b)) this.padArmed.add(b)
      for (const a of ['a0+', 'a0-', 'a1+', 'a1-']) if (gp.value(a) < 0.25) this.padArmed.add(a)
    } else this.padArmed.clear()
    const armed = (k: string) => this.padArmed.has(k)
    const tap = (code: string, pad: string) => kb.wasPressed(code) || (padOn && armed(pad) && gp.pressed(pad))
    const held = (code: string, pad: string, axis: string) =>
      (kb.isDown(code) && !this.stale.has(code)) || (padOn && ((armed(axis) && gp.value(axis) > 0.5) || (armed(pad) && gp.down(pad))))
    const tapY = (tap('ArrowDown', 'b13') || tap('KeyS', 'b13') ? 1 : 0) - (tap('ArrowUp', 'b12') || tap('KeyW', 'b12') ? 1 : 0)
    const tapX = (tap('ArrowRight', 'b15') || tap('KeyD', 'b15') ? 1 : 0) - (tap('ArrowLeft', 'b14') || tap('KeyA', 'b14') ? 1 : 0)
    const holdY = (held('ArrowDown', 'b13', 'a1+') || held('KeyS', 'b13', 'a1+') ? 1 : 0) - (held('ArrowUp', 'b12', 'a1-') || held('KeyW', 'b12', 'a1-') ? 1 : 0)
    const holdX = (held('ArrowRight', 'b15', 'a0+') || held('KeyD', 'b15', 'a0+') ? 1 : 0) - (held('ArrowLeft', 'b14', 'a0-') || held('KeyA', 'b14', 'a0-') ? 1 : 0)
    ui.menuUp = ui.menuDown = ui.menuLeft = ui.menuRight = false
    const tapDir = tapY * 2 + tapX
    const holdDir = holdY * 2 + holdX
    if (tapDir !== 0) {
      ui.menuDown = tapY > 0
      ui.menuUp = tapY < 0
      ui.menuRight = tapX > 0
      ui.menuLeft = tapX < 0
      this.menuRepeat = 0.35
      this.lastMenuDir = holdDir
    } else if (holdDir !== 0) {
      if (holdDir !== this.lastMenuDir) this.menuRepeat = 0
      if (this.menuRepeat <= 0) {
        ui.menuDown = holdY > 0
        ui.menuUp = holdY < 0
        ui.menuRight = holdX > 0
        ui.menuLeft = holdX < 0
        this.menuRepeat = 0.12
      }
      this.menuRepeat -= dt
      this.lastMenuDir = holdDir
    } else {
      this.menuRepeat = 0
      this.lastMenuDir = 0
    }

    if (this.swallowFrames > 0) {
      this.swallowFrames--
      ui.pause = ui.confirm = ui.back = ui.any = false
      ui.menuUp = ui.menuDown = ui.menuLeft = ui.menuRight = false
      this.swallowed = true
    }
    this.pollGame(dt)
    this.pollRun(dt)
    this.keyboard.endFrame()
  }

  /** the action is held right now, key or pad — the machine gun's trigger */
  held(a: Action): boolean {
    return !this.suppressGameplay && (this.keyDown(a) || this.padValue(a) > 0.5)
  }

  /** the action went down this frame, key or pad; `but` are pad buttons spoken for */
  tapped(a: Action, but?: ReadonlySet<string>): boolean {
    return !this.suppressGameplay && (this.keyPressed(a) || this.padPressed(a, but))
  }

  /** a pad button bound to this action went down this frame (keyboard hotkeys arrive by event); `but` are spoken for */
  padHotkey(a: Action, but?: ReadonlySet<string>): boolean {
    return !this.suppressGameplay && this.padPressed(a, but)
  }

  /** the pad buttons a scheme has for its own actions; the blows only while there is anybody to hit */
  ownPad(scheme: Scheme | null | undefined, fighting: boolean, afoot = scheme === 'foot'): ReadonlySet<string> {
    const own = scheme ? [...SCHEME_ACTIONS[scheme], ...(afoot ? WALK_ACTIONS : [])] : []
    return new Set(own.filter((a) => fighting || !FIGHT_ACTIONS.includes(a)).flatMap((a) => this.pad[a] ?? []))
  }

  /** held, where some of the keys are the scheme's own for something else: Space is a hop on a bicycle and no trigger */
  heldBeside(a: Action, scheme: Scheme): boolean {
    if (this.suppressGameplay) return false
    const taken = new Set(SCHEME_ACTIONS[scheme].flatMap((o) => this.keys[o] ?? []))
    return (this.keys[a] ?? []).some((c) => !taken.has(c) && !this.claimed(c) && this.keyboard.isDown(c)) || this.padValue(a) > 0.5
  }

  /** the pedals this frame: keys or pad, whichever is further */
  drive(): DriveRead {
    this.running = false
    if (this.suppressGameplay) return { steer: 0, throttle: 0, brake: 0, handbrake: false }
    let steer = 0
    if (this.keyDown('steerLeft')) steer -= 1
    if (this.keyDown('steerRight')) steer += 1
    steer += this.padValue('steerRight') - this.padValue('steerLeft')
    return {
      steer: Math.max(-1, Math.min(1, steer)),
      throttle: Math.max(this.keyDown('throttle') ? 1 : 0, this.padValue('throttle')),
      brake: Math.max(this.keyDown('brake') ? 1 : 0, this.padValue('brake')),
      handbrake: this.keyDown('handbrake') || this.padValue('handbrake') > 0.5,
    }
  }

  /**
   * What the player is asking of the mode they are in (game/modes): the same actions as the car
   * where they mean the same thing, and the mode's own keys first where one key is two things.
   * `afoot`: it is on its own feet, whatever else it can do (`ModePlayer.afoot`).
   */
  intent(scheme: Scheme, afoot = scheme === 'foot'): Intent {
    if (!afoot) this.running = false
    if (this.suppressGameplay || scheme === 'car') return { ...STILL }
    const own = SCHEME_ACTIONS[scheme]
    const taken = new Set(own.flatMap((a) => this.keys[a] ?? []))
    const key = (a: Action) => ((this.keys[a] ?? []).some((c) => (own.includes(a) || !taken.has(c)) && !this.claimed(c) && this.keyboard.isDown(c)) ? 1 : 0)
    const axis = (plus: Action, minus: Action) => clamp1(key(plus) - key(minus) + this.padValue(plus) - this.padValue(minus))
    const on = (a: Action) => own.includes(a) && (key(a) > 0 || this.padValue(a) > 0.5)
    const gp = this.gamepad, pad = this.gamepadEnabled && gp.connected
    // the stick's other axis has no binding of its own, like the right stick's look
    const stickY = pad ? gp.value('a1-') - gp.value('a1+') : 0
    const keys = key('throttle') - key('brake')
    const pedals = this.padValue('throttle') - this.padValue('brake')
    const out: Intent = { ...STILL, side: axis('steerRight', 'steerLeft'), boost: on('sprint'), jump: on('jump') }
    if (own.includes('turnLeft')) out.turn = axis('turnRight', 'turnLeft')
    if (own.includes('yawLeft')) {
      out.turn = axis('yawRight', 'yawLeft')
      // the shoulders are the pedals here, so the pad's haste is elsewhere: A for what hovers (the trigger is
      // already up), the trigger to the floor for what has wings
      const floored = this.padValue('throttle') > 0.92
      out.boost = on('sprint') || (scheme === 'rotor' ? this.padValue('jump') > 0.5 : !afoot && floored)
      if (scheme === 'rotor') out.jump = key('jump') > 0
      out.stunt = on('stunt')
    }
    if (scheme === 'foot') out.fwd = clamp1(keys + stickY)
    else if (scheme === 'ground' || scheme === 'boat') {
      out.fwd = clamp1(keys + pedals)
      // the trigger to the floor is all it has: the shoulder button holds a gun and is never a second throttle
      out.boost ||= this.padValue('throttle') > 0.92
    }
    else {
      const nose = axis('noseUp', 'noseDown')
      out.strafe = axis('rollRight', 'rollLeft')
      out.lift = axis('rise', 'sink')
      if (scheme === 'rotor') {
        out.fwd = clamp1(keys + stickY - nose)
        // the pad's stick is the cyclic, both ways; the shoulder buttons are the pedals
        out.side = clamp1(key('steerRight') - key('steerLeft'))
        out.strafe = clamp1(out.strafe + this.padValue('steerRight') - this.padValue('steerLeft'))
        out.lift = clamp1(out.lift + pedals)
      } else {
        // standing, the stick walks it
        out.fwd = clamp1(keys + pedals + (afoot ? stickY : 0))
        // a stick: forward is down
        out.nose = clamp1(nose - stickY)
      }
    }
    if (afoot && this.running) out.boost = true
    return out
  }

  /**
   * The pad in the air: left stick moves, right stick looks, the triggers climb and descend. The
   * keyboard's share of this is fly.ts's own, unchanged.
   */
  fly(): FlyRead {
    const gp = this.gamepad
    if (this.suppressGameplay || !this.gamepadEnabled || !gp.connected) return { fwd: 0, side: 0, up: 0, lookYaw: 0, lookPitch: 0 }
    return {
      fwd: gp.value('a1-') - gp.value('a1+'),
      side: gp.value('a0+') - gp.value('a0-'),
      up: gp.value('b7') - gp.value('b6'),
      lookYaw: gp.value('a2+') - gp.value('a2-'),
      lookPitch: gp.value('a3+') - gp.value('a3-'),
    }
  }

  /**
   * The right stick in the car: a look round it. Not a binding — the right stick is the look on
   * every pad ever made, and a rebinding row for it would only be a way to break it. Dead-zoned by
   * the engine's axis shaping; `active` is what the camera springs back on.
   */
  look(): LookRead {
    const gp = this.gamepad
    if (this.suppressGameplay || !this.gamepadEnabled || !gp.connected) return { x: 0, y: 0, active: false }
    const x = gp.value('a2+') - gp.value('a2-')
    const y = gp.value('a3-') - gp.value('a3+')
    return { x, y, active: Math.abs(x) > 0.02 || Math.abs(y) > 0.02 }
  }

  get padConnected(): boolean {
    return this.gamepadEnabled && this.gamepad.connected
  }
}

const clamp1 = (v: number) => Math.max(-1, Math.min(1, v))
