/**
 * Shared Playwright fixtures.
 *
 * `connectedPage` — a Page that has already navigated to gSender and
 * established a connection to the FluidNC simulator.  All spec files
 * use this fixture so the connection flow runs only once per worker.
 */

import { test as base, type Page } from '@playwright/test'
import { GsenderPage, GSENDER_URL, SIM_HOST, SIM_PORT } from './gsender'
import { resetMachine, setConfig, DEFAULT_STOCK } from './simulator'

// Worker-scoped page: one browser page shared across all tests in the worker.
type WorkerFixtures = {
  connectedPage: Page
  gsender: GsenderPage
}

export const test = base.extend<object, WorkerFixtures>({
  // Worker-scoped: created once per worker, reused for every test.
  connectedPage: [
    async ({ browser }, use) => {
      const ctx  = await browser.newContext()
      const page = await ctx.newPage()

      // Pre-populate localStorage so gsender's store initialises with the
      // simulator host/port instead of the default 192.168.5.1.
      // The store reads widgets.connection.ip as an array joined with '.', so
      // a single-element array ['fluidnc-sim'] resolves to the hostname.
      await page.addInitScript(({ host, port }) => {
        try {
          const raw  = localStorage.getItem('sienci')
          // The store serialises as { version, state: { widgets: ... } }
          const data = raw ? JSON.parse(raw) : {}
          const st   = data.state ?? (data.state = {})
          // Connection: use simulator host
          if (!st.widgets)            st.widgets            = {}
          if (!st.widgets.connection) st.widgets.connection = {}
          st.widgets.connection.ip           = [host]
          st.widgets.connection.ethernetPort = Number(port)
          // Probe: enable advanced wizard with 3D touchplate
          if (!st.workspace)                  st.workspace                  = {}
          if (!st.workspace.probeProfile)     st.workspace.probeProfile     = {}
          st.workspace.probeProfile.touchplateType  = '3D Probe'
          st.workspace.probeProfile.advancedWizard  = true
          localStorage.setItem('sienci', JSON.stringify(data))
        } catch { /* ignore */ }
      }, { host: SIM_HOST, port: SIM_PORT })

      // Navigate and connect once
      await page.goto(GSENDER_URL)
      await page.waitForLoadState('networkidle')

      const gs = new GsenderPage(page)
      await gs.ensureConnected()
      await gs.openProbePanel()

      await use(page)

      await ctx.close()
    },
    { scope: 'worker' },
  ],

  // Convenience wrapper around the shared page
  gsender: [
    async ({ connectedPage }, use) => {
      await use(new GsenderPage(connectedPage))
    },
    { scope: 'worker' },
  ],
})

export { expect } from '@playwright/test'

// ─── Per-test reset helper ────────────────────────────────────────────────────

/**
 * Call at the start of every test's beforeEach to put the simulator in a
 * known state and apply the given stock config.
 */
export async function resetSimulator(cfg: Parameters<typeof setConfig>[0] = {}): Promise<void> {
  await resetMachine()
  await setConfig({ ...DEFAULT_STOCK, ...cfg })
}
