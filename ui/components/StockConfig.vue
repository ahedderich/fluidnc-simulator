<script setup lang="ts">
import { useSimulatorStore, DEFAULT } from '~/stores/simulator'
import { useSimulator } from '~/composables/useSimulator'

const store = useSimulatorStore()
const { updateConfig, setSoftLimits, resetMachine } = useSimulator()

// Local form state — initialised from store, applied on "Apply"
const originX          = ref(0)
const originY          = ref(0)
const originZ          = ref(0)
const sizeW            = ref(0)
const sizeL            = ref(0)
const sizeH            = ref(0)
const limitX           = ref(0)
const limitY           = ref(0)
const limitZ           = ref(0)
const softLimitsLocal  = ref(false)
const stockShape       = ref<'rect' | 'round'>('rect')
const stockHole        = ref(false)
const stockHoleDiam    = ref(0)
const stockRotation    = ref(0)

// Sync from store when data first arrives (or changes externally)
watch(
  () => store.data,
  (d) => {
    originX.value         = d.stock_origin[0]
    originY.value         = d.stock_origin[1]
    originZ.value         = d.stock_origin[2]
    sizeW.value           = d.stock_size[0]
    sizeL.value           = d.stock_size[1]
    sizeH.value           = d.stock_size[2]
    limitX.value          = d.machine_limits[0]
    limitY.value          = d.machine_limits[1]
    limitZ.value          = d.machine_limits[2]
    softLimitsLocal.value = d.soft_limits_enabled
    stockShape.value      = d.stock_shape ?? 'rect'
    stockHole.value       = d.stock_hole ?? false
    stockHoleDiam.value   = d.stock_hole_diameter ?? 0
    stockRotation.value   = d.stock_rotation ?? 0
  },
  { immediate: true },
)

// Keep Y dimension in sync with X when round (it's a circle)
watch(
  () => [stockShape.value, sizeW.value] as const,
  ([shape, w]) => { if (shape === 'round') sizeL.value = w },
)

async function apply() {
  await updateConfig({
    stock_origin:        [originX.value, originY.value, originZ.value],
    stock_size:          [sizeW.value, sizeL.value, sizeH.value],
    machine_limits:      [limitX.value, limitY.value, limitZ.value],
    stock_shape:         stockShape.value,
    stock_hole:          stockHole.value,
    stock_hole_diameter: stockHole.value ? stockHoleDiam.value : 0,
    stock_rotation:      stockShape.value === 'rect' ? stockRotation.value : 0,
  })
}

function onSoftLimitsChange(event: Event) {
  const enabled = (event.target as HTMLInputElement).checked
  setSoftLimits(enabled)
}

async function reset() {
  originX.value         = DEFAULT.stock_origin[0]
  originY.value         = DEFAULT.stock_origin[1]
  originZ.value         = DEFAULT.stock_origin[2]
  sizeW.value           = DEFAULT.stock_size[0]
  sizeL.value           = DEFAULT.stock_size[1]
  sizeH.value           = DEFAULT.stock_size[2]
  limitX.value          = DEFAULT.machine_limits[0]
  limitY.value          = DEFAULT.machine_limits[1]
  limitZ.value          = DEFAULT.machine_limits[2]
  softLimitsLocal.value = DEFAULT.soft_limits_enabled
  stockShape.value      = DEFAULT.stock_shape
  stockHole.value       = DEFAULT.stock_hole
  stockHoleDiam.value   = DEFAULT.stock_hole_diameter
  stockRotation.value   = DEFAULT.stock_rotation
  await Promise.all([apply(), resetMachine()])
}
</script>

