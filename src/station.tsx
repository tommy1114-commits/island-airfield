import { useEffect, useRef, useState } from 'react'
import { StationFlight } from './components/fighter-jet-eject'
import { LiveSkyBackdrop } from './components/live-sky-backdrop'
import stationTitle from '../assets/station-title.png'
import { PadBadge, pollStandardGamepad } from './components/gamepad-ui'
import type { ContractResult, FlightContract } from './lib/eject/patrol'
import type { LandingReport, TimeOfDay, WeatherKind } from './lib/eject/scene'
import type { Airframe } from './lib/aircraft-art'

const LEGACY_SAVE_KEY = 'archipelago-air-station-v3'
const SAVE_FORMAT = 'archipelago-air-station'
const SAVE_VERSION = 1

export const AIRPORT_LABELS: Record<string, string> = {
  home: '群島主站',
  mist: '晨霧岬機場',
  silver: '銀潮灣機場',
  reef: '燈礁外島機場',
}

const SHORT_LABELS: Record<string, string> = {
  home: '主站',
  mist: '晨霧岬',
  silver: '銀潮灣',
  reef: '燈礁島',
}

const TIME_OPTIONS: { id: TimeOfDay; label: string; icon: string }[] = [
  { id: 'day', label: '晴晝', icon: '☀' },
  { id: 'sunset', label: '夕陽', icon: '🌇' },
  { id: 'night', label: '星夜', icon: '🌙' },
]

const WEATHER_OPTIONS: { id: WeatherKind; label: string; icon: string }[] = [
  { id: 'clear', label: '晴朗', icon: '🌤' },
  { id: 'breeze', label: '側風', icon: '💨' },
  { id: 'mist', label: '雲霧', icon: '☁' },
]

export type AircraftSpec = {
  id: 'seagull' | 'albatross' | 'magpie' | 'legacy' | 'classic'
  airframe: Airframe
  name: string
  tagline: string
  cost: number
  speed: number
  agility: number
  scale: number
  rewardBonusPct: number
  bodyColor: string
  accentColor: string
  canopyColor: string
}

export const FLEET: AircraftSpec[] = [
  {
    id: 'seagull',
    airframe: 'seagull',
    name: '海鷗輕航機',
    tagline: '低速好操控 · 短場起降穩',
    cost: 0,
    speed: 82,
    agility: 1.32,
    scale: 0.34,
    rewardBonusPct: 0,
    bodyColor: '#b6c1ce',
    accentColor: '#f06434',
    canopyColor: '#2ca8d8',
  },
  {
    id: 'albatross',
    airframe: 'albatross',
    name: '信天翁運輸機',
    tagline: '貨艙加大 · 委託報酬 +25%',
    cost: 280,
    speed: 96,
    agility: 1.15,
    scale: 0.39,
    rewardBonusPct: 25,
    bodyColor: '#c5b59b',
    accentColor: '#136758',
    canopyColor: '#227484',
  },
  {
    id: 'magpie',
    airframe: 'magpie',
    name: '藍鵲高速機',
    tagline: '高巡航速度 · 跨海急件首選',
    cost: 520,
    speed: 118,
    agility: 1.42,
    scale: 0.35,
    rewardBonusPct: 10,
    bodyColor: '#aabbd5',
    accentColor: '#2874f0',
    canopyColor: '#ffb84d',
  },
  {
    id: 'legacy',
    airframe: 'f35',
    name: 'F-35A 戰鬥機',
    tagline: '消光灰塗裝 · 中央單噴口',
    cost: 0,
    speed: 104,
    agility: 1.38,
    scale: 0.34,
    rewardBonusPct: 0,
    bodyColor: '#555d70',
    accentColor: '#7c8491',
    canopyColor: '#a37758',
  },
  {
    id: 'classic',
    airframe: 'legacy',
    name: '原版雙發戰鬥機',
    tagline: '橘灰塗裝 · 雙發尾焰',
    cost: 0,
    speed: 104,
    agility: 1.38,
    scale: 0.34,
    rewardBonusPct: 0,
    bodyColor: '#eef4fb',
    accentColor: '#f06434',
    canopyColor: '#2ca8d8',
  },
]

