#!/usr/bin/env python3
"""
Enhanced FluidNC/grbl Protocol Simulator

- grbl TCP protocol on port 23 (connects to gSender)
- REST + WebSocket API on port 8080 (connects to simulator-ui)
- Real interpolated movement simulation
- G38.2 probe with stock collision detection
- FluidNC %variable expression support
- G10 L20 WCS offset management
"""

import asyncio
import json
import math
import re
import time
from dataclasses import dataclass, field
from typing import Optional

import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel


# ─── Shared State ─────────────────────────────────────────────────────────────

@dataclass
class SimulatorState:
    machine_pos: list = field(default_factory=lambda: [-200.0, -200.0, -70.0])
    # 6 WCS offsets for G54..G59, each [x, y, z]
    wcs_offsets: list = field(default_factory=lambda: [[0.0, 0.0, 0.0] for _ in range(6)])
    active_wcs: int = 0           # 0=G54 … 5=G59
    active_state: str = 'Idle'    # Idle / Run / Hold / Alarm
    probe_pin: bool = False        # True = probe circuit closed
    feed_rate: float = 0.0
    spindle_speed: float = 0.0
    dist_mode: str = 'G90'        # G90=absolute, G91=relative
    variables: dict = field(default_factory=dict)   # FluidNC %VAR storage
    last_prb: list = field(default_factory=lambda: [0.0, 0.0, 0.0])
    last_prb_success: bool = False
    limit_pins: list = field(default_factory=lambda: [False, False, False])
    # index 0=X, 1=Y, 2=Z — True when that axis's hard-limit switch is tripped

    # Configurable via web UI
    # Home is at machine (0, 0, 0) — top-right corner.
    # Stock sits in the negative XY quadrant (X- to the left, Y- toward operator).
    stock_origin: list = field(default_factory=lambda: [-300.0, -300.0, -100.0])
    stock_size:   list = field(default_factory=lambda: [100.0, 100.0, 20.0])
    machine_limits: list = field(default_factory=lambda: [400.0, 400.0, 200.0])
    stock_shape: str = 'rect'          # 'rect' or 'round'
    stock_hole: bool = False           # True = stock has a through-hole at centre
    stock_hole_diameter: float = 0.0   # hole diameter in mm (0 = no hole)
    stock_rotation: float = 0.0        # rotation around Z axis, degrees CCW (rect only)

    # Runtime
    hold: bool = False
    jog_cancel: bool = False
    ws_clients: set = field(default_factory=set)
    last_broadcast: float = 0.0

    settings: dict = field(default_factory=lambda: {
        '0': '10',        # Step pulse time
        '1': '255',       # Step idle delay
        '2': '0', '3': '0', '4': '0', '5': '0', '6': '0',
        '10': '1',        # Status report options (MPos)
        '11': '0.010', '12': '0.002', '13': '0',
        '20': '0', '21': '0', '22': '1', '23': '0',
        '24': '25.000', '25': '500.000', '26': '250', '27': '1.000',
        '30': '1000', '31': '0', '32': '0',
        '100': '250.000', '101': '250.000', '102': '250.000',
        '110': '5000.000', '111': '5000.000', '112': '5000.000',
        '120': '500.000', '121': '500.000', '122': '500.000',
        '130': '400.000', '131': '400.000', '132': '200.000',
    })

    @property
    def wpos(self) -> list:
        off = self.wcs_offsets[self.active_wcs]
        return [round(self.machine_pos[i] - off[i], 4) for i in range(3)]

    @property
    def soft_limits_enabled(self) -> bool:
        """Derived from $20 setting — shared source of truth for grbl and web UI."""
        return self.settings.get('20', '0') == '1'

    @property
    def stock_bounds(self) -> tuple:
        ox, oy, oz = self.stock_origin
        sx, sy, sz = self.stock_size
        return (ox, ox + sx), (oy, oy + sy), (oz, oz + sz)

    def get_status(self) -> str:
        p = self.machine_pos
        off = self.wcs_offsets[self.active_wcs]
        mpos = f"{p[0]:.3f},{p[1]:.3f},{p[2]:.3f}"
        wco  = f"{off[0]:.3f},{off[1]:.3f},{off[2]:.3f}"
        # Build |Pn: field — P=probe, X/Y/Z=limit switches (grbl order)
        pin_chars = ''
        if self.probe_pin:
            pin_chars += 'P'
        for i, letter in enumerate(('X', 'Y', 'Z')):
            if self.limit_pins[i]:
                pin_chars += letter
        pins = f"|Pn:{pin_chars}" if pin_chars else ""
        return f"<{self.active_state}|MPos:{mpos}|WCO:{wco}|FS:{self.feed_rate:.0f},{self.spindle_speed:.0f}{pins}>"

    def to_dict(self) -> dict:
        p = self.machine_pos
        return {
            'machine_pos':         [round(v, 4) for v in p],
            'wpos':                self.wpos,
            'active_state':        self.active_state,
            'probe_pin':           self.probe_pin,
            'feed_rate':           self.feed_rate,
            'spindle_speed':       self.spindle_speed,
            'stock_origin':        self.stock_origin,
            'stock_size':          self.stock_size,
            'machine_limits':      self.machine_limits,
            'limit_pins':          list(self.limit_pins),
            'soft_limits_enabled': self.soft_limits_enabled,
            'stock_shape':         self.stock_shape,
            'stock_hole':          self.stock_hole,
            'stock_hole_diameter': self.stock_hole_diameter,
            'stock_rotation':      self.stock_rotation,
            'variables':           dict(self.variables),
        }


