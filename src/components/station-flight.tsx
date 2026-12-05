import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { AIRFIELD_GUIDES, createScene, DEFAULT_PARAMS } from '../lib/eject/scene'
import type { Airport, FlightTelemetry, LandingFactor, LandingReport, Scene, SceneParams, ScreenTarget, ViewMode } from '../lib/eject/scene'
import { createFlameLayer } from '../lib/flame-layer'
import type { FlameLayer } from '../lib/flame-layer'
import { createSound } from '../lib/sound'
import type { Sound } from '../lib/sound'
import { createStationMission } from '../lib/eject/patrol'
import type { ContractResult, FlightContract, MissionReadout } from '../lib/eject/patrol'
import { PadBadge, pollStandardGamepad } from './gamepad-ui'

export interface StationSessionInfo {
  credits: number
  fuel: number
  capacity: number
  condition: number
  completed: string[]
  currentAirportId: string
  tutorialSeen: boolean
  aircraftName?: string
  freePlay?: boolean
  rewardBonusPct?: number
  allJobs: FlightContract[]
  onMarkTutorialSeen: () => void
  onAirportLanded: (airportId: string, landing?: LandingReport | null) => void
  onDeliverContract: (job: FlightContract, landedAirportId: string, landing?: LandingReport | null) => number | void
  onAcceptContract: (job: FlightContract) => boolean
  onStartExplore: (airportId: string) => void
  onRefuel: () => void
  onRepair: () => void
  onCrashPenalty: () => void
}

export type StationFlightProps = Partial<SceneParams> & {
  pixelSize?: number
  showHint?: boolean
  touchControls?: 'auto' | 'on' | 'off'
  sound?: boolean
  volume?: number
  radio?: boolean
  practice?: boolean
  aircraftName?: string
  contract?: FlightContract
  stationInfo?: StationSessionInfo
  onReturn: (result: ContractResult, settledInFlight?: boolean, airportId?: string) => void
}

const KEYS = Object.keys(DEFAULT_PARAMS) as (keyof SceneParams)[]
const AIRPORT_NAMES: Record<string, string> = {
  home: '群島主站',
  mist: '晨霧岬機場',
  silver: '銀潮灣機場',
  reef: '燈礁外島機場',
}
const VIEW_LABELS: Record<ViewMode, string> = {
  chase: '尾隨視角',
  top: '俯視視角',
  cockpit: '座艙視角',
}

const FLAP_LABELS = ['0° 巡航', '15° 起飛', '30° 降落'] as const
const LANDING_FACTORS: Record<LandingFactor, { reason: string; tip: string }> = {
  sink: { reason: '觸地下降率偏高', tip: '貼近跑道時輕拉機頭，減小下降率。' },
  centerline: { reason: '偏離跑道中線', tip: '在進場時提早對正中線，留時間做小幅修正。' },
  speed: { reason: '觸地速度偏快', tip: '提早放 30° 襟翼，按 LT／Q 減速。' },
}

const TUTORIAL_STEPS = [
  {
    title: '① 跑道加速起飛',
    body: '按住 RT（或 Shift）在跑道加速滑行，達起飛速度後「往下拉左搖桿」（或按 S）拉起機頭離地。',
  },
  {
    title: '② 沿信標飛向機場',
    body: '左搖桿上推低頭、下拉抬頭。沿著機場名稱旁的箭頭與遠方光柱飛行。',
  },
  {
    title: '③ 開啟降落襟翼與減速進場',
    body: '接近目標機場時按 LB（或 F）切至 30° 降落襟翼，按 LT（或 Q）減速並依照畫面中央 ILS 進場十字對準跑道。',
  },
  {
    title: '④ 拉平觸地滑行交件',
    body: '貼近跑道輕拉機頭平緩觸地，主輪接地後自動滑行停穩，系統將依著陸品質評分（S / A / B）並結算報酬。',
  },
] as const

const TOUCH_TUTORIAL_TIPS: Partial<Record<number, string>> = {
  0: '按住「加速」在跑道滑行。達起飛速度時，往下拉畫面左側的搖桿抬起機頭。',
  1: '用左搖桿轉向，沿信標飛往機場。右搖桿可以環顧四周，自由探索時可按「信標」切換目的地。',
  2: '按「襟翼」切至 30°，按住「減速」，並依照進場儀表對準跑道。',
}

const MINIMAP_PX = 124
const CENTERED_STICK = { id: -1, x: 0, y: 0 }

