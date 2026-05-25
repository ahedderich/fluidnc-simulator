<script setup lang="ts">
import { useSimulatorStore } from '~/stores/simulator'
import { useSimulator } from '~/composables/useSimulator'

const store = useSimulatorStore()
const { setProbePin } = useSimulator()

function toggleProbe() {
  setProbePin(!store.probePin)
}

const stateColor = computed(() => {
  switch (store.activeState) {
    case 'Run':   return 'text-blue-400'
    case 'Hold':  return 'text-yellow-400'
    case 'Alarm': return 'text-red-400'
    default:      return 'text-green-400'
  }
})

const stateBg = computed(() => {
  switch (store.activeState) {
    case 'Run':   return 'bg-blue-900/30 border-blue-700'
    case 'Hold':  return 'bg-yellow-900/30 border-yellow-700'
    case 'Alarm': return 'bg-red-900/30 border-red-700'
    default:      return 'bg-green-900/30 border-green-700'
  }
})
</script>

<template>
  <div class="space-y-4">
    <!-- Machine state badge -->
    <div :class="['flex items-center gap-2 rounded-lg border px-3 py-2', stateBg]">
      <div class="w-2 h-2 rounded-full bg-current" :class="stateColor" />
      <span class="text-sm font-mono font-semibold" :class="stateColor">
        {{ store.activeState }}
      </span>
      <span v-if="store.feedRate > 0" class="text-xs text-gray-400 ml-auto font-mono">
        {{ store.feedRate.toFixed(0) }} mm/min
      </span>
    </div>

    <!-- Position readout -->
    <div class="rounded-lg bg-gray-900 border border-gray-700 px-3 py-2.5 space-y-1.5">
      <div class="grid grid-cols-2 gap-x-4 gap-y-0.5">
        <span class="text-xs text-gray-500 font-mono col-span-2 mb-0.5">Machine (MPos)</span>
        <template v-for="(axis, i) in ['X', 'Y', 'Z']" :key="`m-${axis}`">
          <span class="text-xs text-gray-400 font-mono">{{ axis }}</span>
          <span class="text-xs text-gray-100 font-mono text-right">
            {{ store.machinePos[i].toFixed(4) }}
          </span>
        </template>
      </div>
      <div class="border-t border-gray-800 pt-1.5 grid grid-cols-2 gap-x-4 gap-y-0.5">
        <span class="text-xs text-gray-500 font-mono col-span-2 mb-0.5">Work (WPos)</span>
        <template v-for="(axis, i) in ['X', 'Y', 'Z']" :key="`w-${axis}`">
          <span class="text-xs text-gray-400 font-mono">{{ axis }}</span>
          <span class="text-xs text-blue-300 font-mono text-right">
            {{ store.wpos[i].toFixed(4) }}
          </span>
        </template>
      </div>
    </div>

    <!-- Limit pin indicators — only shown when at least one pin is active -->
    <div
      v-if="store.limitPins.some(Boolean)"
      class="rounded-lg bg-red-900/30 border border-red-700 px-3 py-2.5"
    >
      <p class="text-xs text-red-400 font-semibold uppercase tracking-wider mb-2">
        Limit Pins Active
      </p>
      <div class="flex gap-2 mb-2">
        <span
          v-for="(active, i) in store.limitPins"
          :key="i"
          :class="[
            'px-2.5 py-0.5 rounded text-xs font-mono font-bold transition-colors',
            active ? 'bg-red-600 text-white' : 'bg-gray-800 text-gray-600',
          ]"
        >
          {{ ['X', 'Y', 'Z'][i] }}
        </span>
      </div>
      <p class="text-xs text-red-300 font-mono">Send $X to unlock</p>
    </div>

    <!-- Probe trigger -->
    <div class="space-y-2">
      <h3 class="text-xs font-semibold uppercase tracking-wider text-gray-400">
        Probe Trigger
      </h3>

      <!-- Toggle button — active state driven by store.probePin (server truth) -->
      <button
        :class="[
          'w-full rounded-xl border-2 py-6 text-center select-none cursor-pointer transition-all duration-150',
          store.probePin
            ? 'bg-green-700 border-green-400 shadow-lg shadow-green-500/40'
            : 'bg-gray-800 border-gray-600 hover:border-gray-400 hover:bg-gray-750',
        ]"
        @click="toggleProbe"
      >
        <div class="flex flex-col items-center gap-1.5 pointer-events-none">
          <!-- Probe icon -->
          <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
            <circle cx="16" cy="8" r="5"
                    :stroke="store.probePin ? '#fff' : '#9ca3af'" stroke-width="2"/>
            <line x1="16" y1="13" x2="16" y2="26"
                  :stroke="store.probePin ? '#fff' : '#9ca3af'" stroke-width="2"/>
            <circle cx="16" cy="27" r="2"
                    :fill="store.probePin ? '#4ade80' : '#6b7280'"/>
          </svg>

          <span class="text-sm font-semibold"
                :class="store.probePin ? 'text-white' : 'text-gray-300'">
            {{ store.probePin ? 'Probe touching — click to release' : 'Click to touch probe' }}
          </span>

          <!-- Status dot -->
          <div class="flex items-center gap-1.5 mt-0.5">
            <div :class="[
              'w-2 h-2 rounded-full transition-colors',
              store.probePin ? 'bg-green-400 animate-pulse' : 'bg-gray-600',
            ]"/>
            <span class="text-xs" :class="store.probePin ? 'text-green-300' : 'text-gray-500'">
              {{ store.probePin ? 'Circuit closed' : 'Open circuit' }}
            </span>
          </div>
        </div>
      </button>
    </div>
  </div>
</template>
