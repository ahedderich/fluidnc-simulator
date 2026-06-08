<script setup lang="ts">
import { useSimulatorStore } from '~/stores/simulator'

const store = useSimulatorStore()

const SVG_W = 480
const SVG_H = 380
const PAD   = 40  // padding for axis labels

/**
 * Machine coordinate system:
 *   - Home (X=0, Y=0) is at the TOP-RIGHT corner
 *   - X goes negative toward the left
 *   - Y goes negative toward the bottom (front of machine / operator side)
 *   - Z=0 at top, goes negative downward into material
 *
 * SVG mapping:
 *   svg_x = (SVG_W - PAD) + mx * scale   (mx ≤ 0 shifts left)
 *   svg_y = PAD            - my * scale   (my ≤ 0 shifts down)
 */
function toSvg(mx: number, my: number, limits: number[]) {
  const usableW = SVG_W - PAD * 2
  const usableH = SVG_H - PAD * 2
  const scale   = Math.min(usableW / limits[0], usableH / limits[1])
  return {
    x: (SVG_W - PAD) + mx * scale,   // mx is ≤ 0
    y: PAD           - my * scale,   // my is ≤ 0
    scale,
  }
}

// Stock bounding rect in SVG coordinates
const stockRect = computed(() => {
  const { origin, size } = store.stock
  const lim = store.limits
  // Two opposite corners
  const c1 = toSvg(origin[0],           origin[1],           lim)
  const c2 = toSvg(origin[0] + size[0], origin[1] + size[1], lim)
  return {
    x: Math.min(c1.x, c2.x),
    y: Math.min(c1.y, c2.y),
    w: Math.abs(c2.x - c1.x),
    h: Math.abs(c2.y - c1.y),
  }
})

// Current tool position in SVG coordinates
const toolPos = computed(() => {
  const [mx, my] = store.machinePos
  return toSvg(mx, my, store.limits)
})

// Home marker position (0, 0) = top-right
const homePos = computed(() => toSvg(0, 0, store.limits))

// X axis ticks — values go from 0 (right) to -limits[0] (left)
const xTicks = computed(() => {
  const lim = store.limits[0]
  const step = niceStep(lim)
  const ticks: { x: number; label: string }[] = []
  for (let v = 0; v >= -lim; v -= step) {
    const { x } = toSvg(v, 0, store.limits)
    ticks.push({ x, label: String(v) })
  }
  return ticks
})

// Y axis ticks — values go from 0 (top) to -limits[1] (bottom)
const yTicks = computed(() => {
  const lim = store.limits[1]
  const step = niceStep(lim)
  const ticks: { y: number; label: string }[] = []
  for (let v = 0; v >= -lim; v -= step) {
    const { y } = toSvg(0, v, store.limits)
    ticks.push({ y, label: String(v) })
  }
  return ticks
})

function niceStep(range: number): number {
  const raw = range / 5
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)))
  const normalized = raw / magnitude
  if (normalized < 1.5) return magnitude
  if (normalized < 3.5) return 2 * magnitude
  if (normalized < 7.5) return 5 * magnitude
  return 10 * magnitude
}

const stockShape = computed(() => store.data.stock_shape ?? 'rect')

// Scale factor shared by radius calculations (same linear scale for all coords)
function getScale(limits: number[]) {
  const usableW = SVG_W - PAD * 2
  const usableH = SVG_H - PAD * 2
  return Math.min(usableW / limits[0], usableH / limits[1])
}

// Round stock: centre + outer SVG radius
const stockCircle = computed(() => {
  const { origin, size } = store.stock
  const lim   = store.limits
  const r_m   = size[0] / 2
  const cx_m  = origin[0] + r_m
  const cy_m  = origin[1] + r_m
  const c     = toSvg(cx_m, cy_m, lim)
  return { cx: c.x, cy: c.y, r: r_m * getScale(lim) }
})