export function StationFlight({
  contract,
  stationInfo,
  onReturn,
  pixelSize = 0,
  showHint = true,
  touchControls = 'auto',
  sound = true,
  volume = 0.6,
  radio = true,
  practice = false,
  aircraftName,
  ...rest
}: StationFlightProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const fireRef = useRef<HTMLCanvasElement>(null)
  const minimapRef = useRef<HTMLCanvasElement>(null)
  const sceneRef = useRef<Scene | null>(null)
  const soundRef = useRef<Sound | null>(null)

  const [noFire, setNoFire] = useState(false)
  const [fingerScreen, setFingerScreen] = useState(false)
  const [touchUsed, setTouchUsed] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(pointer: coarse)')
    const update = () => setFingerScreen(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const showTouch = touchControls === 'on' || (touchControls === 'auto' && (fingerScreen || touchUsed))

  const [viewMode, setViewMode] = useState<ViewMode>(rest.view ?? 'chase')
  const [paused, setPaused] = useState(false)
  const [intel, setIntel] = useState(false)
  const [padConnected, setPadConnected] = useState(false)
  const [note, setNote] = useState<{ n: number; text: string; sub: string } | null>(null)
  const noteN = useRef(0)
  const padAxesRef = useRef({ turn: 0, climb: 0, throttle: 0 })
  const padConnectedRef = useRef(false)
  const modalBoxRef = useRef<HTMLDivElement>(null)

  const [airports, setAirports] = useState<Airport[]>([])
  const [minimapOpen, setMinimapOpen] = useState(false)
  const [exploreTargetId, setExploreTargetId] = useState<string>('mist')
  const exploreTargetRef = useRef(exploreTargetId)
  exploreTargetRef.current = exploreTargetId

  const [telemetry, setTelemetry] = useState<FlightTelemetry>({
    x: 0,
    y: 0,
    z: 10,
    agl: 2,
    yaw: 0,
    speed: 0,
    sinkRate: 0,
    cruiseSpeed: 92,
    takeoffSpeed: 48,
    maxLandingSpeed: 90,
    throttle: 0,
    flaps: 1,
    windSpeed: 1.5,
    windBearing: 1.05,
    phase: 'parked',
    airborne: false,
    currentAirportId: rest.startAirportId ?? 'home',
    nearbyAirport: null,
    lastLanding: null,
  })
  const [missionReadout, setMissionReadout] = useState<MissionReadout | null>(null)
  const [screenTarget, setScreenTarget] = useState<ScreenTarget | null>(null)
  const [landedModalAirportId, setLandedModalAirportId] = useState<string | null>(null)
  const [deliveredBanner, setDeliveredBanner] = useState<{ name: string; reward: number; airportName: string } | null>(null)
  const [landingSummary, setLandingSummary] = useState<LandingReport | null>(null)
  const [crashedModal, setCrashedModal] = useState(false)

  // 4-step Traditional Chinese Station Tutorial
  const [tutorialStep, setTutorialStep] = useState<number | null>(null) // null = off, 0..3 = step, 4 = complete
  const [showTutorialInvite, setShowTutorialInvite] = useState(() => !(stationInfo?.tutorialSeen ?? true))
  const tutorialStepRef = useRef<number | null>(null)
  tutorialStepRef.current = tutorialStep
  const tutorialNavRef = useRef({ time: 0, turned: 0, lastYaw: 0 })

  const pausedRef = useRef(false)
  const intelRef = useRef(false)
  const modalOpenRef = useRef(false)
  modalOpenRef.current = !!landedModalAirportId || crashedModal

  const contractRef = useRef(contract)
  contractRef.current = contract
  const stationInfoRef = useRef(stationInfo)
  stationInfoRef.current = stationInfo
  const onReturnRef = useRef(onReturn)
  onReturnRef.current = onReturn

  const missionRef = useRef<ReturnType<typeof createStationMission> | null>(null)
  const stationResultRef = useRef<ContractResult>('active')
  const settledInFlightRef = useRef(false)
  const hasFlownRef = useRef(false)
  const prevPhaseRef = useRef<FlightTelemetry['phase']>('parked')
  const crashPenalizedRef = useRef(false)

  // Touch stick & button states
  const heldRef = useRef(new Set<string>())
  const stickRef = useRef(CENTERED_STICK)
  const cameraStickRef = useRef(CENTERED_STICK)
  const [stick, setStick] = useState(CENTERED_STICK)
  const [cameraStick, setCameraStick] = useState(CENTERED_STICK)
  const [touchThrottle, setTouchThrottle] = useState<-1 | 0 | 1>(0)
  const touchThrottleRef = useRef<-1 | 0 | 1>(0)
  const throttlePointers = useRef(new Map<number, -1 | 1>())
  const orbitDrag = useRef<{ id: number; x: number; y: number } | null>(null)
  const sendInputsRef = useRef<() => void>(() => {})

  function resetTouchInputs() {
    stickRef.current = CENTERED_STICK
    cameraStickRef.current = CENTERED_STICK
    setStick(CENTERED_STICK)
    setCameraStick(CENTERED_STICK)
    throttlePointers.current.clear()
    touchThrottleRef.current = 0
    setTouchThrottle(0)
    orbitDrag.current = null
    sendInputsRef.current()
  }

  const params = { ...DEFAULT_PARAMS } as SceneParams
  for (const k of KEYS) {
    const v = (rest as Record<string, unknown>)[k]
    if (v !== undefined && v !== null) (params as unknown as Record<string, unknown>)[k] = v
  }
  params.stationMode = true
  params.exploreApproaches = !contract
  params.weapons = false
  params.enemies = 0
  params.foeFire = false
  params.intro = false
  if (noFire) params.flameStyle = 'pixel'
  const signature = JSON.stringify(params)
  const paramsRef = useRef(params)
  paramsRef.current = params

  const wake = () => soundRef.current?.unlock()

  const cycleFlapsFromButton = () => {
    wake()
    const next = sceneRef.current?.cycleFlaps()
    if (next !== undefined) showToast(`襟翼 ${FLAP_LABELS[next]}`)
    wrapRef.current?.focus({ preventScroll: true })
  }

  function cycleExploreTarget() {
    const airports = sceneRef.current?.airports
    if (contractRef.current || !airports?.length) return
    const index = airports.findIndex((airport) => airport.id === exploreTargetRef.current)
    setExploreTargetId(airports[(index + 1) % airports.length].id)
  }

  const showToast = (text: string, sub = '') => {
    setNote({ n: ++noteN.current, text, sub })
  }

  const togglePause = () => {
    if (modalOpenRef.current) return
    const next = !pausedRef.current
    if (next) resetTouchInputs()
    pausedRef.current = next
    setPaused(next)
    soundRef.current?.pause(next || document.hidden)
    if (!next) wrapRef.current?.focus({ preventScroll: true })
  }

  const openIntel = (open: boolean) => {
    if (open === intelRef.current) return
    if (open) resetTouchInputs()
    intelRef.current = open
    setIntel(open)
    if (!open) wrapRef.current?.focus({ preventScroll: true })
  }

  const toggleTutorial = (force?: boolean) => {
    const nextOn = force ?? tutorialStepRef.current === null
    setShowTutorialInvite(false)
    stationInfoRef.current?.onMarkTutorialSeen()
    if (nextOn) {
      openIntel(false)
      tutorialNavRef.current = { time: 0, turned: 0, lastYaw: sceneRef.current?.telemetry.yaw ?? 0 }
      setTutorialStep(0)
    } else {
      setTutorialStep(null)
    }
    wrapRef.current?.focus({ preventScroll: true })
  }

  const initMissionForContract = (scene: Scene, job: FlightContract | undefined, placeAtStart: boolean) => {
    settledInFlightRef.current = false
    stationResultRef.current = 'active'
    hasFlownRef.current = false
    crashPenalizedRef.current = false
    setDeliveredBanner(null)
    setLandingSummary(null)
    setCrashedModal(false)
    setLandedModalAirportId(null)

    if (job) {
      if (placeAtStart) scene.placeAtAirport(job.fromAirportId)
      const m = createStationMission(scene.airports, job, scene.worldSize)
      missionRef.current = m
      scene.setTargetAirport(job.toAirportId)
      scene.setWaypoints(m.waypoints, 0)
      const initial = m.update(scene.telemetry, 0)
      setMissionReadout(initial.readout)
      prevPhaseRef.current = scene.telemetry.phase
    } else {
      missionRef.current = null
      setMissionReadout(null)
      const curAirport = scene.telemetry.currentAirportId ?? rest.startAirportId ?? 'home'
      const fallbackDest = scene.airports.find((a) => a.id !== curAirport)?.id ?? 'mist'
      setExploreTargetId(fallbackDest)
      scene.setTargetAirport(fallbackDest)
      scene.setWaypoints([], 0)
      if (placeAtStart) scene.placeAtAirport(curAirport)
      prevPhaseRef.current = scene.telemetry.phase
    }
  }

  // Re-initialize mission whenever `contract` prop switches (e.g. accepting an outbound contract at a remote airport)
  useEffect(() => {
    const scene = sceneRef.current
    if (!scene) return
    initMissionForContract(scene, contract, true)
    wrapRef.current?.focus({ preventScroll: true })
  }, [contract?.id])

  // Update free-explore beacon target when user clicks an airport pill on the minimap
  useEffect(() => {
    const scene = sceneRef.current
    if (!scene || contractRef.current) return
    scene.setTargetAirport(exploreTargetId)
    scene.setWaypoints([], 0)
  }, [exploreTargetId])

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const scene = createScene(paramsRef.current)
    sceneRef.current = scene
    setAirports(scene.airports)

    const noise = createSound()
    noise.setOn(sound)
    noise.setVolume(volume)
    noise.setRadio(radio)
    soundRef.current = noise

    initMissionForContract(scene, contractRef.current, true)

    const onHide = () => {
      noise.pause(document.hidden || pausedRef.current)
      if (document.hidden) onBlur()
    }
    document.addEventListener('visibilitychange', onHide)

    // Pre-render the 128x128 archipelago terrain once onto an offscreen canvas for fast 60fps minimap rendering
    const mapTerrain = document.createElement('canvas')
    mapTerrain.width = scene.minimapSize
    mapTerrain.height = scene.minimapSize
    const mTerrainCtx = mapTerrain.getContext('2d')
    if (mTerrainCtx) {
      const img = mTerrainCtx.createImageData(scene.minimapSize, scene.minimapSize)
      const land = scene.minimapLand
      for (let i = 0; i < land.length; i++) {
        const v = land[i]
        const o = i * 4
        if (v === 0) { img.data[o] = 16; img.data[o + 1] = 52; img.data[o + 2] = 88; img.data[o + 3] = 255 }
        else if (v === 1) { img.data[o] = 74; img.data[o + 1] = 152; img.data[o + 2] = 84; img.data[o + 3] = 255 }
        else if (v === 2) { img.data[o] = 132; img.data[o + 1] = 168; img.data[o + 2] = 122; img.data[o + 3] = 255 }
        else { img.data[o] = 216; img.data[o + 1] = 232; img.data[o + 2] = 246; img.data[o + 3] = 255 }
      }
      mTerrainCtx.putImageData(img, 0, 0)
    }

    let image: ImageData | null = null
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
      const ch = Math.max(1, wrap.clientHeight)
      if (!cw || !ch) return
      const auto = Math.min(12, Math.max(2, Math.round(Math.sqrt((cw * ch) / 155000))))
      const px = pixelSize > 0 ? Math.round(pixelSize) : auto
      const lw = Math.ceil(cw / px)
      const lh = Math.ceil(ch / px)
      if (scene.width !== lw || scene.height !== lh) {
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
    layout()
    const ro = new ResizeObserver(layout)
    ro.observe(wrap)

    const held = heldRef.current
    held.clear()
    const sendInputs = () => {
      let turn = 0
      let climb = 0
      let thr = 0
      if (held.has('KeyA')) turn -= 1
      if (held.has('KeyD')) turn += 1
      if (held.has('KeyW')) climb -= 1
      if (held.has('KeyS')) climb += 1
      if (held.has('ShiftLeft') || held.has('ShiftRight') || held.has('KeyI') || held.has('KeyE')) thr += 1
      if (held.has('KeyQ') || held.has('ControlLeft') || held.has('ControlRight') || held.has('KeyX')) thr -= 1
      if (touchThrottleRef.current !== 0) thr = touchThrottleRef.current
      const padA = padAxesRef.current
      if (padA.throttle !== 0) thr = padA.throttle
      const st = stickRef.current
      scene.setKeys(
        Math.max(-1, Math.min(1, turn + st.x + padA.turn)),
        Math.max(-1, Math.min(1, climb + st.y + padA.climb)),
        thr > 0,
        0,
      )
      scene.setThrottleInput(thr)
    }
    sendInputsRef.current = sendInputs

    const typing = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      return !!el && el !== wrap && (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(el.tagName) || el.isContentEditable)
    }

    const onKey = (e: KeyboardEvent) => {
      const plain = !e.repeat && !e.metaKey && !e.altKey
      if (e.code === 'Escape') {
        if (intelRef.current) { openIntel(false); return }
        if (pausedRef.current) { togglePause(); return }
        if (tutorialStepRef.current !== null) { toggleTutorial(false); return }
      }
      if (e.code === 'KeyH' && plain && !e.ctrlKey) {
        e.preventDefault()
        openIntel(!intelRef.current)
        return
      }
      if (e.code === 'KeyP' && plain && !e.ctrlKey && !modalOpenRef.current) {
        e.preventDefault()
        if (intelRef.current) openIntel(false)
        togglePause()
        return
      }
      if (e.code === 'KeyT' && plain && !e.ctrlKey && !modalOpenRef.current) {
        e.preventDefault()
        toggleTutorial()
        return
      }
      if (pausedRef.current || intelRef.current || modalOpenRef.current) return
      if (typing(e)) return
      wake()

      if ((e.code === 'Comma' || e.code === 'KeyC') && plain && !e.ctrlKey) {
        scene.recenterCamera()
        setViewMode(scene.view)
        return
      }
      if ((e.code === 'KeyO' || e.code === 'Space') && !e.metaKey && !e.altKey) {
        e.preventDefault()
        if (e.repeat) return
        scene.toggleView()
        setViewMode(scene.view)
        return
      }
      if (e.code === 'KeyF' && plain && !e.ctrlKey) {
        const nextFlap = scene.cycleFlaps()
        showToast(`襟翼 ${FLAP_LABELS[nextFlap]}`)
        return
      }
      if (
        ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyI', 'KeyE', 'KeyQ', 'KeyX', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight'].includes(e.code)
        || e.code.startsWith('Arrow')
      ) {
        if (e.code.startsWith('Arrow') || e.code === 'ControlLeft' || e.code === 'ControlRight') e.preventDefault()
        held.add(e.code)
        sendInputs()
      }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      if (held.delete(e.code)) sendInputs()
    }

    const onBlur = () => {
      held.clear()
      resetTouchInputs()
    }

    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)

    let raf = 0
    let last = performance.now()
    let lastUiAt = 0
    let lastTargetAt = 0
    const prevPad = { a: true, b: true, x: true, y: true, lb: true, rb: true, start: true, back: true, r3: true, dir: 0 }

    const drawMinimap = (tel: FlightTelemetry, nowMs: number) => {
      const mc = minimapRef.current
      if (!mc) return
      const mctx = mc.getContext('2d')
      if (!mctx) return
      const S = mc.width
      const N = scene.worldSize
      const scale = S / N

      // Draw archipelago coastlines centered around the world (or wrapped so home/airports stay crisp)
      mctx.drawImage(mapTerrain, 0, 0, S, S)

      // Subtle nautical grid
      mctx.strokeStyle = 'rgba(168, 216, 255, 0.14)'
      mctx.lineWidth = 1
      for (let g = 1; g < 4; g++) {
        const p = Math.round((S * g) / 4) + 0.5
        mctx.beginPath(); mctx.moveTo(p, 0); mctx.lineTo(p, S); mctx.stroke()
        mctx.beginPath(); mctx.moveTo(0, p); mctx.lineTo(S, p); mctx.stroke()
      }

      const targetId = contractRef.current?.toAirportId ?? exploreTargetRef.current
      const destAirport = scene.airports.find((a) => a.id === targetId)
      const activeMission = missionRef.current
      const nextWp = activeMission?.waypoints[activeMission.waypointIndex]

      // Route dashed line from player -> waypoint -> destination airport
      const px = tel.x * scale
      const py = tel.y * scale
      const drawSeg = (x1: number, y1: number, x2: number, y2: number, color: string) => {
        if (Math.hypot(x2 - x1, y2 - y1) > S * 0.55) return // skip long wrap-around jump line
        mctx.save()
        mctx.strokeStyle = color
        mctx.lineWidth = 1.5
        mctx.setLineDash([4, 3])
        mctx.beginPath()
        mctx.moveTo(x1, y1)
        mctx.lineTo(x2, y2)
        mctx.stroke()
        mctx.restore()
      }

      if (nextWp) {
        const wx = nextWp.x * scale
        const wy = nextWp.y * scale
        drawSeg(px, py, wx, wy, '#ffd86b')
        if (destAirport) drawSeg(wx, wy, destAirport.x * scale, destAirport.y * scale, 'rgba(136, 255, 200, 0.65)')
        // Waypoint ring dot
        mctx.strokeStyle = '#ffd86b'
        mctx.lineWidth = 2
        mctx.beginPath()
        mctx.arc(wx, wy, 4.5, 0, Math.PI * 2)
        mctx.stroke()
      } else if (destAirport) {
        drawSeg(px, py, destAirport.x * scale, destAirport.y * scale, '#8cffc7')
      }

      // Airports + labels
      const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.006)
      mctx.font = 'bold 10px system-ui, sans-serif'
      mctx.textAlign = 'center'
      for (const a of scene.airports) {
        const ax = a.x * scale
        const ay = a.y * scale
        const isDest = a.id === targetId
        if (isDest) {
          mctx.strokeStyle = `rgba(136, 255, 200, ${0.45 + 0.55 * pulse})`
          mctx.lineWidth = 2
          mctx.beginPath()
          mctx.arc(ax, ay, 6 + pulse * 3, 0, Math.PI * 2)
          mctx.stroke()
        }
        mctx.fillStyle = isDest ? '#8cffc7' : a.isHome ? '#6ecbff' : '#ffd87a'
        mctx.fillRect(ax - 3, ay - 3, 6, 6)
        mctx.strokeStyle = '#071525'
        mctx.lineWidth = 2.5
        const lx = Math.max(15, Math.min(S - 15, ax))
        const ly = ay < 14 ? ay + 13 : ay - 6
        mctx.strokeText(a.shortName, lx, ly)
        mctx.fillStyle = isDest ? '#b8ffe0' : '#f0f7ff'
        mctx.fillText(a.shortName, lx, ly)
      }

      // Player aircraft triangle
      mctx.save()
      mctx.translate(px, py)
      mctx.rotate(tel.yaw)
      mctx.fillStyle = '#ffffff'
      mctx.strokeStyle = '#f06434'
      mctx.lineWidth = 1.5
      mctx.beginPath()
      mctx.moveTo(0, -6)
      mctx.lineTo(4.5, 5)
      mctx.lineTo(0, 2.5)
      mctx.lineTo(-4.5, 5)
      mctx.closePath()
      mctx.fill()
      mctx.stroke()
      mctx.restore()
    }

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
      last = now
      if (!scene.width) return

      const frozen = pausedRef.current || intelRef.current || modalOpenRef.current

      // Poll Xbox / IINE standard gamepad every frame
      const gp = pollStandardGamepad()
      if (gp.connected !== padConnectedRef.current) {
        padConnectedRef.current = gp.connected
        setPadConnected(gp.connected)
      }
      if (gp.connected) {
        const anyBtn = gp.a || gp.b || gp.x || gp.y || gp.lb || gp.rb || gp.start || gp.back || gp.r3 || gp.rt > 0.1 || gp.lt > 0.1 || Math.abs(gp.lx) > 0.2 || Math.abs(gp.ly) > 0.2
        if (anyBtn) wake()

        if (gp.start && !prevPad.start) {
          if (intelRef.current) openIntel(false)
          else if (!modalOpenRef.current) togglePause()
        }
        if (gp.back && !prevPad.back && !modalOpenRef.current) {
          if (pausedRef.current) togglePause()
          openIntel(!intelRef.current)
        }
        if (gp.r3 && !prevPad.r3 && !frozen) {
          toggleTutorial()
        }

        if (frozen) {
          padAxesRef.current = { turn: 0, climb: 0, throttle: 0 }
          sendInputs()
          // Navigate Pause / Landed / Crash modal buttons with LS / D-Pad + A confirm + B cancel
          const navDir = gp.dpadY !== 0 ? gp.dpadY : gp.dpadX !== 0 ? gp.dpadX : gp.ly > 0.55 ? 1 : gp.ly < -0.55 ? -1 : 0
          const container = modalBoxRef.current
          const btns = Array.from(container?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
          if (navDir !== 0 && navDir !== prevPad.dir && btns.length > 0) {
            const idx = btns.findIndex((b) => b === document.activeElement)
            const nextIdx = idx < 0 ? (navDir > 0 ? 0 : btns.length - 1) : (idx + navDir + btns.length) % btns.length
            btns[nextIdx].focus()
          }
          if (gp.a && !prevPad.a && btns.length > 0) {
            const focused = document.activeElement instanceof HTMLButtonElement && container?.contains(document.activeElement)
              ? document.activeElement
              : btns[0]
            focused.click()
          }
          if (gp.b && !prevPad.b) {
            if (intelRef.current) openIntel(false)
            else if (pausedRef.current) togglePause()
            else if (modalOpenRef.current && btns.length > 0) {
              const resumeBtn = container?.querySelector<HTMLButtonElement>('[data-pad-cancel]')
              resumeBtn?.click()
            }
          }
          prevPad.dir = navDir
        } else {
          prevPad.dir = 0
          const padTurn = Math.max(-1, Math.min(1, gp.lx + gp.dpadX))
          const padClimb = Math.max(-1, Math.min(1, gp.ly + gp.dpadY))
          const padThr = gp.rt > 0.08 && gp.lt <= 0.08 ? Math.max(0.45, gp.rt)
            : gp.lt > 0.08 && gp.rt <= 0.08 ? -Math.max(0.45, gp.lt) : 0
          padAxesRef.current = { turn: padTurn, climb: padClimb, throttle: padThr }
          sendInputs()

          if (gp.rx !== 0 || gp.ry !== 0) {
            scene.orbitCamera(-gp.rx * dt * 2.4, gp.ry * dt * 1.7)
          }
          if (gp.y && !prevPad.y) {
            scene.toggleView()
            setViewMode(scene.view)
          }
          if (gp.x && !prevPad.x) {
            scene.recenterCamera()
            setViewMode(scene.view)
          }
          if (gp.lb && !prevPad.lb) {
            const nextFlap = scene.cycleFlaps()
            showToast(`襟翼 ${FLAP_LABELS[nextFlap]}`)
          }
          if (gp.rb && !prevPad.rb) cycleExploreTarget()
          if (gp.a && !prevPad.a && scene.telemetry.phase === 'parked' && scene.telemetry.currentAirportId) {
            setLandedModalAirportId(scene.telemetry.currentAirportId)
          }
        }
        prevPad.a = gp.a
        prevPad.b = gp.b
        prevPad.x = gp.x
        prevPad.y = gp.y
        prevPad.lb = gp.lb
        prevPad.rb = gp.rb
        prevPad.start = gp.start
        prevPad.back = gp.back
        prevPad.r3 = gp.r3
      } else if (padAxesRef.current.turn !== 0 || padAxesRef.current.climb !== 0 || padAxesRef.current.throttle !== 0) {
        padAxesRef.current = { turn: 0, climb: 0, throttle: 0 }
        sendInputs()
      }

      if (!frozen) {
        const camera = cameraStickRef.current
        const horizontal = Number(held.has('ArrowLeft')) - Number(held.has('ArrowRight')) - camera.x
        const vertical = Number(held.has('ArrowDown')) - Number(held.has('ArrowUp')) + camera.y
        if (horizontal || vertical) {
          const previousView = scene.view
          scene.orbitCamera(horizontal * dt * 2.4, vertical * dt * 1.7)
          if (scene.view !== previousView) setViewMode(scene.view)
        }
        scene.step(dt)
      }

      const tel = scene.telemetry
      const phaseChanged = prevPhaseRef.current !== tel.phase
      if (tel.phase === 'airborne') hasFlownRef.current = true

      // Update active station mission
      const m = missionRef.current
      if (!frozen && m && !document.hidden) {
        const stepOut = m.update(tel, dt)
        stationResultRef.current = stepOut.readout.status
        if (stepOut.passedWaypoint) {
          scene.celebrateAt(stepOut.passedWaypoint.x, stepOut.passedWaypoint.y, stepOut.passedWaypoint.z)
          scene.setWaypoints(m.waypoints, m.waypointIndex)
          noise.chime(2)
          showToast('通過航點環！', `下一站：${stepOut.readout.target}`)
        }
        if (stepOut.justCompleted && contractRef.current && !settledInFlightRef.current) {
          settledInFlightRef.current = true
          noise.chime(3)
          const job = contractRef.current
          const destId = m.destination?.id ?? job.toAirportId
          const earned = stationInfoRef.current?.onDeliverContract(job, destId, tel.lastLanding)
          setDeliveredBanner({
            name: job.name,
            reward: practice ? 0 : typeof earned === 'number' ? earned : job.reward,
            airportName: AIRPORT_NAMES[destId] ?? destId,
          })
        }
        if (now - lastUiAt >= 85 || stepOut.passedWaypoint || stepOut.justCompleted) {
          setMissionReadout(stepOut.readout)
        }
      }

      // Detect landing touchdown -> full stop (parked after having flown)
      if (!frozen && prevPhaseRef.current !== 'parked' && tel.phase === 'parked' && hasFlownRef.current && tel.currentAirportId) {
        resetTouchInputs()
        hasFlownRef.current = false
        setLandingSummary(tel.lastLanding)
        stationInfoRef.current?.onAirportLanded(tel.currentAirportId, tel.lastLanding)
        if (!settledInFlightRef.current) noise.chime(2)
        setLandedModalAirportId(tel.currentAirportId)
      }

      // Detect crash outside runway
      if (!frozen && tel.phase === 'crashed' && !crashPenalizedRef.current) {
        resetTouchInputs()
        crashPenalizedRef.current = true
        stationResultRef.current = 'ejected'
        stationInfoRef.current?.onCrashPenalty()
        setCrashedModal(true)
      }
      prevPhaseRef.current = tel.phase

      // Update 4-step Station Tutorial progress
      const tStep = tutorialStepRef.current
      if (!frozen && tStep !== null && tStep < 4) {
        if (tStep === 0 && tel.phase === 'airborne') {
          noise.chime(2)
          tutorialNavRef.current = { time: 0, turned: 0, lastYaw: tel.yaw }
          setTutorialStep(1)
        } else if (tStep === 1 && tel.phase === 'airborne') {
          const dyaw = Math.abs(Math.atan2(Math.sin(tel.yaw - tutorialNavRef.current.lastYaw), Math.cos(tel.yaw - tutorialNavRef.current.lastYaw)))
          tutorialNavRef.current.lastYaw = tel.yaw
          tutorialNavRef.current.turned += dyaw
          tutorialNavRef.current.time += dt
          if (tutorialNavRef.current.turned >= 0.7 || tutorialNavRef.current.time >= 4.5 || (tel.nearbyAirport && tel.nearbyAirport.id !== (contractRef.current?.fromAirportId ?? 'home'))) {
            noise.chime(2)
            setTutorialStep(2)
          }
        } else if (tStep === 2 && tel.phase === 'airborne') {
          if (tel.throttle <= 0.45 || (tel.nearbyAirport && tel.nearbyAirport.distance < 220 && tel.speed <= tel.maxLandingSpeed)) {
            noise.chime(2)
            setTutorialStep(3)
          }
        } else if (tStep === 3 && tel.phase === 'parked' && tel.currentAirportId) {
          noise.chime(3)
          setTutorialStep(4)
          setTimeout(() => setTutorialStep((cur) => (cur === 4 ? null : cur)), 3500)
        }
      }

      if (phaseChanged || now - lastUiAt >= 85) {
        lastUiAt = now
        setTelemetry(tel)
      }
      if (now - lastTargetAt >= 55) {
        lastTargetAt = now
        setScreenTarget(scene.getScreenTarget())
      }

      const happened = scene.takeSounds()
      for (let i = 0; i < happened.length; i++) noise.play(happened[i])
      noise.update(scene.audio)

      const bytes = scene.render()
      if (!image) image = new ImageData(bytes as unknown as Uint8ClampedArray<ArrayBuffer>, scene.width, scene.height)
      ctx.putImageData(image, 0, 0)
      drawMinimap(tel, now)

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
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      fire?.removeEventListener('webglcontextlost', onFireLost)
      layer?.dispose()
      document.removeEventListener('visibilitychange', onHide)
      noise.dispose()
      sceneRef.current = null
      soundRef.current = null
    }
  }, [])

  useEffect(() => {
    sceneRef.current?.setParams(paramsRef.current)
  }, [signature])

  useEffect(() => {
    soundRef.current?.setOn(sound)
    soundRef.current?.setVolume(volume)
    soundRef.current?.setRadio(radio)
  }, [sound, volume, radio])

  const mine = (e: React.SyntheticEvent) => e.stopPropagation()

  function renderTouchStick(kind: 'flight' | 'camera', label: string) {
    const isFlight = kind === 'flight'
    const ref = isFlight ? stickRef : cameraStickRef
    const value = isFlight ? stick : cameraStick
    function update(next: typeof CENTERED_STICK) {
      ref.current = next
      if (isFlight) {
        setStick(next)
        sendInputsRef.current()
      } else setCameraStick(next)
    }
    function move(e: ReactPointerEvent<HTMLDivElement>) {
      if (ref.current.id !== e.pointerId) return
      const bounds = e.currentTarget.getBoundingClientRect()
      const radius = bounds.width * 0.34
      const x = (e.clientX - bounds.left - bounds.width / 2) / radius
      const y = (e.clientY - bounds.top - bounds.height / 2) / radius
      const distance = Math.hypot(x, y)
      const gain = distance <= 0.12 ? 0 : Math.min(1, (distance - 0.12) / 0.88) / distance
      update({ id: e.pointerId, x: x * gain, y: y * gain })
    }
    function release(e: ReactPointerEvent<HTMLDivElement>) {
      if (ref.current.id === e.pointerId) update(CENTERED_STICK)
    }
    return (
      <div
        className="civ-touch-stick"
        role="group"
        aria-label={`${label}搖桿`}
        data-held={value.id !== -1}
        onPointerDown={(e) => {
          if (e.button !== 0 || ref.current.id !== -1) return
          wake()
          e.currentTarget.setPointerCapture(e.pointerId)
          ref.current = { ...CENTERED_STICK, id: e.pointerId }
          move(e)
        }}
        onPointerMove={move}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
      >
        <span className="civ-touch-knob" aria-hidden="true" style={{ left: `${50 + value.x * 28}%`, top: `${50 + value.y * 28}%` }} />
        <span className="civ-touch-stick-label" aria-hidden="true">{label}</span>
      </div>
    )
  }

  function syncTouchThrottle() {
    const direction = Array.from(throttlePointers.current.values()).at(-1) ?? 0
    touchThrottleRef.current = direction
    setTouchThrottle(direction)
    sendInputsRef.current()
  }

  function renderThrottleButton(direction: -1 | 1, label: string) {
    function release(e: ReactPointerEvent<HTMLButtonElement>) {
      if (throttlePointers.current.delete(e.pointerId)) syncTouchThrottle()
    }
    return (
      <button
        type="button"
        className="civ-touch-btn civ-touch-trigger"
        data-throttle={direction}
        data-held={touchThrottle === direction}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          wake()
          e.currentTarget.setPointerCapture(e.pointerId)
          throttlePointers.current.set(e.pointerId, direction)
          syncTouchThrottle()
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
      >{label}</button>
    )
  }

  const nearby = telemetry.nearbyAirport
  const canGuideHere = missionReadout?.status !== 'active'
    || (missionReadout.targetKind === 'airport' && nearby?.id === contract?.toAirportId)
  const approach = nearby?.showIls && canGuideHere && !paused && !intel && !landedModalAirportId && !crashedModal ? nearby : null
  const alignedOnFinal = !!approach && Math.abs(approach.locError) < 0.2 && Math.abs(approach.headingError) < 0.15
  const heightOnFinal = !!approach && Math.abs(approach.gsError) < 0.25
  const approachReady = alignedOnFinal && heightOnFinal && !!approach?.speedOk
  const landingTip = landingSummary && LANDING_FACTORS[landingSummary.limitingFactors[0]]?.tip
  const phaseLabel =
    telemetry.phase === 'parked' ? '跑道待命'
      : telemetry.phase === 'taxi' ? '跑道滑行'
        : telemetry.phase === 'landing' ? '降落減速中'
          : telemetry.phase === 'crashed' ? '發生迫降'
            : approachReady ? '進場穩定'
              : '飛行中'

  const phaseTone =
    telemetry.phase === 'crashed' ? 'danger'
      : approachReady ? 'ready'
        : telemetry.phase === 'parked' || telemetry.phase === 'taxi' ? 'ground' : 'air'

  const showFlightHelp = !paused && !intel && !landedModalAirportId && !crashedModal
  const showTutorialPrompt = showFlightHelp && showTutorialInvite && tutorialStep === null && !approach
    && (telemetry.phase === 'parked' || telemetry.phase === 'taxi')
  let guidance: { tone: 'info' | 'ready'; text: string } | null = null
  if (showFlightHelp && tutorialStep === null) {
    if (telemetry.phase === 'parked' || telemetry.phase === 'taxi') {
      const accelerate = showTouch ? '按住「加速」' : padConnected ? '按住 RT 加速' : '按住 Shift 加速'
      const rotate = showTouch ? '下拉搖桿' : padConnected ? '下拉左搖桿' : '按 S 拉升'
      if (telemetry.speed >= telemetry.takeoffSpeed) {
        guidance = { tone: 'ready', text: `已達起飛速度。${rotate}起飛。` }
      } else {
        guidance = {
          tone: 'info',
          text: `${accelerate}，達 ${Math.round(telemetry.takeoffSpeed)} 節後${rotate}。`,
        }
      }
    } else if (telemetry.phase === 'airborne' && nearby && canGuideHere && !approach && nearby.distance < 650) {
      guidance = {
        tone: 'info',
        text: '飛到跑道一端外側，再轉向中線進場。',
      }
    } else if (telemetry.phase === 'landing') {
      const brake = showTouch ? '按住「減速」' : padConnected ? '按住 LT' : '按住 Q'
      guidance = {
        tone: 'ready',
        text: `主輪已觸地。${brake}可加強輪煞。`,
      }
    }
  }

  // Airport modal outbound jobs
  const landedAirportName = landedModalAirportId ? (AIRPORT_NAMES[landedModalAirportId] ?? landedModalAirportId) : ''
  const outboundJobs = landedModalAirportId && stationInfo
    ? stationInfo.allJobs.filter((j) => j.fromAirportId === landedModalAirportId)
    : []

  const handleResumeTakeoffFromModal = () => {
    const airportId = landedModalAirportId
    setLandedModalAirportId(null)
    setDeliveredBanner(null)
    if (sceneRef.current && practice && settledInFlightRef.current) {
      initMissionForContract(sceneRef.current, contract, true)
    } else if (sceneRef.current && airportId) {
      sceneRef.current.placeAtAirport(airportId)
      if (!contract || settledInFlightRef.current) {
        stationInfo?.onStartExplore(airportId)
        const nextDest = sceneRef.current.airports.find((a) => a.id !== airportId)?.id ?? 'home'
        setExploreTargetId(nextDest)
        sceneRef.current.setTargetAirport(nextDest)
        sceneRef.current.setWaypoints([], 0)
      }
    }
    wrapRef.current?.focus({ preventScroll: true })
  }

  const handleRetryAfterCrash = () => {
    const startId = contract?.fromAirportId ?? stationInfo?.currentAirportId ?? 'home'
    if (sceneRef.current) {
      initMissionForContract(sceneRef.current, contract, true)
      sceneRef.current.placeAtAirport(startId)
    }
    setCrashedModal(false)
    wrapRef.current?.focus({ preventScroll: true })
  }

  // Off-screen target edge pill coordinates
  let edgeStyle: React.CSSProperties | null = null
  if (screenTarget && !screenTarget.inView && !paused && !intel && !landedModalAirportId && !crashedModal) {
    const sin = Math.sin(screenTarget.angle)
    const cos = Math.cos(screenTarget.angle)
    const leftPct = Math.max(10, Math.min(90, 50 + sin * 40))
    const topPct = Math.max(16, Math.min(82, 50 - cos * 36))
    edgeStyle = { left: `clamp(6rem, ${leftPct}%, calc(100% - 6rem))`, top: `${topPct}%` }
  }

  const activeTargetAirportId = contract?.toAirportId ?? exploreTargetId
  const activeDestName = AIRPORT_NAMES[activeTargetAirportId] ?? '群島機場'
  const landmark = AIRFIELD_GUIDES[activeTargetAirportId]?.landmark

  return (
    <div
      ref={wrapRef}
      tabIndex={0}
      className={`fighter-screen relative h-screen min-h-[320px] w-full touch-none select-none overflow-hidden bg-[#2468b4] outline-none${padConnected ? ' has-flight-pad' : ''}${showTouch ? ' has-touch-flight' : ''}`}
      style={{ cursor: 'grab', height: '100dvh', WebkitTouchCallout: 'none', WebkitTapHighlightColor: 'transparent' }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerEnter={() => wrapRef.current?.focus({ preventScroll: true })}
      onPointerDown={(e) => {
        if (paused || intel || landedModalAirportId || crashedModal) return
        wake()
        if (e.pointerType === 'touch' && !touchUsed) setTouchUsed(true)
        if ((e.pointerType === 'touch' || e.button === 0) && !orbitDrag.current) {
          e.currentTarget.setPointerCapture(e.pointerId)
          orbitDrag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
        }
        wrapRef.current?.focus({ preventScroll: true })
      }}
      onPointerMove={(e) => {
        if (paused || intel || landedModalAirportId || crashedModal) return
        const drag = orbitDrag.current
        if (!drag || drag.id !== e.pointerId) return
        sceneRef.current?.orbitCamera((drag.x - e.clientX) * 0.008, (e.clientY - drag.y) * 0.006)
        drag.x = e.clientX
        drag.y = e.clientY
      }}
      onPointerUp={(e) => {
        if (orbitDrag.current?.id === e.pointerId) orbitDrag.current = null
      }}
      onLostPointerCapture={(e) => {
        if (orbitDrag.current?.id === e.pointerId) orbitDrag.current = null
      }}
    >
      <canvas
        ref={canvasRef}
        aria-label="群島航空站飛行畫面。Shift/I 加速、Q/Ctrl 減速、W 低頭、S 抬頭、A/D 轉向、O 切換視角。"
        role="img"
        className="absolute block"
        style={{ imageRendering: 'pixelated' }}
      />
      <canvas ref={fireRef} aria-hidden="true" className="pointer-events-none absolute block" />

      {/* Top-left: Clean Civilian Flight Instrument & Mission HUD */}
      <div className="station-hud-left" onPointerDown={mine} onPointerMove={mine} onPointerUp={mine}>
        <section className="civ-instrument-card" aria-label="飛行儀表">
          <div className="civ-instrument-head">
            <strong>{contract ? `${contract.name}${practice ? ' · 練習' : ''}` : '自由探索'}</strong>
            <span className={`civ-phase-badge is-${phaseTone}`}>{phaseLabel}</span>
          </div>
          <div className="civ-gauges">
            <div>
              <span>空速</span>
              <strong>{Math.round(telemetry.speed)} <small>節</small></strong>
            </div>
            <div>
              <span>高度</span>
              <strong>{Math.round(telemetry.agl)} <small>m</small></strong>
            </div>
            <div>
              <span>油門</span>
              <strong>{Math.round(telemetry.throttle * 100)}<small>%</small></strong>
            </div>
          </div>
          <div className="civ-throttle-track" aria-label={`油門 ${Math.round(telemetry.throttle * 100)}%`}>
            <div className="civ-throttle-fill" style={{ width: `${Math.round(telemetry.throttle * 100)}%` }} />
          </div>
          {stationInfo && (
            <div className="civ-meta-row">
              {stationInfo.freePlay ? <span>不限油料</span> : <><span>機況 {stationInfo.condition}/5</span><span>油料 {stationInfo.fuel}/{stationInfo.capacity}</span></>}
              <span>襟翼 {FLAP_LABELS[telemetry.flaps].split(' ')[0]}</span>
            </div>
          )}
          <div className="civ-meta-row civ-flight-detail">
            <span>{aircraftName ?? stationInfo?.aircraftName ?? '海鷗輕航機'}</span>
            <span>{telemetry.windSpeed > 4 ? '💨 側風注意' : telemetry.windSpeed > 2 ? '☁ 微風' : '☀ 平穩氣流'}</span>
            {practice ? <span>不計資源</span> : <span>幣 {stationInfo?.credits ?? 0}</span>}
          </div>
          {guidance && <p className={`civ-guidance is-${guidance.tone}`} role="status">{guidance.text}</p>}
          {showTutorialPrompt && (
            <div className="civ-tutorial-invite">
              <button type="button" className="civ-invite-start" onClick={() => toggleTutorial(true)}>
                新手教學 <small>{padConnected ? 'R3' : !showTouch ? 'T' : ''}</small>
              </button>
              <button
                type="button"
                className="civ-invite-dismiss"
                aria-label="略過新手教學提示"
                onClick={() => { setShowTutorialInvite(false); stationInfo?.onMarkTutorialSeen() }}
              >
                略過
              </button>
            </div>
          )}
        </section>

        {tutorialStep !== null && showFlightHelp && (
          <aside className="civ-tutorial-card" role="status" aria-live="polite">
            <div className="civ-tutorial-head">
              <span>{tutorialStep < 4 ? `新手教學 · ${tutorialStep + 1} / 4` : '新手教學完成'}</span>
              <div className="civ-tutorial-actions">
                {tutorialStep < 4 && (
                  <button type="button" onClick={() => setTutorialStep((s) => (s === null ? null : s + 1))}>
                    跳過此步
                  </button>
                )}
                <button type="button" onClick={() => toggleTutorial(false)}>關閉</button>
              </div>
            </div>
            {tutorialStep < 4 ? (
              <>
                <h3>{TUTORIAL_STEPS[tutorialStep].title}</h3>
                <p>{(showTouch && TOUCH_TUTORIAL_TIPS[tutorialStep]) || TUTORIAL_STEPS[tutorialStep].body}</p>
              </>
            ) : (
              <>
                <h3>✓ 已掌握起飛、導航與降落！</h3>
                <p>你已可自由在各群島機場間接取委託、運補與探索。</p>
              </>
            )}
            <div className="civ-tutorial-bars" aria-hidden="true">
              {TUTORIAL_STEPS.map((_, idx) => (
                <span key={idx} className={idx < tutorialStep ? 'done' : idx === tutorialStep ? 'active' : ''} />
              ))}
            </div>
          </aside>
        )}

        {contract && missionReadout ? (
          <section className="civ-mission-card" aria-label="委託航線進度">
            <div className="civ-mission-head">
              <span>{AIRPORT_NAMES[contract.fromAirportId]} → {AIRPORT_NAMES[contract.toAirportId]}</span>
              <span className="tabular-nums">
                {missionReadout.completed}/{missionReadout.total} · 剩餘 {missionReadout.seconds} 秒
              </span>
            </div>
            <p className="civ-mission-next">
              {missionReadout.status === 'active' && (
                missionReadout.targetKind === 'waypoint'
                  ? `穿過空中環：${missionReadout.target}`
                  : `降落目的地：${missionReadout.target}`
              )}
              {missionReadout.status === 'complete' && `✓ ${practice ? '練習' : '委託'}已完成（用時 ${missionReadout.elapsed} 秒）`}
              {missionReadout.status === 'timeout' && '已超過限時，可返航或重新接單'}
              {missionReadout.status === 'ejected' && '航程因迫降中止'}
            </p>
            {missionReadout.status === 'active' && !approach && (
              <p className="civ-mission-dir tabular-nums">
                <span className="civ-compass-arrow" style={{ transform: `rotate(${missionReadout.direction}deg)` }}>↑</span>
                <span>
                  {missionReadout.direction === 0 ? '正前方' : `${missionReadout.direction > 0 ? '右' : '左'}轉 ${Math.abs(missionReadout.direction)}°`}
                  {' · '}{missionReadout.distance}m
                </span>
              </p>
            )}
            {landmark && missionReadout.status === 'active' && missionReadout.targetKind === 'airport' && !approach && (
              <p className="civ-mission-hint">{landmark}</p>
            )}
          </section>
        ) : (
          <section className="civ-mission-card" aria-label="探索導引">
            <div className="civ-mission-head">
              <span>導引信標：{activeDestName}</span>
              {screenTarget && <span className="tabular-nums">{screenTarget.distance}m</span>}
            </div>
            {!approach && <p className="civ-mission-hint">{landmark ?? '降落後可開啟當地委託與機庫服務。'}</p>}
          </section>
        )}
      </div>

      {/* ILS Approach Crosshair (Localizer + Glideslope) when lining up for landing */}
      {approach && (
        <div className="civ-ils" role="group" aria-label="ILS 進場導引儀表">
          <div className="civ-ils-head">
            <span>{approach.name}</span>
            <small>{approach.distance} m</small>
          </div>
          <div className="civ-ils-scope">
            <span className="civ-ils-axis-h" />
            <span className="civ-ils-axis-v" />
            <span
              className="civ-ils-loc-bar"
              style={{ left: `${50 + approach.locError * 42}%` }}
              title="跑道中線偏差"
            />
            <span
              className="civ-ils-gs-bar"
              style={{ top: `${50 - approach.gsError * 42}%` }}
              title="下滑道高度指引"
            />
            <span
              className={`civ-ils-diamond ${approachReady ? 'is-locked' : ''}`}
              style={{
                left: `${50 + approach.locError * 42}%`,
                top: `${50 - approach.gsError * 42}%`,
              }}
            />
          </div>
          <dl className="civ-ils-checks">
            <div><dt>進場跑道</dt><dd>{approach.runwayEnd}</dd></div>
            <div><dt>對正</dt><dd className={alignedOnFinal ? 'is-ready' : 'is-warn'}>{alignedOnFinal ? '已對正' : Math.abs(approach.locError) >= 0.2
              ? `中線在${approach.locError > 0 ? '右' : '左'}側` : `航向向${approach.headingError > 0 ? '右' : '左'}修`}</dd></div>
            <div><dt>高度</dt><dd className={heightOnFinal ? 'is-ready' : 'is-warn'}>{heightOnFinal ? '下滑道內' : `${approach.gsError > 0 ? '偏高' : '偏低'} ${Math.round(Math.abs(approach.heightAboveRunway - approach.targetHeight))} m`}</dd></div>
            <div><dt>空速</dt><dd className={approach.speedOk ? 'is-ready' : 'is-warn'}>{approach.speedOk ? '速度合適' : `減至 ${Math.floor(telemetry.maxLandingSpeed)} 節以下`}</dd></div>
          </dl>
          {params.timeOfDay === 'night' && <p className="civ-ils-light-key">綠燈入口 · 紅燈末端</p>}
          <p className="civ-ils-action">{approach.distance < 205 && (approach.gsError > 0.7 || Math.abs(approach.locError) > 0.65)
            ? '進場偏差過大，拉升後重飛' : !approach.speedOk ? (showTouch ? '按住「減速」' : '按 LT／Q 減速') : telemetry.flaps < 2 ? (showTouch ? '按「襟翼」切至 30°' : '按 LB／F 放至 30° 襟翼')
            : !alignedOnFinal ? '小幅轉向，對準中線' : !heightOnFinal ? (approach.gsError > 0 ? `輕推搖桿${showTouch ? '' : '／W'} 下降` : `輕拉搖桿${showTouch ? '' : '／S'} 拉升`)
              : approach.distance <= 200 ? '保持中線，貼近跑道時輕拉拉平' : '維持中線，沿引導燈緩降'}</p>
        </div>
      )}

      {/* Off-screen Target Direction Pill */}
      {edgeStyle && screenTarget && (
        <div className={`civ-edge-indicator ${screenTarget.kind === 'waypoint' ? 'is-wp' : ''}`} style={edgeStyle} aria-hidden="true">
          <span className="civ-edge-arrow" style={{ transform: `rotate(${(screenTarget.angle * 180) / Math.PI}deg)` }}>▲</span>
          <span className="civ-edge-name">{screenTarget.name}</span>
          <span>{screenTarget.distance} m</span>
        </div>
      )}

      {/* Toast notification */}
      {note && (
        <div key={note.n} className="civ-toast" aria-live="polite">
          <strong>{note.text}</strong>
          {note.sub && <span>{note.sub}</span>}
        </div>
      )}

      {/* Top-right: Help (H / BACK) and Tutorial (T / R3) buttons — higher z-index so never occluded */}
      {(showHint || showTouch) && !paused && !landedModalAirportId && !crashedModal && (
        <div className="civ-top-right" onPointerDown={mine} onPointerMove={mine} onPointerUp={mine}>
          {showHint && <button
            type="button"
            className="civ-btn"
            aria-expanded={intel}
            aria-controls="fj-intel"
            onClick={() => { wake(); openIntel(!intel) }}
          >
            <span>{intel ? '關閉說明' : '操作說明'}{!showTouch && <small> · H</small>}</span>
            <PadBadge code="BACK" size="xs" />
          </button>}
          {showTouch && !intel && <button type="button" className="civ-btn civ-touch-pause" onClick={togglePause}>暫停</button>}
          {!showTouch && !showTutorialPrompt && tutorialStep === null && <button
            type="button"
            className="civ-btn"
            onClick={() => { wake(); toggleTutorial(true) }}
          >
            <span>新手教學<small> · T</small></span>
            <PadBadge code="R3" size="xs" />
          </button>}
        </div>
      )}

      {/* Help / Controls Dialog — 100% Traditional Chinese with full Xbox / IINE + Keyboard layout */}
      {intel && (
        <div
          id="fj-intel"
          role="dialog"
          aria-label="群島航空站操作說明"
          className="civ-intel-dialog"
          onPointerDown={mine}
          onPointerMove={mine}
          onPointerUp={mine}
          onContextMenu={mine}
        >
          <div className="civ-intel-head">
            <strong>{showTouch ? '觸控飛行操作' : '🎮 Xbox / IINE 手把與鍵盤操作說明'}</strong>
            <button type="button" className="civ-intel-close" onClick={() => openIntel(false)}>
              {showTouch ? '關閉' : <>關閉 · H / <PadBadge code="B" size="xs" /></>}
            </button>
          </div>
          {showTouch ? <>
            <div className="civ-intel-tips">
              <p><strong>飛行搖桿</strong>　左右轉向。往上推壓低機頭，往下拉抬升機頭。</p>
              <p><strong>鏡頭搖桿</strong>　環顧四周。「視角」切換尾隨、俯視和座艙，「回正」把鏡頭轉回機尾。</p>
              <p><strong>起飛</strong>　按住「加速」。達到起飛速度後，同時下拉飛行搖桿。</p>
              <p><strong>降落</strong>　按「襟翼」切到 30°，按住「減速」，沿光圈和進場儀表對準跑道。</p>
            </div>
            <button type="button" className="civ-btn civ-touch-tutorial" onClick={() => toggleTutorial(true)}>開始新手教學</button>
          </> : <>
          <p className="civ-intel-sub">Xbox / IINE 手把配置（畫面右下角也隨時顯示快捷鍵）</p>
          <div className="civ-intel-grid">
            <div><span className="civ-pad-pair"><PadBadge code="RT" size="sm" /> <code>Shift / I</code></span><span>增加油門／起飛加速</span></div>
            <div><span className="civ-pad-pair"><PadBadge code="LT" size="sm" /> <code>Q / Ctrl</code></span><span>減少油門／進場減速煞車</span></div>
            <div><span className="civ-pad-pair"><PadBadge code="LS" size="sm" /> <code>W A S D</code></span><span>轉向 · 推上＝機頭向下 · 拉下＝機頭向上</span></div>
            <div><span className="civ-pad-pair"><PadBadge code="RS" size="sm" /> <code>↑↓←→ / 拖曳</code></span><span>環繞自由鏡頭</span></div>
            <div><span className="civ-pad-pair"><PadBadge code="Y" size="sm" /> <code>O / Space</code></span><span>切換視角（尾隨／俯視／座艙）</span></div>
            <div><span className="civ-pad-pair"><PadBadge code="X" size="sm" /> <code>, / C</code></span><span>鏡頭回正機尾</span></div>
            <div><span className="civ-pad-pair"><PadBadge code="A" size="sm" /> <code>點擊</code></span><span>確認／跑道上開啟機場選單</span></div>
            <div><span className="civ-pad-pair"><PadBadge code="B" size="sm" /> <code>Esc</code></span><span>取消／關閉選單繼續起飛</span></div>
            <div><span className="civ-pad-pair"><PadBadge code="LB" size="sm" /> <code>F</code> / <PadBadge code="RB" size="sm" /></span><span>LB 切換襟翼 (0°/15°/30°) · RB 切換機場</span></div>
            <div><span className="civ-pad-pair"><PadBadge code="START" size="sm" /> / <PadBadge code="BACK" size="sm" /></span><span>START 暫停 · BACK 操作說明</span></div>
          </div>
          <div className="civ-intel-tips">
            <p><strong>起飛：</strong>停在跑道時按住 <PadBadge code="RT" size="xs" />（或 <code>Shift</code>）加速滑行，達起飛速度後<strong>往下拉</strong> <PadBadge code="LS" size="xs" />（或按 <code>S</code>）拉起機頭離地。</p>
            <p><strong>導航：</strong>左搖桿往上推／按 <code>W</code> 壓低機頭、往下拉／按 <code>S</code> 拉升機頭；沿左下角雷達與天際光柱飛往目的機場。</p>
            <p><strong>降落：</strong>進場時按 <PadBadge code="LB" size="xs" />（<code>F</code>）開 30° 襟翼並按 <PadBadge code="LT" size="xs" />（<code>Q</code>）減速，對準畫面 <strong>ILS 十字框</strong> 緩降觸地滑行！</p>
          </div>
          </>}
        </div>
      )}

      {(!showTouch || (!paused && !intel && !landedModalAirportId && !crashedModal)) && (
        <section className={`civ-minimap-box${showTouch ? ' is-touch' : ''}${showTouch && minimapOpen ? ' is-open' : ''}`} aria-label="群島雷達小地圖" onPointerDown={mine} onPointerMove={mine} onPointerUp={mine}>
          {showTouch ? (
            <button type="button" className="civ-minimap-toggle" aria-label={minimapOpen ? '收起小地圖' : '展開小地圖'} aria-expanded={minimapOpen} onClick={() => setMinimapOpen((open) => !open)}>
              <span>{minimapOpen ? '收起地圖' : '小地圖'}</span>
              <canvas ref={minimapRef} width={MINIMAP_PX} height={MINIMAP_PX} className="civ-minimap-canvas" />
            </button>
          ) : (
            <>
              <div className="civ-minimap-head">
                <span>群島雷達</span>
                <small>{contract ? '委託航線' : '點選導引機場'}</small>
              </div>
              <canvas ref={minimapRef} width={MINIMAP_PX} height={MINIMAP_PX} className="civ-minimap-canvas" />
            </>
          )}
          {!contract && airports.length > 0 && (!showTouch || minimapOpen) && (
            <div className="civ-minimap-targets">
              {airports.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className={exploreTargetId === a.id ? 'is-selected' : ''}
                  onClick={() => {
                    setExploreTargetId(a.id)
                    if (showTouch) setMinimapOpen(false)
                    wrapRef.current?.focus({ preventScroll: true })
                  }}
                >
                  {a.shortName}
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Bottom-right: Always-visible Xbox/IINE Controller Strip + Desktop Quick Controls */}
      {!showTouch && (
        <div className="civ-bottom-stack" onPointerDown={mine} onPointerMove={mine} onPointerUp={mine}>
          {padConnected && <div className="civ-pad-hud" aria-label="Xbox 手把按鍵提示">
            <span><PadBadge code="LS" size="xs" /> 推上低頭／拉下抬頭</span>
            <span><PadBadge code="RT" size="xs" /> 加速</span>
            <span><PadBadge code="LT" size="xs" /> 減速</span>
            <span><PadBadge code="RS" size="xs" /> 環繞鏡頭</span>
            {!contract && <span><PadBadge code="RB" size="xs" /> 切換目標</span>}
          </div>}
          <div className="civ-bottom-bar" role="group" aria-label="快捷控制">
            {telemetry.phase === 'parked' && telemetry.currentAirportId && !landedModalAirportId && (
              <button
                type="button"
                className="civ-btn is-accent"
                onClick={() => setLandedModalAirportId(telemetry.currentAirportId)}
              >
                <span>開啟機場選單</span>
                <PadBadge code="A" size="xs" />
              </button>
            )}
            <button
              type="button"
              className="civ-btn"
              onClick={() => {
                wake()
                sceneRef.current?.toggleView()
                if (sceneRef.current) setViewMode(sceneRef.current.view)
                wrapRef.current?.focus({ preventScroll: true })
              }}
            >
              <span>{VIEW_LABELS[viewMode]} <small>O</small></span>
              <PadBadge code="Y" size="xs" />
            </button>
            <button
              type="button"
              className={`civ-btn ${telemetry.flaps > 0 ? 'is-active' : ''}`}
              onClick={cycleFlapsFromButton}
            >
              <span>襟翼 {FLAP_LABELS[telemetry.flaps].split(' ')[0]} <small>F</small></span>
              <PadBadge code="LB" size="xs" />
            </button>
            <button
              type="button"
              className="civ-btn"
              onClick={() => {
                sceneRef.current?.recenterCamera()
                if (sceneRef.current) setViewMode(sceneRef.current.view)
                wrapRef.current?.focus({ preventScroll: true })
              }}
            >
              <span>回正鏡頭 <small>,</small></span>
              <PadBadge code="X" size="xs" />
            </button>
            <button type="button" className="civ-btn" onClick={togglePause}>
              <span>暫停 <small>P</small></span>
              <PadBadge code="START" size="xs" />
            </button>
            <button
              type="button"
              className="civ-btn is-return"
              onClick={() => onReturnRef.current(stationResultRef.current, settledInFlightRef.current, telemetry.currentAirportId ?? undefined)}
            >
              快速返航回站
            </button>
          </div>
        </div>
      )}

      {showTouch && !paused && !intel && !landedModalAirportId && !crashedModal && (
        <div className="civ-touch-deck" role="group" aria-label="觸控飛行控制" onPointerDown={mine} onPointerMove={mine} onPointerUp={mine}>
          <div className="civ-touch-pilot">
            <div className="civ-touch-throttle" role="group" aria-label="油門控制">
              {renderThrottleButton(1, '加速')}
              {renderThrottleButton(-1, '減速')}
            </div>
            {renderTouchStick('flight', '飛行')}
          </div>
          <div className="civ-touch-camera">
            {renderTouchStick('camera', '鏡頭')}
            <div className="civ-touch-actions" role="group" aria-label="飛行快捷鍵">
              <button type="button" className="civ-touch-btn civ-touch-action is-view" aria-label="切換視角" onClick={() => {
                wake()
                const scene = sceneRef.current
                if (scene) { scene.toggleView(); setViewMode(scene.view) }
              }}>
                <span>視角</span><small>{VIEW_LABELS[viewMode].replace('視角', '')}</small>
              </button>
              <button type="button" className="civ-touch-btn civ-touch-action is-center" aria-label="回正鏡頭" onClick={() => {
                const scene = sceneRef.current
                if (scene) { scene.recenterCamera(); setViewMode(scene.view) }
              }}>回正</button>
              <button type="button" className="civ-touch-btn civ-touch-action is-flap" aria-label={`襟翼 ${FLAP_LABELS[telemetry.flaps].split(' ')[0]}`} onClick={cycleFlapsFromButton}>
                <span>襟翼</span><small>{FLAP_LABELS[telemetry.flaps].split(' ')[0]}</small>
              </button>
              {telemetry.phase === 'parked' && telemetry.currentAirportId ? (
                <button type="button" className="civ-touch-btn civ-touch-action is-nav" aria-label="開啟機場選單" onClick={() => {
                  resetTouchInputs()
                  setLandedModalAirportId(telemetry.currentAirportId)
                }}>機場</button>
              ) : !contract && (
                <button type="button" className="civ-touch-btn civ-touch-action is-nav" aria-label="切換信標" onClick={cycleExploreTarget}>信標</button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Pause Overlay */}
      {paused && (
        <div ref={modalBoxRef} className="flight-paused" role="dialog" aria-modal="true" aria-labelledby="pause-title" onPointerDown={mine} onPointerMove={mine} onPointerUp={mine}>
          <strong id="pause-title">飛行已暫停</strong>
          <div className="pause-menu-buttons">
            <button type="button" autoFocus onClick={togglePause}>繼續飛行</button>
            <button type="button" onClick={() => { togglePause(); openIntel(true) }}>操作說明</button>
            <button type="button" onClick={() => onReturnRef.current(stationResultRef.current, settledInFlightRef.current, telemetry.currentAirportId ?? undefined)}>
              返回主站總覽
            </button>
          </div>
          {!showTouch && <span><PadBadge code="LS" size="xs" /> 選擇 · <PadBadge code="A" size="xs" /> 確認 · <PadBadge code="START" size="xs" /> / P 繼續</span>}
        </div>
      )}

      {/* Compact Side-Docked Landed Airport Card — keeps parked airplane & runway visible! */}
      {landedModalAirportId && (
        <div ref={modalBoxRef} className="civ-landed-dock" role="dialog" aria-labelledby="landed-title" onPointerDown={mine} onPointerMove={mine} onPointerUp={mine}>
          <section className="civ-landed-card">
            <p className="civ-modal-kicker">安全降落 · 機場停泊中</p>
            <h2 id="landed-title">{landedAirportName}</h2>

            {landingSummary && (
              <div className={`civ-grade-card is-grade-${landingSummary.grade}`}>
                <div className="civ-grade-badge">{landingSummary.grade}</div>
                <div>
                  <strong>
                    {landingSummary.grade === 'S' ? '完美輕觸著陸！'
                      : landingSummary.grade === 'A' ? '平穩降落' : '已安全著陸'}
                  </strong>
                  <small>
                    觸地 {landingSummary.touchSpeed} 節 · 下降率 {landingSummary.sinkRate} m/s · 離中線 {landingSummary.centerOffset} m
                    {!practice && landingSummary.bonus > 0 ? ` · 技術獎金 +${landingSummary.bonus} 幣` : ''}
                  </small>
                  {landingTip ? (
                    <p className="civ-grade-tip"><b>{landingSummary.limitingFactors.map(factor => LANDING_FACTORS[factor].reason).join('、')}。</b>{landingTip}</p>
                  ) : (
                    <p className="civ-grade-tip">對準跑道中線，並以合適速度和下降率輕觸地面。</p>
                  )}
                </div>
              </div>
            )}

            {deliveredBanner && (
              <div className="civ-delivery-banner" role="status">
                <strong>{practice ? '✓ 航線練習完成！' : '✓ 委託交件完成！'}</strong>
                <span>{practice ? `已在 ${deliveredBanner.airportName} 停穩。練習結果不計入航空站帳目。`
                  : `${deliveredBanner.name} 已於 ${deliveredBanner.airportName} 交付，獲得 +${deliveredBanner.reward} 航站幣。`}</span>
              </div>
            )}

            {contract && !settledInFlightRef.current && landedModalAirportId !== contract.toAirportId && (
              <p className="civ-modal-note">
                目前執行的「{contract.name}」目的地為 <strong>{AIRPORT_NAMES[contract.toAirportId]}</strong>，{practice ? '可再次起飛繼續練習。' : '可在此加油維修後繼續起飛前往交件。'}
              </p>
            )}

            {contract && !settledInFlightRef.current && landedModalAirportId === contract.toAirportId && missionReadout && missionReadout.completed < missionReadout.total - 1 && (
              <p className="civ-modal-note">
                已抵達 {landedAirportName}，但尚有空中勘察環尚未通過，可再次起飛穿過光環後回來交件。
              </p>
            )}

            {stationInfo && (
              <>
                <div className="civ-modal-stats">
                  <span>航站幣 <strong>{stationInfo.credits}</strong></span>
                  {stationInfo.freePlay ? <span>不存檔 <strong>不限油料</strong></span> : <><span>油料 <strong>{stationInfo.fuel}/{stationInfo.capacity}</strong></span><span>機況 <strong>{stationInfo.condition}/5</strong></span></>}
                </div>
                {!stationInfo.freePlay && <div className="civ-modal-services">
                  <button
                    type="button"
                    disabled={stationInfo.credits < 40 || stationInfo.fuel >= stationInfo.capacity}
                    onClick={stationInfo.onRefuel}
                  >
                    當地加油 +2 · 40 幣
                  </button>
                  <button
                    type="button"
                    disabled={stationInfo.credits < 80 || stationInfo.condition >= 5}
                    onClick={stationInfo.onRepair}
                  >
                    當地檢修至滿格 · 80 幣
                  </button>
                </div>}

                {outboundJobs.length > 0 && (
                  <div className="civ-modal-jobs">
                    <h3>從 {landedAirportName} 出發的委託</h3>
                    {outboundJobs.map((job) => {
                      const replay = stationInfo.freePlay && stationInfo.completed.includes(job.id)
                      const blocked = stationInfo.freePlay ? null : stationInfo.completed.includes(job.id) ? '今日已完成'
                        : stationInfo.condition < 1 ? '需先維修'
                          : stationInfo.fuel < job.fuel ? '油料不足' : null
                      return (
                        <div key={job.id} className="civ-modal-job-row">
                          <div>
                            <strong>{job.name}</strong>
                            <small>
                              {AIRPORT_NAMES[job.fromAirportId]} → {AIRPORT_NAMES[job.toAirportId]}{!stationInfo.freePlay && ` · 油料 ${job.fuel}`}{!replay && ` · 報酬 ${job.reward} 幣`}
                            </small>
                          </div>
                          <button
                            type="button"
                            disabled={!!blocked}
                            onClick={() => {
                              if (stationInfo.onAcceptContract(job)) {
                                setLandedModalAirportId(null)
                                setDeliveredBanner(null)
                              }
                            }}
                          >
                            {blocked ?? (replay ? '重飛練習' : '接單起飛')}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </>
            )}

            <div className="civ-modal-footer">
              <button type="button" data-pad-cancel className="is-primary" onClick={handleResumeTakeoffFromModal}>
                {practice && settledInFlightRef.current ? '從起點再練一次' : '從本跑道再次起飛'} <PadBadge code="B" size="xs" />
              </button>
              <button
                type="button"
                onClick={() => onReturnRef.current(stationResultRef.current, settledInFlightRef.current, landedModalAirportId)}
              >
                {practice ? '返回航空站選單' : '返回主站管理總覽'}
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Crash / Forced Landing Recovery Modal */}
      {crashedModal && (
        <div ref={modalBoxRef} className="civ-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="crash-title" onPointerDown={mine} onPointerMove={mine} onPointerUp={mine}>
          <section className="civ-modal-card">
            <p className="civ-modal-kicker is-danger">航程中止</p>
            <h2 id="crash-title">機體於跑道外發生迫降</h2>
            <p className="civ-modal-note">
              {practice || stationInfo?.freePlay ? '這趟航程因迫降中止。' : '在非跑道區域高速俯衝撞擊地形或海面會造成迫降（機況 -1）。'}進場降落時請先對準島嶼跑道、按 Q / Ctrl 減速並緩慢下降。
            </p>
            <div className="civ-modal-footer">
              <button type="button" className="is-primary" onClick={handleRetryAfterCrash}>
                回到跑道重新起飛
              </button>
              <button
                type="button"
                onClick={() => onReturnRef.current('ejected', false, stationInfo?.currentAirportId ?? 'home')}
              >
                返回航空站
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