# ─── FluidNC Expression Evaluator ─────────────────────────────────────────────

def eval_expression(expr: str, state: SimulatorState) -> float:
    """Safely evaluate a FluidNC %variable expression.

    posx/posy/posz expose the current *work* position (machine_pos - wcs_offset),
    matching real FluidNC behaviour where %var expressions see WCS coordinates.
    """
    wpos = state.wpos
    ns = {
        'posx': wpos[0],
        'posy': wpos[1],
        'posz': wpos[2],
        'Math': math,
        'math': math,
        **state.variables,
    }
    try:
        return float(eval(expr, {"__builtins__": {}}, ns))  # noqa: S307
    except Exception as e:
        print(f"[Sim] Expression error {expr!r}: {e}")
        return 0.0


def substitute_vars(line: str, state: SimulatorState) -> str:
    """Replace [VARNAME] occurrences with stored variable values."""
    def replacer(m: re.Match) -> str:
        name = m.group(1)
        val = state.variables.get(name, 0.0)
        return f"{val:.4f}"
    return re.sub(r'\[([A-Za-z_]\w*)\]', replacer, line)


# ─── Collision Detection ───────────────────────────────────────────────────────

def _in_annulus(px: float, py: float, cx: float, cy: float,
                outer_r: float, inner_r: float) -> bool:
    """True when point is inside outer circle and outside inner circle (hole)."""
    d2 = (px - cx) ** 2 + (py - cy) ** 2
    return d2 <= outer_r ** 2 and d2 > inner_r ** 2