const STARTER_AIRCRAFT: AircraftSpec['id'][] = ['seagull', 'legacy', 'classic']

const MEDICAL_JOB: FlightContract = {
  id: 'medical',
  name: '晨霧岬送藥',
  description: '醫療物資直送晨霧岬機場跑道交件。',
  fromAirportId: 'home',
  toAirportId: 'mist',
  fuel: 1,
  reward: 160,
  seconds: 170,
  legs: [],
}

export const ALL_JOBS: FlightContract[] = [
  MEDICAL_JOB,
  {
    id: 'survey',
    name: '銀潮灣航線勘察',
    description: '穿過灣口勘察環後降落銀潮灣機場。',
    fromAirportId: 'home',
    toAirportId: 'silver',
    fuel: 2,
    reward: 250,
    seconds: 210,
    legs: [{ name: '銀潮灣口勘察環', t: 0.52, lateral: 95, altitude: 52 }],
  },
  {
    id: 'supply',
    name: '燈礁外島運補',
    description: '經兩個外海導引環，降落燈礁外島運補。',
    fromAirportId: 'home',
    toAirportId: 'reef',
    fuel: 3,
    reward: 360,
    seconds: 250,
    legs: [
      { name: '濱海航道環', t: 0.34, lateral: -90, altitude: 56 },
      { name: '燈礁外海環', t: 0.72, lateral: 75, altitude: 48 },
    ],
  },
  {
    id: 'mist-home',
    name: '晨霧郵件返航',
    description: '載運島民郵袋返回群島主站降落交件。',
    fromAirportId: 'mist',
    toAirportId: 'home',
    fuel: 1,
    reward: 160,
    seconds: 170,
    legs: [],
  },
  {
    id: 'mist-silver',
    name: '晨霧轉運銀潮灣',
    description: '從晨霧岬將海島零件轉運至銀潮灣。',
    fromAirportId: 'mist',
    toAirportId: 'silver',
    fuel: 2,
    reward: 240,
    seconds: 205,
    legs: [{ name: '北灣海峽環', t: 0.5, lateral: -75, altitude: 52 }],
  },
  {
    id: 'silver-home',
    name: '銀潮漁獲急送',
    description: '把鮮魚空運回群島主站降落領酬。',
    fromAirportId: 'silver',
    toAirportId: 'home',
    fuel: 2,
    reward: 230,
    seconds: 195,
    legs: [],
  },
  {
    id: 'silver-reef',
    name: '銀潮外海轉運',
    description: '從銀潮灣穿過外海氣象環補給燈礁島。',
    fromAirportId: 'silver',
    toAirportId: 'reef',
    fuel: 2,
    reward: 280,
    seconds: 215,
    legs: [{ name: '外海氣象環', t: 0.55, lateral: 85, altitude: 54 }],
  },
  {
    id: 'reef-home',
    name: '燈礁燈塔回程交接',
    description: '載運燈塔紀錄與人員返回群島主站。',
    fromAirportId: 'reef',
    toAirportId: 'home',
    fuel: 2,
    reward: 320,
    seconds: 235,
    legs: [{ name: '歸航信標環', t: 0.5, lateral: -65, altitude: 54 }],
  },
]

type Flight = { kind: 'explore' } | { kind: 'contract' | 'practice'; job: FlightContract }
export type StationState = {
  day: number
  credits: number
  fuel: number
  condition: number
  expanded: boolean
  completed: string[]
  currentAirportId: string
  tutorialSeen: boolean
  timeOfDay: TimeOfDay
  weather: WeatherKind
  aircraftId: AircraftSpec['id']
  ownedAircraft: AircraftSpec['id'][]
}

const START: StationState = {
  day: 1,
  credits: 200,
  fuel: 6,
  condition: 5,
  expanded: false,
  completed: [],
  currentAirportId: 'home',
  tutorialSeen: false,
  timeOfDay: 'day',
  weather: 'clear',
  aircraftId: 'seagull',
  ownedAircraft: STARTER_AIRCRAFT,
}

