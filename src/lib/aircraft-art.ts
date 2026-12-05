import {
  decodeJet, JET_H, JET_L, JET_W, JET_WINGTIP_A, JET_WINGTIP_K, JET_WINGTIP_Y,
  JET_ENGINE_A, JET_ENGINE_R, JET_ENGINE_Y, JET_NOZZLE_K,
} from './jet-model'

export type Airframe = 'legacy' | 'seagull' | 'albatross' | 'magpie' | 'f35'
export const AIRCRAFT_DETAIL = 2

type Anchor = { a: number; k: number; y: number }
type Rotor = Anchor & { radius: number }
type Surface = (a: number, k: number, y: number) => number

export interface AircraftArt {
  detail: number
  slices: Uint8Array[]
  wingtip: Anchor
  propellers: Rotor[]
  exhausts: Rotor[]
}

const art = new Map<Airframe, AircraftArt>()

function pair(a: number, k: number, y: number, radius: number): Rotor[] {
  return [{ a: -a, k, y, radius }, { a, k, y, radius }]
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * Math.min(1, Math.max(0, t))
}

function ellipse(a: number, y: number, halfWidth: number, halfHeight: number) {
  return (a / halfWidth) ** 2 + (y / halfHeight) ** 2 <= 1
}

function panelEdge(x: number, k: number, inner: number, outer: number, front: number, back: number) {
  return x >= inner && x <= outer && k >= front && k <= back
    && Math.min(x - inner, outer - x, k - front, back - k) <= 0.5
}

function wheel(a: number, y: number, k: number, axle: number, row: number, radius: number) {
  if (Math.abs(a - axle) > 0.85 || !ellipse(k - row, y - radius + 0.45, radius, radius)) return 0
  return Math.hypot(k - row, y - radius + 0.45) < radius * 0.44 ? 5 : 2
}

// Surfaces are evaluated at half-voxel intervals. Coordinates stay in the flight scene's original units.
const seagull: Surface = (a, k, y) => {
  const x = Math.abs(a)
  const width = k < 12 ? lerp(1.8, 3.75, (k - 3.5) / 8.5) : k < 24 ? 3.75 : lerp(3.75, 0.85, (k - 24) / 19.5)
  const height = lerp(2.25, 3.45, (k - 8) / 4) - lerp(0, 2.35, (k - 24) / 19.5)
  if (k >= 3.5 && k <= 43.5 && ellipse(x, y - 5.35, width, height)) {
    const skin = x + 0.55 >= width * Math.sqrt(Math.max(0, 1 - ((y - 5.35) / height) ** 2))
    const cabinSide = k > 12.5 && k < 23.5 && (skin || y > 7.9)
    if (y >= 6.3 && y <= 9 && (cabinSide || (k >= 10.5 && k <= 13 && y > lerp(6, 8, (k - 10.5) / 2.5)))) {
      if ((k >= 14 && k < 14.65) || (k >= 18.8 && k < 19.45) || y < 6.65) return 33
      return y >= 8.35 ? 37 : y >= 7.25 ? 36 : 35
    }
    if (k < 5.5 && y > 4.1) return y > 5.9 ? 21 : 19
    if (y >= 4.9 && y < 5.8) return k > 35 || y < 5.35 ? 19 : 21
    if (skin && (panelEdge(y, k, 3.4, 6.3, 14.2, 19.1) || panelEdge(y, k, 5.85, 7.3, 6.3, 8.0))) return 5
    if (skin && k > 16.7 && k < 17.9 && y > 5.85 && y < 6.3) return 4
    if (y > 5.9 && k > 25.2 && k < 37.5 && x > width * 0.50 && x <= width * 0.80) return 20
    return y < 4.8 ? 5 : y > 7.55 ? 9 : 7
  }
  const wingStart = 15.7 + x * 0.09
  const wingEnd = 24.9 - x * 0.07
  const wingHeight = 7.3 + x * 0.032
  if (x <= 16.85 && k >= wingStart && k <= wingEnd && Math.abs(y - wingHeight) < (k > wingEnd - 0.75 ? 0.33 : 0.82)) {
    if (x > 13.6) return x > 16.15 || k > wingEnd - 1.6 ? 19 : 21
    if (y >= wingHeight && (panelEdge(x, k, 5.2, 8.7, 18.0, 21.25) || Math.abs(k - (wingEnd - 2.05)) < 0.42)) return 5
    return k > wingEnd - 1.65 ? 6 : k < wingStart + 0.7 ? 8 : y > wingHeight ? 9 : 7
  }
  if (x <= 10 && k >= 19 && k <= 20 && y >= 3.55 && y <= 7.6 && Math.abs(x - (3 + (y - 3.55) * 1.52)) < 0.62) return 6
  if (x <= 1.1 && y > 6.35 && y < 12.85 && k >= 32.9 + (y - 6.35) * 0.96 && k <= 42.1) return y > 10.5 ? (k > 41.1 ? 18 : 21) : k > 40.65 ? 5 : 8
  if (x <= 8.7 && k >= 35 + x * 0.29 && k <= 42.35 && Math.abs(y - 5.65) < 0.53) return x > 7 ? 20 : k > 41.4 ? 6 : 8
  return wheel(x, y, k, 4.6, 19.5, 1.55) || wheel(x, y, k, 0, 8.1, 1.3)
}

