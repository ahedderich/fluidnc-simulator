import { defineStore } from 'pinia'

export interface SimulatorData {
  machine_pos:          [number, number, number]
  wpos:                 [number, number, number]
  active_state:         string
  probe_pin:            boolean
  feed_rate:            number
  spindle_speed:        number
  stock_origin:         [number, number, number]
  stock_size:           [number, number, number]
  machine_limits:       [number, number, number]
  limit_pins:           [boolean, boolean, boolean]
  soft_limits_enabled:  boolean
  stock_shape:          'rect' | 'round'
  stock_hole:           boolean
  stock_hole_diameter:  number
  stock_rotation:       number
}

export const DEFAULT: SimulatorData = {
  machine_pos:         [0, 0, 0],
  wpos:                [0, 0, 0],
  active_state:        'Idle',
  probe_pin:           false,
  feed_rate:           0,
  spindle_speed:       0,
  // Home is at (0,0) top-right; stock sits in negative XY quadrant
  stock_origin:        [-300, -300, -100],
  stock_size:          [200, 200, 20],
  machine_limits:      [400, 400, 200],
  limit_pins:          [false, false, false],
  soft_limits_enabled: false,
  stock_shape:         'rect',
  stock_hole:          false,
  stock_hole_diameter: 0,
  stock_rotation:      3,
}

export const useSimulatorStore = defineStore('simulator', () => {
  const data = ref<SimulatorData>({ ...DEFAULT })
  const connected = ref(false)

  function applyServerState(incoming: Partial<SimulatorData>) {
    Object.assign(data.value, incoming)
  }

  function setConnected(val: boolean) {
    connected.value = val
  }

  // Convenience computed refs
  const machinePos    = computed(() => data.value.machine_pos)
  const wpos          = computed(() => data.value.wpos)
  const activeState   = computed(() => data.value.active_state)
  const probePin      = computed(() => data.value.probe_pin)
  const feedRate      = computed(() => data.value.feed_rate)
  const stock         = computed(() => ({
    origin: data.value.stock_origin,
    size:   data.value.stock_size,
  }))
  const limits        = computed(() => data.value.machine_limits)
  const limitPins     = computed(() => data.value.limit_pins)
  const softLimits    = computed(() => data.value.soft_limits_enabled)

  return {
    data,
    connected,
    machinePos,
    wpos,
    activeState,
    probePin,
    feedRate,
    stock,
    limits,
    limitPins,
    softLimits,
    applyServerState,
    setConnected,
  }
})