// Hole circle (applicable to both shapes), null when no hole
const holeCircle = computed(() => {
  if (!store.data.stock_hole) return null
  const diam = store.data.stock_hole_diameter ?? 0
  if (diam <= 0) return null
  const { origin, size } = store.stock
  const lim   = store.limits
  // Hole centre = middle of bounding box for both shapes
  const cx_m  = origin[0] + size[0] / 2
  const cy_m  = origin[1] + (stockShape.value === 'round' ? size[0] : size[1]) / 2
  const c     = toSvg(cx_m, cy_m, lim)
  return { cx: c.x, cy: c.y, r: (diam / 2) * getScale(lim) }
})

// Z indicator bar — Z=0 at top, goes negative downward
const zPct = computed(() => {
  const [, , mz] = store.machinePos
  const [, , oz] = store.stock.origin
  const [, , sz] = store.stock.size
  const zMax = store.limits[2]
  const stockTop = oz + sz   // e.g. -25 + 20 = -5
  const clamp = (v: number) => Math.max(0, Math.min(100, v))
  return {
    toolPct:     clamp((-mz / zMax) * 100),
    stockTopPct: clamp((-stockTop / zMax) * 100),
    stockBotPct: clamp((-oz / zMax) * 100),
  }
})
</script>

<template>
  <div class="flex gap-4 items-start">
    <!-- XY top-down view -->
    <div class="flex-1">
      <p class="text-xs text-gray-500 mb-1 font-mono">
        Top view — XY plane &nbsp;·&nbsp; home (0,0) at top-right ↗
      </p>
      <svg
        :width="SVG_W"
        :height="SVG_H"
        class="rounded-lg bg-gray-900 border border-gray-700"
        :viewBox="`0 0 ${SVG_W} ${SVG_H}`"
      >
        <!-- Machine boundary -->
        <rect
          :x="PAD" :y="PAD"
          :width="SVG_W - PAD * 2" :height="SVG_H - PAD * 2"
          fill="#111827" stroke="#374151" stroke-width="1"
        />

        <!-- Grid lines (light) -->
        <g opacity="0.3">
          <line v-for="t in xTicks" :key="`gx-${t.x}`"
                :x1="t.x" :y1="PAD" :x2="t.x" :y2="SVG_H - PAD"
                stroke="#374151" stroke-width="0.5"/>
          <line v-for="t in yTicks" :key="`gy-${t.y}`"
                :x1="PAD" :y1="t.y" :x2="SVG_W - PAD" :y2="t.y"
                stroke="#374151" stroke-width="0.5"/>
        </g>

        <!-- X axis ticks + labels (bottom edge) -->
        <g v-for="t in xTicks" :key="`xt-${t.x}`">
          <line :x1="t.x" :y1="SVG_H - PAD" :x2="t.x" :y2="SVG_H - PAD + 4"
                stroke="#4b5563" stroke-width="1"/>
          <text :x="t.x" :y="SVG_H - PAD + 14"
                text-anchor="middle" font-size="9" fill="#6b7280" font-family="monospace">
            {{ t.label }}
          </text>
        </g>

        <!-- Y axis ticks + labels (left edge) -->
        <g v-for="t in yTicks" :key="`yt-${t.y}`">
          <line :x1="PAD - 4" :y1="t.y" :x2="PAD" :y2="t.y"
                stroke="#4b5563" stroke-width="1"/>
          <text :x="PAD - 6" :y="t.y + 3"
                text-anchor="end" font-size="9" fill="#6b7280" font-family="monospace">
            {{ t.label }}
          </text>
        </g>

        <!-- Axis labels -->
        <text :x="SVG_W / 2" :y="SVG_H - 4"
              text-anchor="middle" font-size="11" fill="#9ca3af">X (mm)</text>
        <text :x="10" :y="SVG_H / 2"
              text-anchor="middle" font-size="11" fill="#9ca3af"
              :transform="`rotate(-90, 10, ${SVG_H / 2})`">Y (mm)</text>

        <!-- Stock: round -->
        <template v-if="stockShape === 'round'">
          <circle
            :cx="stockCircle.cx" :cy="stockCircle.cy" :r="stockCircle.r"
            fill="#1e3a5f" fill-opacity="0.85"
            stroke="#3b82f6" stroke-width="1.5"
          />
          <!-- Hole cut-out overlay -->
          <circle
            v-if="holeCircle"
            :cx="holeCircle.cx" :cy="holeCircle.cy" :r="holeCircle.r"
            fill="#111827"
            stroke="#3b82f6" stroke-width="1" stroke-dasharray="4 2"
          />
          <text
            :x="stockCircle.cx" :y="stockCircle.cy"
            text-anchor="middle" dominant-baseline="middle"
            font-size="10" fill="#93c5fd" font-family="monospace"
          >
            &#8960;{{ store.stock.size[0] }}mm
          </text>
        </template>

        <!-- Stock: rectangular (rotated around stock centre) -->
        <template v-else>
          <g :transform="`rotate(${-(store.data.stock_rotation ?? 0)}, ${stockRect.x + stockRect.w / 2}, ${stockRect.y + stockRect.h / 2})`">
            <rect
              :x="stockRect.x" :y="stockRect.y"
              :width="stockRect.w" :height="stockRect.h"
              fill="#1e3a5f" fill-opacity="0.85"
              stroke="#3b82f6" stroke-width="1.5" rx="2"
            />
            <!-- Hole cut-out overlay -->
            <circle
              v-if="holeCircle"
              :cx="holeCircle.cx" :cy="holeCircle.cy" :r="holeCircle.r"
              fill="#111827"
              stroke="#3b82f6" stroke-width="1" stroke-dasharray="4 2"
            />
            <text
              :x="stockRect.x + stockRect.w / 2"
              :y="stockRect.y + stockRect.h / 2"
              text-anchor="middle" dominant-baseline="middle"
              font-size="10" fill="#93c5fd" font-family="monospace"
            >
              {{ store.stock.size[0] }}&#215;{{ store.stock.size[1] }}mm
            </text>
          </g>
        </template>

        <!-- Home marker at (0, 0) — top-right corner -->
        <g :transform="`translate(${homePos.x}, ${homePos.y})`">
          <circle r="4" fill="#fbbf24" fill-opacity="0.9"/>
          <text x="6" y="-5" font-size="9" fill="#fbbf24" font-family="monospace">Home</text>
        </g>

        <!-- Tool crosshair -->
        <g :transform="`translate(${toolPos.x}, ${toolPos.y})`">
          <circle r="6" fill="#ef4444" fill-opacity="0.2" stroke="#ef4444" stroke-width="1.5"/>
          <line x1="-10" y1="0" x2="10" y2="0" stroke="#ef4444" stroke-width="1.5"/>
          <line x1="0" y1="-10" x2="0" y2="10" stroke="#ef4444" stroke-width="1.5"/>
        </g>

        <!-- Probe-triggered ring -->
        <circle
          v-if="store.probePin"
          :cx="toolPos.x" :cy="toolPos.y" r="10"
          fill="none" stroke="#22c55e" stroke-width="2"
          stroke-dasharray="4 2"
        />
      </svg>
    </div>

    <!-- Z depth indicator (vertical bar) -->
    <div class="flex flex-col items-center gap-1 pt-6">
      <p class="text-xs text-gray-500 font-mono">Z=0</p>
      <div
        class="relative w-6 rounded overflow-hidden bg-gray-800 border border-gray-700"
        style="height: 300px;"
      >
        <!-- Stock depth range -->
        <div
          class="absolute w-full bg-blue-900 bg-opacity-70"
          :style="{
            top:    zPct.stockTopPct + '%',
            height: (zPct.stockBotPct - zPct.stockTopPct) + '%',
          }"
        />
        <!-- Tool depth line -->
        <div
          class="absolute w-full h-0.5 bg-red-500 shadow shadow-red-500"
          :style="{ top: zPct.toolPct + '%' }"
        />
      </div>
      <p class="text-xs text-gray-500 font-mono">-{{ store.limits[2] }}</p>
      <p class="text-xs text-gray-400 font-mono mt-1">{{ store.machinePos[2].toFixed(2) }}</p>
    </div>
  </div>
</template>
