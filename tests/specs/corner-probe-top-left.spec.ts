/**
 * Corner Probe — Top Left corner.
 *
 * Stock bounds (machine coords):
 *   X: -250 … -150   Y: -250 … -150   Z: -100 … -80
 *
 * Top Left corner → machine X=-250, Y=-150.
 * Tool start: 2 mm inside the stock footprint on each axis, 20 mm above top face.
 * gSender probes Z first, then X−, then Y+, zeroing all three.
 *
 * Tests:
 *   1. Success — wpos ≈ (0, 0, 0) after probing TL corner
 *   2. UI state — "Top Left" button is visible and selectable in wizard
 *   3. Failure — tool outside stock footprint → wizard shows "Probing Failed"
 */

import { test, expect, resetSimulator } from '../helpers/fixtures'
import {
  setPos,
  waitForIdle,
  assertNear,
  STOCK_TOP_Z,
  STOCK_LEFT_X,
  STOCK_BACK_Y,
} from '../helpers/simulator'

const START_Z = STOCK_TOP_Z + 20   // -60

const START_X = STOCK_LEFT_X  + 2  // -248
const START_Y = STOCK_BACK_Y  - 2  // -152 — inside footprint for Z probe

test.describe('Corner Probe — Top Left', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(async () => {
    await resetSimulator()
    await setPos(START_X, START_Y, START_Z)
  })

  // ── 1. Success ────────────────────────────────────────────────────────────────

  test('probes Top Left corner and zeros XYZ', async ({ gsender }) => {
    await gsender.openProbeRoutinesModal()
    await gsender.selectCornerWizard()
    await gsender.selectCorner('Top Left')
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertSuccess()

    const state = await waitForIdle()
    expect(state.active_state).toBe('Idle')
    assertNear(state.wpos[0], 0, 1.5, 'wpos[0] TL corner')
    assertNear(state.wpos[1], 0, 1.5, 'wpos[1] TL corner')
    assertNear(state.wpos[2], 0, 1.5, 'wpos[2] TL corner')
  })

  // ── 2. UI state: Top Left button is visible and selectable ────────────────────

  test('Top Left corner button is visible and selectable', async ({ gsender, connectedPage }) => {
    await gsender.openProbeRoutinesModal()
    await gsender.selectCornerWizard()

    const tlBtn = connectedPage.getByRole('button', { name: /top left/i })
    await expect(tlBtn).toBeVisible({ timeout: 5_000 })
    await tlBtn.click()
    await expect(tlBtn).toBeVisible()

    await gsender.clickClose()
  })

  // ── 3. Failure ────────────────────────────────────────────────────────────────

  test('fails and shows Probing Failed when probe start is outside stock footprint', async ({ gsender, connectedPage }) => {
    await setPos(-100, -100, START_Z)

    await gsender.openProbeRoutinesModal()
    await gsender.selectCornerWizard()
    await gsender.selectCorner('Top Left')
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertFailed(false)

    await expect(connectedPage.getByRole('button', { name: /retry/i })).toBeVisible({ timeout: 5_000 })

    await gsender.clickClose()
    await gsender.clearAlarmIfPresent()

    const state = await waitForIdle(20_000)
    expect(['Idle', 'Alarm']).toContain(state.active_state)
  })
})
