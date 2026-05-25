/**
 * Simulator API client — thin wrappers around the FluidNC simulator's REST API
 * (http://localhost:8080).  All functions are plain async; no Playwright dependency.
 */

const BASE = process.env.SIM_API ?? 'http://127.0.0.1:8080'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SimState {
  machine_pos:         [number, number, number]
  wpos:                [number, number, number]
  active_state:        'Idle' | 'Run' | 'Jog' | 'Hold' | 'Alarm' | string
  probe_pin:           boolean
  feed_rate:           number
  spindle_speed:       number
  stock_origin:        [number, number, number]
  stock_size:          [number, number, number]
  machine_limits:      [number, number, number]
  limit_pins:          [boolean, boolean, boolean]
  soft_limits_enabled: boolean
  stock_shape:         'rect' | 'round'
  stock_hole:          boolean
  stock_hole_diameter: number
  /** FluidNC %variable values computed during the last probing run. */
  variables:           Record<string, number>
}

export interface StockConfig {
  stock_origin?:        [number, number, number]
  stock_size?:          [number, number, number]
  machine_limits?:      [number, number, number]
  soft_limits_enabled?: boolean
  stock_shape?:         'rect' | 'round'
  stock_hole?:          boolean
  stock_hole_diameter?: number
}

// ─── HTTP helpers ─────────────────────────────────────────────────────────────

async function post(path: string, body: object): Promise<void> {
  const res = await fetch(`${BASE}${path}`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`POST ${path} → ${res.status}`)
}

// ─── Public API ───────────────────────────────────────────────────────────────

/** Fetch the current full machine state. */
export async function getState(): Promise<SimState> {
  const res = await fetch(`${BASE}/api/state`)
  if (!res.ok) throw new Error(`GET /api/state → ${res.status}`)
  return res.json() as Promise<SimState>
}

/** Reset machine pos, WCS offsets, alarm state, and probe pin to defaults. */
export async function resetMachine(): Promise<void> {
  await post('/api/reset', {})
}

/**
 * Teleport the tool to an arbitrary machine position without executing motion.
 * Used to place the tool at a known starting point before each test.
 */
export async function setPos(x: number, y: number, z: number): Promise<void> {
  await post('/api/set-pos', { pos: [x, y, z] })
}

/** Set or clear the probe-pin signal (simulates physical probe contact). */
export async function setProbePin(triggered: boolean): Promise<void> {
  await post('/api/probe', { triggered })
}

/** Update stock geometry and/or machine limits. */
export async function setConfig(cfg: StockConfig): Promise<void> {
  await post('/api/config', cfg)
}

// ─── Wait helpers ─────────────────────────────────────────────────────────────

export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * Poll /api/state until `predicate` returns true or `timeoutMs` elapses.
 * Throws if the timeout is reached.
 */
export async function waitForState(
  predicate: (s: SimState) => boolean,
  timeoutMs = 120_000,
  pollMs    = 300,
): Promise<SimState> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const s = await getState()
    if (predicate(s)) return s
    await sleep(pollMs)
  }
  const final = await getState()
  throw new Error(
    `waitForState timed out after ${timeoutMs}ms — last state: ${final.active_state} ` +
    `machine_pos=${JSON.stringify(final.machine_pos)} wpos=${JSON.stringify(final.wpos)}`,
  )
}

/** Wait until the simulator returns to Idle (or enters Alarm). */
export async function waitForIdle(timeoutMs = 120_000): Promise<SimState> {
  return waitForState(s => s.active_state === 'Idle' || s.active_state === 'Alarm', timeoutMs)
}

/**
 * Wait until the simulator enters 'Run' state (probing has started moving),
 * then wait for it to become Idle again.  Useful for tests that need to
 * interact with the probe pin mid-motion.
 */
export async function waitForRunThenIdle(timeoutMs = 120_000): Promise<SimState> {
  await waitForState(s => s.active_state === 'Run', 30_000)
  return waitForIdle(timeoutMs)
}

// ─── Assertion helpers ────────────────────────────────────────────────────────

/** Assert that a coordinate is within `tol` mm of `expected`. */
export function assertNear(
  actual:   number,
  expected: number,
  tol:      number,
  label:    string,
): void {
  const diff = Math.abs(actual - expected)
  if (diff > tol) {
    throw new Error(
      `${label}: expected ${expected} ±${tol} but got ${actual} (diff ${diff.toFixed(3)})`,
    )
  }
}

/**
 * Standard stock used by all tests: 100×100×20 mm block placed so its centre
 * in XY is at machine (-200, -200) and top face is at Z=-80.
 *
 *   X:  -250 … -150   (left face = -250, right face = -150)
 *   Y:  -250 … -150   (front face = -250, back face = -150)
 *   Z:  -100 … -80    (top face = -80)
 */
export const DEFAULT_STOCK: StockConfig = {
  stock_origin:  [-250, -250, -100],
  stock_size:    [100, 100, 20],
  stock_shape:   'rect',
  stock_hole:    false,
  stock_hole_diameter: 0,
}

export const STOCK_CENTER_X  = -200
export const STOCK_CENTER_Y  = -200
export const STOCK_TOP_Z     = -80    // origin[2] + size[2]
export const STOCK_LEFT_X    = -250   // -X face
export const STOCK_RIGHT_X   = -150   // +X face
export const STOCK_FRONT_Y   = -250   // -Y face
export const STOCK_BACK_Y    = -150   // +Y face
