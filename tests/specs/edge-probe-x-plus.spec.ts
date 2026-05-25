/**
 * Edge Probe — +X face (right side of stock).
 *
 * Stock bounds (machine coords):
 *   X: -250 … -150   Y: -250 … -150   Z: -100 … -80
 *
 * +X face (right side) is at machine X=-150.
 * Tool approaches from the right (+X side) at X=-130 (20 mm clearance) and
 * gSender probes in the −X direction to find the face.
 * Probe height Z=-90 is within the stock material (Z=-100 to -80).
 *
 * Tests:
 *   1. Success — wpos[0] ≈ 0, machine X at face, other axes unchanged
 *   2. UI state — only the X axis is zeroed (Y/Z WCS offsets not altered)
 *   3. Failure — tool on wrong side (left of stock), probe moves away from face
 */

import { test, expect, resetSimulator } from '../helpers/fixtures'
import {
  setPos,
  waitForIdle,
  assertNear,
  STOCK_CENTER_Y,
  STOCK_RIGHT_X,
  STOCK_LEFT_X,
} from '../helpers/simulator'

const PROBE_Z = -90    // within stock material height -100 … -80
const BUFFER  = 20     // clearance outside the face

// Happy-path start: 20 mm to the right of the +X face
const START_X = STOCK_RIGHT_X + BUFFER  // -130

test.describe('Edge Probe — +X face (right side)', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(async () => {
    await resetSimulator()
    await setPos(START_X, STOCK_CENTER_Y, PROBE_Z)
  })

  // ── 1. Success: X axis zeroed at the +X face ──────────────────────────────────

  test('probes +X face and zeros work X', async ({ gsender }) => {
    await gsender.openIndividualModal()
    await gsender.selectEdgeProbeWizard('X+')
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertSuccess()

    const state = await waitForIdle()
    // Only X should be zeroed; machine X should be at the right face
    assertNear(state.wpos[0], 0, 1.5, 'wpos[0] after +X edge probe')
    assertNear(state.machine_pos[0], STOCK_RIGHT_X, 5.0, 'machine X at +X face')
  })

  // ── 2. UI state: only X axis offset changes ───────────────────────────────────

  test('only the X work coordinate is altered — Y and Z are unchanged', async ({ gsender }) => {
    // Record baseline WCS before probing
    const before = await waitForIdle()
    const prevY  = before.wpos[1]
    const prevZ  = before.wpos[2]

    await gsender.openIndividualModal()
    await gsender.selectEdgeProbeWizard('X+')
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()
    await gsender.assertSuccess()

    const state = await waitForIdle()
    // X must be zeroed
    assertNear(state.wpos[0], 0, 1.5, 'wpos[0] zeroed at +X face')
    // Y and Z work coords must remain unchanged (within floating-point precision)
    assertNear(state.wpos[1], prevY, 0.5, 'wpos[1] unchanged after +X probe')
    assertNear(state.wpos[2], prevZ, 0.5, 'wpos[2] unchanged after +X probe')
  })

  // ── 3. Failure: tool on wrong side of stock ───────────────────────────────────

  test('fails and shows Probing Failed when tool starts on the wrong side', async ({ gsender, connectedPage }) => {
    // Tool placed to the LEFT of the stock (X=-270, left of left face at -250).
    // The +X probe moves in the −X direction (further left) → no contact with the
    // right face → probe travel exhausted → alarm → "Probing Failed".
    await setPos(STOCK_LEFT_X - BUFFER, STOCK_CENTER_Y, PROBE_Z)  // -270

    await gsender.openIndividualModal()
    await gsender.selectEdgeProbeWizard('X+')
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
