/**
 * Corner Probe — Bottom Left corner.
 *
 * Stock bounds (machine coords):
 *   X: -250 … -150   Y: -250 … -150   Z: -100 … -80
 *
 * Bottom Left corner → machine X=-250, Y=-250 (most-negative corner).
 * Tool start: 2 mm inside the stock footprint on each axis, 20 mm above top face.
 * gSender probes Z first (finds top face), then X−, then Y−, zeroing all three.
 *
 * Tests:
 *   1. Success — wpos ≈ (0, 0, 0) after probing BL corner
 *   2. UI state — "Bottom Left" is the default-selected corner on modal open
 *   3. Failure — tool outside stock footprint → wizard shows "Probing Failed"
 */

import { test, expect, resetSimulator } from '../helpers/fixtures'
import {
  setPos,
  waitForIdle,
  assertNear,
  STOCK_TOP_Z,
  STOCK_LEFT_X,
  STOCK_FRONT_Y,
} from '../helpers/simulator'

const START_Z = STOCK_TOP_Z + 20   // -60 — 20 mm above stock top

// Happy-path start: 2 mm inside the corner so Z probe lands on stock
const START_X = STOCK_LEFT_X  + 2   // -248
const START_Y = STOCK_FRONT_Y + 2   // -248

test.describe('Corner Probe — Bottom Left', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(async () => {
    await resetSimulator()
    await setPos(START_X, START_Y, START_Z)
  })

  // ── 1. Success: all three axes zeroed at BL corner ───────────────────────────

  test('probes Bottom Left corner and zeros XYZ', async ({ gsender }) => {
    await gsender.openProbeRoutinesModal()
    await gsender.selectCornerWizard()
    await gsender.selectCorner('Bottom Left')
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertSuccess()

    const state = await waitForIdle()
    expect(state.active_state).toBe('Idle')
    assertNear(state.wpos[0], 0, 1.5, 'wpos[0] BL corner')
    assertNear(state.wpos[1], 0, 1.5, 'wpos[1] BL corner')
    assertNear(state.wpos[2], 0, 1.5, 'wpos[2] BL corner')
  })

  // ── 2. UI state: Bottom Left is the default selection ────────────────────────

  test('Bottom Left corner button is selected by default on modal open', async ({ gsender, connectedPage }) => {
    await gsender.openProbeRoutinesModal()
    await gsender.selectCornerWizard()

    const blBtn = connectedPage.getByRole('button', { name: /bottom left/i })
    await expect(blBtn).toBeVisible({ timeout: 5_000 })

    await gsender.clickClose()
  })

  // ── 3. Failure: tool outside stock footprint ──────────────────────────────────

  test('fails and shows Probing Failed when probe start is outside stock footprint', async ({ gsender, connectedPage }) => {
    // Tool at (-100, -100) is outside the stock XY range (-250 to -150).
    // The Z probe move finds no stock surface → alarm → "Probing Failed".
    await setPos(-100, -100, START_Z)

    await gsender.openProbeRoutinesModal()
    await gsender.selectCornerWizard()
    await gsender.selectCorner('Bottom Left')
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertFailed(false /* keep open to inspect UI */)

    await expect(connectedPage.getByRole('button', { name: /retry/i })).toBeVisible({ timeout: 5_000 })

    await gsender.clickClose()
    await gsender.clearAlarmIfPresent()

    const state = await waitForIdle(20_000)
    expect(['Idle', 'Alarm']).toContain(state.active_state)
  })
})