def check_stock_collision(
    start: list,
    current: list,
    target: list,
    state: SimulatorState,
) -> Optional[list]:
    """
    Returns the surface contact point if movement crosses a stock face, else None.
    Supports rectangular and round (cylindrical) stock, each with an optional
    centre through-hole.  Only the face perpendicular to the primary motion axis
    is checked (same convention as grbl probing).
    """
    (x0, x1), (y0, y1), (z0, z1) = state.stock_bounds
    dx = target[0] - start[0]
    dy = target[1] - start[1]
    dz = target[2] - start[2]
    primary = [abs(dx), abs(dy), abs(dz)].index(max(abs(dx), abs(dy), abs(dz)))
    cx, cy, cz = current

    inner_r = state.stock_hole_diameter / 2.0 if state.stock_hole else 0.0

    if state.stock_shape == 'round':
        # Cylinder: outer radius derived from size[0]; centre is mid of bounding box
        outer_r  = state.stock_size[0] / 2.0
        stock_cx = state.stock_origin[0] + outer_r
        stock_cy = state.stock_origin[1] + outer_r

        if primary == 2:  # Z primary — hit top/bottom disc face
            if dz < 0 and start[2] > z1 >= cz:
                if _in_annulus(cx, cy, stock_cx, stock_cy, outer_r, inner_r):
                    return [cx, cy, z1]
            if dz > 0 and start[2] < z0 <= cz:
                if _in_annulus(cx, cy, stock_cx, stock_cy, outer_r, inner_r):
                    return [cx, cy, z0]

        elif primary == 0:  # X primary — outer cylindrical wall
            dy_off = cy - stock_cy
            if z0 <= cz <= z1 and abs(dy_off) < outer_r:
                hc = math.sqrt(outer_r ** 2 - dy_off ** 2)
                lx, rx = stock_cx - hc, stock_cx + hc
                if dx > 0 and start[0] < lx <= cx:
                    return [lx, cy, cz]
                if dx < 0 and start[0] > rx >= cx:
                    return [rx, cy, cz]
            # Inner hole wall — detects probe moving outward from inside the hole
            if inner_r > 0 and z0 <= cz <= z1 and abs(dy_off) < inner_r:
                hci = math.sqrt(inner_r ** 2 - dy_off ** 2)
                lxi, rxi = stock_cx - hci, stock_cx + hci
                if dx < 0 and start[0] > lxi >= cx:
                    return [lxi, cy, cz]
                if dx > 0 and start[0] < rxi <= cx:
                    return [rxi, cy, cz]

        elif primary == 1:  # Y primary — outer cylindrical wall
            dx_off = cx - stock_cx
            if z0 <= cz <= z1 and abs(dx_off) < outer_r:
                hc = math.sqrt(outer_r ** 2 - dx_off ** 2)
                fy, by = stock_cy - hc, stock_cy + hc
                if dy > 0 and start[1] < fy <= cy:
                    return [cx, fy, cz]
                if dy < 0 and start[1] > by >= cy:
                    return [cx, by, cz]
            # Inner hole wall
            if inner_r > 0 and z0 <= cz <= z1 and abs(dx_off) < inner_r:
                hci = math.sqrt(inner_r ** 2 - dx_off ** 2)
                fyi, byi = stock_cy - hci, stock_cy + hci
                if dy > 0 and start[1] < fyi <= cy:
                    return [cx, fyi, cz]
                if dy < 0 and start[1] > byi >= cy:
                    return [cx, byi, cz]

    else:  # rect — supports arbitrary Z-axis rotation
        sx_r, sy_r = state.stock_size[0], state.stock_size[1]
        hw, hl = sx_r / 2.0, sy_r / 2.0        # half-widths in local frame
        # Stock centre in world XY (rotation pivot)
        cx_w = state.stock_origin[0] + hw
        cy_w = state.stock_origin[1] + hl

        angle_rad = math.radians(state.stock_rotation)
        cos_a = math.cos(angle_rad)
        sin_a = math.sin(angle_rad)

        def to_local(wx: float, wy: float) -> tuple[float, float]:
            """World XY → stock-local XY (centred at stock centre)."""
            ddx, ddy = wx - cx_w, wy - cy_w
            return cos_a * ddx + sin_a * ddy, -sin_a * ddx + cos_a * ddy

        def to_world(lx: float, ly: float) -> tuple[float, float]:
            """Stock-local XY → world XY."""
            return cos_a * lx - sin_a * ly + cx_w, sin_a * lx + cos_a * ly + cy_w

        # Current and start positions in local frame
        lx_c, ly_c = to_local(cx, cy)
        lx_s, ly_s = to_local(start[0], start[1])
        lx_t, ly_t = to_local(target[0], target[1])

        # Primary motion axis determined in local frame
        dlx, dly = lx_t - lx_s, ly_t - ly_s
        primary = [abs(dlx), abs(dly), abs(dz)].index(max(abs(dlx), abs(dly), abs(dz)))

        if primary == 2:  # Z primary — check tool is over the stock footprint
            if dz < 0 and start[2] > z1 >= cz:   # moving down, crossed top face
                if -hw <= lx_c <= hw and -hl <= ly_c <= hl:
                    if inner_r > 0 and lx_c ** 2 + ly_c ** 2 <= inner_r ** 2:
                        return None  # tool is over the hole — passes through
                    return [cx, cy, z1]
            if dz > 0 and start[2] < z0 <= cz:   # moving up, crossed bottom face
                if -hw <= lx_c <= hw and -hl <= ly_c <= hl:
                    if inner_r > 0 and lx_c ** 2 + ly_c ** 2 <= inner_r ** 2:
                        return None
                    return [cx, cy, z0]

        elif primary == 0:  # local-X primary
            if dlx > 0 and lx_s < -hw <= lx_c:   # hit -X face (local)
                if -hl <= ly_c <= hl and z0 <= cz <= z1:
                    wx, wy = to_world(-hw, ly_c)
                    return [wx, wy, cz]
            if dlx < 0 and lx_s > hw >= lx_c:    # hit +X face (local)
                if -hl <= ly_c <= hl and z0 <= cz <= z1:
                    wx, wy = to_world(hw, ly_c)
                    return [wx, wy, cz]

        elif primary == 1:  # local-Y primary
            if dly > 0 and ly_s < -hl <= ly_c:   # hit -Y face (local)
                if -hw <= lx_c <= hw and z0 <= cz <= z1:
                    wx, wy = to_world(lx_c, -hl)
                    return [wx, wy, cz]
            if dly < 0 and ly_s > hl >= ly_c:    # hit +Y face (local)
                if -hw <= lx_c <= hw and z0 <= cz <= z1:
                    wx, wy = to_world(lx_c, hl)
                    return [wx, wy, cz]

    return None


# ─── Limit Checking ───────────────────────────────────────────────────────────

def check_machine_bounds(pos: list, machine_limits: list) -> Optional[int]:
    """
    Returns axis index (0=X, 1=Y, 2=Z) if pos is outside [-machine_limits[i], 0],
    else None. Valid machine travel is from 0 (home) into the negative quadrant.
    """
    for i in range(3):
        if pos[i] < -machine_limits[i] or pos[i] > 0:
            return i
    return None


def check_soft_limits(target: list, machine_limits: list) -> Optional[int]:
    """
    Same bounds check as check_machine_bounds, but used as a pre-move gate
    (soft limits). Returns the first out-of-range axis index, or None.
    G38.2 probe moves are exempt and must NOT call this.
    """
    for i in range(3):
        if target[i] < -machine_limits[i] or target[i] > 0:
            return i
    return None


# ─── Movement Simulation ──────────────────────────────────────────────────────

RAPID_FEEDRATE = 3000.0  # mm/min for G0
BROADCAST_INTERVAL = 0.025  # seconds between WebSocket position updates (~40 fps)


