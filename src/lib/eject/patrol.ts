import type { Airport, FlightTelemetry, RouteWaypoint } from './scene'

export const PATROL_SECONDS = 90
export const CHECKPOINT_RADIUS = 65
export const WAYPOINT_RING_RADIUS = 58
const WORLD_N = 4096

function wrapDelta(a: number, b: number, n = WORLD_N) {
  let d = ((a - b) % n + n) % n
  if (d > n / 2) d -= n
  return d
}

export interface FlightPosition {
  x: number
  y: number
  yaw: number
  airborne: boolean
}

const ROUTE = [
  { name: '晨霧岬', right: 0, ahead: 260 },
  { name: '銀潮灣', right: 160, ahead: 540 },
  { name: '燈礁外海', right: 40, ahead: 850 },
]

export interface FlightContract {
  id: string
  name: string
  description: string
  fromAirportId: string
  toAirportId: string
  fuel: number
  reward: number
  seconds: number
  /** Optional intermediate sky checkpoints defined as fractional progress (0..1) and lateral offset */
  legs: { name: string; t: number; lateral: number; altitude: number }[]
}

export type ContractResult = 'active' | 'complete' | 'timeout' | 'ejected'

export interface MissionReadout {
  status: ContractResult
  airborne: boolean
  completed: number
  total: number
  seconds: number
  target: string
  targetKind: 'waypoint' | 'airport'
  distance: number
  direction: number
  elapsed: number
}

export function createPatrol(origin: FlightPosition) {
  const sin = Math.sin(origin.yaw)
  const cos = Math.cos(origin.yaw)
  const checkpoints = ROUTE.map(({ name, right, ahead }) => ({
    name,
    x: origin.x + right * cos + ahead * sin,
    y: origin.y + right * sin - ahead * cos,
  }))
  let index = 0
  let remaining = PATROL_SECONDS
  let status: ContractResult = 'active'

  function update(position: FlightPosition, dt: number): MissionReadout {
    const target = checkpoints[index]
    const dx = target ? target.x - position.x : 0
    const dy = target ? target.y - position.y : 0
    const distance = Math.hypot(dx, dy)
    if (status === 'active') {
      remaining = Math.max(0, remaining - dt)
      if (!position.airborne) status = 'ejected'
      else if (remaining === 0) status = 'timeout'
      else if (distance <= CHECKPOINT_RADIUS) {
        index++
        if (index === checkpoints.length) status = 'complete'
      }
    }
    const next = checkpoints[index]
    const nextX = next ? next.x - position.x : 0
    const nextY = next ? next.y - position.y : 0
    const bearing = Math.atan2(nextX, -nextY) - position.yaw
    const degrees = Math.atan2(Math.sin(bearing), Math.cos(bearing)) * 180 / Math.PI
    return {
      status,
      airborne: position.airborne,
      completed: index,
      total: checkpoints.length,
      seconds: Math.ceil(remaining),
      target: next?.name ?? '',
      targetKind: 'waypoint',
      distance: Math.round(Math.hypot(nextX, nextY) / 10) * 10,
      direction: Math.round(degrees / 5) * 5,
      elapsed: PATROL_SECONDS - Math.ceil(remaining),
    }
  }

  return { update }
}

export function buildMissionWaypoints(airports: Airport[], contract: FlightContract, worldSize = WORLD_N): RouteWaypoint[] {
  const from = airports.find((a) => a.id === contract.fromAirportId) ?? airports[0]
  const to = airports.find((a) => a.id === contract.toAirportId) ?? airports[1] ?? airports[0]
  if (!from || !to) return []
  const dx = wrapDelta(to.x, from.x, worldSize)
  const dy = wrapDelta(to.y, from.y, worldSize)
  const len = Math.max(1, Math.hypot(dx, dy))
  const rx = -dy / len
  const ry = dx / len
  return contract.legs.map((leg) => ({
    name: leg.name,
    x: (((from.x + dx * leg.t + rx * leg.lateral) % worldSize) + worldSize) % worldSize,
    y: (((from.y + dy * leg.t + ry * leg.lateral) % worldSize) + worldSize) % worldSize,
    z: leg.altitude,
  }))
}

export function createStationMission(airports: Airport[], contract: FlightContract, worldSize = WORLD_N) {
  const dest = airports.find((a) => a.id === contract.toAirportId) ?? airports[1] ?? airports[0]
  const waypoints = buildMissionWaypoints(airports, contract, worldSize)
  let wpIndex = 0
  let remaining = contract.seconds
  let timerStarted = false
  let status: ContractResult = 'active'

  function update(telemetry: FlightTelemetry, dt: number): {
    readout: MissionReadout
    passedWaypoint: RouteWaypoint | null
    justCompleted: boolean
  } {
    let passedWaypoint: RouteWaypoint | null = null
    let justCompleted = false

    // Start countdown once player starts taxiing or takes off
    if (!timerStarted && (telemetry.phase === 'taxi' || telemetry.phase === 'airborne')) {
      timerStarted = true
    }

    if (status === 'active') {
      if (timerStarted) remaining = Math.max(0, remaining - dt)
      if (telemetry.phase === 'crashed') {
        status = 'ejected'
      } else if (remaining <= 0) {
        status = 'timeout'
      } else if (wpIndex < waypoints.length) {
        const wp = waypoints[wpIndex]
        const dist = Math.hypot(wrapDelta(wp.x, telemetry.x, worldSize), wrapDelta(wp.y, telemetry.y, worldSize))
        if (dist <= WAYPOINT_RING_RADIUS) {
          passedWaypoint = wp
          wpIndex++
        }
      } else if (dest && telemetry.phase === 'parked' && telemetry.currentAirportId === dest.id) {
        status = 'complete'
        justCompleted = true
      }
    }

    const activeWp = waypoints[wpIndex]
    const tx = activeWp ? activeWp.x : dest?.x ?? telemetry.x
    const ty = activeWp ? activeWp.y : dest?.y ?? telemetry.y
    const dx = wrapDelta(tx, telemetry.x, worldSize)
    const dy = wrapDelta(ty, telemetry.y, worldSize)
    const bearing = Math.atan2(dx, -dy) - telemetry.yaw
    const degrees = Math.atan2(Math.sin(bearing), Math.cos(bearing)) * 180 / Math.PI
    const totalSteps = waypoints.length + 1
    const completedSteps = status === 'complete' ? totalSteps : wpIndex

    return {
      passedWaypoint,
      justCompleted,
      readout: {
        status,
        airborne: telemetry.airborne,
        completed: completedSteps,
        total: totalSteps,
        seconds: Math.ceil(remaining),
        target: activeWp ? activeWp.name : (dest?.name ?? '目的地機場'),
        targetKind: activeWp ? 'waypoint' : 'airport',
        distance: Math.round(Math.hypot(dx, dy) / 5) * 5,
        direction: Math.round(degrees / 5) * 5,
        elapsed: Math.max(1, contract.seconds - Math.ceil(remaining)),
      },
    }
  }

  return {
    waypoints,
    destination: dest,
    get waypointIndex() { return wpIndex },
    update,
  }
}