function parseStation(raw: Partial<StationState> | null): StationState | null {
  if (!raw) return null
  const { day, credits, fuel, condition, expanded, completed } = raw
  if (
    typeof day !== 'number' || typeof credits !== 'number' || typeof fuel !== 'number' || typeof condition !== 'number'
    || ![day, credits, fuel, condition].every(Number.isSafeInteger)
    || typeof expanded !== 'boolean' || !Array.isArray(completed)
    || day < 1 || credits < 0 || fuel < 0 || fuel > (expanded ? 10 : 6) || condition < 0 || condition > 5
  ) return null

  const timeOfDay = raw.timeOfDay === 'sunset' || raw.timeOfDay === 'night' ? raw.timeOfDay : 'day'
  const weather = raw.weather === 'breeze' || raw.weather === 'mist' ? raw.weather : 'clear'
  const owned = Array.isArray(raw.ownedAircraft) ? raw.ownedAircraft : []
  const ownedAircraft = FLEET.filter(f => STARTER_AIRCRAFT.includes(f.id) || owned.includes(f.id)).map(f => f.id)
  return {
    day, credits, fuel, condition, expanded,
    completed: [...new Set(completed.filter(id => ALL_JOBS.some(job => job.id === id)))],
    currentAirportId: typeof raw.currentAirportId === 'string' && Object.hasOwn(AIRPORT_LABELS, raw.currentAirportId)
      ? raw.currentAirportId : 'home',
    tutorialSeen: !!raw.tutorialSeen,
    timeOfDay,
    weather,
    aircraftId: raw.aircraftId && ownedAircraft.includes(raw.aircraftId) ? raw.aircraftId : 'seagull',
    ownedAircraft,
  }
}

