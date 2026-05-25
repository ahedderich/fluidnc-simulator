/**
 * Edge Probe — −Y face (front of stock).
 *
 * Stock bounds (machine coords):
 *   X: -250 … -150   Y: -250 … -150   Z: -100 … -80
 *
 * −Y face (front) is at machine Y=-250.
 * Tool approaches from the front (−Y side) at Y=-270 (20 mm clearance) and
 * gSender probes in the +Y direction to find the face.
 * Probe height Z=-90 is within stock material.
 *
 * Tests:
 *   1. Success — wpos[1] ≈ 0, machine Y at face, other axes unchanged
 *   2. UI state — only the Y axis is zeroed
 *   3. Failure — tool on wrong side (behind stock), probe moves away from face
 */

import { test, expect, resetSimulator } from '../helpers/fixtures'
import {
  setPos,
  waitForIdle,
  assertNear,
  STOCK_CENTER_X,
  STOCK_FRONT_Y,
  STOCK_BACK_Y,
} from '../helpers/simulator'

const PROBE_Z = -90
const BUFFER  = 20

const START_Y = STOCK_FRONT_Y - BUFFER  // -270

test.describe('Edge Probe — −Y face (front)', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(async () => {
    await resetSimulator()
    await setPos(STOCK_CENTER_X, START_Y, PROBE_Z)
  })

  // ── 1. Success ────────────────────────────────────────────────────────────────

  test('probes −Y face and zeros work Y', async ({ gsender }) => {
    await gsender.openIndividualModal()
    await gsender.selectEdgeProbeWizard('Y−')
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertSuccess()

    const state = await waitForIdle()
    assertNear(state.wpos[1], 0, 1.5, 'wpos[1] after −Y edge probe')
    assertNear(state.machine_pos[1], STOCK_FRONT_Y, 5.0, 'machine Y at −Y face')
  })

  // ── 2. UI state: only Y axis offset changes ───────────────────────────────────

  test('only the Y work coordinate is altered — X and Z are unchanged', async ({ gsender }) => {
    const before = await waitForIdle()
    const prevX  = before.wpos[0]
    const prevZ  = before.wpos[2]

    await gsender.openIndividualModal()
    await gsender.selectEdgeProbeWizard('Y−')
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()
    await gsender.assertSuccess()

    const state = await waitForIdle()
    assertNear(state.wpos[1], 0,     1.5, 'wpos[1] zeroed at −Y face')
    assertNear(state.wpos[0], prevX, 0.5, 'wpos[0] unchanged after −Y probe')
    assertNear(state.wpos[2], prevZ, 0.5, 'wpos[2] unchanged after −Y probe')
  })

  // ── 3. Failure: tool on wrong side ───────────────────────────────────────────

  test('fails and shows Probing Failed when tool starts on the wrong side', async ({ gsender, connectedPage }) => {
    // Tool at the BACK of the stock (Y=-130, behind the back face at -150).
    // The −Y probe moves in the +Y direction (further back) → no contact with the
    // front face → probe travel exhausted → alarm → "Probing Failed".
    await setPos(STOCK_CENTER_X, STOCK_BACK_Y + BUFFER, PROBE_Z)  // -130

    await gsender.openIndividualModal()
    await gsender.selectEdgeProbeWizard('Y−')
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