async def simulate_move(
    start: list,
    target: list,
    feedrate: float,
    state: SimulatorState,
    probe_mode: bool = False,
    jog_mode: bool = False,
) -> tuple[Optional[list], bool, Optional[str]]:
    """
    Simulate interpolated motion from start to target at feedrate mm/min.
    If probe_mode=True, stops on stock collision or manual probe_pin trigger.
    If jog_mode=True, reports 'Jog' state and honours jog_cancel flag.
    Returns (contact_pos, probe_success, alarm_str).
    alarm_str is 'ALARM:1' if a hard limit was tripped, else None.
    """
    dx = target[0] - start[0]
    dy = target[1] - start[1]
    dz = target[2] - start[2]
    distance = math.sqrt(dx**2 + dy**2 + dz**2)

    if distance < 0.0001:
        return None, False, None

    speed_mm_s = max(feedrate, 1.0) / 60.0
    step_mm = 0.1                               # positional resolution (smoother updates)
    n_steps = max(int(distance / step_mm), 1)
    step_delay = (distance / speed_mm_s) / n_steps

    state.active_state = 'Jog' if jog_mode else 'Run'
    state.feed_rate = feedrate

    for i in range(1, n_steps + 1):
        # Honour jog cancel (0x85)
        if jog_mode and state.jog_cancel:
            state.jog_cancel = False
            state.active_state = 'Idle'
            state.feed_rate = 0.0
            await broadcast_state(state, force=True)
            return None, False, None

        # Honour feed-hold
        while state.hold:
            state.active_state = 'Hold'
            await asyncio.sleep(0.05)
        state.active_state = 'Jog' if jog_mode else 'Run'

        t = i / n_steps
        pos = [start[j] + (target[j] - start[j]) * t for j in range(3)]
        state.machine_pos = pos

        # Hard limit check — always enforced during motion
        tripped = check_machine_bounds(pos, state.machine_limits)
        if tripped is not None:
            state.limit_pins[tripped] = True
            state.active_state = 'Alarm'
            state.feed_rate = 0.0
            await broadcast_state(state, force=True)
            return None, False, 'ALARM:1'

        if probe_mode:
            # Manual probe trigger
            if state.probe_pin:
                state.active_state = 'Idle'
                state.feed_rate = 0.0
                await broadcast_state(state, force=True)
                return list(pos), True, None
            # Stock surface collision
            contact = check_stock_collision(start, pos, target, state)
            if contact:
                state.machine_pos = contact
                state.active_state = 'Idle'
                state.feed_rate = 0.0
                await broadcast_state(state, force=True)
                return contact, True, None

        # Throttled broadcast during motion
        await broadcast_state(state)
        await asyncio.sleep(step_delay)

    state.machine_pos = target
    state.active_state = 'Idle'
    state.feed_rate = 0.0
    await broadcast_state(state, force=True)
    return None, False, None


# ─── GCode Processor ──────────────────────────────────────────────────────────

def parse_coords(line: str) -> dict:
    """Extract axis/param values from a gcode line."""
    result = {}
    for key in ('X', 'Y', 'Z', 'F', 'P', 'L', 'S', 'I', 'J', 'K'):
        m = re.search(rf'(?<![A-Za-z]){key}([-\d.]+)', line)
        if m:
            result[key] = float(m.group(1))
    return result


def resolve_target(current: list, dist_mode: str, axes: dict,
                   wcs_offset: Optional[list] = None) -> list:
    """Compute absolute machine-coordinate target from current pos + parsed coords.

    In G90 mode the incoming axis values are work-coordinate positions, so the
    active WCS offset must be added to convert to machine coordinates.
    In G91 mode the values are relative increments and no offset is applied.
    """
    target = list(current)
    off = wcs_offset or [0.0, 0.0, 0.0]
    for i, axis in enumerate(('X', 'Y', 'Z')):
        if axis in axes:
            if dist_mode == 'G90':
                target[i] = axes[axis] + off[i]
            else:
                target[i] = current[i] + axes[axis]
    return target