export function Station() {
  const [station, setStation] = useState(START)
  const [flight, setFlight] = useState<Flight | null>(null)
  const [status, setStatus] = useState('')
  const [tab, setTab] = useState<'jobs' | 'hangar'>('jobs')
  const [minimized, setMinimized] = useState(false)
  const [padName, setPadName] = useState('')
  const [showPadHelp, setShowPadHelp] = useState(false)
  const padConnected = padName.length > 0
  const [saveMode, setSaveMode] = useState(false)
  const [importing, setImporting] = useState(false)
  const saveInput = useRef<HTMLInputElement>(null)
  const menuShellRef = useRef<HTMLDivElement>(null)
  const capacity = station.expanded ? 10 : 6
  const practice = flight?.kind === 'practice'
  const freePlay = !saveMode
  const plane = FLEET.find((f) => f.id === station.aircraftId) ?? FLEET[0]

  const enableManualSave = () => {
    setSaveMode(true)
    if (!station.ownedAircraft.includes(plane.id)) {
      setStation(cur => ({ ...cur, aircraftId: 'seagull' }))
      setStatus('已切換至手動存檔，機庫改用已擁有的海鷗輕航機。')
    }
  }

  const exportStation = () => {
    const file = new Blob([JSON.stringify({ format: SAVE_FORMAT, version: SAVE_VERSION, station }, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = `群島航空站-D${station.day}.json`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setStatus('存檔已匯出。可在其他裝置匯入同一個 JSON 檔。')
  }

  const importStation = async (file: File) => {
    setImporting(true)
    try {
      if (file.size > 64 * 1024) throw new Error('Invalid save size')
      const data = JSON.parse(await file.text())
      const loaded = data?.format === SAVE_FORMAT && data.version === SAVE_VERSION ? parseStation(data.station) : null
      if (!loaded) throw new Error('Invalid save')
      setStation(loaded)
      setStatus(`已載入第 ${loaded.day} 天的進度。`)
    } catch {
      setStatus('無法讀取這個存檔。請選擇由同版本遊戲匯出的 JSON 檔。')
    } finally {
      setImporting(false)
    }
  }

  const loadLegacySave = () => {
    try {
      const loaded = parseStation(JSON.parse(localStorage.getItem(LEGACY_SAVE_KEY) ?? 'null'))
      if (loaded) {
        setStation(loaded)
        setStatus(`已載入舊進度（第 ${loaded.day} 天）。可匯出為跨裝置存檔。`)
        return
      }
    } catch { /* Older browser storage can be unavailable when opening a local HTML file. */ }
    setStatus('這個瀏覽器沒有可載入的舊進度。')
  }

  const cycleTimeOfDay = (delta: number) => {
    setStation((cur) => {
      const idx = TIME_OPTIONS.findIndex((t) => t.id === cur.timeOfDay)
      const next = TIME_OPTIONS[(idx + delta + TIME_OPTIONS.length) % TIME_OPTIONS.length]
      return { ...cur, timeOfDay: next.id }
    })
  }

  useEffect(() => {
    if (flight || importing) return
    let raf = 0
    let prevDir = 0
    let prevA = true
    let prevY = true
    let prevX = true
    let prevLB = true
    let prevRB = true

    const poll = () => {
      const pad = pollStandardGamepad()
      const name = pad.connected ? pad.id : ''
      setPadName((cur) => cur === name ? cur : name)
      if (pad.connected) {
        const dir = pad.dpadY !== 0 ? pad.dpadY
          : pad.dpadX !== 0 ? pad.dpadX
            : pad.ly > 0.55 || pad.lx > 0.55 ? 1
              : pad.ly < -0.55 || pad.lx < -0.55 ? -1 : 0

        const btns = Array.from(menuShellRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
        if (dir !== 0 && dir !== prevDir && btns.length > 0) {
          const curIdx = btns.findIndex((b) => b === document.activeElement)
          const nextIdx = curIdx < 0 ? (dir > 0 ? 0 : btns.length - 1) : (curIdx + dir + btns.length) % btns.length
          btns[nextIdx].focus()
        }
        if (pad.a && !prevA && btns.length > 0) {
          const active = document.activeElement instanceof HTMLButtonElement && menuShellRef.current?.contains(document.activeElement)
            ? document.activeElement
            : menuShellRef.current?.querySelector<HTMLButtonElement>('.mini-explore-btn:not(:disabled)') ?? btns[0]
          active.click()
        }
        if (pad.y && !prevY) setFlight({ kind: 'explore' })
        if (pad.x && !prevX) setTab((cur) => (cur === 'jobs' ? 'hangar' : 'jobs'))
        if (pad.lb && !prevLB) cycleTimeOfDay(-1)
        if (pad.rb && !prevRB) cycleTimeOfDay(1)

        prevDir = dir
        prevA = pad.a
        prevY = pad.y
        prevX = pad.x
        prevLB = pad.lb
        prevRB = pad.rb
      } else {
        prevDir = 0
        prevA = false
        prevY = false
        prevX = false
        prevLB = false
        prevRB = false
      }
      raf = requestAnimationFrame(poll)
    }
    raf = requestAnimationFrame(poll)
    return () => cancelAnimationFrame(raf)
  }, [flight, importing])

  const localJobs = ALL_JOBS.filter((j) => j.fromAirportId === station.currentAirportId)
  const medicalPracticeReason = station.currentAirportId !== MEDICAL_JOB.fromAirportId ? '正式委託從主站出發'
    : station.completed.includes(MEDICAL_JOB.id) ? '今日已交件'
      : !freePlay && station.condition < 1 ? '正式委託需先維修'
        : !freePlay && station.fuel < MEDICAL_JOB.fuel ? '正式委託需先加油' : null

  const launchJob = (job: FlightContract) => {
    if (importing || (!freePlay && (station.fuel < job.fuel || station.condition < 1))) return false
    if (station.completed.includes(job.id)) {
      if (!freePlay) return false
      setFlight({ kind: 'practice', job })
      return true
    }
    setStation((cur) => ({
      ...cur,
      currentAirportId: job.fromAirportId,
      fuel: freePlay ? cur.fuel : cur.fuel - job.fuel,
      condition: freePlay ? cur.condition : Math.max(0, cur.condition - 1),
    }))
    setFlight({ kind: 'contract', job })
    return true
  }

  const settleContractInFlight = (job: FlightContract, landedAirportId: string, landing?: LandingReport | null) => {
    const activePlane = FLEET.find((f) => f.id === station.aircraftId) ?? FLEET[0]
    const baseReward = Math.round(job.reward * (1 + activePlane.rewardBonusPct / 100))
    const gradeBonus = landing?.bonus ?? 0
    const totalEarned = baseReward + gradeBonus
    setStation((cur) => {
      if (cur.completed.includes(job.id)) return { ...cur, currentAirportId: landedAirportId }
      return {
        ...cur,
        credits: cur.credits + totalEarned,
        completed: [...cur.completed, job.id],
        currentAirportId: landedAirportId,
      }
    })
    const bonusText = gradeBonus > 0 ? `（含 ${landing?.grade} 級降落 +${gradeBonus}）` : ''
    setStatus(`${job.name} 已於 ${AIRPORT_LABELS[landedAirportId] ?? landedAirportId} 交件，+${totalEarned} 幣${bonusText}！`)
    return totalEarned
  }

  const returnToStation = (result: ContractResult, settledInFlight?: boolean, airportId?: string) => {
    const nextAirport = airportId && AIRPORT_LABELS[airportId] ? airportId : station.currentAirportId
    if (flight?.kind === 'practice') {
      setStatus(result === 'complete' ? `${flight.job.name}練習完成。` : '已返回練習前的航空站。')
    } else if (flight?.kind === 'contract' && !settledInFlight) {
      const { job } = flight
      if (result === 'complete') {
        const reward = Math.round(job.reward * (1 + plane.rewardBonusPct / 100))
        setStation((cur) => ({
          ...cur,
          credits: cur.completed.includes(job.id) ? cur.credits : cur.credits + reward,
          completed: cur.completed.includes(job.id) ? cur.completed : [...cur.completed, job.id],
          currentAirportId: job.toAirportId,
        }))
        setStatus(`${job.name} 已完成，+${reward} 幣。`)
      } else if (result === 'ejected') {
        if (!freePlay) setStation((cur) => ({ ...cur, condition: Math.max(0, cur.condition - 1) }))
        setStatus(freePlay ? '航程因迫降中止。' : '航程發生迫降，機況 -1。')
      } else {
        setStatus('尚未於目的機場降落交件，已返回航空站。')
      }
    } else if (flight?.kind === 'explore') {
      setStation((cur) => ({ ...cur, currentAirportId: nextAirport }))
      setStatus(`已停泊於 ${AIRPORT_LABELS[nextAirport] ?? '群島主站'}。`)
    }
    setFlight(null)
  }

  if (flight) {
    const job = flight.kind === 'explore' ? undefined : flight.job
    return (
      <StationFlight
        key={practice ? 'practice' : 'flight'}
        practice={practice}
        airframe={plane.airframe}
        aircraftName={plane.name}
        touchControls="auto"
        view="chase"
        timeOfDay={station.timeOfDay}
        weather={station.weather}
        clouds={station.weather === 'mist' ? 0.68 : 0.36}
        land={0.11}
        speed={plane.speed}
        agility={plane.agility}
        afterburner={plane.airframe === 'legacy' ? 0.8 : plane.airframe === 'f35' ? 0.62 : 0.48}
        jetScale={plane.scale}
        chaseDistance={4.1}
        chaseAngle={14}
        chaseSize={0.105}
        stationMode={true}
        startAirportId={job?.fromAirportId ?? station.currentAirportId}
        bodyColor={plane.bodyColor}
        accentColor={plane.accentColor}
        canopyColor={plane.canopyColor}
        contract={job}
        stationInfo={practice ? undefined : {
          credits: station.credits,
          fuel: station.fuel,
          capacity,
          condition: station.condition,
          completed: station.completed,
          currentAirportId: station.currentAirportId,
          tutorialSeen: station.tutorialSeen,
          aircraftName: plane.name,
          freePlay,
          rewardBonusPct: plane.rewardBonusPct,
          allJobs: ALL_JOBS,
          onMarkTutorialSeen: () => setStation((cur) => ({ ...cur, tutorialSeen: true })),
          onAirportLanded: (airportId, landing) => {
            const gradeBonus = !flight || flight.kind === 'explore' ? (landing?.bonus ?? 0) : 0
            setStation((cur) => ({
              ...cur,
              currentAirportId: airportId,
              credits: cur.credits + gradeBonus,
            }))
          },
          onDeliverContract: settleContractInFlight,
          onAcceptContract: launchJob,
          onStartExplore: (airportId) => {
            setStation((cur) => ({ ...cur, currentAirportId: airportId }))
            setFlight({ kind: 'explore' })
          },
          onRefuel: () => {
            setStation((cur) => {
              const cap = cur.expanded ? 10 : 6
              if (cur.credits < 40 || cur.fuel >= cap) return cur
              return { ...cur, credits: cur.credits - 40, fuel: Math.min(cap, cur.fuel + 2) }
            })
          },
          onRepair: () => {
            setStation((cur) => {
              if (cur.credits < 80 || cur.condition >= 5) return cur
              return { ...cur, credits: cur.credits - 80, condition: 5 }
            })
          },
          onCrashPenalty: () => {
            if (!freePlay) setStation((cur) => ({ ...cur, condition: Math.max(0, cur.condition - 1) }))
          },
        }}
        onReturn={returnToStation}
      />
    )
  }

  return (
    <div className="station-stage" ref={menuShellRef} tabIndex={-1}>
      <LiveSkyBackdrop timeOfDay={station.timeOfDay} weather={station.weather} aircraft={plane} />

      <header className="mini-topbar">
        <div className="mini-brand">
          <span className="mini-logo" aria-hidden="true">✈</span>
          <span className="mini-badge">D{String(station.day).padStart(2, '0')} · {SHORT_LABELS[station.currentAirportId] ?? '主站'}</span>
          <span className="mini-plane-tag">{plane.name}</span>
        </div>

        <div className="mini-stats" aria-label="航空站資源">
          <span className="is-gold">幣 {station.credits}</span>
          {freePlay ? <span>全機隊 · 不限油料</span> : <><span>油 {station.fuel}/{capacity}</span><span>機況 {station.condition}/5</span></>}
        </div>

        <div className="mini-top-actions">
          <div className="mini-tod" role="group" aria-label="天色">
            {TIME_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                title={opt.label}
                className={station.timeOfDay === opt.id ? 'is-active' : ''}
                onClick={() => setStation((cur) => ({ ...cur, timeOfDay: opt.id }))}
              >
                {opt.icon} {opt.label}
              </button>
            ))}
          </div>
          <div className="mini-tod" role="group" aria-label="天候">
            {WEATHER_OPTIONS.map((w) => (
              <button
                key={w.id}
                type="button"
                title={w.label}
                className={station.weather === w.id ? 'is-active' : ''}
                onClick={() => setStation((cur) => ({ ...cur, weather: w.id }))}
              >
                {w.icon} {w.label}
              </button>
            ))}
          </div>
          <button type="button" className="mini-toggle-ui" onClick={() => setMinimized((v) => !v)}>
            {minimized ? '展開選單' : '純賞景'}
          </button>
        </div>
      </header>

      {!minimized && (
        <h1 className="station-title">
          <span className="sr-only">群島航空站</span>
          <img src={stationTitle} alt="" width="145" height="39" draggable={false} />
        </h1>
      )}

      {!minimized && (
        <aside className="mini-dock" aria-label="航空站選單">
          <button
            type="button"
            className="mini-explore-btn"
            disabled={importing}
            onClick={() => setFlight({ kind: 'explore' })}
          >
            <span>✈ 自由探索起飛</span>
            <PadBadge code="Y" size="xs" />
          </button>

          <button
            type="button"
            className={`mini-pad-check${padConnected ? ' is-live' : ''}`}
            aria-expanded={showPadHelp}
            aria-controls="station-pad-help"
            onClick={() => {
              setShowPadHelp((open) => !open)
              menuShellRef.current?.focus({ preventScroll: true })
            }}
          >
            {padConnected ? '手把已連線' : '連線手把'}
          </button>
          {showPadHelp && (
            <div className="mini-pad-help" id="station-pad-help" role="status">
              {padConnected
                ? <>{padName} 已偵測。按 Y 自由起飛，飛行時用 RT 加速。</>
                : <>尚未偵測到手把。先在 iPad 的藍牙設定配對，再用 Safari 直接開啟遊戲，回到頁面按一下手把按鍵。</>}
            </div>
          )}

          {status && <p className="mini-status" role="status">{status}</p>}

          <div className="mini-save" aria-label="存檔選項" role="group">
            <div className="mini-save-options">
              <button type="button" aria-pressed={!saveMode} disabled={importing} onClick={() => setSaveMode(false)}>不存檔</button>
              <button type="button" aria-pressed={saveMode} disabled={importing} onClick={enableManualSave}>手動存檔</button>
            </div>
            {saveMode ? (
              <>
                <p>用 JSON 檔跨裝置接續。匯入會替換目前進度。</p>
                <div className="mini-save-actions">
                  <button type="button" disabled={importing} onClick={exportStation}>匯出存檔</button>
                  <button type="button" disabled={importing} onClick={() => saveInput.current?.click()}>匯入存檔</button>
                  <button type="button" disabled={importing} onClick={loadLegacySave}>讀取舊瀏覽器進度</button>
                </div>
                <input ref={saveInput} type="file" accept=".json,application/json" hidden onChange={e => {
                  const file = e.currentTarget.files?.[0]
                  e.currentTarget.value = ''
                  if (file) void importStation(file)
                }} />
              </>
            ) : <p>進度只留在本次遊玩，重新整理後會重開。</p>}
          </div>

          <div className="mini-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'jobs'}
              className={tab === 'jobs' ? 'is-active' : ''}
              onClick={() => setTab('jobs')}
            >
              航線委託 ({localJobs.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'hangar'}
              className={tab === 'hangar' ? 'is-active' : ''}
              onClick={() => setTab('hangar')}
            >
              機庫/機隊 <PadBadge code="X" size="xs" />
            </button>
          </div>

          {tab === 'jobs' ? (
            <div className="mini-job-list">
              {medicalPracticeReason && (
                <article className="mini-job is-practice">
                  <div className="mini-job-info">
                    <div className="mini-job-route">主站 → 晨霧岬</div>
                    <h3>晨霧岬送藥</h3>
                    <small>{medicalPracticeReason} · 練習不耗資源</small>
                  </div>
                  <button type="button" disabled={importing} onClick={() => setFlight({ kind: 'practice', job: MEDICAL_JOB })}>練習飛行</button>
                </article>
              )}
              {localJobs.filter((job) => !medicalPracticeReason || job.id !== MEDICAL_JOB.id).map((job) => {
                const replay = freePlay && station.completed.includes(job.id)
                const blocked = freePlay ? null : station.completed.includes(job.id) ? '已完成'
                  : station.condition < 1 ? '需維修'
                    : station.fuel < job.fuel ? '缺油' : null
                const estReward = Math.round(job.reward * (1 + plane.rewardBonusPct / 100))
                return (
                  <article key={job.id} className={`mini-job ${blocked ? 'is-blocked' : ''}`}>
                    <div className="mini-job-info">
                      <div className="mini-job-route">
                        <span>{SHORT_LABELS[job.fromAirportId]} → <strong>{SHORT_LABELS[job.toAirportId]}</strong></span>
                        {!replay && <b className="mini-reward">+{estReward}幣</b>}
                      </div>
                      <h3>{job.name}</h3>
                      <small>{!freePlay && `油 ${job.fuel} · `}{job.seconds}s · {job.legs.length ? `${job.legs.length} 航點` : '直飛降落'}</small>
                    </div>
                    <button type="button" disabled={importing || !!blocked} onClick={() => launchJob(job)}>
                      <span>{blocked ?? (replay ? '重飛練習' : '接單')}</span>
                      {!blocked && <PadBadge code="A" size="xs" />}
                    </button>
                  </article>
                )
              })}
            </div>
          ) : (
            <div className="mini-hangar-list">
              <div className="mini-fleet-label">機隊切換</div>
              {FLEET.map((f) => {
                const owned = station.ownedAircraft.includes(f.id)
                const active = station.aircraftId === f.id
                return (
                  <button
                    key={f.id}
                    type="button"
                    className={active ? 'is-active-plane' : ''}
                    disabled={!freePlay && !owned && station.credits < f.cost}
                    onClick={() => {
                      if (owned || freePlay) {
                        setStation((cur) => ({ ...cur, aircraftId: f.id }))
                        setStatus(`已切換為 ${f.name}。`)
                      } else if (station.credits >= f.cost) {
                        setStation((cur) => ({
                          ...cur,
                          credits: cur.credits - f.cost,
                          ownedAircraft: [...cur.ownedAircraft, f.id],
                          aircraftId: f.id,
                        }))
                        setStatus(`已購置並換乘 ${f.name}！`)
                      }
                    }}
                  >
                    <div>
                      <strong>{f.name}</strong>
                      <small className="mini-plane-desc">{f.tagline}</small>
                    </div>
                    <small>{active ? '使用中' : owned || freePlay ? '切換' : `${f.cost} 幣`}</small>
                  </button>
                )
              })}

              <div className="mini-fleet-label">機庫整補</div>
              {station.currentAirportId !== 'home' && (
                <button
                  type="button"
                  onClick={() => {
                    setStation((cur) => ({ ...cur, currentAirportId: 'home' }))
                    setStatus('已調度回群島主站。')
                  }}
                >
                  <span>調度回群島主站</span>
                  <small>免費</small>
                </button>
              )}
              {!freePlay && <>
                <button
                  type="button"
                  disabled={station.credits < 40 || station.fuel >= capacity}
                  onClick={() => setStation({ ...station, credits: station.credits - 40, fuel: Math.min(capacity, station.fuel + 2) })}
                >
                  <span>補充油料 +2</span>
                  <small>40 幣</small>
                </button>
                <button
                  type="button"
                  disabled={station.credits < 80 || station.condition >= 5}
                  onClick={() => setStation({ ...station, credits: station.credits - 80, condition: 5 })}
                >
                  <span>修復機體至滿格</span>
                  <small>80 幣</small>
                </button>
                <button
                  type="button"
                  disabled={station.expanded || station.credits < 450}
                  onClick={() => setStation({ ...station, credits: station.credits - 450, expanded: true })}
                >
                  <span>{station.expanded ? '油庫已擴建 (10格)' : '擴建油庫至 10 格'}</span>
                  <small>{station.expanded ? '完成' : '450 幣'}</small>
                </button>
              </>}
              <button
                type="button"
                className="is-nextday"
                onClick={() => {
                  setStation({
                    ...station,
                    day: station.day + 1,
                    fuel: Math.min(capacity, station.fuel + 2),
                    credits: station.credits + 50,
                    completed: [],
                  })
                  setStatus('新的一天！+50 幣、+2 油料，委託已刷新。')
                }}
              >
                <span>結束今天（刷新委託）</span>
                <small>+50 幣</small>
              </button>
            </div>
          )}
        </aside>
      )}

      <footer className="mini-pad-bar" aria-label="Xbox 手把操作提示">
        <span className={padConnected ? 'is-live' : ''}>{padConnected ? '🎮 手把連線' : '🎮 手把支援'}</span>
        <span><PadBadge code="LS" size="xs" /> 選擇</span>
        <span><PadBadge code="A" size="xs" /> 確認</span>
        <span><PadBadge code="Y" size="xs" /> 自由飛</span>
        <span><PadBadge code="RT" size="xs" />/<PadBadge code="LT" size="xs" /> 油門</span>
        <span><PadBadge code="LB" size="xs" /> 襟翼</span>
      </footer>
    </div>
  )
}
