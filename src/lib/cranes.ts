// The cranes that lift the cargo (spec 2026-12-02, section 5, 9 December):
// an obstacle of kind «Кран» given its load chart — the safe working load
// at each radius — and the weight of its rigging. The obstacle is the
// crane's pedestal; its middle is the slewing axis.
//
// A stack is lifted when some crane takes its heaviest unit, with that
// crane's rigging, at the radius to the stack's middle (the hook over its
// centre of gravity). A chart is read as crane manuals have it read: a
// radius between two lines takes the load of the next one out, never a
// figure between them — the lower of the two, should a chart rise outwards;
// nearer than its least radius or past its greatest, the crane doesn't lift
// at all.
//
// Nothing here imports packing.ts at run time: packing.ts reads the cranes
// through it.
import type { CargoItem, ObstacleKind, RestrictionZone } from './packing'
import { fmtNumber } from './utils'

// One line of a load chart: the radius, in the deck's unit, and the safe
// working load there, t.
export interface LiftRating {
  radius: number
  swl: number
}

export interface Crane {
  id: string
  name: string
  // The slewing axis, in deck coordinates.
  x: number
  y: number
  // Its chart as it can be trusted (liftChartOf).
  chart: LiftRating[]
  // On the hook with the cargo — slings, shackles, a spreader — t; unset:
  // not given.
  rigging?: number
}

const EPS = 1e-9

export const isCraneZone = (z: { kind?: ObstacleKind }) => z.kind === 'crane'

// A chart's lines with a radius of 0 or more and a load over 0, by radius
// out; a radius given twice keeps its lower load.
export function liftChartOf(chart: readonly LiftRating[] | undefined): LiftRating[] {
  const valid = (chart ?? []).filter((r) => Number.isFinite(r.radius) && r.radius >= 0 && Number.isFinite(r.swl) && r.swl > 0)
  const sorted = [...valid].sort((a, b) => a.radius - b.radius || a.swl - b.swl)
  return sorted.filter((r, i) => i === 0 || r.radius !== sorted[i - 1].radius)
}

// The deck's cranes that have a chart.
export function cranesOf(zones: readonly RestrictionZone[] | undefined): Crane[] {
  return (zones ?? []).flatMap((z) => {
    if (!isCraneZone(z)) return []
    const chart = liftChartOf(z.liftChart)
    if (chart.length === 0) return []
    const rigging = z.rigging !== undefined && Number.isFinite(z.rigging) && z.rigging >= 0 ? z.rigging : undefined
    return [{ id: z.id, name: z.name, x: z.x + z.width / 2, y: z.y + z.length / 2, chart, ...(rigging !== undefined ? { rigging } : {}) }]
  })
}

// The cranes drawn with no chart, and those with one but no rigging given,
// by name.
export function cranesUnsaid(zones: readonly RestrictionZone[] | undefined): { uncharted: string[]; noRigging: string[] } {
  const cranes = (zones ?? []).filter(isCraneZone)
  const charted = new Map(cranesOf(zones).map((c) => [c.id, c]))
  return {
    uncharted: cranes.filter((z) => !charted.has(z.id)).map((z) => z.name),
    noRigging: [...charted.values()].filter((c) => c.rigging === undefined).map((c) => c.name),
  }
}

// The load a crane takes at a radius: that of its line there, or between two
// lines the lower of theirs (the next one out's, as charts fall outwards);
// none nearer than its least radius or past its greatest.
export function swlAt(chart: readonly LiftRating[], radius: number): number | null {
  if (chart.length === 0 || !Number.isFinite(radius) || radius < chart[0].radius - EPS) return null
  for (const [i, r] of chart.entries()) {
    if (Math.abs(radius - r.radius) <= EPS) return r.swl
    if (radius < r.radius) return Math.min(chart[i - 1].swl, r.swl)
  }
  return null
}

// The crane's greatest load, and its least and greatest radius.
export const maxSwl = (c: Crane) => Math.max(...c.chart.map((r) => r.swl))
export const reachOf = (c: Crane) => ({ min: c.chart[0].radius, max: c.chart[c.chart.length - 1].radius })

// Round a crane, where a unit `t` tonnes is lifted: from the least radius
// whose load takes it with the rigging to the greatest; none when no radius
// does. (A chart that dips between two radii leaves a gap the ring covers:
// what is drawn; the lift itself is read by swlAt.)
export function liftRing(c: Crane, t: number): { min: number; max: number } | null {
  const hook = t + (c.rigging ?? 0)
  const lifting = c.chart.filter((r) => r.swl + EPS >= hook)
  return lifting.length > 0 ? { min: lifting[0].radius, max: lifting[lifting.length - 1].radius } : null
}

// How far out from its crane a unit `t` tonnes can go, by the crane that
// takes it furthest; -1 when none lifts it anywhere. The packer stands the
// units restricted most first.
export function liftReachOf(cranes: readonly Crane[], t: number): number {
  let reach = -1
  for (const c of cranes) {
    const ring = liftRing(c, t)
    if (ring) reach = Math.max(reach, ring.max)
  }
  return reach
}

// Whether some crane lifts a unit `t` tonnes at a point.
export function liftsAt(cranes: readonly Crane[], at: { x: number; y: number }, t: number): boolean {
  return cranes.some((c) => {
    const swl = swlAt(c.chart, Math.hypot(at.x - c.x, at.y - c.y))
    return swl !== null && t + (c.rigging ?? 0) <= swl + EPS
  })
}