<template>
  <div class="space-y-4">
    <!-- Stock section -->
    <div>
      <h3 class="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-2">
        Stock
      </h3>
      <div class="space-y-3">

        <!-- Shape selector -->
        <div>
          <label class="text-xs text-gray-500 block mb-1">Shape</label>
          <div class="flex gap-4">
            <label class="flex items-center gap-1.5 cursor-pointer select-none">
              <input
                v-model="stockShape" type="radio" value="rect"
                class="accent-blue-500"
              />
              <span class="text-sm text-gray-200">Rectangular</span>
            </label>
            <label class="flex items-center gap-1.5 cursor-pointer select-none">
              <input
                v-model="stockShape" type="radio" value="round"
                class="accent-blue-500"
              />
              <span class="text-sm text-gray-200">Round</span>
            </label>
          </div>
        </div>

        <!-- Origin -->
        <div class="grid grid-cols-3 gap-2">
          <label class="col-span-3 text-xs text-gray-500">Origin (machine coords)</label>
          <div class="flex flex-col gap-1">
            <span class="text-xs text-gray-400">X</span>
            <input
              v-model.number="originX" type="number" step="1"
              class="input-field"
            />
          </div>
          <div class="flex flex-col gap-1">
            <span class="text-xs text-gray-400">Y</span>
            <input
              v-model.number="originY" type="number" step="1"
              class="input-field"
            />
          </div>
          <div class="flex flex-col gap-1">
            <span class="text-xs text-gray-400">Z</span>
            <input
              v-model.number="originZ" type="number" step="1"
              class="input-field"
            />
          </div>
        </div>

        <!-- Size -->
        <div class="grid grid-cols-3 gap-2">
          <label class="col-span-3 text-xs text-gray-500">Size (mm)</label>
          <div class="flex flex-col gap-1">
            <span class="text-xs text-gray-400">{{ stockShape === 'round' ? 'Dia (X)' : 'W (X)' }}</span>
            <input
              v-model.number="sizeW" type="number" min="1" step="1"
              class="input-field"
            />
          </div>
          <div class="flex flex-col gap-1">
            <span class="text-xs text-gray-400">{{ stockShape === 'round' ? 'Dia (Y)' : 'L (Y)' }}</span>
            <input
              v-model.number="sizeL" type="number" min="1" step="1"
              :disabled="stockShape === 'round'"
              class="input-field disabled:opacity-40 disabled:cursor-not-allowed"
            />
          </div>
          <div class="flex flex-col gap-1">
            <span class="text-xs text-gray-400">H (Z)</span>
            <input
              v-model.number="sizeH" type="number" min="1" step="1"
              class="input-field"
            />
          </div>
        </div>

        <!-- Hole toggle -->
        <label class="flex items-center gap-3 cursor-pointer select-none">
          <input
            v-model="stockHole" type="checkbox"
            class="w-4 h-4 rounded border-gray-600 bg-gray-800 text-blue-500
                   focus:ring-blue-500 focus:ring-offset-gray-900 cursor-pointer"
          />
          <span class="text-sm text-gray-200">Centre through-hole</span>
        </label>

        <!-- Hole diameter — only visible when hole is enabled -->
        <div v-if="stockHole" class="flex flex-col gap-1">
          <label class="text-xs text-gray-500">Hole diameter (mm)</label>
          <input
            v-model.number="stockHoleDiam" type="number" min="0" step="1"
            class="input-field"
          />
        </div>

        <!-- Rotation — rect only -->
        <div v-if="stockShape === 'rect'" class="flex flex-col gap-1">
          <label class="text-xs text-gray-500">Rotation (deg, CCW)</label>
          <input
            v-model.number="stockRotation" type="number" step="1"
            class="input-field"
          />
        </div>

      </div>
    </div>

    <!-- Machine limits section -->
    <div>
      <h3 class="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-2">
        Machine Limits (mm)
      </h3>
      <div class="grid grid-cols-3 gap-2">
        <div class="flex flex-col gap-1">
          <span class="text-xs text-gray-400">X max</span>
          <input
            v-model.number="limitX" type="number" min="1" step="10"
            class="input-field"
          />
        </div>
        <div class="flex flex-col gap-1">
          <span class="text-xs text-gray-400">Y max</span>
          <input
            v-model.number="limitY" type="number" min="1" step="10"
            class="input-field"
          />
        </div>
        <div class="flex flex-col gap-1">
          <span class="text-xs text-gray-400">Z travel</span>
          <input
            v-model.number="limitZ" type="number" min="1" step="10"
            class="input-field"
          />
        </div>
      </div>
    </div>

    <!-- Soft limits toggle -->
    <div>
      <h3 class="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-2">
        Limits Behaviour
      </h3>
      <label class="flex items-center gap-3 cursor-pointer select-none">
        <input
          :checked="softLimitsLocal"
          type="checkbox"
          class="w-4 h-4 rounded border-gray-600 bg-gray-800 text-blue-500
                 focus:ring-blue-500 focus:ring-offset-gray-900 cursor-pointer"
          @change="onSoftLimitsChange"
        />
        <div class="flex flex-col">
          <span class="text-sm text-gray-200">Soft Limits ($20)</span>
          <span class="text-xs text-gray-500">Pre-check moves — alarm before motion starts</span>
        </div>
      </label>
    </div>

    <div class="flex gap-2">
      <button
        class="flex-1 py-2 px-4 rounded bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors"
        @click="apply"
      >
        Apply Config
      </button>
      <button
        class="py-2 px-4 rounded bg-gray-700 hover:bg-gray-600 text-gray-200 text-sm font-medium transition-colors"
        @click="reset"
      >
        Reset
      </button>
    </div>
  </div>
</template>

<style scoped>
.input-field {
  @apply w-full bg-gray-800 border border-gray-600 rounded px-2 py-1.5
         text-sm text-gray-100 font-mono
         focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500;
}
</style>