async def process_gcode(raw_line: str, state: SimulatorState) -> list[str]:
    """Process one complete gcode line and return response strings."""
    # Strip line numbers
    line = re.sub(r'^[Nn]\d+\s*', '', raw_line.strip())

    # Echo (MSG, text) comments before stripping — real FluidNC behaviour
    msg_responses = [
        f'[MSG:{m.group(1).strip()}]'
        for m in re.finditer(r'\(MSG,\s*([^)]*)\)', line, re.IGNORECASE)
    ]

    # Strip inline comments
    line = re.sub(r'\([^)]*\)', '', line).strip()
    if ';' in line:
        line = line.split(';')[0].strip()

    if not line:
        return msg_responses + ['ok']

    # ── FluidNC %variable assignment
    if line.startswith('%'):
        inner = line[1:].strip()
        m = re.match(r'([A-Za-z_]\w*)\s*=(.*)', inner)
        if m:
            varname = m.group(1)
            expr    = m.group(2).strip()
            state.variables[varname] = eval_expression(expr, state)
            print(f"[Sim] %{varname} = {state.variables[varname]:.6f}")
        return ['ok']

    # ── Substitute [VAR] before further parsing
    line = substitute_vars(line, state)
    line_up = line.upper()

    # ── Jog command: $J=G21 G91 X5 F3000
    if line_up.startswith('$J='):
        jog_params = line[3:].strip()
        jog_up = jog_params.upper()

        # Local distance mode for this jog (does not change modal state)
        if 'G91' in jog_up:
            local_dist_mode = 'G91'
        elif 'G90' in jog_up:
            local_dist_mode = 'G90'
        else:
            local_dist_mode = state.dist_mode

        # G20 = inches → convert to mm; G21 = mm (default)
        unit_scale = 25.4 if 'G20' in jog_up else 1.0

        jog_coords = parse_coords(jog_up)
        feedrate = jog_coords.get('F', state.feed_rate or 100.0) * unit_scale
        axes = {}
        for ax in ('X', 'Y', 'Z'):
            if ax in jog_coords:
                axes[ax] = jog_coords[ax] * unit_scale

        if axes:
            state.jog_cancel = False
            target = resolve_target(state.machine_pos, local_dist_mode, axes,
                                    state.wcs_offsets[state.active_wcs])
            if state.soft_limits_enabled:
                if check_soft_limits(target, state.machine_limits) is not None:
                    state.active_state = 'Alarm'
                    return ['ALARM:2']
            _, _, alarm_str = await simulate_move(
                state.machine_pos, target, feedrate, state, jog_mode=True
            )
            if alarm_str:
                return [alarm_str]
        return ['ok']

    # ── System commands
    if line_up.startswith('$'):
        return handle_system_command(line_up, state)

    coords = parse_coords(line_up)

    # ── Modal state changes (can appear on same line as motion)
    if re.search(r'\bG90\b', line_up):
        state.dist_mode = 'G90'
    if re.search(r'\bG91\b', line_up):
        state.dist_mode = 'G91'

    # WCS selection G54–G59
    for i, name in enumerate(('G54', 'G55', 'G56', 'G57', 'G58', 'G59')):
        if re.search(rf'\b{name}\b', line_up):
            state.active_wcs = i

    # ── G4 — dwell
    if re.search(r'\bG4\b', line_up) and 'P' in coords:
        await asyncio.sleep(coords['P'])
        return ['ok']

    # ── G10 L20 — set WCS position
    if re.search(r'\bG10\b', line_up) and 'L20' in line_up:
        p_idx = int(coords.get('P', 1)) - 1
        if 0 <= p_idx < 6:
            for i, axis in enumerate(('X', 'Y', 'Z')):
                if axis in coords:
                    # wcs_offset = machine_pos - desired_work_pos
                    state.wcs_offsets[p_idx][i] = state.machine_pos[i] - coords[axis]
            print(f"[Sim] G10 L20 P{p_idx+1} → WCO {state.wcs_offsets[p_idx]}")
        return ['ok']

    # ── G92 — direct position override
    if re.search(r'\bG92\b', line_up) and '92.1' not in line_up and '92.2' not in line_up:
        for i, axis in enumerate(('X', 'Y', 'Z')):
            if axis in coords:
                state.wcs_offsets[state.active_wcs][i] = state.machine_pos[i] - coords[axis]
        return ['ok']

    # ── G38.2 — probe toward workpiece (ALARM:5 if miss, ALARM:1 if hard limit)
    # G38.2 is exempt from soft limits — probe moves are intentionally toward material
    if re.search(r'\bG38\.2\b', line_up):
        feedrate = coords.get('F', state.feed_rate or 100.0)
        state.feed_rate = feedrate
        axes = {k: v for k, v in coords.items() if k in ('X', 'Y', 'Z')}
        target = resolve_target(state.machine_pos, state.dist_mode, axes,
                                state.wcs_offsets[state.active_wcs])
        contact, success, alarm_str = await simulate_move(
            state.machine_pos, target, feedrate, state, probe_mode=True
        )
        p = state.machine_pos
        state.last_prb = list(p)
        state.last_prb_success = success
        result = 1 if success else 0
        print(f"[Sim] PRB → {p[0]:.3f},{p[1]:.3f},{p[2]:.3f}:{result}")
        prb_line = f"[PRB:{p[0]:.3f},{p[1]:.3f},{p[2]:.3f}:{result}]"
        if alarm_str:
            # Hard limit hit during probe travel — takes priority
            return [prb_line, alarm_str]
        if not success:
            # Probe missed full travel distance → ALARM:5 (no ok)
            state.active_state = 'Alarm'
            return [prb_line, 'ALARM:5']
        return [prb_line, 'ok']

    # ── G0 — rapid move
    if re.search(r'\bG0\b', line_up):
        axes = {k: v for k, v in coords.items() if k in ('X', 'Y', 'Z')}
        if axes:
            target = resolve_target(state.machine_pos, state.dist_mode, axes,
                                    state.wcs_offsets[state.active_wcs])
            if state.soft_limits_enabled:
                if check_soft_limits(target, state.machine_limits) is not None:
                    state.active_state = 'Alarm'
                    return ['ALARM:2']
            _, _, alarm_str = await simulate_move(
                state.machine_pos, target, RAPID_FEEDRATE, state
            )
            if alarm_str:
                return [alarm_str]
        if 'F' in coords:
            state.feed_rate = coords['F']
        return ['ok']

    # ── G1 — linear move
    if re.search(r'\bG1\b', line_up):
        feedrate = coords.get('F', state.feed_rate or 100.0)
        state.feed_rate = feedrate
        axes = {k: v for k, v in coords.items() if k in ('X', 'Y', 'Z')}
        if axes:
            target = resolve_target(state.machine_pos, state.dist_mode, axes,
                                    state.wcs_offsets[state.active_wcs])
            if state.soft_limits_enabled:
                if check_soft_limits(target, state.machine_limits) is not None:
                    state.active_state = 'Alarm'
                    return ['ALARM:2']
            _, _, alarm_str = await simulate_move(
                state.machine_pos, target, feedrate, state
            )
            if alarm_str:
                return [alarm_str]
        return ['ok']

    # ── Bare coordinate words with no G (use last motion mode implicitly as G1)
    has_axes = any(k in coords for k in ('X', 'Y', 'Z'))
    no_g = not re.search(r'\bG\d', line_up)
    if has_axes and no_g:
        feedrate = coords.get('F', state.feed_rate or 100.0)
        state.feed_rate = feedrate
        axes = {k: v for k, v in coords.items() if k in ('X', 'Y', 'Z')}
        target = resolve_target(state.machine_pos, state.dist_mode, axes,
                                state.wcs_offsets[state.active_wcs])
        if state.soft_limits_enabled:
            if check_soft_limits(target, state.machine_limits) is not None:
                state.active_state = 'Alarm'
                return ['ALARM:2']
        _, _, alarm_str = await simulate_move(state.machine_pos, target, feedrate, state)
        if alarm_str:
            return [alarm_str]
        return ['ok']

    # ── Spindle M3/M4/M5
    if re.search(r'\bM3\b', line_up) or re.search(r'\bM4\b', line_up):
        if 'S' in coords:
            state.spindle_speed = coords['S']
        return ['ok']
    if re.search(r'\bM5\b', line_up):
        state.spindle_speed = 0.0
        return ['ok']

    # ── M2/M30 — program end
    if re.search(r'\bM[23]0?\b', line_up):
        state.active_state = 'Idle'
        return ['ok']

    return ['ok']


