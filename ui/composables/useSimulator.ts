import { useSimulatorStore } from '~/stores/simulator'

/**
 * Module-level singleton — the WebSocket is shared across all composable calls
 * so any component can call setProbePin / updateConfig without needing its own
 * connection.
 */
let ws: WebSocket | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let apiBase = ''
let wsBase  = ''

export function useSimulator() {
  const config = useRuntimeConfig()
  const store  = useSimulatorStore()

  // Initialise base URLs once (safe to call repeatedly)
  if (!apiBase) {
    apiBase = config.public.apiBase as string
    wsBase  = apiBase.replace(/^http/, 'ws')
  }

  function connect() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return

    ws = new WebSocket(`${wsBase}/ws`)

    ws.onopen = () => {
      store.setConnected(true)
      console.log('[SimUI] WebSocket connected')
      if (reconnectTimer) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
    }

    ws.onmessage = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data)
        store.applyServerState(data)
      } catch {
        // ignore malformed messages
      }
    }

    ws.onerror = () => {
      store.setConnected(false)
    }

    ws.onclose = () => {
      ws = null
      store.setConnected(false)
      console.log('[SimUI] WebSocket disconnected — reconnecting in 2s')
      reconnectTimer = setTimeout(connect, 2000)
    }
  }

  function disconnect() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    ws?.close()
    ws = null
  }

  function send(payload: object) {
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload))
    }
  }

  /** Toggle or explicitly set the probe pin state */
  function setProbePin(active: boolean) {
    send({ type: 'probe_pin', active })
  }

  /** Push updated stock/limits config to the simulator */
  async function updateConfig(cfg: {
    stock_origin?: number[]
    stock_size?: number[]
    machine_limits?: number[]
    stock_shape?: 'rect' | 'round'
    stock_hole?: boolean
    stock_hole_diameter?: number
    stock_rotation?: number
  }) {
    send({ type: 'config', ...cfg })
    try {
      await fetch(`${apiBase}/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg),
      })
    } catch {
      // REST is a fallback when WS is unavailable
    }
  }

  /** Toggle soft limits ($20) on/off */
  function setSoftLimits(enabled: boolean) {
    send({ type: 'config', soft_limits_enabled: enabled })
  }

  /** Reset machine position, alarms, and all runtime state to startup defaults */
  async function resetMachine() {
    try {
      await fetch(`${apiBase}/api/reset`, { method: 'POST' })
    } catch {
      // ignore — state update will arrive via WebSocket
    }
  }

  return { connect, disconnect, setProbePin, updateConfig, setSoftLimits, resetMachine }
}