const albatross: Surface = (a, k, y) => {
  const x = Math.abs(a)
  const width = k < 10 ? lerp(1.6, 6, k / 10) : k <= 32 ? 6 : lerp(6, 1.75, (k - 32) / 13)
  const height = k < 7 ? lerp(2.5, 5.1, k / 7) : lerp(5.1, 2.25, (k - 31) / 14)
  if (k >= 0.5 && k <= 45 && ellipse(x, y - 5.65, width, height)) {
    const skin = x > width * Math.sqrt(Math.max(0, 1 - ((y - 5.65) / height) ** 2)) - 0.8
    if (k >= 4.6 && k <= 11.2 && y >= 7.15 && y < 10 && (skin || k < 7)) {
      if ((k >= 7.8 && k <= 8.45) || (k < 7.8 && x > 1.1 && x < 1.65)) return 33
      return y > 8.6 ? 37 : 34
    }
    if (skin && k > 14 && k < 26 && y > 6.2 && y < 7.8 && (k - 14) % 3.05 < 1.4) return 34
    if (skin && panelEdge(y, k, 3.4, 8.9, 26.5, 34.8)) return 4
    if (skin && k > 32.6 && k < 33.9 && y > 6.7 && y < 7.3) return 2
    if (y > 4.1 && y < 5.65) return y < 4.55 ? 17 : 20
    if (y > 7.45 && k > 13.35 && k < 40.5 && x < 1.3) return (k > 22.7 && k < 23.6) || (k > 29.75 && k < 30.6) ? 18 : 20
    if (y > 8.4 && panelEdge(x, k, 2, 4.25, 25.0, 30.2)) return 6
    return y < 4.1 ? 5 : y > 7.9 ? 9 : 7
  }
  if (k >= 10.7 && k <= 28 && ellipse(x - 9.4, y - 7, k > 24.5 ? 1.9 : 2.6, 2.45)) {
    if (k < 13.9 || k > 26) return k > 27.2 || k < 11.6 ? 18 : 20
    if (y > 8.35 && Math.abs(x - 9.4) < 1.25 && k >= 18.5 && k <= 23.75) return k > 22.2 ? 3 : 6
    return y < 6.2 || (k > 15.25 && k < 15.85) ? 5 : k > 22.5 ? 7 : 8
  }
  const wingEnd = 29.7 - x * 0.16
  if (x <= 16.9 && k > 15.3 + x * 0.13 && k < wingEnd && y > 7.25 && y < (x < 13 ? 9.5 : 8.9)) {
    if (x > 13.8) return x > 16.15 || k > wingEnd - 1.7 ? 18 : 20
    return k > wingEnd - 1.7 || panelEdge(x, k, 10.7, 13.2, 19.4, 24.75) ? 5 : k < 17 + x * 0.13 ? 9 : 7
  }
  if (x < 1.4 && y >= 7.1 && y <= 12.92 && k >= 32.5 + (y - 7) * 0.96 && k <= 43.65) return y > 10.35 ? 20 : 7
  if (x <= 9.25 && y >= 11.6 && y <= 12.5 && k >= 38.2 + x * 0.31 && k <= 44.35) return x > 6.1 ? 20 : k > 42.6 ? 5 : 7
  return wheel(x, y, k, 5.9, 25.7, 1.6) || wheel(x, y, k, 0, 8.1, 1.4)
}