def handle_system_command(line: str, state: SimulatorState) -> list[str]:
    """Handle grbl $ system commands."""
    if line == '$$':
        resp = []
        for k, v in sorted(state.settings.items(), key=lambda x: int(x[0])):
            resp.append(f"${k}={v}")
        resp += ['[MSG:FluidNC v3.7.0 (simulator)]', 'ok']
        return resp

    if line == '$G':
        wcs_name = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59'][state.active_wcs]
        mode = (f"G0 {wcs_name} G17 G21 {state.dist_mode} G94 M5 M9 "
                f"T0 F{state.feed_rate:.0f} S{state.spindle_speed:.0f}")
        return [f'[GC:{mode}]', 'ok']

    if line == '$#':
        resp = []
        for i, name in enumerate(('G54', 'G55', 'G56', 'G57', 'G58', 'G59')):
            off = state.wcs_offsets[i]
            resp.append(f"[{name}:{off[0]:.3f},{off[1]:.3f},{off[2]:.3f}]")
        resp += [
            '[G28:0.000,0.000,0.000]',
            '[G30:0.000,0.000,0.000]',
            '[G92:0.000,0.000,0.000]',
            '[TLO:0.000]',
        ]
        p = state.last_prb
        s = 1 if state.last_prb_success else 0
        resp.append(f"[PRB:{p[0]:.3f},{p[1]:.3f},{p[2]:.3f}:{s}]")
        resp.append('ok')
        return resp

    if line == '$I':
        return [
            '[MSG:FluidNC v3.7.0]',
            '[VER:1.1h.20190825:FluidNC simulator]',
            '[OPT:VL,15,128]',
            'ok',
        ]

    if line in ('$N', '$N0', '$N1'):
        return ['ok']

    if line == '$C':
        return ['ok']

    if line == '$X':
        if state.active_state == 'Alarm':
            state.active_state = 'Idle'
            state.limit_pins = [False, False, False]
        return ['ok']

    if line == '$H':
        state.active_state = 'Idle'
        state.machine_pos = [0.0, 0.0, 0.0]
        return ['[MSG:Homing complete]', 'ok']

    if line == '$SLP':
        return ['ok']

    if line == '$BYE':
        # Simulate controller reset — signals handle_client to close the connection
        return ['__RESET__']

    m = re.match(r'\$(\d+)=([\d.]+)', line)
    if m:
        state.settings[m.group(1)] = m.group(2)
        return ['ok']

    return ['error:Unknown system command', 'ok']


# ─── WebSocket Broadcast ───────────────────────────────────────────────────────

async def broadcast_state(state: SimulatorState, force: bool = False):
    """Send current state to all connected WebSocket clients (throttled)."""
    if not state.ws_clients:
        return
    now = time.monotonic()
    if not force and (now - state.last_broadcast) < BROADCAST_INTERVAL:
        return
    state.last_broadcast = now

    msg = json.dumps(state.to_dict())
    dead: set = set()
    for ws in state.ws_clients:
        try:
            await ws.send_text(msg)
        except Exception:
            dead.add(ws)
    state.ws_clients -= dead


