import { useEffect, useRef, useState } from 'react'
// The fighter jet scene with crashes: hold a dive into the ground and the pilot ejects, comes
// down under a parachute and is picked up by a new jet. It has its own copy of the scene
// (src/lib/eject/scene.ts), so the original component is untouched by anything done here.
import { createScene, DEFAULT_PARAMS } from '../lib/eject/scene'
import type { Scene, SceneParams } from '../lib/eject/scene'
import { createFlameLayer } from '../lib/flame-layer'
import type { FlameLayer } from '../lib/flame-layer'
import { createSound } from '../lib/sound'
import type { Sound } from '../lib/sound'
import { createTutorial, lessonWords } from '../lib/eject/tutorial'
import type { Lesson as Step, Tutorial } from '../lib/eject/tutorial'
import { createPatrol, PATROL_SECONDS } from '../lib/eject/patrol'
import type { FlightContract, ContractResult } from '../lib/eject/patrol'

type Props = Partial<SceneParams> & {
  /** size of one art pixel on screen, in CSS px. 0 picks one that suits the canvas */
  pixelSize?: number
  /** the Tutorial and Intel buttons: a training flight through everything the jet does, and the list of controls */
  showHint?: boolean
  /** the on-screen buttons for phones and tablets (View, Loop, Boost, Gun and Missile): shown on touch screens, always, or never */
  touchControls?: 'auto' | 'on' | 'off'
  /** engine, wind, the crash and the rest: it starts with the first click, touch or key (a browser's rule) */
  sound?: boolean
  /** how loud, 0..1 */
  volume?: number
  /** a few words over the radio as the new jet comes in for the pilot, and once he is aboard */
  radio?: boolean
}

const KEYS = Object.keys(DEFAULT_PARAMS) as (keyof SceneParams)[]

// what is flying the jet: a pointer and keys, fingers and the on-screen buttons, a PlayStation
// controller, or some other game controller
type Input = 'pointer' | 'touch' | 'ps' | 'pad'
const padKind = (id: string): 'ps' | 'pad' => (/054c|dualsense|dualshock|playstation/i.test(id) ? 'ps' : 'pad')

// Intel: what does what, for whatever is flying the jet, in three short lists.
type Lesson = { title: string; rows: [string, string][] }
const lessonsFor = (input: Input, o: { stick: boolean; crash: boolean; armed: boolean; hunted: boolean; ammo: number; missiles: number; reload: number }): Lesson[] => {
  const pad = input === 'ps' || input === 'pad'
  const ps = input !== 'pad'
  const touch = input === 'touch'
  const fly: [string, string][] = pad
    ? [
        ['Turn', 'Left stick'],
        ['Climb / dive', o.stick ? 'Stick back climbs, forward dives' : 'Stick forward climbs, back dives'],
        ['Thrusters', `Hold ${ps ? 'R2' : 'RT'}`],
        ['Change view', ps ? '△' : 'Y'],
        ['Orbit camera', 'Right stick'],
      ]
    : touch
      ? [
          ['Turn', 'Drag the left on-screen stick'],
          ['Climb / dive', o.stick ? 'Drag down to climb, up to dive' : 'Drag up to climb, down to dive'],
          ['Thrusters', 'Hold Boost'],
          ['Change view', 'View'],
          ['Orbit camera', 'Drag the game view'],
        ]
      : [
          ['Turn', 'A / D'],
          ['Climb / dive', o.stick ? 'S climbs, W dives' : 'W climbs, S dives'],
          ['Thrusters', 'Hold I'],
          ['Change view', 'O'],
          ['Orbit camera', 'Arrow keys or drag with the left mouse button'],
        ]
  const tricks: [string, string][] = [
    ['Roll', pad ? (ps ? '✕' : 'A') : touch ? 'Tap Roll' : 'L'],
    ['Back flip', 'Full climb with thrusters, held'],
    ['Front flip', 'Full dive with thrusters, held. Needs height.'],
    ['Loop, flown for you', pad ? (ps ? 'L1 back · R1 forward' : 'LB back · RB forward') : touch ? 'Loop' : 'U back · M forward'],
  ]
  if (o.crash) tricks.push(['Eject', 'Hold a dive into the ground, thrusters off'])
  const fight: [string, string][] = [
    ['Cannon', pad ? (ps ? 'Hold □' : 'Hold X') : touch ? 'Hold Gun' : 'Hold J or right mouse'],
    ['Lock on', 'Keep an enemy ahead until the box turns red'],
    ['Missile', pad ? (ps ? '○' : 'B') : touch ? 'Missile' : 'K'],
  ]
  if (o.hunted) {
    fight.push(['Dodge a missile', 'Roll as the two rings meet'])
    fight.push(['Counter', `Missile straight after a dodge fires three${o.missiles > 0 ? ', and costs none' : ''}`])
  }
  if (o.ammo > 0 || o.missiles > 0) {
    const load = [o.ammo > 0 ? `${Math.round(o.ammo)} rounds` : '', o.missiles > 0 ? `${Math.round(o.missiles)} missiles` : ''].filter(Boolean).join(', ')
    fight.push(['Ammo', `${load}. Run out and it takes ${+o.reload.toFixed(1)} s to reload`])
  }
  const out: Lesson[] = [{ title: 'Fly', rows: fly }, { title: 'Tricks', rows: tricks }]
  if (o.armed) out.push({ title: 'Fight', rows: fight })
  return out
}

// keys that fly the jet: turn, climb / dive and the thrusters
const FLY: Record<string, 'left' | 'right' | 'up' | 'down' | 'boost'> = {
  KeyA: 'left',
  KeyD: 'right',
  KeyW: 'up',
  KeyS: 'down',
  KeyI: 'boost',
  ShiftLeft: 'boost', ShiftRight: 'boost',
  TouchBoost: 'boost', // the on-screen Boost button counts as a key held down
}

const BASE_MODES = [
  { id: 'free', name: '自由模式', detail: '自由飛行、空戰或挑戰島嶼巡航', attackLimit: null },
  { id: 'easy', name: '簡單計時模式', detail: '敵機停火，計時擊落 10 架', attackLimit: 0 },
] as const
const ADVANCED_MODES = [
  { id: 'advanced-1', name: '進階計時 · 初階', detail: '最多 1 架敵機同時開火', attackLimit: 1 },
  { id: 'advanced-2', name: '進階計時 · 中階', detail: '最多 2 架敵機同時開火', attackLimit: 2 },
  { id: 'advanced-3', name: '進階計時 · 高階', detail: '最多 3 架敵機同時開火', attackLimit: 3 },
] as const
type GameMode = typeof BASE_MODES[number] | typeof ADVANCED_MODES[number]
const TIMED_TARGET = 10

function formatRunTime(ms: number) {
  const ticks = Math.floor(ms / 10)
  return `${String(Math.floor(ticks / 6000)).padStart(2, '0')}:${String(Math.floor(ticks / 100) % 60).padStart(2, '0')}.${String(ticks % 100).padStart(2, '0')}`
}

export default function FighterJetEject(props: Props) {
  const [mode, setMode] = useState<GameMode | null>(null)
  const [round, setRound] = useState(0)
  const [advancedMenu, setAdvancedMenu] = useState(false)
  const menuList = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (mode || !navigator.getGamepads) return
    let frame = 0
    let previous = 0
    let confirmed = round > 0
    const poll = () => {
      let pads: ReturnType<typeof navigator.getGamepads>
      try { pads = navigator.getGamepads() } catch { return }
      const pad = Array.from(pads).find((candidate) => candidate?.connected)
      const buttons = menuList.current?.querySelectorAll('button')
      if (pad && buttons?.length) {
        const axis = pad.axes[1] ?? 0
        const direction = pad.buttons[12]?.pressed || axis < -0.5 ? -1
          : pad.buttons[13]?.pressed || axis > 0.5 ? 1 : 0
        const selected = Array.from(buttons).findIndex((button) => button === document.activeElement)
        if (direction && direction !== previous) {
          const index = selected < 0 ? (direction > 0 ? 0 : buttons.length - 1)
            : (selected + direction + buttons.length) % buttons.length
          buttons[index].focus()
        }
        if (pad.buttons[0]?.pressed && !confirmed) buttons[Math.max(0, selected)].click()
        confirmed = !!pad.buttons[0]?.pressed
        previous = direction
      }
      frame = requestAnimationFrame(poll)
    }
    frame = requestAnimationFrame(poll)
    return () => cancelAnimationFrame(frame)
  }, [mode, round])

  if (!mode) {
    return (
      <main className="game-mode-screen" aria-labelledby="mode-title">
        <section className="game-mode-card">
          <h1 id="mode-title">{advancedMenu ? "進階計時模式" : "島嶼巡航"}</h1>
          <p className="trial-screenshot">計時挑戰從開局開始，暫停時間也會計入成績。</p>
          <div className="game-mode-list" ref={menuList}>
            {(advancedMenu ? ADVANCED_MODES : BASE_MODES).map((option) => (
              <button key={option.id} type="button" onClick={() => setMode(option)}>
                <strong>{option.name}</strong>
                <span>{option.detail}</span>
              </button>
            ))}
            {advancedMenu ? (
              <button type="button" onClick={() => setAdvancedMenu(false)}>回模式選單</button>
            ) : (
              <button type="button" onClick={() => setAdvancedMenu(true)}>
                <strong>進階計時模式</strong>
                <span>選擇初階、中階或高階</span>
              </button>
            )}
          </div>
        </section>
      </main>
    )
  }

  return <FighterFlight key={round} {...props} mode={mode}
    exitMode={() => { setMode(null); setAdvancedMenu(false); setRound((value) => value + 1) }}
    retryMode={() => setRound((value) => value + 1)} />
}

