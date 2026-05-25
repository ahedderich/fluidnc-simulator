/**
 * GsenderPage — Playwright page-object model for the gSender web UI.
 *
 * Connection notes
 * ────────────────
 * gSender's backend (Node.js inside the gsender container) opens the actual
 * TCP socket to the CNC.  The browser only tells it *which* host/port to use.
 * By default the Ethernet host stored in gSender's Redux state is 255.255.255.255;
 * we overwrite it via the UI's IP input before connecting.
 *
 * The simulator host that the gsender container can resolve is `fluidnc-sim`
 * (Docker internal DNS).  Pass a different value via the SIM_HOST env var if
 * your network topology differs.
 */

import { type Page, type Locator, expect } from '@playwright/test'
import { sleep, setProbePin } from './simulator'

export const GSENDER_URL = process.env.GSENDER_URL ?? 'http://localhost:8000'
export const SIM_HOST    = process.env.SIM_HOST    ?? 'fluidnc-sim'
export const SIM_PORT    = process.env.SIM_PORT    ?? '23'

export class GsenderPage {
  readonly page: Page

  constructor(page: Page) {
    this.page = page
  }

  // ─── Navigation ─────────────────────────────────────────────────────────────

  async goto(): Promise<void> {
    await this.page.goto(GSENDER_URL)
    await this.page.waitForLoadState('networkidle')
  }

  // ─── Connection ─────────────────────────────────────────────────────────────

  /**
   * Connect gSender to the FluidNC simulator.
   * Skips gracefully if already connected.
   */
  async ensureConnected(): Promise<void> {
    // Already connected when a Disconnect button is present
    const disconnectBtn = this.page.getByRole('button', { name: /disconnect/i }).first()
    if (await disconnectBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
      return
    }

    // Open the connection popover
    await this.page
      .getByRole('button', { name: /connect to cnc|^connect$/i })
      .first()
      .click()

    // Wait for the popover to render
    await sleep(400)

    // ── Try to edit the IP field if one is visible ───────────────────────────
    // gSender may show an editable IP input in the popover or nearby settings.
    const ipInput = this.page.locator('input[type="text"]').filter({ hasText: '' }).first()
    if (await ipInput.isVisible({ timeout: 1_500 }).catch(() => false)) {
      await ipInput.fill(SIM_HOST)
    }

    // ── Click the Ethernet/Network connect button ────────────────────────────
    // The button shows the stored IP address above "Ethernet (port XX)" text.
    const ethernetBtn = this.page.locator('button').filter({
      hasText: /ethernet/i,
    }).first()
    await ethernetBtn.click({ timeout: 10_000 })

    // Wait for the connected state (Disconnect button appears)
    await expect(
      this.page.getByRole('button', { name: /disconnect/i }).first(),
    ).toBeVisible({ timeout: 20_000 })
  }

  // ─── Navigate to the Probe panel ────────────────────────────────────────────

  /**
   * Open the Stock Probe widget panel.
   * gSender shows it under the Probe / Tools section in the sidebar.
   * The widget requires advancedWizard=true + touchplateType=3D_TOUCHPLATE.
   * We ensure those settings via the Settings modal if needed.
   */
  async openProbePanel(): Promise<void> {
    // Try the sidebar probe icon first (aria-label or title "Probe")
    const probeSidebarItem = this.page
      .getByRole('link', { name: /probe/i })
      .or(this.page.locator('[title*="Probe" i]'))
      .or(this.page.locator('[aria-label*="probe" i]'))
      .first()

    if (await probeSidebarItem.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await probeSidebarItem.click()
      await sleep(400)
    }

    // If the advanced wizard buttons are already visible, we're done
    if (await this.probeRoutinesButton().isVisible({ timeout: 2_000 }).catch(() => false)) {
      return
    }

    // ── Ensure advanced wizard is enabled in Settings ────────────────────────
    await this.ensureAdvancedWizardEnabled()
    await sleep(600)
  }