const magpie: Surface = (a, k, y) => {
  const x = Math.abs(a)
  const width = k < 16 ? lerp(0.23, 3.62, k / 16) : lerp(3.62, 4.8, (k - 16) / 20)
  const crown = 5.55 + lerp(0, 1.75, k / 15) - lerp(0, 0.4, (k - 27) / 14)
  if (k > 0 && k < 42.4 && ellipse(x, y - 4.75, width, crown - 3.2)) {
    if (k >= 9.3 && k <= 19.25 && x < 2.35 && y > 6.6 && ellipse(x, (k - 14.1) * 0.48, 2.35, 2.4)) {
      return k < 10.4 || (k > 14.15 && k < 14.9) || (k > 17.3 && k < 18) ? 33 : x < 0.9 && y > 7.4 ? 38 : 36
    }
    if (y > 7.35 && x < 0.83 && k > 19.4 && k < 36.7) return 9
    if (y > 6.75 && panelEdge(x, k, 1.25, 2.9, 21.6, 29.1)) return 6
    if (y > 5.15 && y < 6.6 && x > width - 0.94 && k >= 17.45 && k < 21.5) return k < 19 ? 2 : 5
    return y <= 4.25 ? 5 : y >= 6.7 ? 9 : (k > 25 && k < 25.65) || x > width - 0.52 ? 6 : 8
  }
  const wingStart = 12.8 + x * 1.24
  const wingEnd = 40.1 - x * 0.27
  if (x <= 16.75 && k >= wingStart && k <= wingEnd && y >= 3.9 && y < (x < 8 ? 5.8 : 5.3)) {
    const blue = x > 8 + (wingEnd - k) * 0.15
    const aftHinge = Math.abs(k - (wingEnd - 2.3)) < 0.53
    if (blue) return aftHinge ? 17 : k > wingEnd - 1.4 ? 19 : k < wingStart + 0.8 || x > 15.85 ? 22 : 21
    return aftHinge || panelEdge(x, k, 5.0, 7.7, 26.4, 32.6) ? 6 : 8
  }
  if (y > 6 && y < 10.65 && Math.abs(x - (3.5 + (y - 6) * 0.55)) < 0.73 && k > 31.4 + (y - 6) * 0.93 && k < 41.85) return k > 39.8 ? 18 : 21
  if (k > 37.5 && k < 44.8 && ellipse(x - 2.3, y - 4.5, 2.03, 1.94)) {
    if (k < 42.2) return y > 4.65 ? 7 : 4
    return k > 44.15 && Math.hypot((x - 2.3), y - 4.5) < 1.27 ? 50 : k > 43.7 ? 3 : 6
  }
  return 0
}

