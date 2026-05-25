/**
 * Hole Center — "From Inside" probe routine.
 *
 * Probes outward from inside a cylindrical bore to find the hole centre,
 * then zeros XY there.  Uses round stock with a 40 mm through-hole.
 *
 * Stock (round, 100 mm dia, 40 mm hole, same bounding box as other tests):
 *   Outer cylinder: centre (-200,-200), radius 50 mm
 *   Hole:           centre (-200,-200), radius 20 mm
 *   Z range: -100 … -80
 *
 * Tool starting position: inside the hole at the centre (-200,-200), at a
 * height within the stock (Z=-90).  This satisfies the wizard requirement
 * that the spindle is inside the bore before probing starts.
 *
 * Expected outcome: wpos[0] ≈ 0, wpos[1] ≈ 0 (hole centre becomes work origin).
 */

import { test, expect, resetSimulator } from '../helpers/fixtures'
import {
  setPos,
  waitForIdle,
  assertNear,
  STOCK_CENTER_X,
  STOCK_CENTER_Y,
} from '../helpers/simulator'

const HOLE_DIAMETER = 40          // 40 mm bore
const PROBE_HEIGHT  = -90         // within stock Z range (-100 … -80)

test.describe('Hole Center (From Inside)', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(async () => {
    await resetSimulator({
      stock_shape:         'round',
      stock_hole:          true,
      stock_hole_diameter: HOLE_DIAMETER,
    })
    // Place tool inside the hole at the centre
    await setPos(STOCK_CENTER_X, STOCK_CENTER_Y, PROBE_HEIGHT)
  })

  test('probes X+/X−/Y+/Y− outward and zeros XY at hole centre', async ({ gsender }) => {
    await gsender.openProbeRoutinesModal()
    await gsender.selectHoleCenterWizard()
    await gsender.setHoleDiameter(HOLE_DIAMETER)
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertSuccess()

    const state = await waitForIdle()
    // Work XY should be zeroed at the calculated hole centre
    assertNear(state.wpos[0], 0, 2.0, 'wpos[0] hole centre')
    assertNear(state.wpos[1], 0, 2.0, 'wpos[1] hole centre')
    // Machine position should be near the hole centre after final move
    assertNear(state.machine_pos[0], STOCK_CENTER_X, 5.0, 'machine_pos[0] at hole centre')
    assertNear(state.machine_pos[1], STOCK_CENTER_Y, 5.0, 'machine_pos[1] at hole centre')
  })

  test('result shows measured hole diameter', async ({ gsender, connectedPage }) => {
    await gsender.openProbeRoutinesModal()
    await gsender.selectHoleCenterWizard()
    await gsender.setHoleDiameter(HOLE_DIAMETER)
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertSuccess(false /* keep open */)

    // Results step should report the probed diameter
    const diamLabel = connectedPage.getByText(/diameter|⌀/i).first()
    await diamLabel.waitFor({ timeout: 5_000 })

    await gsender.clickClose()
  })

  // ── Failure: tool starting outside the bore ───────────────────────────────────

  test('fails and shows Probing Failed when probe start is outside the bore', async ({ gsender, connectedPage }) => {
    // Place tool 70 mm from the hole centre in Y: that is outside the stock
    // entirely (outer radius = 50 mm, hole radius = 20 mm).
    // The outward probe moves find no hole wall at the expected distance →
    // probe travel exhausted → alarm → "Probing Failed".
    await setPos(STOCK_CENTER_X, STOCK_CENTER_Y + 70, PROBE_HEIGHT)

    await gsender.openProbeRoutinesModal()
    await gsender.selectHoleCenterWizard()
    await gsender.setHoleDiameter(HOLE_DIAMETER)
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertFailed(false /* keep open to inspect UI */)

    await expect(connectedPage.getByRole('button', { name: /retry/i })).toBeVisible({ timeout: 5_000 })

    await gsender.clickClose()
    await gsender.clearAlarmIfPresent()

    const state = await waitForIdle(20_000)
    expect(['Idle', 'Alarm']).toContain(state.active_state)
  })

  test('tool offset from centre still finds hole centre', async ({ gsender }) => {
    // Offset the tool 5 mm from centre (still well inside the 20 mm radius hole)
    await setPos(STOCK_CENTER_X + 5, STOCK_CENTER_Y - 3, PROBE_HEIGHT)

    await gsender.openProbeRoutinesModal()
    await gsender.selectHoleCenterWizard()
    await gsender.setHoleDiameter(HOLE_DIAMETER)
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertSuccess()

    const state = await waitForIdle()
    // Even with an offset start, the calculated centre should converge
    assertNear(state.wpos[0], 0, 3.0, 'wpos[0] offset start')
    assertNear(state.wpos[1], 0, 3.0, 'wpos[1] offset start')
  })
})
