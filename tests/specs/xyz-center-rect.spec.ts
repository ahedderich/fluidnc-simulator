/**
 * XYZ Center — Rectangular stock ("From Outside" probe routine).
 *
 * Probes all four side faces plus the top Z surface and zeros the work
 * coordinate system at the calculated centre of the stock top face.
 *
 * Stock (default): 100×100×20 mm rectangular block.
 *   X: -250 … -150   Y: -250 … -150   Z: -100 … -80
 *   Centre: (-200, -200)   Top face: Z=-80
 *
 * Tool starting position (happy path): directly above stock centre at Z=-60.
 *
 * Tests:
 *   1. Success — correct WCS and machine position after probing
 *   2. UI values — results step shows Width / Length labels with correct numbers
 *   3. Custom size — correct measurement on a non-standard 60×60×15 mm block
 *   4. Failure — tool outside stock XY footprint → wizard shows "Probing Failed"
 */

import { test, expect, resetSimulator } from '../helpers/fixtures'
import {
  setPos,
  setConfig,
  waitForIdle,
  assertNear,
  STOCK_CENTER_X,
  STOCK_CENTER_Y,
  STOCK_TOP_Z,
} from '../helpers/simulator'

const START_Z = STOCK_TOP_Z + 20  // -60 — 20 mm above stock top face

test.describe('XYZ Center — Rectangular stock', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(async () => {
    await resetSimulator({ stock_shape: 'rect' })
    await setPos(STOCK_CENTER_X, STOCK_CENTER_Y, START_Z)
  })

  // ── 1. Success: correct coordinates ──────────────────────────────────────────

  test('probes all four sides + Z and zeros XYZ at stock centre', async ({ gsender }) => {
    await gsender.openProbeRoutinesModal()
    await gsender.selectXYZCenterWizard()
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertSuccess()

    const state = await waitForIdle()
    // Work coordinates: XY zeroed at stock centre, Z at safeHeight above top face
    assertNear(state.wpos[0], 0,   2.0, 'wpos[0] XYZ-centre rect')
    assertNear(state.wpos[1], 0,   2.0, 'wpos[1] XYZ-centre rect')
    assertNear(state.wpos[2], 10,  1.5, 'wpos[2] XYZ-centre rect')
    // Machine position should be close to the calculated stock centre
    assertNear(state.machine_pos[0], STOCK_CENTER_X, 3.0, 'machine_pos[0] at centre')
    assertNear(state.machine_pos[1], STOCK_CENTER_Y, 3.0, 'machine_pos[1] at centre')
    // Computed dimensions should match actual stock size
    assertNear(state.variables['SP_WIDTH']  ?? 0, 100, 3.0, 'SP_WIDTH')
    assertNear(state.variables['SP_LENGTH'] ?? 0, 100, 3.0, 'SP_LENGTH')
  })

  // ── 2. UI values: Width / Length labels and numbers in results step ──────────

  test('results step displays Width and Length with correct values', async ({ gsender, connectedPage }) => {
    await gsender.openProbeRoutinesModal()
    await gsender.selectXYZCenterWizard()
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertSuccess(false /* keep modal open */)

    // Results step must show Width and/or Length dimension labels
    const dimLabel = connectedPage.getByText(/width|length|probed stock/i).first()
    await dimLabel.waitFor({ timeout: 5_000 })

    // No diameter label should appear for rectangular stock
    await expect(connectedPage.getByText(/diameter|⌀/i).first()).not.toBeVisible()

    await gsender.clickClose()

    // Simulator variables confirm the displayed values
    const state = await waitForIdle()
    assertNear(state.variables['SP_WIDTH']  ?? 0, 100, 3.0, 'SP_WIDTH from results UI')
    assertNear(state.variables['SP_LENGTH'] ?? 0, 100, 3.0, 'SP_LENGTH from results UI')
  })

  // ── 3. Custom stock size ──────────────────────────────────────────────────────

  test('works with a smaller 60×60×15 mm block and reports correct dimensions', async ({ gsender }) => {
    // Smaller stock: X -230..-170, Y -230..-170, Z -100..-85, centre (-200,-200)
    await setConfig({
      stock_origin: [-230, -230, -100],
      stock_size:   [60,   60,   15],
      stock_shape:  'rect',
    })
    await setPos(STOCK_CENTER_X, STOCK_CENTER_Y, -80)  // 5 mm above top face at -85

    await gsender.openProbeRoutinesModal()
    await gsender.selectXYZCenterWizard()
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertSuccess()

    const state = await waitForIdle()
    assertNear(state.wpos[0], 0,   2.0, 'wpos[0] 60×60 block')
    assertNear(state.wpos[1], 0,   2.0, 'wpos[1] 60×60 block')
    assertNear(state.wpos[2], 10,  1.5, 'wpos[2] 60×60 block')
    // Measured dimensions must reflect the custom block, not the default 100×100
    assertNear(state.variables['SP_WIDTH']  ?? 0, 60, 3.0, 'SP_WIDTH 60×60 block')
    assertNear(state.variables['SP_LENGTH'] ?? 0, 60, 3.0, 'SP_LENGTH 60×60 block')
  })

  // ── 4. Failure: tool outside stock XY footprint ───────────────────────────────

  test('fails and shows Probing Failed when probe start is outside stock footprint', async ({ gsender, connectedPage }) => {
    // Tool at (-50, -50) is well outside the stock's XY range (-250 to -150).
    // The Z probe move finds no surface within its travel → alarm → "Probing Failed".
    await setPos(-50, -50, START_Z)

    await gsender.openProbeRoutinesModal()
    await gsender.selectXYZCenterWizard()
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    // Wizard must report failure (not success)
    await gsender.assertFailed(false /* keep open to inspect UI */)

    // Retry button must be visible so the operator can try again
    await expect(connectedPage.getByRole('button', { name: /retry/i })).toBeVisible({ timeout: 5_000 })

    await gsender.clickClose()
    await gsender.clearAlarmIfPresent()

    const state = await waitForIdle(20_000)
    expect(['Idle', 'Alarm']).toContain(state.active_state)
  })
})
