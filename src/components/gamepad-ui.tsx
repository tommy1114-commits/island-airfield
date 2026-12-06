export type XboxButtonCode = 'A' | 'B' | 'X' | 'Y' | 'LB' | 'RB' | 'LT' | 'RT' | 'LS' | 'RS' | 'DPAD' | 'START' | 'BACK' | 'R3'

export function PadBadge({ code, size = 'sm' }: { code: XboxButtonCode; size?: 'xs' | 'sm' | 'md' }) {
  const kind =
    code === 'A' ? 'face-a'
      : code === 'B' ? 'face-b'
        : code === 'X' ? 'face-x'
          : code === 'Y' ? 'face-y'
            : code === 'LT' || code === 'RT' ? 'trigger'
              : code === 'LB' || code === 'RB' ? 'bumper'
                : code === 'LS' || code === 'RS' || code === 'R3' ? 'stick'
                  : 'meta'

  const label = code === 'DPAD' ? '✚' : code
  return <kbd className={`xb-badge is-${kind} is-${size}`}>{label}</kbd>
}

export interface StandardGamepadState {
  connected: boolean
  id: string
  lx: number
  ly: number
  rx: number
  ry: number
  dpadX: number
  dpadY: number
  lt: number
  rt: number
  a: boolean
  b: boolean
  x: boolean
  y: boolean
  lb: boolean
  rb: boolean
  back: boolean
  start: boolean
  l3: boolean
  r3: boolean
}

const EMPTY_PAD: StandardGamepadState = {
  connected: false,
  id: '',
  lx: 0,
  ly: 0,
  rx: 0,
  ry: 0,
  dpadX: 0,
  dpadY: 0,
  lt: 0,
  rt: 0,
  a: false,
  b: false,
  x: false,
  y: false,
  lb: false,
  rb: false,
  back: false,
  start: false,
  l3: false,
  r3: false,
}

function deadzone(v: number, dz = 0.17) {
  if (!Number.isFinite(v) || Math.abs(v) < dz) return 0
  return (Math.sign(v) * (Math.abs(v) - dz)) / (1 - dz)
}

function buttonValue(b: GamepadButton | undefined) {
  return b?.value || (b?.pressed ? 1 : 0)
}

let previousPad: { index: number; id: string } | undefined

export function pollStandardGamepad(): StandardGamepadState {
  if (typeof navigator === 'undefined' || !navigator.getGamepads || document.hidden) return EMPTY_PAD
  let pads: (Gamepad | null)[]
  try {
    pads = Array.from(navigator.getGamepads())
  } catch {
    return EMPTY_PAD
  }
  let gp: Gamepad | null = null
  let priority = -1
  for (const cand of pads) {
    if (!cand?.connected || cand.buttons.length < 4) continue
    // An idle controller left paired must not mask the controller being played.
    const active = cand.buttons.some((b) => buttonValue(b) > 0.1)
      || cand.axes.slice(0, 4).some((axis) => Math.abs(axis) > 0.25)
    const previous = previousPad?.index === cand.index && previousPad?.id === cand.id
    const weight = Number(active) * 4 + Number(previous) * 2 + Number(cand.mapping === 'standard')
    if (weight > priority) {
      gp = cand
      priority = weight
    }
  }
  if (!gp) {
    previousPad = undefined
    return EMPTY_PAD
  }
  previousPad = { index: gp.index, id: gp.id }
  const buttons = gp.buttons
  const btn = (i: number) => buttonValue(buttons[i])
  return {
    connected: true,
    id: gp.id || '藍牙手把',
    lx: deadzone(gp.axes[0] ?? 0),
    ly: deadzone(gp.axes[1] ?? 0),
    rx: deadzone(gp.axes[2] ?? 0),
    ry: deadzone(gp.axes[3] ?? 0),
    dpadX: (btn(15) > 0.5 ? 1 : 0) - (btn(14) > 0.5 ? 1 : 0),
    dpadY: (btn(13) > 0.5 ? 1 : 0) - (btn(12) > 0.5 ? 1 : 0),
    lt: btn(6) < 0.06 ? 0 : btn(6),
    rt: btn(7) < 0.06 ? 0 : btn(7),
    a: btn(0) > 0.5,
    b: btn(1) > 0.5,
    x: btn(2) > 0.5,
    y: btn(3) > 0.5,
    lb: btn(4) > 0.5,
    rb: btn(5) > 0.5,
    back: btn(8) > 0.5,
    start: btn(9) > 0.5,
    l3: btn(10) > 0.5,
    r3: btn(11) > 0.5,
  }
}