  /**
   * Navigate gSender settings to enable the Advanced Probe Wizard (3D touchplate).
   * This is required for the StockProbeWidget to render.
   */
  private async ensureAdvancedWizardEnabled(): Promise<void> {
    // Open settings (gear icon or "Settings" button)
    const settingsBtn = this.page
      .getByRole('button', { name: /settings/i })
      .or(this.page.locator('[aria-label*="settings" i]'))
      .first()
    await settingsBtn.click({ timeout: 5_000 })
    await sleep(400)

    // Navigate to "Probe" settings section
    const probeSection = this.page.getByRole('button', { name: /probe/i })
      .or(this.page.getByText('Probe', { exact: true }))
      .first()
    if (await probeSection.isVisible({ timeout: 3_000 }).catch(() => false)) {
      await probeSection.click()
      await sleep(300)
    }

    // Toggle "Advanced Wizard" on if not already enabled
    const advancedToggle = this.page
      .getByLabel(/advanced wizard/i)
      .or(this.page.locator('[id*="advanced" i]'))
      .first()
    if (await advancedToggle.isVisible({ timeout: 3_000 }).catch(() => false)) {
      const checked = await advancedToggle.isChecked().catch(() => true)
      if (!checked) await advancedToggle.check()
    }

    // Select 3D Touchplate if option exists
    const touchplate3d = this.page
      .getByRole('option', { name: /3d/i })
      .or(this.page.getByText(/3d touchplate/i))
      .first()
    if (await touchplate3d.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await touchplate3d.click()
    }

    // Close settings
    const closeBtn = this.page
      .getByRole('button', { name: /close|done|save/i })
      .last()
    if (await closeBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await closeBtn.click()
      await sleep(400)
    }
  }

  // ─── Main widget button locators ─────────────────────────────────────────────

  probeRoutinesButton(): Locator {
    return this.page.getByRole('button', { name: /probe routines/i })
  }

  individualButton(): Locator {
    return this.page.getByRole('button', { name: /^individual$/i })
  }

  rotationButton(): Locator {
    return this.page.getByRole('button', { name: /^rotation$/i })
  }

  // ─── Open probe modals ───────────────────────────────────────────────────────