const f35: Surface = (a, k, y) => {
  const x = Math.abs(a)
  const width = k < 17 ? lerp(0.38, 5.4, k / 17) : k < 29 ? 5.4 : lerp(5.4, 3.2, (k - 29) / 16)
  const height = (k < 12 ? lerp(0.8, 2.9, k / 12) : lerp(3.1, 2.25, (k - 29) / 13))
  const shoulder = k >= 11.4 && k <= 28.5 && x < lerp(4.5, 6.25, (k - 11.4) / 6) && x >= 3.8 && y > 3.9 && y < 7
  if (shoulder && k < 16.15 && y < 6.45) return x > 4.5 && y > 4.45 ? 2 : 5
  if (k >= 39.1 && k <= 45.35 && ellipse(x, y - 4.75, 2.9, 2.7)) {
    const r = Math.hypot(x, (y - 4.75) * 1.07)
    if (k > 44.35 && r < 2) return r < 1.1 ? 49 : 2
    if (k >= 43.85) return (Math.floor(Math.atan2(y - 4.75, a) * 4.45) & 1) ? 5 : 7
    return k > 41.3 && k < 42.05 ? 3 : 6
  }
  if ((k > 0.3 && k < 43.25 && ellipse(x, y - 5.05, width, height)) || shoulder) {
    if (k >= 8.6 && k <= 18.1 && y > 7.0 && ellipse(x, (k - 13.0) * 0.5, 2.55, 2.55)) return k < 9.75 || k > 17.45 ? 33 : x < 1.25 && y >= 7.85 ? 37 : 35
    if (shoulder || x > width * 0.8) return y > 6.2 ? 6 : k > 19.35 && k < 20.1 ? 3 : 4
    if (y > 6.85 && panelEdge(Math.abs(x - Math.max(0, k - 24) * 0.12), k, 0, 2.8, 19.45, 32.25)) return 5
    if (y > 6.5 && panelEdge(x, k, 2.6, 3.9, 10.7, 17.4)) return 8
    return y >= 6.9 ? 7 : y < 4.2 ? 3 : 5
  }
  const wingStart = 15.6 + x * 0.71
  const wingEnd = 35.0 - x * 0.31
  if (x <= 15.85 && k >= wingStart && k <= wingEnd && y > 4.35 && y < (x < 8 ? 6.2 : 5.75)) {
    if (k < wingStart + 1.0 || k > wingEnd - 0.9) return 8
    if (Math.abs(k - (wingEnd - 2.65)) < 0.55 || (x > 11.1 && x < 11.85 && k > wingEnd - 4.7)) return 4
    return k > wingStart + 2.2 && k < wingStart + 3.4 ? 7 : 6
  }
  if (x < 9.8 && k > 31.5 + x * 0.78 && k <= 43.9 - x * 0.3 && y > 4.9 && y <= 6.05) return k > 41.3 - x * 0.28 ? 7 : 5
  if (y >= 6.1 && y < 12.85 && Math.abs(x - (3.15 + (y - 6.1) * 0.57)) <= 0.65 && k >= 28.9 + (y - 6.1) * 1.33 && k <= 41.6) return k > 40.45 || y > 12 ? 7 : 5
  return 0
}

const specs: Record<Exclude<Airframe, 'legacy'>, Omit<AircraftArt, 'detail' | 'slices'> & { surface: Surface }> = {
  seagull: { surface: seagull, wingtip: { a: 16.75, k: 19.5, y: 7.9 }, propellers: [{ a: 0, k: 3.1, y: 5.35, radius: 5.8 }], exhausts: [] },
  albatross: { surface: albatross, wingtip: { a: 16.8, k: 21.7, y: 8.2 }, propellers: pair(9.4, 10.3, 7, 6.15), exhausts: [] },
  magpie: { surface: magpie, wingtip: { a: 16.65, k: 34.8, y: 4.9 }, propellers: [], exhausts: pair(2.3, 44.65, 4.5, 1.65) },
  f35: { surface: f35, wingtip: { a: 15.75, k: 28.35, y: 5.25 }, propellers: [], exhausts: [{ a: 0, k: 45.2, y: 4.75, radius: 2.15 }] },
}

export function getAircraftArt(airframe: Airframe): AircraftArt {
  const cached = art.get(airframe)
  if (cached) return cached
  if (airframe === 'legacy') {
    const original = {
      detail: 1, slices: decodeJet(), wingtip: { a: JET_WINGTIP_A, k: JET_WINGTIP_K, y: JET_WINGTIP_Y },
      propellers: [], exhausts: pair(JET_ENGINE_A, JET_NOZZLE_K, JET_ENGINE_Y, JET_ENGINE_R),
    }
    art.set(airframe, original)
    return original
  }

  const { surface, ...details } = specs[airframe]
  const detail = AIRCRAFT_DETAIL
  const width = JET_W * detail
  const length = JET_L * detail
  const slices = Array.from({ length: JET_H * detail }, (_, y) => {
    const layer = new Uint8Array(width * length)
    for (let k = 0; k < length; k++) {
      for (let x = 0; x < width; x++) layer[k * width + x] = surface((x - (width - 1) / 2) / detail, k / detail, y / detail)
    }
    return layer
  })
  const model = { detail, slices, ...details }
  art.set(airframe, model)
  return model
}