# ─── TCP Client Handler ────────────────────────────────────────────────────────

async def handle_client(
    reader: asyncio.StreamReader,
    writer: asyncio.StreamWriter,
    state: SimulatorState,
) -> None:
    """
    Two concurrent tasks share one TCP connection:
      read_task  — reads bytes and responds to real-time single-byte commands
                   instantly (?, !, ~, Ctrl-X, 0x85).  Full lines go into a queue.
      process_task — pulls lines from the queue and runs process_gcode sequentially.

    This ensures '?' status polls are answered even during a long move.
    """
    addr = writer.get_extra_info('peername')
    print(f"[FluidNC-Sim] Client connected: {addr}")

    line_queue: asyncio.Queue[str] = asyncio.Queue()

    async def read_task() -> None:
        buffer = b''
        while True:
            try:
                byte = await asyncio.wait_for(reader.read(1), timeout=5.0)
            except asyncio.TimeoutError:
                continue
            if not byte:          # connection closed
                return

            # ── Real-time single-byte commands
            if byte == b'?':
                status = state.get_status()
                # While G-code commands are still queued (e.g. G10 L20, %vars),
                # report 'Run' so gSender doesn't declare the job complete before
                # those commands have executed.
                if not line_queue.empty() and state.active_state == 'Idle':
                    status = status.replace('<Idle|', '<Run|')
                writer.write(f"{status}\r\n".encode())
                await writer.drain()
            elif byte == b'!':
                state.hold = True
                state.active_state = 'Hold'
            elif byte == b'~':
                state.hold = False
            elif byte == b'\x18':   # Ctrl-X — soft reset
                state.machine_pos = [0.0, 0.0, 0.0]
                state.active_state = 'Idle'
                state.hold = False
                state.jog_cancel = True
                state.limit_pins = [False, False, False]
                state.variables.clear()
                # Drain any pending gcode lines
                while not line_queue.empty():
                    line_queue.get_nowait()
                writer.write(b"\r\nGrbl 1.1h ['$' for help]\r\n")
                await writer.drain()
            elif byte == b'\x85':   # Jog cancel
                state.jog_cancel = True
            elif byte in (b'\n', b'\r'):
                line = buffer.decode('utf-8', errors='ignore').strip()
                buffer = b''
                if line:
                    await line_queue.put(line)
            else:
                buffer += byte

    async def process_task() -> None:
        while True:
            try:
                line = await asyncio.wait_for(line_queue.get(), timeout=2.0)
            except asyncio.TimeoutError:
                continue
            print(f"[FluidNC-Sim] << {line!r}")
            responses = await process_gcode(line, state)
            reset_requested = '__RESET__' in responses
            for resp in responses:
                if resp == '__RESET__':
                    continue
                print(f"[FluidNC-Sim] >> {resp}")
                writer.write(f"{resp}\r\n".encode())
            await writer.drain()
            await broadcast_state(state, force=True)
            if reset_requested:
                print(f"[FluidNC-Sim] $bye — closing connection to {addr}")
                return

    writer.write(
        b"Grbl 1.1h ['$' for help]\r\n"
        b"[MSG:FluidNC v3.7.0 (simulator)]\r\n"
    )
    await writer.drain()

    rt = asyncio.create_task(read_task())
    pt = asyncio.create_task(process_task())
    try:
        # Stop as soon as either task finishes (disconnect or $bye)
        done, pending = await asyncio.wait(
            [rt, pt], return_when=asyncio.FIRST_COMPLETED
        )
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        # Re-raise any unexpected exception from finished tasks
        for task in done:
            if not task.cancelled() and task.exception():
                print(f"[FluidNC-Sim] Task error: {task.exception()}")
    finally:
        print(f"[FluidNC-Sim] Client disconnected: {addr}")
        try:
            writer.close()
        except Exception:
            pass


# ─── FastAPI HTTP + WebSocket API ─────────────────────────────────────────────

class ConfigModel(BaseModel):
    stock_origin:         Optional[list[float]] = None
    stock_size:           Optional[list[float]] = None
    machine_limits:       Optional[list[float]] = None
    soft_limits_enabled:  Optional[bool] = None
    stock_shape:          Optional[str] = None   # 'rect' | 'round'
    stock_hole:           Optional[bool] = None
    stock_hole_diameter:  Optional[float] = None
    stock_rotation:       Optional[float] = None  # degrees, CCW, rect only


class ProbeModel(BaseModel):
    triggered: bool


class PosModel(BaseModel):
    pos: list[float]  # [x, y, z]