  /** Click the "Unlock Machine" overlay if gSender is in an alarm state. */
  async clearAlarmIfPresent(): Promise<void> {
    const unlockBtn = this.page.getByText(/click to unlock machine/i).first()
    if (await unlockBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await unlockBtn.click()
      // Wait for the alarm overlay to disappear
      await unlockBtn.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => undefined)
      await sleep(300)
    }
  }

  async openProbeRoutinesModal(): Promise<void> {
    await this.clearAlarmIfPresent()
    await expect(this.probeRoutinesButton()).toBeEnabled({ timeout: 15_000 })
    await this.probeRoutinesButton().click()
    await expect(
      this.page.getByText(/probing routines/i),
    ).toBeVisible({ timeout: 5_000 })
  }

  async openIndividualModal(): Promise<void> {
    await this.individualButton().click()
    await expect(
      this.page.getByText(/individual probing/i),
    ).toBeVisible({ timeout: 5_000 })
  }

  // ─── Wizard selection ────────────────────────────────────────────────────────

  /** Open "From Outside" (XYZ center) wizard from the Probe Routines modal. */
  async selectXYZCenterWizard(): Promise<void> {
    await this.page.getByRole('button', { name: /from outside/i }).click()
    await expect(this.page.getByText(/xyz center/i)).toBeVisible({ timeout: 5_000 })
  }

  /** Open "From Inside" (hole center) wizard from the Probe Routines modal. */
  async selectHoleCenterWizard(): Promise<void> {
    await this.page.getByRole('button', { name: /from inside/i }).click()
    await expect(this.page.getByText(/hole center/i)).toBeVisible({ timeout: 5_000 })
  }

  /** Open "Corner XYZ" wizard from the Probe Routines modal. */
  async selectCornerWizard(): Promise<void> {
    await this.page.getByRole('button', { name: /corner xyz/i }).click()
    await expect(this.page.getByText(/corner probe/i)).toBeVisible({ timeout: 5_000 })
  }

  /** Open Z probe wizard from the Individual modal. */
  async selectZProbeWizard(): Promise<void> {
    await this.page.getByRole('button', { name: /z ↓|z probe/i }).click()
    await expect(this.page.getByText(/z probe/i)).toBeVisible({ timeout: 5_000 })
  }

  /** Open Edge probe wizard for a specific edge from the Individual modal. */
  async selectEdgeProbeWizard(edge: 'X+' | 'X−' | 'Y+' | 'Y−'): Promise<void> {
    // The UI labels edges as Top/Right/Bottom/Left, not X+/X−/Y+/Y−
    const labelMap: Record<string, string> = {
      'X+': 'Right',
      'X−': 'Left',
      'X-': 'Left',
      'Y+': 'Top',
      'Y−': 'Bottom',
      'Y-': 'Bottom',
    }
    const label = labelMap[edge] ?? edge
    await this.page.getByRole('button', { name: label }).click()
    await expect(this.page.getByText(/edge probe/i)).toBeVisible({ timeout: 5_000 })
  }

  // ─── Wizard configuration ────────────────────────────────────────────────────

  async selectCorner(corner: 'Bottom Left' | 'Top Left' | 'Top Right' | 'Bottom Right'): Promise<void> {
    await this.page.getByRole('button', { name: corner }).click()
  }

  async setHoleDiameter(mm: number): Promise<void> {
    const input = this.page.getByLabel(/hole diameter/i)
    await input.fill(String(mm))
  }

  // ─── Probe circuit verification step ─────────────────────────────────────────

  /**
   * If the wizard shows a "Check Probe" connectivity step, briefly trigger the
   * probe pin via the simulator API to satisfy the circuit check, then release.
   * Safe to call even if the step is absent.
   */
  async satisfyProbeCircuitCheck(): Promise<void> {
    const circuitText = this.page.getByText(/touch the probe to the spindle|circuit verified/i)
    if (await circuitText.isVisible({ timeout: 3_000 }).catch(() => false)) {
      await setProbePin(true)
      await sleep(600)
      await setProbePin(false)
      await sleep(400)
    }
  }

  // ─── Execute wizard ──────────────────────────────────────────────────────────

  async clickStartProbing(): Promise<void> {
    await this.page.getByRole('button', { name: /start probing/i }).click()
  }

  async clickAbort(): Promise<void> {
    await this.page.getByRole('button', { name: /abort/i }).click()
  }

  async clickClose(): Promise<void> {
    await this.page.getByRole('button', { name: /close/i }).first().click()
    await sleep(300)
  }

  async clickRetry(): Promise<void> {
    await this.page.getByRole('button', { name: /retry/i }).click()
  }

  // ─── Wait for wizard outcomes ────────────────────────────────────────────────

  /** Wait for the Results or Failed step to appear in the wizard. */
  async waitForWizardComplete(timeoutMs = 120_000): Promise<'success' | 'failed'> {
    const successLocator = this.page.getByText(/probing complete/i)
    const failedLocator  = this.page.getByText(/probing failed/i)

    const result = await Promise.race([
      successLocator.waitFor({ timeout: timeoutMs }).then(() => 'success' as const),
      failedLocator.waitFor({ timeout: timeoutMs }).then(() => 'failed' as const),
    ])
    return result
  }

  /** Assert the wizard ended with success and optionally close it. */
  async assertSuccess(close = true): Promise<void> {
    const outcome = await this.waitForWizardComplete()
    if (outcome !== 'success') {
      // Capture failure message for diagnostics
      const msg = await this.page.getByText(/alarm/i).textContent().catch(() => '(no alarm text)')
      throw new Error(`Probing failed — ${msg}`)
    }
    if (close) await this.clickClose()
  }

  /**
   * Assert the wizard ended with a failure outcome ("Probing Failed" banner visible).
   * Optionally close the modal and clear any alarm overlay.
   */
  async assertFailed(close = true): Promise<void> {
    const outcome = await this.waitForWizardComplete()
    if (outcome !== 'failed') {
      throw new Error('Expected probing to fail but the wizard reported success')
    }
    if (close) {
      await this.clickClose()
      await this.clearAlarmIfPresent()
    }
  }

  // ─── Alarm / unlock helpers ───────────────────────────────────────────────────

  /** Send $X (unlock) through gSender's alarm banner if visible. */
  async unlockIfAlarmed(): Promise<void> {
    const unlockBtn = this.page.getByRole('button', { name: /unlock|\$X/i })
    if (await unlockBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await unlockBtn.click()
      await sleep(500)
    }
  }
}