// A lift at a point: the crane that takes it — the one with the most to
// spare — or, when none does, the one that comes nearest to it.
export interface LiftVerdict {
  ok: boolean
  crane: Crane
  radius: number
  // What it takes there; null — out of its reach.
  swl: number | null
  // The unit with the crane's rigging, t.
  hook: number
}

export function liftAt(cranes: readonly Crane[], at: { x: number; y: number }, t: number): LiftVerdict | null {
  let best: LiftVerdict | null = null
  for (const crane of cranes) {
    const radius = Math.hypot(at.x - crane.x, at.y - crane.y)
    const swl = swlAt(crane.chart, radius)
    const hook = t + (crane.rigging ?? 0)
    const v: LiftVerdict = { ok: swl !== null && hook <= swl + EPS, crane, radius, swl, hook }
    if (!best || better(v, best)) best = v
  }
  return best
}

// Lifted beats not; of two that lift, more to spare; of two that don't, the
// one in reach taking more, then the one nearer its reach.
function better(a: LiftVerdict, b: LiftVerdict): boolean {
  if (a.ok !== b.ok) return a.ok
  if (a.ok) return a.swl! - a.hook > b.swl! - b.hook
  if ((a.swl === null) !== (b.swl === null)) return a.swl !== null
  if (a.swl !== null && b.swl !== null) return a.swl > b.swl
  return outOfReach(a) < outOfReach(b)
}

// How far a radius is outside the crane's reach.
function outOfReach(v: LiftVerdict): number {
  const { min, max } = reachOf(v.crane)
  return v.radius < min ? min - v.radius : v.radius - max
}

// A stack's lift: its heaviest unit, t — a mixed stack's of all its parts;
// none when a unit of it has no weight given.
export function heaviestUnitT(
  p: { itemId: string; layers: number; composition?: readonly { itemId: string; layers: number }[] },
  items: readonly Pick<CargoItem, 'id' | 'weight'>[]
): number | undefined {
  let heaviest = 0
  for (const seg of p.composition ?? [{ itemId: p.itemId, layers: p.layers }]) {
    const kg = items.find((it) => it.id === seg.itemId)?.weight
    if (kg === undefined || !Number.isFinite(kg) || kg <= 0) return undefined
    heaviest = Math.max(heaviest, kg / 1000)
  }
  return heaviest
}

// Where cargo stands near a crane, as the packer offers places (findPosition
// tries a free rect's corner only): in each free rect in its reach, a cell
// placed nearest the crane, at each corner of the rect, and round the
// crane just outside its least radius — eight ways. A rect's origin is the
// place; the rect runs on to the free rect's far corner, so the cell fits
// it. Searched, never kept.
export function craneCandidates(
  freeRects: readonly { x: number; y: number; width: number; height: number }[],
  cranes: readonly Crane[],
  t: number,
  cells: readonly (readonly [number, number])[]
): { x: number; y: number; width: number; height: number }[] {
  const out: { x: number; y: number; width: number; height: number }[] = []
  for (const c of cranes) {
    const ring = liftRing(c, t)
    if (!ring) continue
    for (const [w, h] of cells) {
      const reach = ring.max + Math.hypot(w, h) / 2
      // Just outside the least radius: the cell's middle there.
      const near = Math.max(ring.min, EPS) + Math.min(w, h) / 2
      const targets = [
        { x: c.x, y: c.y },
        ...Array.from({ length: 8 }, (_, k) => ({ x: c.x + near * Math.cos((k * Math.PI) / 4), y: c.y + near * Math.sin((k * Math.PI) / 4) })),
      ]
      for (const fr of freeRects) {
        if (fr.width < w - EPS || fr.height < h - EPS) continue
        if (fr.x > c.x + reach || fr.x + fr.width < c.x - reach || fr.y > c.y + reach || fr.y + fr.height < c.y - reach) continue
        const place = (ox: number, oy: number) => out.push({ x: ox, y: oy, width: fr.x + fr.width - ox, height: fr.y + fr.height - oy })
        const maxX = fr.x + fr.width - w
        const maxY = fr.y + fr.height - h
        for (const target of targets) place(clamp(target.x - w / 2, fr.x, maxX), clamp(target.y - h / 2, fr.y, maxY))
        place(maxX, fr.y)
        place(fr.x, maxY)
        place(maxX, maxY)
      }
    }
  }
  return out
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

// Tonnes to the kilogram, as weights are given: 12.5, 0.75, 10.004.
export const fmtLiftT = (t: number) => (Number.isFinite(t) ? String(Math.round(t * 1000) / 1000) : '—')

// A crane on the plan: what it lifts at its least radius and at its
// greatest — «Кран 1 · 20 т на 3 м … 0.5 т на 12 м»; without its name on a
// sheet that numbers the obstacles.
export function craneLabel(c: Crane, unitLabel: string, named = true): string {
  const first = c.chart[0]
  const last = c.chart[c.chart.length - 1]
  const at = (r: LiftRating) => `${fmtLiftT(r.swl)} т на ${fmtNumber(r.radius)} ${unitLabel}`
  const lifts = `${at(first)}${c.chart.length > 1 ? ` … ${at(last)}` : ''}`
  return named ? `${c.name} · ${lifts}` : lifts
}