def create_api(state: SimulatorState) -> FastAPI:
    app = FastAPI(title='FluidNC Simulator API', version='1.0.0')

    app.add_middleware(
        CORSMiddleware,
        allow_origins=['*'],
        allow_methods=['*'],
        allow_headers=['*'],
    )

    @app.get('/api/state')
    async def get_state():
        return state.to_dict()

    @app.get('/api/config')
    async def get_config():
        return {
            'stock_origin':        state.stock_origin,
            'stock_size':          state.stock_size,
            'machine_limits':      state.machine_limits,
            'soft_limits_enabled': state.soft_limits_enabled,
            'stock_shape':         state.stock_shape,
            'stock_hole':          state.stock_hole,
            'stock_hole_diameter': state.stock_hole_diameter,
            'stock_rotation':      state.stock_rotation,
        }

    @app.post('/api/config')
    async def set_config(body: ConfigModel):
        if body.stock_origin is not None and len(body.stock_origin) == 3:
            state.stock_origin = list(body.stock_origin)
        if body.stock_size is not None and len(body.stock_size) == 3:
            state.stock_size = list(body.stock_size)
        if body.machine_limits is not None and len(body.machine_limits) == 3:
            state.machine_limits = list(body.machine_limits)
        if body.soft_limits_enabled is not None:
            state.settings['20'] = '1' if body.soft_limits_enabled else '0'
        if body.stock_shape in ('rect', 'round'):
            state.stock_shape = body.stock_shape
        if body.stock_hole is not None:
            state.stock_hole = body.stock_hole
        if body.stock_hole_diameter is not None and body.stock_hole_diameter >= 0:
            state.stock_hole_diameter = body.stock_hole_diameter
        if body.stock_rotation is not None:
            state.stock_rotation = body.stock_rotation % 360
        await broadcast_state(state, force=True)
        return {'ok': True}

    @app.post('/api/probe')
    async def set_probe(body: ProbeModel):
        state.probe_pin = body.triggered
        await broadcast_state(state, force=True)
        return {'ok': True}

    @app.post('/api/reset')
    async def reset_machine():
        """Reset machine state to startup defaults. Used by test automation."""
        state.machine_pos      = [-200.0, -200.0, -70.0]
        state.wcs_offsets      = [[0.0, 0.0, 0.0] for _ in range(6)]
        state.active_state     = 'Idle'
        state.hold             = False
        state.jog_cancel       = False
        state.limit_pins       = [False, False, False]
        state.probe_pin        = False
        state.spindle_speed    = 0.0
        state.feed_rate        = 0.0
        state.dist_mode        = 'G90'
        state.active_wcs       = 0
        state.last_prb         = [0.0, 0.0, 0.0]
        state.last_prb_success = False
        state.variables.clear()
        await broadcast_state(state, force=True)
        return {'ok': True}

    @app.post('/api/set-pos')
    async def set_pos(body: PosModel):
        """Teleport tool to position without motion. Used by test automation."""
        if len(body.pos) == 3:
            state.machine_pos = list(body.pos)
            await broadcast_state(state, force=True)
        return {'ok': True}

    @app.websocket('/ws')
    async def websocket_endpoint(ws: WebSocket):
        await ws.accept()
        state.ws_clients.add(ws)
        # Send current state immediately on connect
        await ws.send_text(json.dumps(state.to_dict()))
        try:
            while True:
                msg = await ws.receive_json()
                msg_type = msg.get('type')

                if msg_type == 'probe_pin':
                    state.probe_pin = bool(msg.get('active', False))
                    await broadcast_state(state, force=True)

                elif msg_type == 'config':
                    if 'stock_origin' in msg and len(msg['stock_origin']) == 3:
                        state.stock_origin = list(msg['stock_origin'])
                    if 'stock_size' in msg and len(msg['stock_size']) == 3:
                        state.stock_size = list(msg['stock_size'])
                    if 'machine_limits' in msg and len(msg['machine_limits']) == 3:
                        state.machine_limits = list(msg['machine_limits'])
                    if 'soft_limits_enabled' in msg:
                        state.settings['20'] = '1' if msg['soft_limits_enabled'] else '0'
                    if msg.get('stock_shape') in ('rect', 'round'):
                        state.stock_shape = msg['stock_shape']
                    if 'stock_hole' in msg:
                        state.stock_hole = bool(msg['stock_hole'])
                    if 'stock_hole_diameter' in msg:
                        val = float(msg['stock_hole_diameter'])
                        if val >= 0:
                            state.stock_hole_diameter = val
                    if 'stock_rotation' in msg:
                        state.stock_rotation = float(msg['stock_rotation']) % 360
                    await broadcast_state(state, force=True)

        except WebSocketDisconnect:
            pass
        except Exception as exc:
            print(f"[API] WebSocket error: {exc}")
        finally:
            state.ws_clients.discard(ws)

    return app


# ─── Main ──────────────────────────────────────────────────────────────────────

async def main() -> None:
    state = SimulatorState()

    tcp_server = await asyncio.start_server(
        lambda r, w: handle_client(r, w, state),
        '0.0.0.0', 23,
    )

    api_cfg = uvicorn.Config(
        create_api(state),
        host='0.0.0.0',
        port=8080,
        log_level='warning',
        # Required so uvicorn uses the already-running event loop
        loop='none',
    )
    api_server = uvicorn.Server(api_cfg)

    print('[FluidNC-Sim] grbl TCP listening on :23')
    print('[FluidNC-Sim] REST + WebSocket API on :8080')
    print('[FluidNC-Sim] Ready.')

    async with tcp_server:
        await asyncio.gather(
            tcp_server.serve_forever(),
            api_server.serve(),
        )


if __name__ == '__main__':
    asyncio.run(main())
