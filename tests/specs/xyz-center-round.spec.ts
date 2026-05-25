/**
 * XYZ Center — Round stock ("From Outside" probe routine).
 *
 * Probes three points around the circumference plus the top Z surface to
 * calculate the cylinder centre via circumcircle and zeros XYZ there.
 *
 * Stock: 100 mm diameter × 20 mm cylinder (same bounding box as default rect).
 *   Centre: (-200, -200)   Top face: Z=-80
 *
 * Tool starting position: directly above cylinder centre at Z=-60.
 *
 * Tests:
 *   1. Success — correct WCS and SP_DIAMETER after probing
 *   2. UI values — results step shows Diameter label (not Width/Length)
 *   3. Failure — tool outside stock footprint → wizard shows "Probing Failed"
 */

import { test, expect, resetSimulator } from '../helpers/fixtures'
import {
  setPos,
  waitForIdle,
  assertNear,
  STOCK_CENTER_X,
  STOCK_CENTER_Y,
  STOCK_TOP_Z,
} from '../helpers/simulator'

const START_Z = STOCK_TOP_Z + 20  // -60 — 20 mm above stock top face

test.describe('XYZ Center — Round stock', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(async () => {
    await resetSimulator({ stock_shape: 'round' })
    await setPos(STOCK_CENTER_X, STOCK_CENTER_Y, START_Z)
  })

  // ── 1. Success: correct coordinates and diameter ──────────────────────────────

  test('probes three circumference points + Z and zeros XYZ at cylinder centre', async ({ gsender }) => {
    await gsender.openProbeRoutinesModal()
    await gsender.selectXYZCenterWizard()
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertSuccess()

    const state = await waitForIdle()
    // Circumcircle calculation places work origin at cylinder centre; Z at safeHeight
    assertNear(state.wpos[0], 0,   3.0, 'wpos[0] XYZ-centre round')
    assertNear(state.wpos[1], 0,   3.0, 'wpos[1] XYZ-centre round')
    assertNear(state.wpos[2], 10,  1.5, 'wpos[2] XYZ-centre round')
    // Circumcircle computation must yield the correct cylinder diameter
    assertNear(state.variables['SP_DIAMETER'] ?? 0, 100, 5.0, 'SP_DIAMETER')
  })

  // ── 2. UI values: Diameter label in results (not Width/Length) ───────────────

  test('results step shows Diameter label and correct value', async ({ gsender, connectedPage }) => {
    await gsender.openProbeRoutinesModal()
    await gsender.selectXYZCenterWizard()
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertSuccess(false /* keep modal open */)

    // Diameter label must be present for round stock
    const diamLabel = connectedPage.getByText(/diameter|⌀/i).first()
    await diamLabel.waitFor({ timeout: 5_000 })

    // Width / Length labels must NOT appear (those are for rectangular stock)
    await expect(connectedPage.getByText(/\bwidth\b|\blength\b/i).first()).not.toBeVisible()

    await gsender.clickClose()

    // Variable confirms the displayed diameter
    const state = await waitForIdle()
    assertNear(state.variables['SP_DIAMETER'] ?? 0, 100, 5.0, 'SP_DIAMETER from results UI')
  })

  // ── 3. Failure: tool outside stock footprint ──────────────────────────────────

  test('fails and shows Probing Failed when probe start is outside stock footprint', async ({ gsender, connectedPage }) => {
    // Tool at (-50, -50) is outside the cylinder's bounding box (-250 to -150).
    // Z probe finds no surface → alarm → "Probing Failed".
    await setPos(-50, -50, START_Z)

    await gsender.openProbeRoutinesModal()
    await gsender.selectXYZCenterWizard()
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertFailed(false /* keep open to inspect UI */)

    // Retry button must be visible
    await expect(connectedPage.getByRole('button', { name: /retry/i })).toBeVisible({ timeout: 5_000 })

    await gsender.clickClose()
    await gsender.clearAlarmIfPresent()

    const state = await waitForIdle(20_000)
    expect(['Idle', 'Alarm']).toContain(state.active_state)
  })
})