export { StationFlight } from './station-flight'
export type { StationFlightProps, StationSessionInfo } from './station-flight'

function FighterFlight({ mode, exitMode, retryMode, station, pixelSize = 0, showHint = true, touchControls = 'auto', sound = true, volume = 0.6, radio = true, ...rest }: Props & { mode: GameMode; exitMode: () => void; retryMode: () => void; station?: { contract?: FlightContract; onReturn: (result: ContractResult) => void } }) {
  // the sound waits for a click, a touch or a key before it may start
  const soundRef = useRef<Sound | null>(null)
  const wake = () => {
    const s = soundRef.current
    if (!s) return
    s.unlock()
  }
  const wakeRef = useRef(wake)
  wakeRef.current = wake
  // true where the graphics card cannot draw the smooth flames: they are drawn in pixels instead
  const [noFire, setNoFire] = useState(false)
  // true on a phone or tablet: its main pointer is a finger, or a finger has touched the scene
  const [fingerScreen, setFingerScreen] = useState(false)
  useEffect(() => {
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) setFingerScreen(true)
  }, [])
  const buttons = touchControls === 'on' || (touchControls === 'auto' && fingerScreen)
  const buttonsRef = useRef(buttons)
  buttonsRef.current = buttons
  const [boosting, setBoosting] = useState(false)
  const [shooting, setShooting] = useState(false) // the on-screen Gun button is held
  const [kills, setKills] = useState(0) // enemies shot down
  const killsRef = useRef(0)
  const [aircraftLost, setAircraftLost] = useState(0)
  const aircraftLostRef = useRef(0)
  const [hull, setHull] = useState<[number, number]>([1, 1]) // hits the jet will still take, of how many
  const hullRef = useRef(-1)
  const enemyHealthRef = useRef('')
  const [enemyHealth, setEnemyHealth] = useState<{
    planes: { id: number; hp: number; targeting: boolean; locked: boolean }[]
    max: number
  }>({ planes: [], max: 1 })
  // what is left to fire: rounds and missiles (max 0: no limit), and how far through reloading each is (0: it is not)
  const [ammo, setAmmo] = useState({ rounds: 0, roundsMax: 0, gunLoad: 0, missiles: 0, missilesMax: 0, missileLoad: 0 })
  const ammoRef = useRef('')
  // a word in the middle of the frame for a moment: a missile thrown off, a counter-attack made
  const [note, setNote] = useState<{ n: number; text: string; sub: string } | null>(null)
  const evadesRef = useRef(0)
  const countersRef = useRef(0)
  const noteN = useRef(0)
  // which kind of game controller is flying the jet right now ('' while it is the pointer, keys or fingers)
  const padInputRef = useRef<'' | 'ps' | 'pad'>('')
  const [padInput, setPadInput] = useState<'' | 'ps' | 'pad'>('')
  const [padStatus, setPadStatus] = useState<'waiting' | 'connected' | 'unavailable'>('waiting')
  const pausedRef = useRef(false)
  const pauseMenu = useRef<HTMLDivElement>(null)
  const selectPauseOption = (direction: number) => {
    const buttons = Array.from(pauseMenu.current?.querySelectorAll('button') ?? [])
    if (!buttons.length) return
    const selected = buttons.findIndex((button) => button === document.activeElement)
    const next = selected < 0 ? 0 : (selected + direction + buttons.length) % buttons.length
    buttons[next].focus()
  }
  const [paused, setPaused] = useState(false)
  const timed = mode.id !== 'free'
  const [timeTrial, setTimeTrial] = useState({ elapsed: 0, kills: 0, complete: false })
  const trialFinished = useRef(false)
  const [enemyCeasefire, setEnemyCeasefire] = useState(mode.id === 'easy' || !!station)
  const toggleEnemyCeasefire = () => { if (!timed && !station) setEnemyCeasefire((on) => !on) }
  const togglePause = () => {
    const next = !pausedRef.current
    pausedRef.current = next
    setPaused(next)
    soundRef.current?.pause(next || document.hidden)
    if (next) {
      cameraStickRef.current = { id: -1, x: 0, y: 0 }
      setCameraStick({ x: 0, y: 0 })
    }
    if (!next) wrapRef.current?.focus({ preventScroll: true })
  }
  const padBusyRef = useRef(false) // true while its stick or trigger is being held
  // the pointer, a finger or a key takes over from the controller: the tutorial's words go back to theirs
  const padLetGo = () => {
    if (!padInputRef.current || padBusyRef.current) return
    padInputRef.current = ''
    setPadInput('')
  }
  const padLetGoRef = useRef(padLetGo)
  padLetGoRef.current = padLetGo
  const heldRef = useRef(new Set<string>()) // the flying keys held down (and the Boost button)
  const sendKeysRef = useRef<() => void>(() => {})

  const orbitDrag = useRef<{ id: number; x: number; y: number } | null>(null)

  // props → scene settings (anything left out falls back to its default)
  const params = { ...DEFAULT_PARAMS } as SceneParams
  for (const k of KEYS) {
    const v = (rest as Record<string, unknown>)[k]
    if (v !== undefined && v !== null) (params as unknown as Record<string, unknown>)[k] = v
  }
  if (noFire) params.flameStyle = 'pixel'
  if (timed) {
    params.foeAttackLimit = mode.attackLimit ?? 0
    params.foeFire = params.foeAttackLimit > 0
    params.weapons = true
    params.intro = false
    params.enemies = Math.max(3, params.enemies)
  } else if (enemyCeasefire) {
    params.foeFire = false
  }
  const signature = JSON.stringify(params)

  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const fireRef = useRef<HTMLCanvasElement>(null)
  const sceneRef = useRef<Scene | null>(null)
  const stationResult = useRef<ContractResult>('active')
  const leaveFlight = station ? () => station.onReturn(stationResult.current) : exitMode
  const patrolRef = useRef<ReturnType<typeof createPatrol> | null>(null)
  const [patrol, setPatrol] = useState<ReturnType<ReturnType<typeof createPatrol>['update']> | null>(null)
  const paramsRef = useRef(params)
  const pixelRef = useRef(pixelSize)
  const triggersRef = useRef({ pad: false, mouse: false, touch: false, key: false })
  const soundPropRef = useRef(sound)
  const volumeRef = useRef(volume)
  soundPropRef.current = sound
  volumeRef.current = volume
  const radioRef = useRef(radio)
  radioRef.current = radio
  const layoutRef = useRef<() => void>(() => {})
  // Intel: a list of the controls, opened from its button. The game stands still while it is open.
  const [intel, setIntel] = useState(false)
  const intelRef = useRef(false)
  const cameraStickRef = useRef({ id: -1, x: 0, y: 0 })
  const [cameraStick, setCameraStick] = useState({ x: 0, y: 0 })
  const controlDeck = useRef<HTMLDivElement>(null)
  const stickRef = useRef({ id: -1, x: 0, y: 0 })
  const [stick, setStick] = useState({ x: 0, y: 0 })
  const [lessonFor, setLessonFor] = useState<Input>('pointer') // whose controls it is showing
  const openIntel = (open: boolean) => {
    if (open === intelRef.current) return
    intelRef.current = open
    setIntel(open)
    if (open) {
      setLessonFor(padInputRef.current || (fingerScreen ? 'touch' : 'pointer'))
      // (nothing is left held down behind it)
      triggersRef.current.mouse = false
      triggersRef.current.touch = false
      triggersRef.current.key = false
      setShooting(false)
      sceneRef.current?.setFire(false)
      sceneRef.current?.pointerLeave()
    }
    wrapRef.current?.focus({ preventScroll: true })
  }
  const openIntelRef = useRef(openIntel)
  openIntelRef.current = openIntel
  // The tutorial: a training flight through everything the jet does, a step at a time (see tutorial.ts).
  const tutorialRef = useRef<Tutorial | null>(null)
  const [step, setStep] = useState<Step | null>(null) // the step it is on (null: not running)
  const flyerNow = (): Input => padInputRef.current || (buttonsRef.current ? 'touch' : 'pointer')
  const runTutorial = (run: boolean) => {
    if (timed || station) return
    const t = tutorialRef.current
    if (!t || run === t.on) return
    if (run) {
      openIntelRef.current(false)
      t.setFlyer(flyerNow())
      t.start({ armed: paramsRef.current.weapons, crash: paramsRef.current.crash })
    } else t.stop()
    wrapRef.current?.focus({ preventScroll: true }) // (so that Space is the view again, not this button)
  }
  const runTutorialRef = useRef(runTutorial)
  runTutorialRef.current = runTutorial
  const skipStep = () => {
    tutorialRef.current?.skip()
    wrapRef.current?.focus({ preventScroll: true })
  }
  const startPatrol = () => {
    if (timed || station) return
    const position = sceneRef.current?.flightPosition
    if (!position?.airborne) return
    wake()
    const run = createPatrol(position)
    patrolRef.current = run
    setPatrol(run.update(position, 0))
    wrapRef.current?.focus({ preventScroll: true })
  }
  paramsRef.current = params
  pixelRef.current = pixelSize

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const scene = createScene(paramsRef.current)
    sceneRef.current = scene
    const noise = createSound()
    noise.setOn(soundPropRef.current)
    noise.setVolume(volumeRef.current)
    noise.setRadio(radioRef.current)
    soundRef.current = noise
    const tutor = createTutorial(scene, { change: setStep, chime: (n) => noise.chime(n) })
    tutorialRef.current = tutor
    const onHide = () => noise.pause(document.hidden || pausedRef.current || trialFinished.current)
    document.addEventListener('visibilitychange', onHide)
    let image: ImageData | null = null
    // the smooth flames have a canvas of their own over the picture, at the screen's full sharpness
    const fire = fireRef.current
    let layer: FlameLayer | null = null
    let fireDead = false
    const onFireLost = (e: Event) => {
      e.preventDefault()
      layer = null
      fireDead = true
      setNoFire(true)
    }
    fire?.addEventListener('webglcontextlost', onFireLost)

    const layout = () => {
      const cw = wrap.clientWidth
      const dockHeight = getComputedStyle(wrap).getPropertyValue('--separate-touch-deck').trim() === '1'
        ? controlDeck.current?.offsetHeight ?? 0 : 0
      const ch = Math.max(1, wrap.clientHeight - dockHeight)
      if (!cw || !ch) return
      const auto = Math.min(12, Math.max(2, Math.round(Math.sqrt((cw * ch) / 100000))))
      const px = pixelRef.current > 0 ? Math.round(pixelRef.current) : auto
      const lw = Math.ceil(cw / px)
      const lh = Math.ceil(ch / px)
      if (canvas.width !== lw || canvas.height !== lh) {
        canvas.width = lw
        canvas.height = lh
        scene.resize(lw, lh)
        image = null
      }
      canvas.style.width = lw * px + 'px'
      canvas.style.height = lh * px + 'px'
      canvas.style.left = Math.round((cw - lw * px) / 2) + 'px'
      canvas.style.top = Math.round((ch - lh * px) / 2) + 'px'
      if (fire) {
        const dpr = Math.min(2, window.devicePixelRatio || 1)
        const fw = Math.round(lw * px * dpr)
        const fh = Math.round(lh * px * dpr)
        if (fire.width !== fw || fire.height !== fh) {
          fire.width = fw
          fire.height = fh
        }
        fire.style.width = canvas.style.width
        fire.style.height = canvas.style.height
        fire.style.left = canvas.style.left
        fire.style.top = canvas.style.top
      }
    }
    layoutRef.current = layout
    layout()
    const ro = new ResizeObserver(layout)
    ro.observe(wrap)

    let raf = 0
    let last = performance.now()
    const triggers = triggersRef.current // who is holding the cannon's trigger
    triggers.pad = false
    triggers.mouse = false
    triggers.touch = false
    // A game controller (a PS5 pad, say): the left stick or the D-pad flies, Cross rolls, R2 fires
    // the thrusters as hard as it is squeezed, Triangle changes the view. A controller sends no
    // events when it moves: it is read every frame.
    const pad = { turn: 0, climb: 0, thrust: 0, roll: false, gun: false, missile: false, view: false, back: false, fwd: false, start: false, backButton: false, pauseDirection: 0, skip: false, off: false }
    const padTakes = (kind: 'ps' | 'pad') => {
      if (padInputRef.current === kind) return
      padInputRef.current = kind
      setPadInput(kind)
    }
    let status: typeof padStatus = 'waiting'
    const reportPadStatus = (next: typeof status) => {
      if (status === next) return
      status = next
      setPadStatus(next)
    }
    const readPad = (dt: number) => {
      if (pad.off || !navigator.getGamepads) {
        reportPadStatus('unavailable')
        return
      }
      let gp: Gamepad | null = null
      try {
        const all = navigator.getGamepads()
        for (let i = 0; i < all.length; i++) {
          const g = all[i]
          if (g && g.connected && (!gp || (g.mapping === 'standard' && gp.mapping !== 'standard'))) gp = g
        }
      } catch {
        pad.off = true
        reportPadStatus('unavailable')
        return
      }
      let turn = 0
      let climb = 0
      let thrust = 0
      let roll = false
      let gun = false
      let missile = false
      let view = false
      let back = false
      let fwd = false
      let start = false
      let backButton = false
      let skip = false
      reportPadStatus(gp ? 'connected' : 'waiting')
      if (gp) {
        const g = gp
        const dead = (v: number) => (Math.abs(v) < 0.16 ? 0 : (Math.sign(v) * (Math.abs(v) - 0.16)) / 0.84)
        const button = (i: number) => {
          const b = g.buttons[i]
          return b ? b.value || (b.pressed ? 1 : 0) : 0
        }
        // left stick, plus the D-pad; stick up counts as the Up key (the scene decides what Up does)
        turn = dead(g.axes[0] || 0) + (button(15) > 0.5 ? 1 : 0) - (button(14) > 0.5 ? 1 : 0)
        climb = -dead(g.axes[1] || 0) + (button(12) > 0.5 ? 1 : 0) - (button(13) > 0.5 ? 1 : 0)
        const cameraX = dead(g.axes[2] || 0)
        const cameraY = dead(g.axes[3] || 0)
        if ((cameraX || cameraY) && !pausedRef.current && !intelRef.current) {
          padTakes(padKind(g.id))
          scene.orbitCamera(-cameraX * dt * 2.4, cameraY * dt * 1.7)
        }
        thrust = button(7) < 0.06 ? 0 : button(7) // R2
        roll = button(0) > 0.5 // Cross
        missile = button(1) > 0.5 // Circle: a missile
        gun = button(2) > 0.5 // Square: the cannon, for as long as it is held
        view = button(3) > 0.5 // Triangle
        back = button(4) > 0.5 // L1: a loop back over the top
        fwd = button(5) > 0.5 // R1: a loop forward and under
        start = button(9) > 0.5 // Start (Menu on newer controllers): pause/resume
        backButton = button(8) > 0.5 // Back (View on newer controllers): enemy ceasefire
        skip = button(11) > 0.5 // the right stick, pressed in: on to its next step
        if (turn || climb || thrust || roll || gun || missile || view || back || fwd || start || backButton || skip) padTakes(padKind(g.id))
        if (!pausedRef.current && (turn || climb || thrust || roll || gun || missile || view || back || fwd || start || backButton || skip)) wakeRef.current()
      }
      const wasPaused = pausedRef.current
      const startPressed = start && !pad.start
      if (startPressed) {
        if (intelRef.current) openIntelRef.current(false)
        togglePause()
      }
      if (backButton && !pad.backButton) toggleEnemyCeasefire()
      pad.backButton = backButton
      if (skip && !pad.skip && !intelRef.current && !pausedRef.current) {
        if (tutor.on) tutor.skip()
        else startPatrol()
      }
      pad.start = start
      pad.skip = skip
      if (pausedRef.current && wasPaused && !startPressed) {
        const direction = climb > 0.4 || turn < -0.4 ? -1 : climb < -0.4 || turn > 0.4 ? 1 : 0
        if (direction && direction !== pad.pauseDirection) selectPauseOption(direction)
        pad.pauseDirection = direction
        if (roll && !pad.roll) {
          const menu = pauseMenu.current
          const focused = document.activeElement
          const option = focused instanceof HTMLButtonElement && menu?.contains(focused)
            ? focused : menu?.querySelector('button')
          option?.click()
        }
      } else {
        pad.pauseDirection = 0
      }
      if (intelRef.current || pausedRef.current || wasPaused) {
        // (the game is standing still: the buttons do nothing until it is shut again)
        pad.roll = roll
        pad.missile = missile
        pad.view = view
        pad.back = back
        pad.fwd = fwd
        return
      }
      if (roll && !pad.roll) scene.roll()
      if (missile && !pad.missile) scene.missile()
      if (back && !pad.back) scene.loop(1)
      if (fwd && !pad.fwd) scene.loop(-1)
      if (gun !== pad.gun) { triggers.pad = gun; scene.setFire(triggers.pad || triggers.mouse || triggers.touch || triggers.key) }
      if (view && !pad.view) scene.toggleView()
      const changed = turn !== pad.turn || climb !== pad.climb || thrust !== pad.thrust
      pad.turn = turn
      pad.climb = climb
      pad.thrust = thrust
      pad.roll = roll
      pad.gun = gun
      pad.missile = missile
      pad.back = back
      pad.fwd = fwd
      pad.view = view
      padBusyRef.current = turn !== 0 || climb !== 0 || thrust !== 0
      // (sent every frame while the stick is held, so a nudge of the mouse cannot take the jet away)
      if (changed || turn !== 0 || climb !== 0) sendKeys()
    }
    const onPadOn = (e: GamepadEvent) => padTakes(padKind(e.gamepad.id))
    const onPadOff = () => {
      padBusyRef.current = false
      padLetGoRef.current()
    }
    window.addEventListener('gamepadconnected', onPadOn)
    window.addEventListener('gamepaddisconnected', onPadOff)

    let patrolReadoutAt = 0
    let patrolProgress = ''
    let trialStartedAt: number | null = null
    let trialDisplayedAt = -Infinity
    let trialDisplayedKills = 0
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
      last = now
      if (!scene.width || trialFinished.current) return
      if (timed) trialStartedAt ??= now
      readPad(dt)
      if (!pausedRef.current && !intelRef.current) {
        const horizontal = Number(heldRef.current.has('ArrowLeft')) - Number(heldRef.current.has('ArrowRight'))
        const vertical = Number(heldRef.current.has('ArrowDown')) - Number(heldRef.current.has('ArrowUp'))
        const camera = cameraStickRef.current
        scene.orbitCamera((horizontal - camera.x) * dt * 2.4, (vertical + camera.y) * dt * 1.7)
      }
      if (!intelRef.current && !pausedRef.current) {
        scene.step(dt)
        if (tutor.on) {
          tutor.setFlyer(padInputRef.current || (buttonsRef.current ? 'touch' : 'pointer'))
          tutor.tick(dt)
        }
        if (station?.contract && !patrolRef.current) {
          patrolRef.current = createPatrol(scene.flightPosition)
        }
        const run = patrolRef.current
        if (run && !tutor.on && !document.hidden) {
          const readout = run.update(scene.flightPosition, dt)
          if (station?.contract) stationResult.current = readout.status
          const progress = `${readout.status}|${readout.completed}|${readout.seconds}|${readout.airborne}`
          if (progress !== patrolProgress || (readout.status === 'active' && now >= patrolReadoutAt)) {
            patrolProgress = progress
            patrolReadoutAt = now + 100
            setPatrol(readout)
          }
        }
      }
      if (trialStartedAt !== null) {
        const count = Math.min(scene.kills, TIMED_TARGET)
        const complete = count === TIMED_TARGET
        if (complete || count !== trialDisplayedKills || now - trialDisplayedAt >= 80) {
          setTimeTrial({ elapsed: now - trialStartedAt, kills: count, complete })
          trialDisplayedAt = now
          trialDisplayedKills = count
        }
        if (complete) {
          trialFinished.current = true
          noise.pause(true)
        }
      }
      // what has just happened, and how things stand, for the sound
      const happened = scene.takeSounds()
      for (let i = 0; i < happened.length; i++) noise.play(happened[i])
      noise.update(scene.audio)
      if (scene.kills !== killsRef.current) { killsRef.current = scene.kills; setKills(scene.kills) }
      if (scene.aircraftLost !== aircraftLostRef.current) {
        aircraftLostRef.current = scene.aircraftLost
        setAircraftLost(scene.aircraftLost)
      }
      if (scene.hull !== hullRef.current) { hullRef.current = scene.hull; setHull([scene.hull, scene.hullMax]) }
      const planes = scene.enemyHealth
      const healthKey = planes.map(({ id, hp, targeting, locked }) => `${id}:${hp}:${targeting}:${locked}`).join('|')
      if (healthKey !== enemyHealthRef.current) {
        enemyHealthRef.current = healthKey
        setEnemyHealth({ planes, max: scene.foeHullMax })
      }
      {
        // (the bars of a reload move in twentieths: no more often than that is the readout redrawn)
        const a = scene.ammo
        const gl = Math.ceil(a.gunLoad * 20) / 20
        const ml = Math.ceil(a.missileLoad * 20) / 20
        const sig = `${a.rounds}|${a.roundsMax}|${gl}|${a.missiles}|${a.missilesMax}|${ml}`
        if (sig !== ammoRef.current) {
          ammoRef.current = sig
          setAmmo({ rounds: a.rounds, roundsMax: a.roundsMax, gunLoad: gl, missiles: a.missiles, missilesMax: a.missilesMax, missileLoad: ml })
        }
      }
      if (scene.evades !== evadesRef.current) {
        evadesRef.current = scene.evades
        setNote({ n: ++noteN.current, text: 'Evaded', sub: scene.counterOpen ? 'Missile now for a triple counter' : '' })
      }
      if (scene.counters !== countersRef.current) {
        countersRef.current = scene.counters
        setNote({ n: ++noteN.current, text: 'Counter ×3', sub: '' })
      }
      const bytes = scene.render()
      if (!image) image = new ImageData(bytes as unknown as Uint8ClampedArray<ArrayBuffer>, scene.width, scene.height)
      ctx.putImageData(image, 0, 0)
      // smooth flames, if the scene asked for any this frame
      const flames = scene.flames
      if (fire && flames.count > 0 && !layer && !fireDead) {
        layer = createFlameLayer(fire)
        if (!layer) {
          fireDead = true
          setNoFire(true)
        }
      }
      if (fire && layer) layer.draw(flames.count, flames.data, fire.width / scene.width, now / 1000)
    }
    raf = requestAnimationFrame(frame)

    // Space moves the camera on: overhead → behind the jet → cockpit → overhead;
    // WASD flies the jet and the arrow keys move its camera.
    const held = heldRef.current
    held.clear()
    const sendKeys = () => {
      let turn = 0
      let climb = 0
      let boost = false
      held.forEach((code) => {
        const k = FLY[code]
        if (k === 'left') turn -= 1
        else if (k === 'right') turn += 1
        else if (k === 'up') climb += 1
        else if (k === 'down') climb -= 1
        else if (k === 'boost') boost = true
      })
      const { x, y } = stickRef.current
      scene.setKeys(
        Math.max(-1, Math.min(1, turn + pad.turn + x)),
        Math.max(-1, Math.min(1, climb + pad.climb - y)),
        boost,
        pad.thrust,
      )
    }
    sendKeysRef.current = sendKeys
    const typing = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      return !!el && el !== wrap && (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(el.tagName) || el.isContentEditable)
    }
    const onKey = (e: KeyboardEvent) => {
      if (trialFinished.current) return
      if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.code === 'KeyP') {
          e.preventDefault()
          if (intelRef.current) openIntelRef.current(false)
          togglePause()
          return
        }
        if ((e.code === 'Comma' || e.code === 'KeyC') && !typing(e) && !pausedRef.current && !intelRef.current) {
          scene.recenterCamera()
          return
        }
        if ((e.code === 'Semicolon' || e.code === 'KeyN') && !typing(e)) {
          toggleEnemyCeasefire()
          return
        }
      }
      if (pausedRef.current) {
        if (e.code.startsWith('Arrow')) {
          e.preventDefault()
          if (!e.repeat) selectPauseOption(e.code === 'ArrowUp' || e.code === 'ArrowLeft' ? -1 : 1)
        }
        return
      }
      // I opens intel; I or Escape shuts it (wherever the focus is); while it is open the keys that
      // fly the jet do nothing
      if (intelRef.current) {
        if (e.code === 'Escape' || e.code === 'KeyH') openIntelRef.current(false)
        else if (e.code.startsWith('Arrow')) e.preventDefault()
        return
      }
      if (typing(e)) return
      wakeRef.current()
      padLetGoRef.current()
      const plain = !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey
      if (e.code === 'KeyH' && plain) {
        openIntelRef.current(true)
        return
      }
      // T begins the tutorial, or ends it (so does Escape); Enter skips the step it is on
      if ((e.code === 'KeyT' && plain) || (e.code === 'Escape' && tutor.on)) {
        runTutorialRef.current(!tutor.on)
        return
      }
      if (e.code === 'Enter' && plain && tutor.on) {
        tutor.skip()
        return
      }
      if ((e.code === 'Period' || e.code === 'Enter') && plain) {
        startPatrol()
        return
      }
      if ((e.code === 'KeyL' || e.code === 'KeyR') && plain) {
        scene.roll()
        return
      }
      if (e.code === 'KeyJ' && plain) {
        triggers.key = true
        scene.setFire(true)
        return
      }
      if (e.code === 'KeyO' || e.code === 'Space') {
        e.preventDefault()
        if (e.repeat) return
        scene.toggleView()
        return
      }
      // U loops back over the top; M loops forward and under.
      if ((['KeyU', 'KeyM', 'KeyF', 'KeyG'].includes(e.code)) && plain) {
        scene.loop(e.code === 'KeyM' || e.code === 'KeyG' ? -1 : 1)
        return
      }
      if (e.code === 'KeyK' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        scene.missile() // (held, they go one after another)
        return
      }
      if ((FLY[e.code] || e.code.startsWith('Arrow')) && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.code.startsWith('Arrow')) e.preventDefault()
        held.add(e.code)
        sendKeys()
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'KeyJ') {
        triggers.key = false
        scene.setFire(triggers.pad || triggers.mouse || triggers.touch)
      }
      if (held.delete(e.code)) sendKeys()
    }
    const onBlur = () => {
      triggers.mouse = false
      triggers.touch = false
      triggers.key = false
      scene.setFire(triggers.pad)
      cameraStickRef.current = { id: -1, x: 0, y: 0 }
      setCameraStick({ x: 0, y: 0 })
      stickRef.current = { id: -1, x: 0, y: 0 }
      setStick({ x: 0, y: 0 })
      held.clear()
      sendKeys()
      setBoosting(false)
      setShooting(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('gamepadconnected', onPadOn)
      window.removeEventListener('gamepaddisconnected', onPadOff)
      fire?.removeEventListener('webglcontextlost', onFireLost)
      layer?.dispose()
      document.removeEventListener('visibilitychange', onHide)
      noise.dispose()
      soundRef.current = null
      tutorialRef.current = null
      sceneRef.current = null
    }
  }, [])

  useEffect(() => {
    sceneRef.current?.setParams(paramsRef.current)
  }, [signature])

  useEffect(() => {
    layoutRef.current()
  }, [pixelSize])

  useEffect(() => {
    soundRef.current?.setOn(sound)
    soundRef.current?.setVolume(volume)
    soundRef.current?.setRadio(radio)
  }, [sound, volume, radio])

  // the mouse's right button holds the cannon's trigger
  const fire = (on: boolean) => {
    const t = triggersRef.current
    t.mouse = on
    sceneRef.current?.setFire(on || t.pad || t.touch || t.key)
  }
  // … and on a touch screen, the Gun button does (held, like Boost); Missile sends one a tap
  const gunOn = (e: React.PointerEvent<HTMLButtonElement>) => {
    wake()
    e.stopPropagation()
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* the touch has already ended */ }
    triggersRef.current.touch = true
    sceneRef.current?.setFire(true)
    setShooting(true)
  }
  const gunOff = (e: React.SyntheticEvent) => {
    e.stopPropagation()
    const t = triggersRef.current
    t.touch = false
    sceneRef.current?.setFire(t.pad || t.mouse || t.key)
    setShooting(false)
  }
  const missileTap = (e: React.PointerEvent<HTMLButtonElement>) => {
    wake()
    e.stopPropagation()
    sceneRef.current?.missile()
  }
  // the on-screen buttons keep their touches to themselves
  const mine = (e: React.SyntheticEvent) => e.stopPropagation()
  const stickPosition = (e: React.PointerEvent<HTMLDivElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect()
    const radius = bounds.width * 0.31
    const x = (e.clientX - bounds.left - bounds.width / 2) / radius
    const y = (e.clientY - bounds.top - bounds.height / 2) / radius
    const scale = Math.max(1, Math.hypot(x, y))
    return { x: x / scale, y: y / scale }
  }
  const moveCameraStick = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    if (cameraStickRef.current.id !== e.pointerId) return
    const position = stickPosition(e)
    cameraStickRef.current = { id: e.pointerId, ...position }
    setCameraStick(position)
  }
  const startCameraStick = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    if (e.button !== 0 || cameraStickRef.current.id !== -1) return
    wake()
    e.currentTarget.setPointerCapture(e.pointerId)
    cameraStickRef.current.id = e.pointerId
    moveCameraStick(e)
  }
  const releaseCameraStick = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    if (cameraStickRef.current.id !== e.pointerId) return
    cameraStickRef.current = { id: -1, x: 0, y: 0 }
    setCameraStick({ x: 0, y: 0 })
  }
  const moveStick = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    if (stickRef.current.id !== e.pointerId) return
    const position = stickPosition(e)
    stickRef.current = { id: e.pointerId, ...position }
    setStick(position)
    sceneRef.current?.pointerLeave()
    sendKeysRef.current()
  }
  const startStick = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    if (e.button !== 0 || stickRef.current.id !== -1) return
    wake()
    wrapRef.current?.focus({ preventScroll: true })
    e.currentTarget.setPointerCapture(e.pointerId)
    stickRef.current.id = e.pointerId
    moveStick(e)
  }
  const releaseStick = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    if (stickRef.current.id !== e.pointerId) return
    stickRef.current = { id: -1, x: 0, y: 0 }
    setStick({ x: 0, y: 0 })
    sendKeysRef.current()
  }
  const nextView = () => {
    wake()
    const scene = sceneRef.current
    if (!scene) return
    scene.toggleView()
    wrapRef.current?.focus({ preventScroll: true }) // so the keys still fly it after a click
  }
  const boostOn = (e: React.PointerEvent<HTMLButtonElement>) => {
    wake()
    e.stopPropagation()
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* the touch has already ended */ }
    heldRef.current.add('TouchBoost')
    sendKeysRef.current()
    setBoosting(true)
  }
  const boostOff = (e: React.SyntheticEvent) => {
    e.stopPropagation()
    heldRef.current.delete('TouchBoost')
    sendKeysRef.current()
    setBoosting(false)
    wrapRef.current?.focus({ preventScroll: true })
  }
  // the two buttons in the top right corner (they match the tally of kills, top left)
  const cornerLook =
    'cursor-pointer rounded-[3px] bg-[#0b1a33]/55 px-2.5 py-1.5 font-mono text-[11px] uppercase leading-none tracking-[0.14em] text-white/90 outline-none transition-colors duration-100 hover:bg-[#0b1a33]/80 focus-visible:ring-1 focus-visible:ring-white'
  const buttonLook =
    'absolute flex h-14 w-[4.5rem] cursor-pointer select-none flex-col items-center justify-center gap-1.5 rounded-[4px] border font-mono text-[11px] uppercase leading-none tracking-[0.14em] text-white/90 outline-none transition-colors duration-100 focus-visible:border-white'

  return (
    <div
      ref={wrapRef}
      tabIndex={0}
      className="fighter-screen relative h-screen min-h-[320px] w-full touch-none select-none overflow-hidden bg-[#2468b4] outline-none"
      // (on a phone the screen's height changes as the browser's bars come and go: follow it)
      style={{ cursor: 'crosshair', height: '100dvh', WebkitTouchCallout: 'none', WebkitTapHighlightColor: 'transparent' }}
      // (the right button is the cannon's trigger, not a menu)
      onContextMenu={(e) => e.preventDefault()}
      onPointerEnter={() => wrapRef.current?.focus({ preventScroll: true })}
      onPointerMove={(e) => {
        if (intel || paused) return
        const drag = orbitDrag.current
        if (!drag || drag.id !== e.pointerId) return
        sceneRef.current?.orbitCamera((drag.x - e.clientX) * 0.008, (e.clientY - drag.y) * 0.006)
        drag.x = e.clientX
        drag.y = e.clientY
      }}
      onPointerDown={(e) => {
        if (paused || trialFinished.current) return
        wake()
        if (intel) {
          openIntel(false)
          return
        }
        padLetGo()
        if (e.pointerType === 'touch' && touchControls === 'off') return
        if (e.pointerType === 'touch' && !fingerScreen) setFingerScreen(true)
        if ((e.pointerType === 'touch' || e.button === 0) && !orbitDrag.current) {
          e.currentTarget.setPointerCapture(e.pointerId)
          sceneRef.current?.pointerLeave()
          orbitDrag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
        } else if (e.button === 2) {
          fire(true)
        }
        wrapRef.current?.focus({ preventScroll: true })
      }}
      onPointerUp={(e) => {
        if (orbitDrag.current?.id === e.pointerId && (e.pointerType === 'touch' || e.button === 0)) orbitDrag.current = null
        if (e.button === 2) fire(false)
      }}
      onLostPointerCapture={(e) => {
        if (orbitDrag.current?.id === e.pointerId) orbitDrag.current = null
      }}
      onPointerLeave={() => fire(false)}
      onPointerCancel={(e) => {
        if (orbitDrag.current?.id === e.pointerId) orbitDrag.current = null
        fire(false)
      }}
    >
      <canvas
        ref={canvasRef}
        aria-label="像素戰鬥機。WASD 操控飛行，方向鍵或拖曳畫面可環繞鏡頭。手機和平板可使用畫面上的飛行搖桿和按鍵。"
        role="img"
        className="absolute block"
        style={{ imageRendering: 'pixelated' }}
      />
      {/* smooth flames are drawn here, over the picture */}
      <canvas ref={fireRef} aria-hidden="true" className="pointer-events-none absolute block" />
      {paused && (
        <div className="flight-paused" role="dialog" aria-modal="true" aria-labelledby="pause-title"
          onPointerDown={mine} onPointerMove={mine} onPointerUp={mine}>
          <strong id="pause-title">遊戲已暫停</strong>
          <div className="pause-menu-buttons" ref={pauseMenu}>
            <button type="button" autoFocus onClick={togglePause}>繼續遊戲</button>
            <button type="button" onClick={leaveFlight}>{station ? "返航回站" : "回首頁選單"}</button>
          </div>
          <span>方向鍵選擇 · A 或 Enter 確認 · Start 繼續</span>
        </div>
      )}
      <div className="flight-readouts" inert={timeTrial.complete}>
        <section className="combat-readout" aria-label="戰鬥資訊">
          <div className="combat-health-row own-health">
            <span>我方生命值</span>
            <progress aria-label="我方生命值" value={hull[0]} max={hull[1]} />
            <span>{hull[0]}/{hull[1]}</span>
          </div>
          {timed ? (
            <div className="trial-readout" aria-label="計時挑戰進度">
              <strong>{mode.name}</strong>
              <time>{formatRunTime(timeTrial.elapsed)}</time>
              <span>擊落 {timeTrial.kills} / {TIMED_TARGET} 架</span>
            </div>
          ) : (
            station ? <strong>{station.contract ? "委託出航" : "自由探索"}</strong> : <div className="combat-kills">累積擊落 <strong>{kills}</strong> 架</div>
          )}
          {!station && <div className="combat-kills">我方被擊毀 <strong>{aircraftLost}</strong> 次</div>}
          {params.weapons && buttons && (
            <div className="touch-ammo">機砲 {ammo.roundsMax ? ammo.rounds : '∞'} · 飛彈 {ammo.missilesMax ? ammo.missiles : '∞'}</div>
          )}
          {params.weapons && (
            <div className="enemy-health">
              {enemyHealth.planes.length === 0 && <p>目前無敵機</p>}
              {enemyHealth.planes.map(({ id, hp, targeting, locked }) => (
                <div key={id} className="combat-health-row" data-targeting={targeting}>
                  <span>敵機 {id}{locked ? ' · 鎖定' : targeting ? ' · 瞄準' : ''}</span>
                  <progress aria-label={`敵機 ${id} 生命值`} value={hp} max={enemyHealth.max} />
                  <span>{hp}/{enemyHealth.max}</span>
                </div>
              ))}
            </div>
          )}
        </section>
        {!timed && !intel && !step && !paused && (!station || station.contract) && (
        <section
          lang="zh-Hant"
          aria-label="島嶼巡航"
          className="rounded bg-[#0b1a33]/85 font-mono text-xs text-white"

          onPointerDown={mine}
          onPointerMove={mine}
          onPointerUp={mine}
        >
          {!station && <p role="status" className="px-2 pt-2 text-[11px] text-white/90">
            {padStatus === 'connected'
              ? '手把已連線 · 按下右搖桿開始或重飛巡航'
              : padStatus === 'unavailable'
                ? '此瀏覽環境無法讀取手把'
                : '已配對藍牙手把？按一下手把按鍵即可啟用'}
          </p>}
          {!patrol ? (
            <button type="button" className={cornerLook} onClick={startPatrol}>島嶼巡航 <small>. / RS</small></button>
          ) : (
            <div className="space-y-2 p-3">
              <div className="flex items-center gap-3">
                <strong>{station?.contract?.name ?? "島嶼巡航"}</strong>
                <span aria-label={`已通過 ${patrol.completed} 個，共 ${patrol.total} 個巡航點`}>
                  {patrol.completed}/{patrol.total}
                </span>
                <span className="tabular-nums">剩餘 {patrol.seconds} 秒</span>
              </div>
              <p aria-live="polite" className="text-[#9fffd2]">
                {patrol.status === 'active' && `下一站 · ${patrol.target}`}
                {patrol.status === 'complete' && `巡航完成 · 用時 ${(station?.contract?.seconds ?? PATROL_SECONDS) - patrol.seconds} 秒`}
                {patrol.status === 'timeout' && '時間到 · 巡航未完成'}
                {patrol.status === 'ejected' && '已彈射 · 巡航中止'}
              </p>
              {patrol.status === 'active' && (
                <p className="flex items-center gap-2 tabular-nums">
                  <span aria-hidden="true" style={{ transform: `rotate(${patrol.direction}deg)` }}>↑</span>
                  <span>
                    {patrol.direction === 0 ? '正前方' : `${patrol.direction > 0 ? '右' : '左'}轉 ${Math.abs(patrol.direction)}°`}
                    {' · '}{patrol.distance} 距離
                  </span>
                </p>
              )}
              {station ? <p>{patrol.status === "complete" ? "可繼續探索，返航後領取報酬。" : "可從選單返航回站。"}</p> : patrol.airborne ? (
                <button type="button" className={cornerLook} onClick={startPatrol}>重新巡航 <small>. / RS</small></button>
              ) : <p>返回座艙後可重新巡航</p>}
            </div>
          )}
        </section>
      )}
      </div>
      {/* top right: the tutorial (a training flight) and intel (the list of controls) */}
      {showHint && !paused && !timeTrial.complete && (
        <>
          <div
            className="flight-help-controls absolute z-30 flex gap-1.5"
            style={{ right: 'max(16px, env(safe-area-inset-right))', top: 'max(16px, env(safe-area-inset-top))' }}
            onPointerDown={mine}
            onPointerMove={mine}
            onPointerUp={mine}
          >
            <button
              type="button"
              aria-expanded={intel}
              aria-controls="fj-intel"
              className={cornerLook}
              style={{ textShadow: '0 1px 0 rgba(0,0,0,.45)', touchAction: 'manipulation' }}
              onClick={() => { wake(); openIntel(!intel) }}
            >
              {intel ? '關閉' : '操作說明 · H'}
            </button>
            <button
              type="button"
              disabled={timed || !!station}
              aria-pressed={!!step}
              className={cornerLook}
              style={{ textShadow: '0 1px 0 rgba(0,0,0,.45)', touchAction: 'manipulation' }}
              onClick={() => { wake(); runTutorial(!step) }}
            >
              {step ? '結束教學' : '教學 · T'}
            </button>
          </div>
          {intel && (
            <div
              id="fj-intel"
              role="dialog"
              aria-label="Intel: the controls"
              className="absolute z-10 w-[min(23rem,calc(100%-2rem))] cursor-default overflow-y-auto rounded-[4px] bg-[#0b1a33]/90 p-3 font-mono text-[11px] leading-snug text-white/90"
              style={{ right: 'max(16px, env(safe-area-inset-right))', top: 'calc(max(16px, env(safe-area-inset-top)) + 2.75rem)', maxHeight: 'calc(100% - 5rem)' }}
              onPointerDown={mine}
              onPointerMove={mine}
              onPointerUp={mine}
              onContextMenu={mine}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex gap-1" role="tablist" aria-label="Controls for">
                  {([['pointer', '鍵鼠'], [padInput === 'ps' ? 'ps' : 'pad', '手把'], ['touch', '觸控']] as [Input, string][]).map(([k, label]) => {
                    const on = k === lessonFor || (k === 'ps' && lessonFor === 'pad')
                    return (
                      <button
                        key={label}
                        type="button"
                        role="tab"
                        aria-selected={on}
                        className={`cursor-pointer rounded-[3px] px-2 py-1 uppercase leading-none tracking-[0.12em] outline-none focus-visible:ring-1 focus-visible:ring-white ${on ? 'bg-white text-[#0b1a33]' : 'bg-white/10 text-white/80 hover:bg-white/20'}`}
                        onClick={() => setLessonFor(k)}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
                <span className="uppercase tracking-[0.14em] text-white/50">Paused</span>
              </div>
              {lessonFor === 'pointer' && (
                <div className="keyboard-map" aria-label="鍵盤右側鍵位圖">
                  {[
                    ['U', '向後翻轉'], ['I', '加速'], ['O', '切換視角'], ['P', '暫停'],
                    ['J', '機砲'], ['K', '飛彈'], ['L', '滾轉'], [';', '敵機停火'],
                    ['M', '向前翻轉'], [',', '鏡頭回正'], ['.', '巡航'], ['↑↓←→', '旋轉鏡頭'],
                  ].map(([key, action]) => (
                    <div key={key}><kbd>{key}</kbd><span>{action}</span></div>
                  ))}
                </div>
              )}
              {lessonsFor(lessonFor, { stick: params.invertY, crash: params.crash, armed: params.weapons, hunted: params.weapons && params.foeFire && params.enemies > 0, ammo: params.ammo, missiles: params.missiles, reload: params.reload }).map((l) => (
                <div key={l.title} className="mt-3">
                  <p className="uppercase tracking-[0.18em] text-white/50">{l.title}</p>
                  <dl className="mt-1.5 grid grid-cols-[7.5rem_1fr] gap-x-3 gap-y-1.5">
                    {l.rows.map(([what, how]) => (
                      <div key={what} className="contents">
                        <dt className="uppercase tracking-[0.1em] text-white/70">{what}</dt>
                        <dd className="text-white">{how}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
              <p className="mt-3 text-white/50">
                {lessonFor === 'ps' || lessonFor === 'pad'
                  ? `Start / Options 暫停，Back / Create 切換敵機停火。`
                  : lessonFor === 'touch'
                    ? 'Tap outside to shut this. Tutorial flies you through it all.'
                    : 'H 開關操作說明，T 開始教學。'}
              </p>
            </div>
          )}
        </>
      )}
      {/* the tutorial's step: what to do now, and how far through it things are */}
      {step && (() => {
        const flyer: Input = padInput || (buttons ? 'touch' : 'pointer')
        const ended = step.phase === 'end'
        const ticked = step.phase === 'done'
        const words = ended
          ? { title: 'Tutorial complete', how: 'That is all of it. Intel has the list if anything slips. Good hunting.' }
          : lessonWords(step.id, flyer, params.invertY, step.view)
        return (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute left-1/2 top-[calc(max(16px,env(safe-area-inset-top))_+_2.5rem)] w-[min(25rem,calc(100%-2rem))] -translate-x-1/2 rounded-[4px] bg-[#0b1a33]/80 px-3 pb-3 pt-2.5 font-mono text-[11px] leading-snug text-white/90 min-[940px]:top-[max(16px,env(safe-area-inset-top))]"
          >
            <div className="flex items-center justify-between gap-3 uppercase leading-none tracking-[0.16em] text-white/55">
              <span>
                {ended ? 'Tutorial' : `Tutorial · ${step.group}`}
              </span>
              <span className="flex items-center gap-2.5">
                {!ended && <span>{String(step.index + 1).padStart(2, '0')} / {String(step.count).padStart(2, '0')}</span>}
                {!ended && (
                  <button
                    type="button"
                    className="pointer-events-auto cursor-pointer rounded-[3px] bg-white/10 px-1.5 py-1 uppercase leading-none tracking-[0.14em] text-white/85 outline-none hover:bg-white/20 focus-visible:ring-1 focus-visible:ring-white"
                    style={{ touchAction: 'manipulation' }}
                    aria-label="Skip this step"
                    onClick={skipStep}
                    onPointerDown={mine}
                    onPointerMove={mine}
                    onPointerUp={mine}
                  >
                    Skip{flyer === 'pointer' ? ' ↵' : flyer === 'touch' ? '' : ' R3'}
                  </button>
                )}
              </span>
            </div>
            <p className="mt-2.5 text-[14px] uppercase leading-none tracking-[0.2em]" style={{ color: ticked || ended ? '#8dffb0' : '#ffffff' }}>
              {ticked ? '✓ ' : ''}{words.title}
            </p>
            {/* (room for two lines, and for the hint, so the card keeps its size from step to step) */}
            <p className="mt-2 min-h-[2.75em] text-white/90">{words.how}</p>
            <p className="mt-1 min-h-[1.4em]" style={{ color: '#ffd27a' }}>{step.hint}</p>
            <div className="mt-1.5 flex gap-[3px]" aria-hidden="true">
              {Array.from({ length: step.count }, (_, i) => (
                <span key={i} className="relative block h-[4px] flex-1 overflow-hidden bg-white/20">
                  <span
                    className="absolute inset-y-0 left-0 block"
                    style={{
                      width: `${(i < step.index || ended ? 1 : i === step.index ? step.progress : 0) * 100}%`,
                      backgroundColor: i < step.index || ended || ticked ? '#8dffb0' : '#ffffff',
                      transition: 'width 120ms linear',
                    }}
                  />
                </span>
              ))}
            </div>
          </div>
        )
      })()}
      {/* a missile thrown off, a counter-attack made: the word, for a moment */}
      {note && (
        <div
          key={note.n}
          className="pointer-events-none absolute inset-x-0 text-center font-mono uppercase leading-none text-white"
          style={{ top: step ? 'max(30%, 11.5rem)' : '20%', textShadow: '0 1px 0 rgba(0,0,0,.6), 0 0 12px rgba(255,255,255,.5)', animation: 'fj-note 1.7s ease-out forwards' }}
          aria-live="polite"
        >
          <p className="text-[14px] tracking-[0.32em]">{note.text}</p>
          {note.sub && <p className="mt-2 text-[10px] tracking-[0.2em] text-white/80">{note.sub}</p>}
          <style>{'@keyframes fj-note{0%{opacity:0;transform:scale(1.5)}8%{opacity:1;transform:scale(1)}80%{opacity:1}100%{opacity:0}}@media (prefers-reduced-motion: reduce){@keyframes fj-note{0%,80%{opacity:1}100%{opacity:0}}}'}</style>
        </div>
      )}
      {/* what is left to fire, bottom left: rounds in the cannon, missiles on the rails, or a bar filling while either reloads */}
      {params.weapons && !buttons && (
        <p
          className="pointer-events-none absolute flex items-center gap-3.5 rounded-[3px] bg-[#0b1a33]/55 px-2.5 py-1.5 font-mono text-[11px] uppercase leading-none tracking-[0.14em] text-white/90"
          style={{ left: 'max(16px, env(safe-area-inset-left))', bottom: 'max(16px, env(safe-area-inset-bottom))', textShadow: '0 1px 0 rgba(0,0,0,.45)' }}
        >
          <span className="flex items-center gap-2" aria-label={ammo.gunLoad > 0 ? 'Cannon reloading' : `Cannon: ${ammo.roundsMax > 0 ? ammo.rounds : 'unlimited'} rounds`}>
            <span aria-hidden="true">Ammo</span>
            {ammo.gunLoad > 0 ? (
              <span aria-hidden="true" className="block h-[9px] w-[2.6rem] bg-white/20">
                <span className="block h-full bg-[#ffd27a]" style={{ width: `${ammo.gunLoad * 100}%` }} />
              </span>
            ) : (
              <span aria-hidden="true" className="inline-block w-[2.6rem]" style={{ color: ammo.roundsMax > 0 && ammo.rounds <= ammo.roundsMax * 0.15 ? '#ff6a5e' : undefined }}>
                {ammo.roundsMax > 0 ? String(ammo.rounds).padStart(3, '0') : '∞'}
              </span>
            )}
          </span>
          <span className="flex items-center gap-2" aria-label={ammo.missileLoad > 0 ? 'Missiles reloading' : `Missiles: ${ammo.missilesMax > 0 ? ammo.missiles : 'unlimited'}`}>
            <span aria-hidden="true">Msl</span>
            {ammo.missilesMax <= 0 ? (
              <span aria-hidden="true">∞</span>
            ) : ammo.missilesMax > 12 ? (
              <span aria-hidden="true" className="relative inline-block w-[2rem]">
                {ammo.missileLoad > 0 ? <span className="block h-[9px] bg-white/20"><span className="block h-full bg-[#ffd27a]" style={{ width: `${ammo.missileLoad * 100}%` }} /></span> : String(ammo.missiles).padStart(2, '0')}
              </span>
            ) : (
              // (a pip a missile; reloading, they fill up again one after another)
              <span aria-hidden="true" className="flex items-center gap-[3px]">
                {Array.from({ length: ammo.missilesMax }, (_, i) => {
                  const loading = ammo.missileLoad > 0
                  const full = loading ? i < Math.floor(ammo.missileLoad * ammo.missilesMax) : i < ammo.missiles
                  return <span key={i} className="block h-[9px] w-[4px]" style={{ backgroundColor: full ? (loading ? '#ffd27a' : '#ffffff') : 'rgba(255,255,255,.22)' }} />
                })}
              </span>
            )}
          </span>
        </p>
      )}
      <div className="flight-control-deck" ref={controlDeck} inert={timeTrial.complete || paused} role="group" aria-label="飛行控制" onPointerDown={mine} onPointerMove={mine} onPointerUp={mine}>
        {buttons && (
          <div
            className="flight-stick" inert={paused}
            role="img"
            aria-label="飛行搖桿，上下控制俯仰，左右轉向"
            onPointerDown={startStick}
            onPointerMove={moveStick}
            onPointerUp={releaseStick}
            onPointerCancel={releaseStick}
            onLostPointerCapture={releaseStick}
          >
            <span className="flight-stick-keys"><span className="desktop-stick-label">WASD / 左搖桿</span><span className="touch-stick-label">飛行</span></span>
            <span className="flight-stick-knob" aria-hidden="true"
              style={{ left: `${50 + stick.x * 31}%`, top: `${50 + stick.y * 31}%` }} />
          </div>
        )}
        {buttons && (
          <div className="flight-stick camera-stick" role="img" aria-label="鏡頭搖桿"
            onPointerDown={startCameraStick} onPointerMove={moveCameraStick} onPointerUp={releaseCameraStick}
            onPointerCancel={releaseCameraStick} onLostPointerCapture={releaseCameraStick}>
            <span className="flight-stick-keys">鏡頭</span>
            <span className="flight-stick-knob" aria-hidden="true"
              style={{ left: `${50 + cameraStick.x * 31}%`, top: `${50 + cameraStick.y * 31}%` }} />
          </div>
        )}
        <div className="flight-panel">
          <button type="button" className={`${cornerLook} flight-mode-link`}
            onPointerDown={mine} onPointerMove={mine} onPointerUp={mine} onClick={leaveFlight}>
            {station ? "返航回站" : "模式選單"}
          </button>
          <div className="flight-settings" onPointerDown={mine} onPointerMove={mine} onPointerUp={mine}>
            <button type="button" className={cornerLook}
              disabled={paused} title="滑鼠左鍵拖曳或推右搖桿可環繞戰鬥機"
              onPointerDown={mine} onPointerMove={mine} onPointerUp={mine}
              onClick={() => { sceneRef.current?.recenterCamera(); wrapRef.current?.focus({ preventScroll: true }) }}>
              鏡頭回正 <small>, · ↑↓←→</small>
            </button>
            <button type="button" className={cornerLook} data-pad="start" aria-pressed={paused} onClick={togglePause}>
              {paused ? '繼續遊戲' : '暫停遊戲'} <small>P / Start</small>
            </button>
            <button type="button" className={cornerLook} disabled={timed || !!station} aria-pressed={enemyCeasefire} onClick={toggleEnemyCeasefire}>
              {timed ? (enemyCeasefire ? '敵機停火' : '敵機開火') : (enemyCeasefire ? '敵機已停火' : '敵機停火')}
              <small>{station ? '民用空域' : timed ? '模式設定' : '; / Back'}</small>
            </button>
          </div>
          {buttons && (
            <div className="flight-actions" inert={paused}>
              <button type="button" data-pad="a" className={`${buttonLook} border-white/30 bg-[#0b1a33]/60`}
                onPointerDown={mine} onPointerMove={mine} onPointerUp={mine}
                onClick={() => { wake(); sceneRef.current?.roll(); wrapRef.current?.focus({ preventScroll: true }) }}>
                <b className="touch-pad-key">A</b>滾轉 <small>L / A</small>
              </button>
              <button
                type="button"
                aria-label="切換視角" data-pad="y"
                className={`${buttonLook} border-white/30 bg-[#0b1a33]/60 active:bg-[#0b1a33]/90`}
                style={{ left: 'max(14px, env(safe-area-inset-left))', bottom: 'max(14px, env(safe-area-inset-bottom))', touchAction: 'none' }}
                onClick={nextView}
                onPointerDown={mine}
                onPointerMove={mine}
                onPointerUp={mine}
              >
                <b className="touch-pad-key">Y</b>視角 <small>O / Y</small>
              </button>
              <button
                type="button"
                aria-label="翻轉" data-pad="lb"
                className={`${buttonLook} border-white/30 bg-[#0b1a33]/60 active:bg-[#0b1a33]/90`}
                style={{ left: 'max(14px, env(safe-area-inset-left))', bottom: 'calc(max(14px, env(safe-area-inset-bottom)) + 4.25rem)', touchAction: 'none' }}
                onClick={() => { wake(); sceneRef.current?.loop(); wrapRef.current?.focus({ preventScroll: true }) }}
                onPointerDown={mine}
                onPointerMove={mine}
                onPointerUp={mine}
              >
                <b className="touch-pad-key">LB</b>翻轉 <small>U / LB</small>
              </button>
              <button
                type="button"
                aria-label="按住加速" data-pad="rt"
                aria-pressed={boosting}
                className={`${buttonLook} ${boosting ? 'border-white/70' : 'border-white/30 bg-[#0b1a33]/60'}`}
                style={{
                  right: 'max(14px, env(safe-area-inset-right))',
                  bottom: 'max(14px, env(safe-area-inset-bottom))',
                  touchAction: 'none',
                  backgroundColor: boosting ? params.accentColor : undefined,
                }}
                onPointerDown={boostOn}
                onPointerMove={mine}
                onPointerUp={boostOff}
                onPointerCancel={boostOff}
                onLostPointerCapture={boostOff}
                onContextMenu={(e) => e.preventDefault()}
              >
                <b className="touch-pad-key">RT</b>加速 <small>I / RT</small>
              </button>
              {/* the weapons: Gun beside Boost (held to fire), Missile above it (one a tap). Each shows what it has left. */}
              {params.weapons && (
                <>
                  <button
                    type="button"
                    aria-label={ammo.gunLoad > 0 ? 'Cannon: reloading' : `Cannon: hold to fire${ammo.roundsMax > 0 ? `, ${ammo.rounds} rounds left` : ''}`}
                    aria-pressed={shooting} data-pad="x"
                    className={`${buttonLook} ${shooting ? 'border-white/70' : 'border-white/30 bg-[#0b1a33]/60'}`}
                    style={{
                      right: 'calc(max(14px, env(safe-area-inset-right)) + 5.25rem)',
                      bottom: 'max(14px, env(safe-area-inset-bottom))',
                      touchAction: 'none',
                      backgroundColor: shooting ? params.accentColor : undefined,
                    }}
                    onPointerDown={gunOn}
                    onPointerMove={mine}
                    onPointerUp={gunOff}
                    onPointerCancel={gunOff}
                    onLostPointerCapture={gunOff}
                    onContextMenu={(e) => e.preventDefault()}
                  >
                    <span><b className="touch-pad-key">X</b>機砲 <small>J / X</small></span>
                    {ammo.gunLoad > 0 ? (
                      <span aria-hidden="true" className="block h-[7px] w-9 bg-white/20">
                        <span className="block h-full bg-[#ffd27a]" style={{ width: `${ammo.gunLoad * 100}%` }} />
                      </span>
                    ) : (
                      <span aria-hidden="true" className="text-[10px] tracking-[0.1em]" style={{ color: ammo.roundsMax > 0 && ammo.rounds <= ammo.roundsMax * 0.15 ? '#ff6a5e' : 'rgba(255,255,255,.75)' }}>
                        {ammo.roundsMax > 0 ? String(ammo.rounds).padStart(3, '0') : '∞'}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={ammo.missileLoad > 0 ? 'Missiles: reloading' : `Fire a missile${ammo.missilesMax > 0 ? `, ${ammo.missiles} left` : ''}`}
                    className={`${buttonLook} border-white/30 bg-[#0b1a33]/60 active:bg-[#0b1a33]/90`}
                    style={{ right: 'max(14px, env(safe-area-inset-right))', bottom: 'calc(max(14px, env(safe-area-inset-bottom)) + 4.25rem)', touchAction: 'none' }}
                    data-pad="b" onPointerDown={missileTap}
                    onPointerMove={mine}
                    onPointerUp={mine}
                    onContextMenu={(e) => e.preventDefault()}
                  >
                    <span><b className="touch-pad-key">B</b>飛彈 <small>K / B</small></span>
                    {ammo.missileLoad > 0 ? (
                      <span aria-hidden="true" className="block h-[7px] w-9 bg-white/20">
                        <span className="block h-full bg-[#ffd27a]" style={{ width: `${ammo.missileLoad * 100}%` }} />
                      </span>
                    ) : ammo.missilesMax <= 0 ? (
                      <span aria-hidden="true" className="text-[10px] text-white/75">∞</span>
                    ) : ammo.missilesMax > 8 ? (
                      <span aria-hidden="true" className="text-[10px] tracking-[0.1em] text-white/75">{String(ammo.missiles).padStart(2, '0')}</span>
                    ) : (
                      <span aria-hidden="true" className="flex gap-[2px]">
                        {Array.from({ length: ammo.missilesMax }, (_, i) => (
                          <span key={i} className="block h-[7px] w-[3px]" style={{ backgroundColor: i < ammo.missiles ? '#ffffff' : 'rgba(255,255,255,.22)' }} />
                        ))}
                      </span>
                    )}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      {timeTrial.complete && (
        <div className="game-mode-screen trial-finish" role="dialog" aria-modal="true" aria-labelledby="trial-title"
          onPointerDown={mine} onPointerMove={mine} onPointerUp={mine}>
          <section className="game-mode-card trial-card">
            <p>島嶼巡航</p>
            <h2 id="trial-title">十架擊落挑戰完成</h2>
            <p>{mode.name} · {mode.attackLimit ? `最多  架敵機開火` : '敵機停火'}</p>
            <time>{formatRunTime(timeTrial.elapsed)}</time>
            <p>擊落 {TIMED_TARGET} / {TIMED_TARGET} 架 · 被擊毀 {aircraftLost} 次</p>
            <p className="trial-screenshot">截圖分享這張成績卡，和朋友比較同模式的用時。</p>
            <div className="trial-buttons">
              <button type="button" autoFocus onClick={retryMode}>再挑戰一次</button>
              <button type="button" onClick={exitMode}>回模式選單</button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}