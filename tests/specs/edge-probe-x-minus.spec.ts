/**
 * Edge Probe — −X face (left side of stock).
 *
 * Stock bounds (machine coords):
 *   X: -250 … -150   Y: -250 … -150   Z: -100 … -80
 *
 * −X face (left side) is at machine X=-250.
 * Tool approaches from the left (−X side) at X=-270 (20 mm clearance) and
 * gSender probes in the +X direction to find the face.
 * Probe height Z=-90 is within stock material.
 *
 * Tests:
 *   1. Success — wpos[0] ≈ 0, machine X at face, other axes unchanged
 *   2. UI state — only the X axis is zeroed
 *   3. Failure — tool on wrong side (right of stock), probe moves away from face
 */

import { test, expect, resetSimulator } from '../helpers/fixtures'
import {
  setPos,
  waitForIdle,
  assertNear,
  STOCK_CENTER_Y,
  STOCK_LEFT_X,
  STOCK_RIGHT_X,
} from '../helpers/simulator'

const PROBE_Z = -90
const BUFFER  = 20

const START_X = STOCK_LEFT_X - BUFFER  // -270

test.describe('Edge Probe — −X face (left side)', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(async () => {
    await resetSimulator()
    await setPos(START_X, STOCK_CENTER_Y, PROBE_Z)
  })

  // ── 1. Success ────────────────────────────────────────────────────────────────

  test('probes −X face and zeros work X', async ({ gsender }) => {
    await gsender.openIndividualModal()
    await gsender.selectEdgeProbeWizard('X−')
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertSuccess()

    const state = await waitForIdle()
    assertNear(state.wpos[0], 0, 1.5, 'wpos[0] after −X edge probe')
    assertNear(state.machine_pos[0], STOCK_LEFT_X, 5.0, 'machine X at −X face')
  })

  // ── 2. UI state: only X axis offset changes ───────────────────────────────────

  test('only the X work coordinate is altered — Y and Z are unchanged', async ({ gsender }) => {
    const before = await waitForIdle()
    const prevY  = before.wpos[1]
    const prevZ  = before.wpos[2]

    await gsender.openIndividualModal()
    await gsender.selectEdgeProbeWizard('X−')
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()
    await gsender.assertSuccess()

    const state = await waitForIdle()
    assertNear(state.wpos[0], 0,     1.5, 'wpos[0] zeroed at −X face')
    assertNear(state.wpos[1], prevY, 0.5, 'wpos[1] unchanged after −X probe')
    assertNear(state.wpos[2], prevZ, 0.5, 'wpos[2] unchanged after −X probe')
  })

  // ── 3. Failure: tool on wrong side ───────────────────────────────────────────

  test('fails and shows Probing Failed when tool starts on the wrong side', async ({ gsender, connectedPage }) => {
    // Tool to the RIGHT of the stock (X=-130, right of right face at -150).
    // The −X probe moves in the +X direction (further right) → no contact with the
    // left face → probe travel exhausted → alarm → "Probing Failed".
    await setPos(STOCK_RIGHT_X + BUFFER, STOCK_CENTER_Y, PROBE_Z)  // -130

    await gsender.openIndividualModal()
    await gsender.selectEdgeProbeWizard('X−')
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
