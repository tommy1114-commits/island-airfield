import { useEffect, useRef } from 'react'
import { createScene, DEFAULT_PARAMS } from '../lib/eject/scene'
import type { Scene, TimeOfDay, WeatherKind } from '../lib/eject/scene'
import type { AircraftSpec } from '../station'

const SCENIC_BASE = {
  ...DEFAULT_PARAMS,
  stationMode: false,
  view: 'chase' as const,
  jetScale: 0.48,
  chaseDistance: 3.1,
  chaseAngle: 17,
  chaseSize: 0.145,
  speed: 22,
  agility: 0.36,
  altitude: 62,
  clouds: 0.34,
  land: 0.22,
  weapons: false,
  enemies: 0,
  foeFire: false,
  stunts: false,
  intro: false,
  followPointer: false,
  crash: false,
  bloom: 0.55,
  vivid: 0.32,
  vignette: 0.14,
  bodyColor: '#eef4fb',
  accentColor: '#f06434',
  canopyColor: '#2ca8d8',
}

export function LiveSkyBackdrop({ timeOfDay, weather, aircraft }: { timeOfDay: TimeOfDay; weather: WeatherKind; aircraft: AircraftSpec }) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sceneRef = useRef<Scene | null>(null)
  const params = {
    ...SCENIC_BASE, timeOfDay, weather,
    airframe: aircraft.airframe,
    jetScale: aircraft.scale * 1.4,
    bodyColor: aircraft.bodyColor,
    accentColor: aircraft.accentColor,
    canopyColor: aircraft.canopyColor,
    afterburner: aircraft.airframe === 'legacy' ? SCENIC_BASE.afterburner : aircraft.airframe === 'f35' ? 0.34 : 0.25,
    clouds: weather === 'mist' ? 0.77 : weather === 'breeze' ? 0.49 : SCENIC_BASE.clouds,
    altitude: weather === 'mist' ? 43 : SCENIC_BASE.altitude,
    bank: weather === 'breeze' ? 57 : 37,
  }
  const paramsRef = useRef(params)
  paramsRef.current = params

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const scene = createScene(paramsRef.current)
    // Slight scenic camera angle so we see the side-three-quarter silhouette of the plane banking over islands
    scene.orbitCamera(0.32, 0.06)
    sceneRef.current = scene

    let image: ImageData | null = null
    const layout = () => {
      const cw = wrap.clientWidth
      const ch = wrap.clientHeight
      if (!cw || !ch) return
      const px = Math.min(10, Math.max(2, Math.round(Math.sqrt((cw * ch) / 155000))))
      const lw = Math.ceil(cw / px)
      const lh = Math.ceil(ch / px)
      if (scene.width !== lw || scene.height !== lh) {
        canvas.width = lw
        canvas.height = lh
        scene.resize(lw, lh)
        image = null
      }
      canvas.style.width = `${lw * px}px`
      canvas.style.height = `${lh * px}px`
      canvas.style.left = `${Math.round((cw - lw * px) / 2)}px`
      canvas.style.top = `${Math.round((ch - lh * px) / 2)}px`
    }
    layout()
    const ro = new ResizeObserver(layout)
    ro.observe(wrap)

    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (document.hidden || !scene.width) return
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
      last = now
      scene.step(dt)
      const bytes = scene.render()
      if (!image) image = new ImageData(bytes as unknown as Uint8ClampedArray<ArrayBuffer>, scene.width, scene.height)
      ctx.putImageData(image, 0, 0)
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      sceneRef.current = null
    }
  }, [])

  useEffect(() => {
    sceneRef.current?.setParams(paramsRef.current)
  }, [timeOfDay, weather, aircraft])

  return (
    <div ref={wrapRef} className="station-sky-bg" aria-hidden="true">
      <canvas ref={canvasRef} className="station-sky-canvas" style={{ imageRendering: 'pixelated' }} />
      <div className="station-sky-scrim" />
    </div>
  )
}
