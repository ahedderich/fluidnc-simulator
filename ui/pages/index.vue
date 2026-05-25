<script setup lang="ts">
import { useSimulatorStore } from '~/stores/simulator'
import { useSimulator }       from '~/composables/useSimulator'

const store = useSimulatorStore()
const sim   = useSimulator()

onMounted(() => {
  sim.connect()
})

onUnmounted(() => {
  sim.disconnect()
})
</script>

<template>
  <div class="flex flex-col min-h-screen">
    <!-- ── Header ── -->
    <header class="flex items-center justify-between px-6 py-3 bg-gray-900 border-b border-gray-800">
      <div class="flex items-center gap-3">
        <!-- Logo / title -->
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" class="text-blue-400">
          <rect x="3" y="14" width="18" height="6" rx="1" stroke="currentColor" stroke-width="1.5"/>
          <line x1="12" y1="14" x2="12" y2="4" stroke="currentColor" stroke-width="1.5"/>
          <circle cx="12" cy="3" r="2" stroke="currentColor" stroke-width="1.5"/>
        </svg>
        <span class="font-semibold text-gray-100 text-sm tracking-wide">
          FluidNC Simulator
        </span>
        <span class="text-gray-600 text-xs">v3.7.0</span>
      </div>

      <!-- Connection badge -->
      <div class="flex items-center gap-2">
        <div
          :class="[
            'w-2 h-2 rounded-full',
            store.connected ? 'bg-green-400 animate-pulse' : 'bg-red-500',
          ]"
        />
        <span class="text-xs font-mono text-gray-400">
          {{ store.connected ? 'Connected' : 'Disconnected' }}
        </span>
      </div>
    </header>

    <!-- ── Disconnected banner ── -->
    <div
      v-if="!store.connected"
      class="bg-yellow-900/40 border-b border-yellow-700 text-yellow-300 text-xs px-6 py-2 font-mono"
    >
      Connecting to simulator API at port 8080… (make sure the container is running)
    </div>

    <!-- ── Main layout ── -->
    <main class="flex flex-1 gap-0 overflow-hidden">
      <!-- Left: machine view -->
      <div class="flex-1 p-6 space-y-4 overflow-y-auto">
        <h2 class="text-xs font-semibold uppercase tracking-wider text-gray-500">
          Machine Workspace
        </h2>
        <MachineView />

        <!-- Stock summary below the view -->
        <div class="flex gap-6 text-xs font-mono text-gray-400">
          <div>
            <span class="text-gray-600">Stock origin&nbsp;</span>
            X={{ store.stock.origin[0] }}
            Y={{ store.stock.origin[1] }}
            Z={{ store.stock.origin[2] }}
          </div>
          <div>
            <span class="text-gray-600">Size&nbsp;</span>
            {{ store.stock.size[0] }}×{{ store.stock.size[1] }}×{{ store.stock.size[2] }} mm
          </div>
          <div>
            <span class="text-gray-600">Stock top Z&nbsp;</span>
            {{ (store.stock.origin[2] + store.stock.size[2]).toFixed(1) }} mm
            &nbsp;·&nbsp;
            <span class="text-gray-600">Home&nbsp;</span>(0, 0) top-right
          </div>
        </div>
      </div>

      <!-- Right: controls sidebar -->
      <aside class="w-80 flex-shrink-0 border-l border-gray-800 bg-gray-900/50 overflow-y-auto">
        <div class="p-5 space-y-6">
          <ProbeControl />

          <div class="border-t border-gray-800 pt-5">
            <StockConfig />
          </div>
        </div>
      </aside>
    </main>
  </div>
</template>
