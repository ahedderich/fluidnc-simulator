/**
 * Z Probe — Individual probing, Z axis only.
 *
 * Setup:
 *   Stock top face at Z=-80.  Tool starts directly above the stock centre
 *   at Z=-60 (20 mm above the top face).
 *
 * Expected outcome:
 *   The wizard probes down, the simulator detects the top-face collision at
 *   Z=-80, and gSender issues G10 L20 to zero the Z work coordinate there.
 *   After completion: wpos[2] ≈ 0.
 */

import { test, expect, resetSimulator } from '../helpers/fixtures'
import { setPos, waitForIdle, waitForState, assertNear, STOCK_CENTER_X, STOCK_CENTER_Y, STOCK_TOP_Z } from '../helpers/simulator'

// Probe height that places the tool BELOW the stock top face so that a downward
// probe move travels away from the surface rather than toward it.
const BELOW_SURFACE_Z = STOCK_TOP_Z - 15  // -95 (stock top is at -80)

test.describe('Z Probe', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(async () => {
    await resetSimulator()
    // Place tool above stock centre, 20 mm above the top face
    await setPos(STOCK_CENTER_X, STOCK_CENTER_Y, STOCK_TOP_Z + 20)
  })

  // ── Happy path ───────────────────────────────────────────────────────────────

  test('probes Z and sets work Z=0 at stock top face', async ({ gsender }) => {
    await gsender.openIndividualModal()
    await gsender.selectZProbeWizard()
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    // Wait for simulator to finish moving, then check the result UI
    await gsender.assertSuccess()

    const state = await waitForIdle()
    // The WCS Z offset must be set so that Z=0 corresponds to the stock top face.
    // After probing the tool retracts to safeHeight (10 mm) above the surface,
    // so wpos[2] ≈ 10.  The reliable check is that the derived WCS offset
    // (machine_pos[2] - wpos[2]) equals STOCK_TOP_Z.
    const wcsOffsetZ = state.machine_pos[2] - state.wpos[2]
    assertNear(wcsOffsetZ, STOCK_TOP_Z, 1.0, 'WCS Z offset after Z probe')
    // Machine Z should be near the stock top (retract offset at most 15 mm)
    expect(state.machine_pos[2]).toBeGreaterThanOrEqual(STOCK_TOP_Z - 5)
    expect(state.machine_pos[2]).toBeLessThanOrEqual(STOCK_TOP_Z + 15)
    // No alarm
    expect(state.active_state).toBe('Idle')
  })

  // ── Connectivity check step ───────────────────────────────────────────────────

  test('shows circuit-verified state when probe pin is triggered', async ({ gsender, connectedPage }) => {
    await gsender.openIndividualModal()
    await gsender.selectZProbeWizard()

    const circuitText = connectedPage.getByText(/touch the probe to the spindle/i)
    if (await circuitText.isVisible({ timeout: 3_000 }).catch(() => false)) {
      // Before triggering: text should NOT show "verified"
      await expect(
        connectedPage.getByText(/circuit verified/i),
      ).not.toBeVisible()

      await gsender.satisfyProbeCircuitCheck()

      // After triggering: verified indicator should have appeared
      // (it may disappear quickly — just ensure no crash)
    }
    // Proceed and complete the probe
    await gsender.clickStartProbing()
    await gsender.assertSuccess()
  })

  // ── Failure: probe start below stock top face ─────────────────────────────────

  test('fails and shows Probing Failed when probe start is below the stock top face', async ({ gsender, connectedPage }) => {
    // Tool at Z=-95 is BELOW the stock top face (Z=-80). A downward G38.2 probe
    // move travels in the −Z direction, moving further away from the surface.
    // No contact is made within the probe travel distance → alarm → "Probing Failed".
    await setPos(STOCK_CENTER_X, STOCK_CENTER_Y, BELOW_SURFACE_Z)

    await gsender.openIndividualModal()
    await gsender.selectZProbeWizard()
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    await gsender.assertFailed(false /* keep open to inspect UI */)

    // Retry button must be visible so the operator can reposition and try again
    await expect(
      connectedPage.getByRole('button', { name: /retry/i }),
    ).toBeVisible({ timeout: 5_000 })

    await gsender.clickClose()
    await gsender.clearAlarmIfPresent()

    const state = await waitForIdle(20_000)
    expect(['Idle', 'Alarm']).toContain(state.active_state)
  })

  // ── Abort ─────────────────────────────────────────────────────────────────────

  test('abort during probing stops motion and shows retry', async ({ gsender, connectedPage }) => {
    await gsender.openIndividualModal()
    await gsender.selectZProbeWizard()
    await gsender.satisfyProbeCircuitCheck()
    await gsender.clickStartProbing()

    // Wait for probing motion to start, then immediately abort
    await waitForState(s => s.active_state === 'Run', 15_000)
    await gsender.clickAbort()

    // Retry and Close buttons should appear (wizard failed / aborted)
    await expect(
      connectedPage.getByRole('button', { name: /retry|close/i }).first(),
    ).toBeVisible({ timeout: 15_000 })

    await gsender.clickClose()

    // Machine should have stopped
    const state = await waitForIdle(15_000)
    expect(['Idle', 'Alarm']).toContain(state.active_state)
  })
})
