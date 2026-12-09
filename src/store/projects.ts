import { create } from 'zustand'
import { v4 as uuid } from 'uuid'
import { toast } from 'sonner'
import type { CargoItem, CargoShape, ManualPlacement, SortStrategy, PinnedPlacement, SeparationRule, VesselMotionPreset, RestrictionZoneShape, StabilityOverride, ClearanceMargin, WireRopeType, AnnotationKind, LashingDeviceType, CompositionSegment } from '@/lib/packing'
import { WIRE_ROPE_SPECS, LASHING_DEVICES } from '@/lib/packing'
import type { LiftRating } from '@/lib/cranes'
import type { PipeNestSpec } from '@/lib/pipeNest'
import type { VesselStabilityData, DeckShipFrameInput, KNCrossCurves, VariableWeightItem, StabilityLimit } from '@/lib/stability'
import type { AppliedVessel } from '@/lib/vesselLibrary'
import { isObjectKind, isPlatformStatus, type ObjectKind, type PlatformStatus } from '@/lib/objectKind'
import { isObstacleKind } from '@/lib/obstacles'
import type { DeckSurvey, DeckSurveySnapshot } from '@/lib/deckSurvey'
import type { SemiSubData, SemiSubMode } from '@/lib/semiSub'
import type { JackUpData } from '@/lib/jackUp'
import type { VesselTemplate } from '@/lib/vesselTemplates'
import {
  sanitizeCargoWidth,
  sanitizeCargoLength,
  sanitizeCargoHeight,
  sanitizeCargoQuantity,
  sanitizeCargoWeight,
  sanitizeCargoMaxLayers,
  sanitizeCargoMaxStackHeightM,
} from '@/lib/cargoValidation'
import type { DeckConfig, Mode, Unit } from './calculator'
import { DEMO_DECK, createDemoItems, PRESETS } from './calculator'

export interface Project {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  deck: DeckConfig
  items: CargoItem[]
  manualPlacements: ManualPlacement[]
  // Pinned placements keyed by trip index (multi-trip: each trip is its own deck).
  pinnedPlacementsByTrip: Record<number, PinnedPlacement[]>
  separationRules: SeparationRule[]
  mode: Mode
  sortStrategy: SortStrategy
  globalRotation: boolean
  showFreeSpace: boolean
  showGrid: boolean
  showLabels: boolean
  showCargoContents: boolean
}

export interface SaveSnapshotData {
  id: string
  deck: DeckConfig
  items: CargoItem[]
  manualPlacements: ManualPlacement[]
  pinnedPlacementsByTrip: Record<number, PinnedPlacement[]>
  separationRules: SeparationRule[]
  mode: Mode
  sortStrategy: SortStrategy
  globalRotation: boolean
  showFreeSpace: boolean
  showGrid: boolean
  showLabels: boolean
  showCargoContents: boolean
}

// Module-level (not React-state) pending-autosave buffer. page.tsx's autosave
// effect debounces by calling scheduleAutosave() on every relevant change
// instead of managing its own setTimeout — the point of hoisting this out of
// React is that switchTo/deleteProject/createProject below are plain store
// actions, not hooks, so they can synchronously flushPendingAutosave() the
// LAST edited project's data before they change `activeId`. Previously the
// only flush path was a `useEffect` cleanup keyed on `activeId`, which reran
// in the same commit as (and in an order relative to) the project-load
// effect that already overwrites the calculator store with the NEW project's
// data — by the time that cleanup ran, the pending timer was simply cleared,
// never saved, silently dropping up to 400ms of the previous project's edits
// on every project switch/delete/create. A `beforeunload`/`pagehide` flush
// closes the matching gap for closing/reloading the tab within that window.
let pendingAutosave: { id: string; data: SaveSnapshotData } | null = null
let pendingAutosaveTimer: ReturnType<typeof setTimeout> | null = null

export function scheduleAutosave(data: SaveSnapshotData, save: (d: SaveSnapshotData) => void): void {
  pendingAutosave = { id: data.id, data }
  if (pendingAutosaveTimer) clearTimeout(pendingAutosaveTimer)
  pendingAutosaveTimer = setTimeout(() => {
    pendingAutosaveTimer = null
    flushPendingAutosave(save)
  }, 400)
}

export function flushPendingAutosave(save: (d: SaveSnapshotData) => void): void {
  if (pendingAutosaveTimer) {
    clearTimeout(pendingAutosaveTimer)
    pendingAutosaveTimer = null
  }
  if (pendingAutosave) {
    const { data } = pendingAutosave
    pendingAutosave = null
    save(data)
  }
}

if (typeof window !== 'undefined') {
  // `save` is resolved lazily from the live store rather than captured once,
  // since this listener is registered at module-load time, before the store
  // (defined below) exists.
  const flushOnLeave = () => flushPendingAutosave((d) => useProjects.getState().saveSnapshot(d))
  window.addEventListener('beforeunload', flushOnLeave)
  window.addEventListener('pagehide', flushOnLeave)
}

interface ProjectsState {
  projects: Project[]
  activeId: string | null
  hydrated: boolean
  // True after hydrate() found a stored record it couldn't parse: every
  // write to localStorage is refused until the user explicitly gives that
  // record up (discardCorruptedStorage), so it can't be overwritten behind
  // their back — see the corrupted branch in hydrate().
  storageLocked: boolean
  // The example hydrate() made on this first visit ever, nothing saved
  // before it: the start screen (spec 10.1) turns it into the user's first
  // calculation instead of adding one. Never set for a calculation the
  // user already had.
  firstVisitDemoId: string | null

  hydrate: () => void
  discardCorruptedStorage: () => void
  createProject: (name?: string, options?: { demo?: boolean; objectKind?: ObjectKind }) => string
  renameProject: (id: string, name: string) => void
  deleteProject: (id: string) => void
  switchTo: (id: string) => void
  saveSnapshot: (data: SaveSnapshotData) => void
  duplicateProject: (id: string) => string | null
  importProject: (raw: unknown) => string | null
  getActive: () => Project | null
}

const STORAGE_KEY = 'deckload-projects'
const VALID_UNITS: Unit[] = ['m', 'cm', 'ft']
const VALID_MODES: Mode[] = ['auto', 'manual']
const VALID_SORTS: SortStrategy[] = ['area-desc', 'area-asc', 'width-desc', 'length-desc', 'quantity-desc', 'none']

function toFiniteNonNegative(value: unknown, fallback: number): number {
  const v = typeof value === 'number' ? value : fallback
  return Number.isFinite(v) && v >= 0 ? v : fallback
}

function toFinitePositive(value: unknown, fallback: number): number {
  const v = typeof value === 'number' ? value : fallback
  return Number.isFinite(v) && v > 0 ? v : fallback
}

function toPositiveInt(value: unknown, fallback: number): number {
  const v = typeof value === 'number' ? value : fallback
  if (!Number.isFinite(v) || v <= 0) return fallback
  return Math.max(1, Math.round(v))
}

function toBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function toOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function toOptionalPositive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

function toOptionalNonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

const VALID_SHAPES = new Set<CargoShape>(['box', 'cylinder', 'circle', 'oval', 'triangle', 'diamond', 'custom', 'pipe-nest'])
// An entry of a stored list that can hold data at all. A `null` (or a
// number, a string) in a list of cargo, placements or rules is dropped on
// its own: before, reading its fields threw, and loadFromStorage then
// skipped the WHOLE project — and the next autosave wrote the list back
// without it, losing the project for good.
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function normalizeShape(value: unknown): CargoShape | undefined {
  return typeof value === 'string' && VALID_SHAPES.has(value as CargoShape) ? (value as CargoShape) : undefined
}

// A hand-drawn custom outline — dropped by this same allowlist-normalizer
// before this fix, which silently reverted every persisted 'custom'-shape
// item back to a plain box (and broke its precise collision) on the very
// next project load.
function normalizeOutline(value: unknown): { x: number; y: number }[] | undefined {
  if (!Array.isArray(value) || value.length < 3) return undefined
  const points = value
    .map((p) => {
      if (!p || typeof p !== 'object') return null
      const x = (p as { x?: unknown }).x
      const y = (p as { y?: unknown }).y
      if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) return null
      return { x, y }
    })
    .filter((p): p is { x: number; y: number } => p !== null)
  return points.length >= 3 ? points : undefined
}

// Coerce persisted load zones — dropped entirely before this fix, so old
// saved projects simply won't have this field (Array.isArray guards that).
// Where a cargo was taken over from (spec 2026-11-06, 13): kept whole or
// not at all.
function normalizeCargoSource(value: unknown): CargoItem['from'] {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  if (typeof v.projectId !== 'string' || v.projectId === '' || typeof v.projectName !== 'string') return undefined
  if (typeof v.trip !== 'number' || !Number.isInteger(v.trip) || v.trip < 0) return undefined
  return { projectId: v.projectId, projectName: v.projectName, trip: v.trip }
}

function normalizeLoadZones(value: unknown): DeckConfig['loadZones'] {
  if (!Array.isArray(value)) return undefined
  const zones = value
    .filter(isRecord)
    .map((z) => {
      const zone = z as Record<string, unknown>
      return {
        id: typeof zone.id === 'string' && zone.id ? zone.id : uuid(),
        x: toFiniteNonNegative(zone.x, 0),
        y: toFiniteNonNegative(zone.y, 0),
        width: toFinitePositive(zone.width, 1),
        length: toFinitePositive(zone.length, 1),
        maxLoadPerArea: toFinitePositive(zone.maxLoadPerArea, 5),
        // Above or below the deck; 0 is the deck itself — no level of its own.
        ...(typeof zone.elevationM === 'number' && Number.isFinite(zone.elevationM) && zone.elevationM !== 0 ? { elevationM: zone.elevationM } : {}),
      }
    })
  return zones.length > 0 ? zones : undefined
}

// Coerce persisted vessel motion (the accelerations and friction the
// lashing check is judged for) — was never added to this allowlist once, so
// it silently vanished on the very next project reload even though the
// feature itself worked fine in the same session (same bug class as
// loadZones/outline above before those were fixed).
//
// Decided 2026-11-07: the three presets a calculation could carry — open
// sea, coastal, sheltered — were no rule's figures; a calculation that had
// one is judged by the CSS Code's annex 13 instead. The user's own
// accelerations stay theirs.
function normalizeVesselMotion(value: unknown): DeckConfig['vesselMotion'] {
  if (!value || typeof value !== 'object') return undefined
  const vm = value as Record<string, unknown>
  const preset: VesselMotionPreset = vm.preset === 'custom' ? 'custom' : 'css'
  const positive = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)
  return {
    preset,
    ax: preset === 'custom' ? toFiniteNonNegative(vm.ax, 0) : 0,
    ay: preset === 'custom' ? toFiniteNonNegative(vm.ay, 0) : 0,
    az: preset === 'custom' ? toFiniteNonNegative(vm.az, 0) : 0,
    friction: toFiniteNonNegative(vm.friction, 0.3),
    speedKn: positive(vm.speedKn),
    lengthM: positive(vm.lengthM),
    breadthM: positive(vm.breadthM),
    gmM: positive(vm.gmM),
  }
}

// General finite-number coercion allowing negative values (LCG/TCG-style
// offsets legitimately go negative — unlike the length/weight fields above,
// which are always toFiniteNonNegative/toFinitePositive).
function toFinite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

// x/y may legitimately be negative (the photo rect is allowed to extend
// past the deck's own [0,width]x[0,length] bounds — see DeckConfig's own
// doc comment on backgroundImageRect), so toFinite (not toFiniteNonNegative)
// for those two; width/length must stay strictly positive or the rect
// degenerates.
function normalizeBackgroundImageRect(value: unknown): { x: number; y: number; width: number; length: number } | undefined {
  if (!value || typeof value !== 'object') return undefined
  const r = value as Record<string, unknown>
  const width = toFinitePositive(r.width, NaN)
  const length = toFinitePositive(r.length, NaN)
  if (isNaN(width) || isNaN(length)) return undefined
  return { x: toFinite(r.x, 0), y: toFinite(r.y, 0), width, length }
}

const VALID_LONGITUDINAL_ORIGINS = new Set(['midships', 'aft-perpendicular'])

function normalizeVesselParticulars(value: unknown): VesselStabilityData['particulars'] | undefined {
  if (!value || typeof value !== 'object') return undefined
  const p = value as Record<string, unknown>
  const longitudinalOrigin =
    typeof p.longitudinalOrigin === 'string' && VALID_LONGITUDINAL_ORIGINS.has(p.longitudinalOrigin)
      ? (p.longitudinalOrigin as VesselStabilityData['particulars']['longitudinalOrigin'])
      : 'midships'
  return {
    name: toOptionalString(p.name),
    lengthBpp: toFiniteNonNegative(p.lengthBpp, 0),
    breadth: toFiniteNonNegative(p.breadth, 0),
    lightshipWeightKg: toFiniteNonNegative(p.lightshipWeightKg, 0),
    lightshipKG: toFiniteNonNegative(p.lightshipKG, 0),
    lightshipLCG: toFinite(p.lightshipLCG, 0),
    lightshipTCG: toFinite(p.lightshipTCG, 0),
    longitudinalOrigin,
    // A downflooding angle is a heel angle — physically must be strictly
    // positive and can't exceed 90° (a vessel doesn't heel past that).
    // Finite alone let through negative/absurd values (e.g. -10°) that then
    // fed straight into checkIMOCriteria's Math.min(30, angle)/Math.min(40,
    // angle) boundaries; those happen to degenerate to a zero-area (and so
    // FAIL) criterion downstream rather than a false PASS, but that's
    // incidental to how integrateArea clips its range, not a deliberate
    // safeguard — bad input should be rejected here, not rely on that.
    downfloodingAngleDeg:
      typeof p.downfloodingAngleDeg === 'number' && Number.isFinite(p.downfloodingAngleDeg) && p.downfloodingAngleDeg > 0 && p.downfloodingAngleDeg <= 90
        ? p.downfloodingAngleDeg
        : undefined,
    // These four used to be silently dropped here — every consumer that
    // reads VesselParticulars.minGM/windageAreaM2/windageLeverM/
    // blockCoefficient (see their own doc comments in stability.ts) got
    // `undefined` after any save/reload, quietly falling back to generic
    // defaults for values that exist specifically because the generic
    // default is wrong for this vessel.
    // minGM REPLACES the generic G_METACENTRIC_MIN_SAFE reference wherever
    // it's set (see this field's own doc comment) — a negative value used
    // to pass straight through, making `GM_fluid >= minGM` a near-guaranteed
    // false PASS regardless of how unstable the loading actually is.
    minGM: typeof p.minGM === 'number' && Number.isFinite(p.minGM) && p.minGM >= 0 ? p.minGM : undefined,
    windageAreaM2: typeof p.windageAreaM2 === 'number' && Number.isFinite(p.windageAreaM2) ? p.windageAreaM2 : undefined,
    windageLeverM: typeof p.windageLeverM === 'number' && Number.isFinite(p.windageLeverM) ? p.windageLeverM : undefined,
    blockCoefficient: typeof p.blockCoefficient === 'number' && Number.isFinite(p.blockCoefficient) ? p.blockCoefficient : undefined,
    maxDraftM: toOptionalPositive(p.maxDraftM),
    maxListDeg: toOptionalPositive(p.maxListDeg),
    loadLineLengthM: toOptionalPositive(p.loadLineLengthM),
    criteriaSet: p.criteriaSet === 'is-code-a' || p.criteriaSet === 'osv-b245' ? p.criteriaSet : undefined,
    otherExposedDeckAreaM2: toOptionalNonNegative(p.otherExposedDeckAreaM2),
    otherExposedDeckVcgM: toOptionalNonNegative(p.otherExposedDeckVcgM),
  }
}

// A row with a negative or non-finite number is dropped, not clamped: a
// limit is read straight off the booklet, and a mistyped row must not turn
// into a plausible-looking one. A table with no rows left is no limit.
function normalizeStabilityLimit(value: unknown): StabilityLimit | undefined {
  if (!value || typeof value !== 'object') return undefined
  const l = value as Record<string, unknown>
  if (l.kind !== 'min-gm-by-draft' && l.kind !== 'max-kg-by-displacement') return undefined
  const rows = Array.isArray(l.rows)
    ? l.rows
        .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
        .map((r) => ({ arg: toOptionalNonNegative(r.arg), value: toOptionalNonNegative(r.value) }))
        .filter((r): r is { arg: number; value: number } => r.arg !== undefined && r.value !== undefined)
    : []
  if (rows.length === 0) return undefined
  return { kind: l.kind, rows, source: toOptionalString(l.source) }
}

function normalizeVariableWeights(value: unknown): VariableWeightItem[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((raw): raw is Record<string, unknown> => !!raw && typeof raw === 'object')
    .map((w) => ({
      id: typeof w.id === 'string' && w.id ? w.id : uuid(),
      name: typeof w.name === 'string' ? w.name : 'Танк',
      weightKg: toFiniteNonNegative(w.weightKg, 0),
      vcgM: toFiniteNonNegative(w.vcgM, 0),
      tcgM: toFinite(w.tcgM, 0),
      lcgM: toFinite(w.lcgM, 0),
      // >= 0, not just finite — computeFreeSurfaceCorrection sums this
      // directly into the correction subtracted from GM_solid; a negative
      // value would REDUCE that correction, artificially inflating the
      // reported GM_fluid instead of ever correctly increasing it (a real
      // free surface moment only ever costs stability, never adds it).
      freeSurfaceMomentTm:
        typeof w.freeSurfaceMomentTm === 'number' && Number.isFinite(w.freeSurfaceMomentTm) && w.freeSurfaceMomentTm >= 0
          ? w.freeSurfaceMomentTm
          : undefined,
    }))
}

function normalizeHydrostaticTable(value: unknown): VesselStabilityData['hydrostatics'] {
  if (!Array.isArray(value)) return { points: [] }
  const points = value
    .map((raw) => {
      if (!raw || typeof raw !== 'object') return null
      const pt = raw as Record<string, unknown>
      if (typeof pt.displacementKg !== 'number' || !Number.isFinite(pt.displacementKg)) return null
      if (typeof pt.KM !== 'number' || !Number.isFinite(pt.KM)) return null
      return {
        displacementKg: toFiniteNonNegative(pt.displacementKg, 0),
        draftM: toFiniteNonNegative(pt.draftM, 0),
        KM: toFiniteNonNegative(pt.KM, 0),
        LCB: typeof pt.LCB === 'number' && Number.isFinite(pt.LCB) ? pt.LCB : undefined,
        LCF: typeof pt.LCF === 'number' && Number.isFinite(pt.LCF) ? pt.LCF : undefined,
        MTC: typeof pt.MTC === 'number' && Number.isFinite(pt.MTC) && pt.MTC > 0 ? pt.MTC : undefined,
      }
    })
    .filter((p): p is NonNullable<typeof p> => p !== null)
  return { points }
}

// Drops individual malformed KN rows (a row whose KNByAngle length doesn't
// match headingAngles) rather than discarding the whole table — one bad row
// shouldn't cost the user every other correctly-entered one.
function normalizeKNCrossCurves(value: unknown): KNCrossCurves | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  if (!Array.isArray(raw.headingAngles) || raw.headingAngles.length === 0) return undefined
  const rawAngleCount = raw.headingAngles.length
  // Filtering headingAngles and each point's KNByAngle independently and
  // only comparing final LENGTHS afterward can silently misalign them: two
  // arrays that each drop a different index can end up the same length
  // while no longer corresponding to the same angles at all. Recording
  // WHICH original indices survive the angle filter, then picking every
  // KNByAngle at those same indices, keeps a KN value paired with its own
  // angle by construction instead of by coincidence.
  const validAngleIdx: number[] = []
  const headingAngles: number[] = []
  raw.headingAngles.forEach((a, i) => {
    if (typeof a === 'number' && Number.isFinite(a)) {
      validAngleIdx.push(i)
      headingAngles.push(a)
    }
  })
  if (headingAngles.length === 0) return undefined
  if (!Array.isArray(raw.points)) return undefined
  const points = raw.points
    .map((p) => {
      if (!p || typeof p !== 'object') return null
      const pt = p as Record<string, unknown>
      if (typeof pt.displacementKg !== 'number' || !Number.isFinite(pt.displacementKg)) return null
      // Compared against the ORIGINAL angle count, before filtering — a
      // KNByAngle that was already the wrong length relative to the raw
      // table is corrupted regardless of which entries happen to be NaN.
      if (!Array.isArray(pt.KNByAngle) || pt.KNByAngle.length !== rawAngleCount) return null
      const rawKNByAngle = pt.KNByAngle as unknown[]
      const KNByAngle = validAngleIdx.map((i) => rawKNByAngle[i])
      if (!KNByAngle.every((k): k is number => typeof k === 'number' && Number.isFinite(k))) return null
      return { displacementKg: pt.displacementKg, KNByAngle: KNByAngle as number[] }
    })
    .filter((p): p is { displacementKg: number; KNByAngle: number[] } => p !== null)
  return points.length > 0 ? { headingAngles, points } : undefined
}

// particulars are the mandatory minimum — a vessel entry with no usable
// particulars isn't a usable vessel entry at all, so the whole thing
// normalizes to undefined rather than a half-populated shell.
function normalizeVessel(value: unknown): VesselStabilityData | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  const particulars = normalizeVesselParticulars(v.particulars)
  if (!particulars) return undefined
  const hydrostatics = normalizeHydrostaticTable((v.hydrostatics as Record<string, unknown> | undefined)?.points)
  let limit = normalizeStabilityLimit(v.limit)
  // The single minGM figure is a booklet minimum for one loading case. It
  // becomes a one-row table at that case's draught — known only when the
  // vessel has a single hydrostatic point, which is how library vessels
  // carry one case. Otherwise it stays a hint and judges nothing.
  if (!limit && particulars.minGM !== undefined && hydrostatics.points.length === 1) {
    limit = {
      kind: 'min-gm-by-draft',
      rows: [{ arg: hydrostatics.points[0].draftM, value: particulars.minGM }],
      source: 'Перенесено из «Мин. GM» — одно значение для одного случая загрузки',
    }
    particulars.minGM = undefined
  }
  return {
    particulars,
    hydrostatics,
    knCurves: normalizeKNCrossCurves(v.knCurves),
    variableWeights: normalizeVariableWeights(v.variableWeights),
    arrivalWeights: Array.isArray(v.arrivalWeights) ? normalizeVariableWeights(v.arrivalWeights) : undefined,
    limit,
  }
}

// A figure not entered stays unset rather than becoming 0. Older saves wrote
// 0 for a height never entered — no deck lies on the keel, so it reads as
// unset too.
function normalizeShipFrame(value: unknown): DeckShipFrameInput | undefined {
  if (!value || typeof value !== 'object') return undefined
  const f = value as Record<string, unknown>
  const offset = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  return {
    originOffsetFromCenterlineM: offset(f.originOffsetFromCenterlineM),
    originOffsetFromMidshipsM: offset(f.originOffsetFromMidshipsM),
    heightAboveBaselineM: toOptionalPositive(f.heightAboveBaselineM),
  }
}

function normalizeDeckStrengthRange(value: unknown): { min: number; max: number; sources: string } | undefined {
  if (!value || typeof value !== 'object') return undefined
  const r = value as Record<string, unknown>
  const min = toOptionalPositive(r.min)
  const max = toOptionalPositive(r.max)
  if (min === undefined || max === undefined) return undefined
  return { min: Math.min(min, max), max: Math.max(min, max), sources: typeof r.sources === 'string' ? r.sources : '' }
}

// The calculation's copy of the library vessel applied (AppliedVessel).
function normalizeAppliedVessel(value: unknown): AppliedVessel | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  const label = toOptionalString(v.label)
  if (!label) return undefined
  return {
    label,
    note: toOptionalString(v.note),
    deckStrengthTPerM2: normalizeDeckStrengthRange(v.deckStrengthTPerM2),
    maxStackHeightM: toOptionalPositive(v.maxStackHeightM),
    bowFromData: v.bowFromData === true,
  }
}

// A vessel of the user's library, from the browser's storage or a library
// file (spec 8.1, revision 2026-10-30). In metres, like the built-in ones;
// anything that isn't a vessel — no id, no name, no deck size — is dropped.
// A semi-submersible's data (spec 2026-11-06, 7): every figure a positive
// number or unset; a KG row and a transfer only whole. A transfer's weight
// may be negative — what the run takes away.
const finiteOrUndefined = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

function normalizeSemiSubMode(value: unknown): SemiSubMode {
  const m = isRecord(value) ? value : {}
  const rows = Array.isArray(m.kgLimit)
    ? m.kgLimit.filter(isRecord).flatMap((r) => {
        const draftM = toOptionalPositive(r.draftM)
        const kgMaxM = toOptionalPositive(r.kgMaxM)
        return draftM !== undefined && kgMaxM !== undefined ? [{ draftM, kgMaxM }] : []
      })
    : []
  return {
    draftM: toOptionalPositive(m.draftM),
    displacementT: toOptionalPositive(m.displacementT),
    vdlMaxT: toOptionalPositive(m.vdlMaxT),
    ...(rows.length > 0 ? { kgLimit: rows } : {}),
  }
}

export function normalizeSemiSubUnit(value: unknown): Pick<SemiSubData, 'operating' | 'survival' | 'ballastVcgM'> | undefined {
  if (!isRecord(value)) return undefined
  return { operating: normalizeSemiSubMode(value.operating), survival: normalizeSemiSubMode(value.survival), ballastVcgM: toOptionalPositive(value.ballastVcgM) }
}

export function normalizeSemiSub(value: unknown): SemiSubData | undefined {
  const unit = normalizeSemiSubUnit(value)
  if (!unit || !isRecord(value)) return undefined
  const r = isRecord(value.report) ? value.report : {}
  // A row keeps what it has: one not filled in yet assumes nothing.
  const transfers = Array.isArray(value.transfers)
    ? value.transfers.filter(isRecord).map((x) => ({
        id: typeof x.id === 'string' && x.id ? x.id : uuid(),
        name: typeof x.name === 'string' ? x.name : '',
        weightT: finiteOrUndefined(x.weightT),
        vcgM: finiteOrUndefined(x.vcgM),
        // A jack-up's: by a leg (its id) or 'centre'.
        ...(typeof x.at === 'string' && x.at ? { at: x.at } : {}),
      }))
    : []
  return {
    ...unit,
    report: {
      date: toOptionalString(r.date),
      draftM: toOptionalPositive(r.draftM),
      displacementT: toOptionalPositive(r.displacementT),
      kgM: toOptionalPositive(r.kgM),
      vdlT: toOptionalNonNegative(r.vdlT),
      ballastT: toOptionalNonNegative(r.ballastT),
    },
    transfers,
  }
}

// A self-elevating unit's data (spec 2026-11-06, 11): every figure a
// positive number or unset — a leg may stand off the deck, so its position
// is any finite number; its loads by leg id.
export function normalizeJackUpUnit(value: unknown): Pick<JackUpData, 'afloat' | 'elevated' | 'legs'> | undefined {
  if (!isRecord(value)) return undefined
  const a = isRecord(value.afloat) ? value.afloat : {}
  const e = isRecord(value.elevated) ? value.elevated : {}
  const rows = normalizeSemiSubMode({ kgLimit: a.kgLimit }).kgLimit
  return {
    afloat: {
      vdlMaxT: toOptionalPositive(a.vdlMaxT),
      tpcTPerCm: toOptionalPositive(a.tpcTPerCm),
      maxDraftM: toOptionalPositive(a.maxDraftM),
      ...(rows ? { kgLimit: rows } : {}),
    },
    elevated: { vdlMaxT: toOptionalPositive(e.vdlMaxT), vdlStormMaxT: toOptionalPositive(e.vdlStormMaxT), maxLegLoadT: toOptionalPositive(e.maxLegLoadT) },
    legs: Array.isArray(value.legs)
      ? value.legs.filter(isRecord).map((l) => ({
          id: typeof l.id === 'string' && l.id ? l.id : uuid(),
          name: typeof l.name === 'string' ? l.name : '',
          fromSternM: finiteOrUndefined(l.fromSternM),
          fromPortM: finiteOrUndefined(l.fromPortM),
        }))
      : [],
  }
}

export function normalizeJackUp(value: unknown): JackUpData | undefined {
  const unit = normalizeJackUpUnit(value)
  if (!unit || !isRecord(value)) return undefined
  const r = isRecord(value.report) ? value.report : {}
  const loads = isRecord(r.legLoadsT) ? r.legLoadsT : {}
  const legLoadsT: Record<string, number> = {}
  for (const leg of unit.legs) {
    const v = toOptionalNonNegative(loads[leg.id])
    if (v !== undefined) legLoadsT[leg.id] = v
  }
  const semi = normalizeSemiSub({ operating: {}, survival: {}, report: {}, transfers: value.transfers })
  return {
    mode: value.mode === 'afloat' ? 'afloat' : 'elevated',
    ...unit,
    report: {
      date: toOptionalString(r.date),
      draftM: toOptionalPositive(r.draftM),
      displacementT: toOptionalPositive(r.displacementT),
      kgM: toOptionalPositive(r.kgM),
      vdlT: toOptionalNonNegative(r.vdlT),
      legLoadsT,
    },
    transfers: semi?.transfers ?? [],
  }
}

export function normalizeLibraryVessel(value: unknown): VesselTemplate | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  const id = toOptionalString(v.id)
  const label = typeof v.label === 'string' ? v.label.trim() : ''
  const deck = v.deck && typeof v.deck === 'object' ? (v.deck as Record<string, unknown>) : undefined
  const width = toOptionalPositive(deck?.width)
  const length = toOptionalPositive(deck?.length)
  if (!id || !label || width === undefined || length === undefined) return undefined
  const l = v.limits && typeof v.limits === 'object' ? (v.limits as Record<string, unknown>) : undefined
  const limits = l && {
    deckStrengthTPerM2: normalizeDeckStrengthRange(l.deckStrengthTPerM2),
    maxDeckCargoT: toOptionalPositive(l.maxDeckCargoT),
    maxStackHeightM: toOptionalPositive(l.maxStackHeightM),
    tenFootContainerCapacity: toOptionalNonNegative(l.tenFootContainerCapacity),
  }
  return {
    id,
    label,
    note: typeof v.note === 'string' ? v.note : '',
    deck: { width, length, outline: normalizeOutline(deck?.outline) },
    restrictionZones: normalizeRestrictionZones(v.restrictionZones),
    survey: normalizeDeckSurvey(v.survey),
    loadZones: normalizeLoadZones(v.loadZones),
    vessel: normalizeVessel(v.vessel),
    shipFrame: normalizeShipFrame(v.shipFrame),
    deckForwardIsPositiveY: typeof v.deckForwardIsPositiveY === 'boolean' ? v.deckForwardIsPositiveY : undefined,
    limits: limits && Object.values(limits).some((x) => x !== undefined) ? limits : undefined,
    savedAt: toOptionalString(v.savedAt),
    objectKind: isObjectKind(v.objectKind) && v.objectKind !== 'vessel' ? v.objectKind : undefined,
    semiSub: normalizeSemiSubUnit(v.semiSub),
    jackUp: normalizeJackUpUnit(v.jackUp),
  }
}

function normalizeStabilityOverride(value: unknown): StabilityOverride | undefined {
  if (!value || typeof value !== 'object') return undefined
  const o = value as Record<string, unknown>
  const vcgAboveDeckM = typeof o.vcgAboveDeckM === 'number' && Number.isFinite(o.vcgAboveDeckM) ? o.vcgAboveDeckM : undefined
  const tcgOffsetM = typeof o.tcgOffsetM === 'number' && Number.isFinite(o.tcgOffsetM) ? o.tcgOffsetM : undefined
  const lcgOffsetM = typeof o.lcgOffsetM === 'number' && Number.isFinite(o.lcgOffsetM) ? o.lcgOffsetM : undefined
  if (vcgAboveDeckM === undefined && tcgOffsetM === undefined && lcgOffsetM === undefined) return undefined
  return { vcgAboveDeckM, tcgOffsetM, lcgOffsetM }
}

function normalizeWireRopeType(value: unknown): WireRopeType | undefined {
  return typeof value === 'string' && value in WIRE_ROPE_SPECS ? (value as WireRopeType) : undefined
}

// A pipe штабель's computed geometry (src/lib/pipeNest.ts) — stored, not
// recomputed on load, so a saved plan reproduces byte-identically even if
// the geometry function is later refined. Dropped entirely (not
// reconstructed from partial data) if any required numeric field is
// missing/corrupt — a half-formed nest with no tierCounts is worse than no
// nest at all, since it would silently fall back to the flat-column VCG
// default while still claiming shape 'pipe-nest'.
function normalizeNestSpec(value: unknown): PipeNestSpec | undefined {
  if (!value || typeof value !== 'object') return undefined
  const n = value as Record<string, unknown>
  const pipeOuterDiameterM = typeof n.pipeOuterDiameterM === 'number' && Number.isFinite(n.pipeOuterDiameterM) ? n.pipeOuterDiameterM : undefined
  const pipeLengthM = typeof n.pipeLengthM === 'number' && Number.isFinite(n.pipeLengthM) ? n.pipeLengthM : undefined
  const pipeWeightKg = typeof n.pipeWeightKg === 'number' && Number.isFinite(n.pipeWeightKg) ? n.pipeWeightKg : undefined
  const usableWidthM = typeof n.usableWidthM === 'number' && Number.isFinite(n.usableWidthM) ? n.usableWidthM : undefined
  const pipesPerRow = typeof n.pipesPerRow === 'number' && Number.isFinite(n.pipesPerRow) ? n.pipesPerRow : undefined
  const heightM = typeof n.heightM === 'number' && Number.isFinite(n.heightM) ? n.heightM : undefined
  const vcgAboveDeckM = typeof n.vcgAboveDeckM === 'number' && Number.isFinite(n.vcgAboveDeckM) ? n.vcgAboveDeckM : undefined
  const crateHeightM = typeof n.crateHeightM === 'number' && Number.isFinite(n.crateHeightM) ? n.crateHeightM : undefined
  const pipeCount = typeof n.pipeCount === 'number' && Number.isFinite(n.pipeCount) ? n.pipeCount : undefined
  const requestedPipeCount = typeof n.requestedPipeCount === 'number' && Number.isFinite(n.requestedPipeCount) ? n.requestedPipeCount : undefined
  const requestedTiers = typeof n.requestedTiers === 'number' && Number.isFinite(n.requestedTiers) ? n.requestedTiers : undefined
  const tierCounts = Array.isArray(n.tierCounts) && n.tierCounts.every((r) => typeof r === 'number' && Number.isFinite(r))
    ? (n.tierCounts as number[])
    : undefined
  if (
    pipeOuterDiameterM === undefined || pipeLengthM === undefined || pipeWeightKg === undefined ||
    usableWidthM === undefined || pipesPerRow === undefined || heightM === undefined || vcgAboveDeckM === undefined ||
    crateHeightM === undefined || pipeCount === undefined || requestedPipeCount === undefined ||
    requestedTiers === undefined || tierCounts === undefined
  ) return undefined
  return {
    pipeOuterDiameterM,
    pipeLengthM,
    pipeWeightKg,
    usableWidthM,
    pipesPerRow,
    tierCounts,
    pipeCount,
    heightM,
    vcgAboveDeckM,
    crateHeightM,
    limited: typeof n.limited === 'boolean' ? n.limited : false,
    requestedPipeCount,
    requestedTiers,
    sourceNote: toOptionalString(n.sourceNote),
  }
}

function normalizeClearanceMargin(value: unknown): ClearanceMargin | undefined {
  if (!value || typeof value !== 'object') return undefined
  const m = value as Record<string, unknown>
  return {
    top: toFiniteNonNegative(m.top, 0),
    right: toFiniteNonNegative(m.right, 0),
    bottom: toFiniteNonNegative(m.bottom, 0),
    left: toFiniteNonNegative(m.left, 0),
  }
}

// A placement's own weight override — unlike CargoItem.weight (already
// finite-checked), this passed straight through the `...` spread before,
// so a corrupted/hand-edited import with e.g. weight: "abc" or NaN would
// round-trip as-is and silently poison downstream arithmetic (zone-load
// totals, the stability engine) with NaN/Infinity, with nothing in the UI
// ever flagging it as wrong.
function normalizeOptionalWeight(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function normalizeLashingPoints(value: unknown): DeckConfig['lashingPoints'] {
  if (!Array.isArray(value)) return undefined
  const points = value.filter(isRecord).map((p) => {
    const point = p as Record<string, unknown>
    return {
      id: typeof point.id === 'string' && point.id ? point.id : uuid(),
      x: toFiniteNonNegative(point.x, 0),
      y: toFiniteNonNegative(point.y, 0),
      label: toOptionalString(point.label),
      // These six used to be silently dropped here — a lashing point is a
      // full engineering record (which placement/cargo it secures, its
      // attachment corner, angle off the deck plane, rated MSL, device
      // type), not just a dot on the deck. Losing them on every reload
      // turned a real securing arrangement back into a decorative marker.
      placementId: toOptionalString(point.placementId),
      itemId: toOptionalString(point.itemId),
      cornerX: typeof point.cornerX === 'number' && Number.isFinite(point.cornerX) ? point.cornerX : undefined,
      cornerY: typeof point.cornerY === 'number' && Number.isFinite(point.cornerY) ? point.cornerY : undefined,
      verticalAngleDeg:
        typeof point.verticalAngleDeg === 'number' && Number.isFinite(point.verticalAngleDeg) ? point.verticalAngleDeg : undefined,
      mslKg: normalizeOptionalWeight(point.mslKg),
      deviceType:
        typeof point.deviceType === 'string' && point.deviceType in LASHING_DEVICES
          ? (point.deviceType as LashingDeviceType)
          : undefined,
    }
  })
  return points.length > 0 ? points : undefined
}

function normalizePowerSockets(value: unknown): DeckConfig['powerSockets'] {
  if (!Array.isArray(value)) return undefined
  const sockets = value.filter(isRecord).map((s) => {
    const socket = s as Record<string, unknown>
    return {
      id: typeof socket.id === 'string' && socket.id ? socket.id : uuid(),
      x: toFiniteNonNegative(socket.x, 0),
      y: toFiniteNonNegative(socket.y, 0),
      label: toOptionalString(socket.label),
    }
  })
  return sockets.length > 0 ? sockets : undefined
}

const ANNOTATION_KINDS = new Set(['bow', 'stern', 'port', 'starboard', 'note'])

function normalizeOptionalCoord(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function normalizeAnnotations(value: unknown): DeckConfig['annotations'] {
  if (!Array.isArray(value)) return undefined
  const annotations = value.filter(isRecord).map((a) => {
    const ann = a as Record<string, unknown>
    const leaderX = normalizeOptionalCoord(ann.leaderX)
    const leaderY = normalizeOptionalCoord(ann.leaderY)
    return {
      id: typeof ann.id === 'string' && ann.id ? ann.id : uuid(),
      // Unlike every other deck-local x/y in this file, an annotation is
      // deliberately allowed to sit OUTSIDE the deck rectangle (see
      // DeckVisualization.tsx's handleAnnotationClick) — it's a free-form
      // note, not cargo, so a negative or off-deck coordinate is real data,
      // not corruption.
      x: toFinite(ann.x, 0),
      y: toFinite(ann.y, 0),
      text: typeof ann.text === 'string' ? ann.text : '',
      kind: typeof ann.kind === 'string' && ANNOTATION_KINDS.has(ann.kind) ? (ann.kind as AnnotationKind) : undefined,
      // A leader needs BOTH coordinates to mean anything — a lone leaderX
      // with no leaderY isn't half a leader, it's no leader.
      leaderX: leaderX !== undefined && leaderY !== undefined ? leaderX : undefined,
      leaderY: leaderX !== undefined && leaderY !== undefined ? leaderY : undefined,
    }
  })
  return annotations.length > 0 ? annotations : undefined
}

const RESTRICTION_ZONE_SHAPES = new Set(['rect', 'triangle', 'oval', 'diamond', 'custom'])

function normalizeRestrictionZones(value: unknown): DeckConfig['restrictionZones'] {
  if (!Array.isArray(value)) return undefined
  const zones = value.filter(isRecord).map((z) => {
    const zone = z as Record<string, unknown>
    return {
      id: typeof zone.id === 'string' && zone.id ? zone.id : uuid(),
      name: typeof zone.name === 'string' && zone.name ? zone.name : 'Зона ограничения',
      shapeType: (typeof zone.shapeType === 'string' && RESTRICTION_ZONE_SHAPES.has(zone.shapeType) ? zone.shapeType : 'rect') as RestrictionZoneShape,
      x: toFiniteNonNegative(zone.x, 0),
      y: toFiniteNonNegative(zone.y, 0),
      width: toFinitePositive(zone.width, 1),
      length: toFinitePositive(zone.length, 1),
      outline: normalizeOutline(zone.outline),
      // What it is, how high, how far cargo keeps from it (spec 2026-12-02);
      // an obstacle from before has none of them.
      ...(isObstacleKind(zone.kind) ? { kind: zone.kind } : {}),
      ...(toOptionalNonNegative(zone.height) !== undefined ? { height: toOptionalNonNegative(zone.height) } : {}),
      ...(toOptionalNonNegative(zone.margin) ? { margin: toOptionalNonNegative(zone.margin) } : {}),
      // A crane's load chart and its rigging (cranes.ts): lines of numbers
      // as typed, in their order; one of anything else is no line.
      ...(normalizeLiftChart(zone.liftChart) ? { liftChart: normalizeLiftChart(zone.liftChart) } : {}),
      ...(toOptionalNonNegative(zone.rigging) !== undefined ? { rigging: toOptionalNonNegative(zone.rigging) } : {}),
    }
  })
  return zones.length > 0 ? zones : undefined
}

function normalizeLiftChart(value: unknown): LiftRating[] | undefined {
  if (!Array.isArray(value)) return undefined
  const lines = value.flatMap((raw) => {
    if (!isRecord(raw)) return []
    const radius = toOptionalNonNegative((raw as Record<string, unknown>).radius)
    const swl = toOptionalNonNegative((raw as Record<string, unknown>).swl)
    return radius !== undefined && swl !== undefined ? [{ radius, swl }] : []
  })
  return lines.length > 0 ? lines : undefined
}

// The deck's survey (deckSurvey.ts): a source it knows, and a check only
// whole — who, a day, and the deck it was made on; a part of one is none.
export function normalizeDeckSurvey(value: unknown): DeckSurvey | undefined {
  if (!isRecord(value)) return undefined
  const v = value as Record<string, unknown>
  const source = v.source === 'drawing' || v.source === 'measured' || v.source === 'none' ? v.source : undefined
  const by = toOptionalString(v.confirmedBy)?.trim()
  const at = typeof v.confirmedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.confirmedAt) ? v.confirmedAt : undefined
  const snapshot = normalizeSurveySnapshot(v.snapshot)
  const checked = by && at && snapshot ? { confirmedBy: by, confirmedAt: at, snapshot } : {}
  return source || 'snapshot' in checked ? { ...(source ? { source } : {}), ...checked } : undefined
}

function normalizeSurveySnapshot(value: unknown): DeckSurveySnapshot | undefined {
  if (!isRecord(value)) return undefined
  const v = value as Record<string, unknown>
  const width = finiteOrUndefined(v.width)
  const length = finiteOrUndefined(v.length)
  if (width === undefined || length === undefined || typeof v.forward !== 'boolean' || !Array.isArray(v.zones)) return undefined
  const zones: DeckSurveySnapshot['zones'] = []
  for (const raw of v.zones) {
    if (!isRecord(raw)) return undefined
    const z = raw as Record<string, unknown>
    const nums = [z.x, z.y, z.width, z.length].map(finiteOrUndefined)
    if (nums.some((n) => n === undefined) || typeof z.shapeType !== 'string' || !RESTRICTION_ZONE_SHAPES.has(z.shapeType)) return undefined
    const [x, y, w, l] = nums as number[]
    zones.push({
      shapeType: z.shapeType as RestrictionZoneShape,
      ...(isObstacleKind(z.kind) ? { kind: z.kind } : {}),
      x,
      y,
      width: w,
      length: l,
      ...(normalizeOutline(z.outline) ? { outline: normalizeOutline(z.outline) } : {}),
      ...(finiteOrUndefined(z.height) !== undefined ? { height: finiteOrUndefined(z.height) } : {}),
      ...(finiteOrUndefined(z.margin) ? { margin: finiteOrUndefined(z.margin) } : {}),
    })
  }
  return { width, length, forward: v.forward, ...(normalizeOutline(v.outline) ? { outline: normalizeOutline(v.outline) } : {}), zones }
}

// A composition array is only ever valid as a whole — a single bad segment
// (unknown itemId, non-positive layers, wrong type) makes the WHOLE
// placement's provenance untrustworthy, not just that one segment, so this
// falls back to `undefined` (an ordinary uncomposed placement) rather than
// silently dropping just the bad entry, which could leave a placement's
// remaining segments summing to something inconsistent with its own
// layers/weight. `length < 2` isn't a valid composed placement either —
// see CompositionSegment's own doc comment (a composed placement is
// defined as having 2+ segments; one segment IS just an ordinary placement).
//
// `layers` must be a genuine positive INTEGER, not just a positive finite
// number — this used to round a fractional value (Math.round) instead of
// rejecting it, which silently turns corrupted input into a DIFFERENT
// number (1.4 -> 1, but 1.6 -> 2, 2.51 -> 3) rather than refusing to trust
// it. normalizeComposition is a trust boundary for saved/imported JSON;
// guessing at what a bad number "probably meant" belongs nowhere near it.
function normalizeComposition(value: unknown, items: CargoItem[]): CompositionSegment[] | undefined {
  if (!Array.isArray(value) || value.length < 2) return undefined
  const validIds = new Set(items.map((it) => it.id))
  const segments: CompositionSegment[] = []
  for (const raw of value) {
    // Not a segment at all: the composition is unreadable, as with any bad segment.
    const seg: Record<string, unknown> = isRecord(raw) ? raw : {}
    const itemId = typeof seg.itemId === 'string' ? seg.itemId : undefined
    const layers = typeof seg.layers === 'number' && Number.isInteger(seg.layers) && seg.layers > 0 ? seg.layers : undefined
    if (!itemId || !validIds.has(itemId) || !layers) return undefined
    segments.push({ itemId, layers })
  }
  return segments
}

// See ManualPlacement/PinnedPlacement.composition's own doc comment (D in
// the migration plan) — a placement with NO composition whose weight
// doesn't match its own itemId's current catalog weight is, with
// certainty for anything saved since Round 7 (b854714, when updateItem's
// applyWeight started keeping every non-merged placement's weight in sync
// with its item unconditionally), a cross-item merge ghost from before
// composition existed (Round 10-era) — its real makeup is unrecoverable.
// For a project old enough to predate Round 7 entirely, this can also
// false-positive on an otherwise-ordinary stale weight unrelated to any
// merge; that's an accepted asymmetry (an extra "please verify" banner is
// far cheaper than silently trusting a number that might be a lost blend).
function detectLegacyUnknownComposition(itemId: string, weight: number | undefined, items: CargoItem[]): boolean {
  if (weight === undefined) return false
  const item = items.find((it) => it.id === itemId)
  if (!item || item.weight === undefined) return false
  return weight !== item.weight
}

// R29 (malformed-placement hydration contract). Computes the `malformed`
// marker shared by normalizePinnedList/normalizeManualPlacements — kept as
// one function so manual and pinned can never silently diverge on this
// (see the R29 report's explicit "no different semantics for manual vs
// pinned without a reason" rule).
//
// `rawComposition !== undefined` (not `Array.isArray`) is the test for
// "composition was attempted" — this must catch every shape of attempt
// (wrong type, null, too-short array), not just a well-formed-but-invalid
// array, since ANY explicit `composition` key in the source JSON was
// clearly meant to represent a physical multi-item load and must never be
// silently treated as "this placement was always plain" just because its
// value happened to be malformed in a different way than "bad segment".
//
// STICKY across repeated hydration, via `existingMalformed` (the raw,
// pre-normalization `malformed` field already on the incoming placement, if
// any): `JSON.stringify` DROPS an `undefined`-valued key entirely (the
// rejected composition's `composition: undefined` field vanishes from the
// persisted JSON), so a SECOND hydration pass sees `rawComposition ===
// undefined` (the key is simply gone) and could no longer re-derive
// `invalidComposition` from scratch — a real round-trip regression this
// module's own R29 test caught. Once true, `unresolvedItem`/
// `invalidComposition` must stay true on every future normalize pass
// regardless of what the current raw input alone would compute, and
// `rawComposition` must keep whatever value was captured the first time a
// fresh one isn't available this pass.
// The record was already quarantined for a composition that didn't read: its
// `composition` key is gone from the saved JSON (undefined isn't written),
// which on the next load looks like a plain stack — not a legacy one.
function hadInvalidComposition(existingMalformed: unknown): boolean {
  return isRecord(existingMalformed) && existingMalformed.invalidComposition === true
}

function computeMalformed(
  itemId: string,
  rawComposition: unknown,
  composition: CompositionSegment[] | undefined,
  items: CargoItem[],
  existingMalformed: unknown
): PinnedPlacement['malformed'] {
  const prior = existingMalformed && typeof existingMalformed === 'object' ? (existingMalformed as Record<string, unknown>) : undefined
  const unresolvedItem = itemId === '' || !items.some((it) => it.id === itemId) || prior?.unresolvedItem === true
  const invalidComposition = (rawComposition !== undefined && !composition) || prior?.invalidComposition === true
  if (!unresolvedItem && !invalidComposition) return undefined
  return {
    unresolvedItem: unresolvedItem ? true : undefined,
    invalidComposition: invalidComposition ? true : undefined,
    rawComposition: invalidComposition ? (rawComposition ?? prior?.rawComposition) : undefined,
  }
}

function normalizePinnedList(value: unknown, items: CargoItem[]): PinnedPlacement[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).map((pp) => {
    const pin = pp as Record<string, unknown>
    const itemId = typeof pin.itemId === 'string' ? pin.itemId : ''
    const weight = normalizeOptionalWeight(pin.weight)
    const rawComposition = pin.composition
    const composition = normalizeComposition(rawComposition, items)
    return {
      ...(pin as object),
      id: typeof pin.id === 'string' && pin.id ? pin.id : uuid(),
      itemId,
      name: typeof pin.name === 'string' ? pin.name : 'Груз',
      x: toFiniteNonNegative(pin.x, 0),
      y: toFiniteNonNegative(pin.y, 0),
      width: toFinitePositive(pin.width, 1),
      length: toFinitePositive(pin.length, 1),
      layers: toPositiveInt(pin.layers, 1),
      rotated: typeof pin.rotated === 'boolean' ? pin.rotated : false,
      color: typeof pin.color === 'string' ? pin.color : '#0ea5e9',
      weight,
      clearanceMargin: normalizeClearanceMargin(pin.clearanceMargin),
      stabilityOverride: normalizeStabilityOverride(pin.stabilityOverride),
      lashingWireType: normalizeWireRopeType(pin.lashingWireType),
      lashingJustification: typeof pin.lashingJustification === 'string' ? pin.lashingJustification : undefined,
      rotationLocked: typeof pin.rotationLocked === 'boolean' ? pin.rotationLocked : undefined,
      composition,
      legacyUnknownComposition: rawComposition === undefined && !hadInvalidComposition(pin.malformed) && detectLegacyUnknownComposition(itemId, weight, items) ? true : undefined,
      malformed: computeMalformed(itemId, rawComposition, composition, items, pin.malformed),
    } as PinnedPlacement
  })
}

// Mirrors normalizePinnedList's strictness — previously this mapping only
// spread `...m` and overrode a handful of numeric/boolean fields, leaving
// `itemId`/`name`/`color` completely unvalidated. A corrupted or hand-edited
// project (itemId missing/wrong-typed) would then round-trip an `itemId`
// typed as `string` but actually `undefined`; every downstream
// `items.find(it => it.id === mp.itemId)` lookup that doesn't optional-chain
// its result then throws at render time — with no error boundary anywhere
// in the app, that crashes the entire tree, not just one placement.
function normalizeManualPlacements(value: unknown, items: CargoItem[]): ManualPlacement[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).map((mm) => {
    const m = mm as Record<string, unknown>
    const itemId = typeof m.itemId === 'string' ? m.itemId : ''
    const weight = normalizeOptionalWeight(m.weight)
    const rawComposition = m.composition
    const composition = normalizeComposition(rawComposition, items)
    return {
      ...(m as object),
      id: typeof m.id === 'string' && m.id ? m.id : uuid(),
      itemId,
      name: typeof m.name === 'string' ? m.name : 'Груз',
      x: toFiniteNonNegative(m.x, 0),
      y: toFiniteNonNegative(m.y, 0),
      width: toFinitePositive(m.width, 1),
      length: toFinitePositive(m.length, 1),
      layers: toPositiveInt(m.layers, 1),
      rotated: typeof m.rotated === 'boolean' ? m.rotated : false,
      color: typeof m.color === 'string' ? m.color : '#0ea5e9',
      weight,
      clearanceMargin: normalizeClearanceMargin(m.clearanceMargin),
      stabilityOverride: normalizeStabilityOverride(m.stabilityOverride),
      lashingWireType: normalizeWireRopeType(m.lashingWireType),
      lashingJustification: typeof m.lashingJustification === 'string' ? m.lashingJustification : undefined,
      rotationLocked: typeof m.rotationLocked === 'boolean' ? m.rotationLocked : undefined,
      composition,
      legacyUnknownComposition: rawComposition === undefined && !hadInvalidComposition(m.malformed) && detectLegacyUnknownComposition(itemId, weight, items) ? true : undefined,
      malformed: computeMalformed(itemId, rawComposition, composition, items, m.malformed),
    } as ManualPlacement
  })
}

// Accepts either the current per-trip shape (`{ 0: [...], 1: [...] }`) or the
// pre-multi-trip flat array (`pinnedPlacements: [...]`) for backward
// compatibility with projects saved before trips existed — migrated to `{0: [...]}`.
function normalizePinnedPlacementsByTrip(
  byTrip: unknown,
  legacyFlat: unknown,
  items: CargoItem[]
): Record<number, PinnedPlacement[]> {
  if (byTrip && typeof byTrip === 'object' && !Array.isArray(byTrip)) {
    const out: Record<number, PinnedPlacement[]> = {}
    for (const [key, value] of Object.entries(byTrip as Record<string, unknown>)) {
      const trip = Number(key)
      if (!Number.isFinite(trip)) continue
      const list = normalizePinnedList(value, items)
      if (list.length > 0) out[trip] = list
    }
    return out
  }
  const legacy = normalizePinnedList(legacyFlat, items)
  return legacy.length > 0 ? { 0: legacy } : {}
}

function normalizeSeparationRules(value: unknown): SeparationRule[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).map((r) => {
    const rule = r as Record<string, unknown>
    return {
      id: typeof rule.id === 'string' && rule.id ? rule.id : uuid(),
      categoryA: typeof rule.categoryA === 'string' ? rule.categoryA : '',
      categoryB: typeof rule.categoryB === 'string' ? rule.categoryB : '',
      minDistance: toFiniteNonNegative(rule.minDistance, 0),
    }
  })
}

function freshProject(name: string, withDemo = false, objectKind: ObjectKind = 'vessel'): Project {
  const now = Date.now()
  return {
    id: uuid(),
    name,
    createdAt: now,
    updatedAt: now,
    deck: { ...DEMO_DECK, ...(objectKind !== 'vessel' ? { objectKind } : {}) },
    items: withDemo ? createDemoItems(uuid) : [],
    manualPlacements: [],
    pinnedPlacementsByTrip: {},
    separationRules: [],
    mode: 'auto',
    sortStrategy: 'area-desc',
    globalRotation: true,
    showFreeSpace: true,
    showGrid: true,
    showLabels: true,
    showCargoContents: true,
  }
}

// Normalise a single project loaded from storage: backfill missing fields,
// coerce layers to a valid number, etc. Prevents NaN propagation in packDeck.
// Exported for cargoValidation.test.ts, which checks that this and
// updateItem's own sanitization (calculator.ts) agree on the same garbage
// input now that both delegate to src/lib/cargoValidation.ts.
// A pipe nest built with «Вода в трубах» carried that water inside its
// weight, where the stability check can't tell it from steel and would
// add its own estimate on top. The difference from the nest's own pipe
// weight moves to trappedWaterT (per nest, like weight). Returns the
// items whose unit weight changed, so their placements follow.
function moveNestWaterOutOfWeight(items: CargoItem[]): Map<string, { from: number; to: number }> {
  const moved = new Map<string, { from: number; to: number }>()
  for (const it of items) {
    if (it.shape !== 'pipe-nest' || !it.nest || it.weight === undefined || it.trappedWaterT !== undefined) continue
    if (!(it.nest.pipeWeightKg > 0)) continue
    const pipesKg = it.nest.pipeCount * it.nest.pipeWeightKg
    const waterKg = it.weight - pipesKg
    if (waterKg < 1) continue
    moved.set(it.id, { from: it.weight, to: pipesKg })
    it.trappedWaterT = waterKg / 1000
    it.weight = pipesKg
  }
  return moved
}

// An uncomposed placement carries its own copy of the unit weight; one
// that still matches the item's old weight takes the new one, or loading
// it would read as a stack of unknown makeup (detectLegacyUnknownComposition).
function withMovedNestWater(value: unknown, moved: Map<string, { from: number; to: number }>): unknown {
  if (moved.size === 0 || !Array.isArray(value)) return value
  return value.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw
    const pl = raw as Record<string, unknown>
    const change = typeof pl.itemId === 'string' ? moved.get(pl.itemId) : undefined
    if (!change || pl.composition !== undefined || typeof pl.weight !== 'number' || Math.abs(pl.weight - change.from) >= 1) return raw
    return { ...pl, weight: change.to }
  })
}

function withMovedNestWaterByTrip(value: unknown, moved: Map<string, { from: number; to: number }>): unknown {
  if (moved.size === 0 || !value || typeof value !== 'object' || Array.isArray(value)) return value
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([trip, list]) => [trip, withMovedNestWater(list, moved)]))
}

// Pipe cargo added from a preset before presets carried an inside diameter:
// its name still starts with the preset's.
function fillPresetPipeInnerDiameters(items: CargoItem[]): void {
  const presets = (PRESETS.pipes?.items ?? []).filter((t) => t.name && t.pipeInnerDiameterMm)
  for (const it of items) {
    if (it.pipeInnerDiameterMm !== undefined || (it.shape !== 'cylinder' && it.shape !== 'pipe-nest')) continue
    const preset = presets.find((t) => it.name.startsWith(t.name!))
    if (preset) it.pipeInnerDiameterMm = preset.pipeInnerDiameterMm
  }
}

export function normalizeProject(p: Partial<Project>): Project {
  const now = Date.now()
  const rawUnit = p.deck?.unit ?? 'm'
  const unit = VALID_UNITS.includes(rawUnit as Unit) ? (rawUnit as Unit) : 'm'
  const rawMode = p.mode ?? 'auto'
  const mode = VALID_MODES.includes(rawMode as Mode) ? (rawMode as Mode) : 'auto'
  const rawSort = p.sortStrategy ?? 'area-desc'
  const sortStrategy = VALID_SORTS.includes(rawSort as SortStrategy)
    ? (rawSort as SortStrategy)
    : 'area-desc'
  // Built before the placements below (rather than inline in the returned
  // object) because normalizeManualPlacements/normalizePinnedPlacementsByTrip
  // need the already-normalized catalog to validate `composition[].itemId`
  // against and to run the legacy-detection weight comparison — both need
  // real CargoItem records, not the raw unsanitized input.
  const items: CargoItem[] = Array.isArray(p.items)
    ? (p.items as unknown[]).filter(isRecord).map((it) => ({
        id: typeof it.id === 'string' && it.id ? it.id : uuid(),
        name: typeof it.name === 'string' ? it.name : 'Груз',
        width: sanitizeCargoWidth(it.width, 1),
        length: sanitizeCargoLength(it.length, 1),
        height: sanitizeCargoHeight(it.height, 0),
        quantity: sanitizeCargoQuantity(it.quantity, 1),
        color: typeof it.color === 'string' ? it.color : '#0ea5e9',
        allowRotation: typeof it.allowRotation === 'boolean' ? it.allowRotation : true,
        // >= 0 — a negative cargo weight isn't a smaller/lighter cargo,
        // it's corrupted input. buildCargoWeightMoments already filters
        // it out of the stability calc either way (`weight > 0`), but
        // packing totals/UI/PDF have no such guard and would otherwise
        // happily subtract it from real weight sums.
        weight: sanitizeCargoWeight(it.weight),
        category: toOptionalString(it.category),
        shape: normalizeShape(it.shape),
        outline: normalizeOutline(it.outline),
        maxLayers: sanitizeCargoMaxLayers(it.maxLayers),
        maxStackHeightM: sanitizeCargoMaxStackHeightM(it.maxStackHeightM),
        contents: toOptionalString(it.contents),
        stabilityOverride: normalizeStabilityOverride(it.stabilityOverride),
        nest: normalizeNestSpec((it as { nest?: unknown }).nest),
        pipeInnerDiameterMm: toOptionalPositive((it as { pipeInnerDiameterMm?: unknown }).pipeInnerDiameterMm),
        trappedWaterT: toOptionalNonNegative((it as { trappedWaterT?: unknown }).trappedWaterT),
        platformStatus: isPlatformStatus((it as { platformStatus?: unknown }).platformStatus) ? ((it as { platformStatus?: PlatformStatus }).platformStatus) : undefined,
        from: normalizeCargoSource((it as { from?: unknown }).from),
      }))
    : []
  const nestWater = moveNestWaterOutOfWeight(items)
  fillPresetPipeInnerDiameters(items)
  const raw = {
    manualPlacements: withMovedNestWater(p.manualPlacements, nestWater),
    pinnedPlacementsByTrip: withMovedNestWaterByTrip((p as { pinnedPlacementsByTrip?: unknown }).pinnedPlacementsByTrip, nestWater),
    pinnedPlacements: withMovedNestWater((p as { pinnedPlacements?: unknown }).pinnedPlacements, nestWater),
  }
  return {
    id: typeof p.id === 'string' && p.id ? p.id : uuid(),
    name: typeof p.name === 'string' ? p.name : 'Без названия',
    // Finite only: a NaN survived here, was saved as null and came back as
    // «now» on the next load — the project's dates changed on every reload.
    createdAt: typeof p.createdAt === 'number' && Number.isFinite(p.createdAt) ? p.createdAt : now,
    updatedAt: typeof p.updatedAt === 'number' && Number.isFinite(p.updatedAt) ? p.updatedAt : now,
    deck: {
      // Unset, or anything but a kind, is a vessel: every calculation saved
      // before platforms existed.
      objectKind: isObjectKind(p.deck?.objectKind) && p.deck.objectKind !== 'vessel' ? p.deck.objectKind : undefined,
      platformName: toOptionalString(p.deck?.platformName),
      semiSub: normalizeSemiSub(p.deck?.semiSub),
      jackUp: normalizeJackUp(p.deck?.jackUp),
      width: toFinitePositive(p.deck?.width, DEMO_DECK.width),
      length: toFinitePositive(p.deck?.length, DEMO_DECK.length),
      unit,
      gap: toFiniteNonNegative(p.deck?.gap, 0.1),
      boardOffset: toFiniteNonNegative(p.deck?.boardOffset, 0.2),
      clearance: toFiniteNonNegative(p.deck?.clearance, 0),
      maxDeckCargoT: normalizeOptionalWeight(p.deck?.maxDeckCargoT),
      tenFootContainerCapacity: normalizeOptionalWeight(p.deck?.tenFootContainerCapacity),
      loadZones: normalizeLoadZones(p.deck?.loadZones),
      lashingPoints: normalizeLashingPoints(p.deck?.lashingPoints),
      powerSockets: normalizePowerSockets(p.deck?.powerSockets),
      annotations: normalizeAnnotations(p.deck?.annotations),
      restrictionZones: normalizeRestrictionZones(p.deck?.restrictionZones),
      survey: normalizeDeckSurvey(p.deck?.survey),
      backgroundImage: toOptionalString(p.deck?.backgroundImage),
      backgroundImageOpacity: toFiniteNonNegative(p.deck?.backgroundImageOpacity, 0.5),
      backgroundImageRect: normalizeBackgroundImageRect(p.deck?.backgroundImageRect),
      outline: normalizeOutline(p.deck?.outline),
      vesselMotion: normalizeVesselMotion(p.deck?.vesselMotion),
      vessel: normalizeVessel(p.deck?.vessel),
      shipFrame: normalizeShipFrame(p.deck?.shipFrame),
      deckForwardIsPositiveY: toBool(p.deck?.deckForwardIsPositiveY, true),
      vesselTemplateId: toOptionalString(p.deck?.vesselTemplateId),
      vesselInfo: normalizeAppliedVessel(p.deck?.vesselInfo),
      deckStrengthChoiceTPerM2: toOptionalPositive(p.deck?.deckStrengthChoiceTPerM2),
      icing: typeof p.deck?.icing === 'boolean' ? p.deck.icing : undefined,
    },
    items,
    manualPlacements: normalizeManualPlacements(raw.manualPlacements, items),
    pinnedPlacementsByTrip: normalizePinnedPlacementsByTrip(raw.pinnedPlacementsByTrip, raw.pinnedPlacements, items),
    separationRules: normalizeSeparationRules(p.separationRules),
    mode,
    sortStrategy,
    globalRotation: toBool(p.globalRotation, true),
    showFreeSpace: toBool(p.showFreeSpace, true),
    showGrid: toBool(p.showGrid, true),
    showLabels: toBool(p.showLabels, true),
    showCargoContents: toBool(p.showCargoContents, true),
  }
}

// `hasStoredData` distinguishes "nothing has ever been saved" (truly the
// first visit) from "the user emptied their project list" (the key exists,
// just decodes to []) — `projects.length === 0` alone can't tell those
// apart, which used to make a deleted last project silently come back as
// the demo on the next reload.
function loadFromStorage(): { projects: Project[]; activeId: string | null; hasStoredData: boolean; corrupted: boolean } {
  if (typeof window === 'undefined') return { projects: [], activeId: null, hasStoredData: false, corrupted: false }
  let raw: string | null
  try {
    raw = window.localStorage.getItem(STORAGE_KEY)
  } catch {
    // Storage is off limits altogether (the browser blocks site data — even
    // touching window.localStorage throws). Nothing could be loaded, and
    // nothing can be overwritten either: hydrate() starts a demo in memory
    // and saveToStorage's first failed write tells the user it won't stick.
    return { projects: [], activeId: null, hasStoredData: false, corrupted: false }
  }
  if (!raw) return { projects: [], activeId: null, hasStoredData: false, corrupted: false }
  // JSON.parse failing here means the top-level record itself is corrupt
  // (truncated write, bad bytes) — distinct from `!raw` (truly nothing
  // saved yet). This used to share one catch with the parse below, so a
  // corrupt top-level record came back as hasStoredData: false — hydrate()
  // then treated it as first-run and overwrote the corrupt-but-possibly-
  // recoverable string with a fresh demo project, permanently destroying
  // whatever was there. Per-project corruption (one bad entry inside an
  // otherwise-valid `projects` array) is handled separately below and
  // isn't affected by this — that's already isolated per-item.
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    // hydrate() locks every write when it sees this (storageLocked), so the
    // record stays exactly as it is until the user decides what to do.
    return { projects: [], activeId: null, hasStoredData: false, corrupted: true }
  }
  try {
    // Normalize each project independently — a single malformed/corrupted
    // entry (e.g. from a future field this build doesn't know about yet)
    // must not throw away every OTHER perfectly good project. Before this
    // fix, one bad `.map(normalizeProject)` call threw, the outer catch
    // caught it, and hydrate() then treated the whole thing as "first
    // visit" and silently reseeded a fresh demo — indistinguishable from
    // "everything got reset".
    const record = (parsed && typeof parsed === 'object' ? parsed : {}) as { projects?: unknown; activeId?: unknown }
    const rawProjects: unknown[] = Array.isArray(record.projects) ? record.projects : []
    const projects: Project[] = []
    for (const p of rawProjects) {
      try {
        projects.push(normalizeProject(p as Partial<Project>))
      } catch {
        // skip this one malformed project, keep the rest
      }
    }
    return {
      projects,
      activeId: typeof record.activeId === 'string' ? record.activeId : null,
      hasStoredData: true,
      corrupted: false,
    }
  } catch {
    return { projects: [], activeId: null, hasStoredData: false, corrupted: true }
  }
}

// Previously this swallowed a failed write entirely — every caller
// (saveSnapshot, createProject, deleteProject, switchTo, duplicateProject,
// importProject) went on to update the in-memory store and, for several of
// them, show a "success" toast, even though nothing actually reached
// localStorage (quota exceeded, private-browsing mode, storage disabled).
// The user would keep working normally, then lose everything on the next
// reload with no warning at all. `hasWarnedAboutStorageFailure` rate-limits
// the toast to once per failure streak (reset on the next successful write)
// so a persistently full quota doesn't spam a toast on every autosave tick.
let hasWarnedAboutStorageFailure = false

function saveToStorage(projects: Project[], activeId: string | null): boolean {
  if (typeof window === 'undefined') return true
  // Silent on purpose: page.tsx's corrupted-storage warning already says
  // nothing is being saved and why. `useProjects` is resolved lazily — it's
  // defined below.
  if (useProjects.getState().storageLocked) return false
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ projects, activeId })
    )
    hasWarnedAboutStorageFailure = false
    return true
  } catch {
    if (!hasWarnedAboutStorageFailure) {
      hasWarnedAboutStorageFailure = true
      toast.error('Не удалось сохранить проект в браузере — возможно, переполнено хранилище, включён приватный режим или браузер запрещает сайту хранить данные. Изменения видны только пока открыта эта вкладка.')
    }
    return false
  }
}

// The saved record exactly as it is in the browser, downloaded as a file
// named `<stem>-<date>.txt` (text: it may not even be valid JSON). False
// when there is nothing to read.
export function downloadSavedData(stem: string): boolean {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(STORAGE_KEY)
  } catch {
    // nothing readable: false below
  }
  if (raw === null) return false
  const url = URL.createObjectURL(new Blob([raw], { type: 'text/plain' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${stem}-${new Date().toISOString().slice(0, 10)}.txt`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
  return true
}

// "Скачать копию" on page.tsx's corrupted-storage warning. Writes are locked
// while that warning is up, so the unreadable record is still sitting
// untouched under STORAGE_KEY and is read straight from there.
export function downloadCorruptedStorage(): void {
  if (!downloadSavedData('deckload-damaged-data')) toast.error('Не удалось прочитать сохранённые данные')
}

export const useProjects = create<ProjectsState>((set, get) => ({
  projects: [],
  activeId: null,
  hydrated: false,
  storageLocked: false,
  firstVisitDemoId: null,

  hydrate: () => {
    if (get().hydrated) return
    const { projects, activeId, hasStoredData, corrupted } = loadFromStorage()
    if (corrupted) {
      // The saved record exists but doesn't parse — NOT the same as a
      // fresh visit. Seed an in-memory demo so the app isn't blank, and lock
      // every write until the user decides: overwriting would permanently
      // destroy whatever is actually sitting in localStorage, however
      // corrupted, before they have any chance to recover it. Merely
      // skipping the save here wasn't enough — page.tsx's autosave saved
      // that demo ~400ms after load and destroyed the original anyway.
      // page.tsx shows the warning (and the way out) for as long as
      // storageLocked stays set.
      const p = freshProject('Демо-расчёт', true)
      set({ projects: [p], activeId: p.id, hydrated: true, storageLocked: true })
    } else if (!hasStoredData) {
      // Truly the first visit ever (nothing saved yet) — seed a demo project
      // so the app isn't empty. If the user later deletes it, `hasStoredData`
      // will be true next time (the key still exists, just with an empty
      // list) and it won't come back.
      const p = freshProject('Демо-расчёт', true)
      set({ projects: [p], activeId: p.id, hydrated: true, storageLocked: false, firstVisitDemoId: p.id })
      saveToStorage([p], p.id)
    } else if (projects.length === 0) {
      set({ projects: [], activeId: null, hydrated: true, storageLocked: false })
    } else {
      const active = activeId && projects.some((p) => p.id === activeId)
        ? activeId
        : projects[0].id
      set({ projects, activeId: active, hydrated: true, storageLocked: false })
    }
  },

  // The user's explicit "give the unreadable record up" — the only way out
  // of storageLocked.
  discardCorruptedStorage: () => {
    if (!get().storageLocked) return
    set({ storageLocked: false })
    // Everything edited while locked only reached the in-memory store (or is
    // still waiting in the autosave debounce) — persist it now, replacing
    // the record the user just chose to give up.
    flushPendingAutosave((d) => get().saveSnapshot(d))
    if (saveToStorage(get().projects, get().activeId)) {
      toast.success('Повреждённые данные удалены — изменения снова сохраняются')
    }
  },

  createProject: (name, options) => {
    // Flush any edit still sitting in the debounce window before the
    // currently-active project stops being active — otherwise it's silently
    // dropped (see the pendingAutosave block above).
    flushPendingAutosave((d) => get().saveSnapshot(d))
    // New projects start EMPTY, unless they open the example («Открыть пример»).
    const p = freshProject(name || `Расчёт ${get().projects.length + 1}`, options?.demo ?? false, options?.objectKind)
    set((s) => {
      const next = { projects: [...s.projects, p], activeId: p.id }
      saveToStorage(next.projects, next.activeId)
      return next
    })
    return p.id
  },

  renameProject: (id, name) =>
    set((s) => {
      const next = {
        projects: s.projects.map((p) =>
          p.id === id ? { ...p, name, updatedAt: Date.now() } : p
        ),
      }
      saveToStorage(next.projects, s.activeId)
      return next
    }),

  deleteProject: (id) => {
    // If the active project is the one being deleted, its own in-flight
    // edit is moot (it's about to be discarded) — but if a DIFFERENT
    // project is being deleted while the active one has a pending edit,
    // that edit must still be flushed first. Flushing BEFORE this set() call
    // (rather than from inside the updater) matters: saveSnapshot's own
    // set() would otherwise run nested inside this one and get clobbered
    // when this updater's returned `projects` (computed from the stale `s`
    // closure captured before the flush) overwrites it right after.
    if (get().activeId !== id) flushPendingAutosave((d) => get().saveSnapshot(d))
    set((s) => {
      const remaining = s.projects.filter((p) => p.id !== id)
      let activeId = s.activeId
      if (activeId === id) {
        activeId = remaining[0]?.id ?? null
      }
      saveToStorage(remaining, activeId)
      return { projects: remaining, activeId }
    })
  },

  switchTo: (id) => {
    if (!get().projects.some((p) => p.id === id)) return
    flushPendingAutosave((d) => get().saveSnapshot(d))
    set((s) => {
      saveToStorage(s.projects, id)
      return { activeId: id }
    })
  },

  saveSnapshot: (data) =>
    set((s) => {
      const next = {
        projects: s.projects.map((p) =>
          p.id === data.id
            ? {
                ...p,
                deck: data.deck,
                items: data.items,
                manualPlacements: data.manualPlacements,
                pinnedPlacementsByTrip: data.pinnedPlacementsByTrip,
                separationRules: data.separationRules,
                mode: data.mode,
                sortStrategy: data.sortStrategy,
                globalRotation: data.globalRotation,
                showFreeSpace: data.showFreeSpace,
                showGrid: data.showGrid,
                showLabels: data.showLabels,
                showCargoContents: data.showCargoContents,
                updatedAt: Date.now(),
              }
            : p
        ),
      }
      saveToStorage(next.projects, s.activeId)
      return next
    }),

  duplicateProject: (id) => {
    const src = get().projects.find((p) => p.id === id)
    if (!src) return null
    const now = Date.now()
    // Build mappings oldId -> newId so placements AND lashing points stay
    // linked — placementIdMap covers both manual and pinned placements
    // (a LashingPoint.placementId can reference either), since they share
    // one uuid() namespace and a lashing point doesn't record which kind
    // it's attached to.
    const itemIdMap = new Map<string, string>()
    const placementIdMap = new Map<string, string>()
    const newItems = src.items.map((it) => {
      const newId = uuid()
      itemIdMap.set(it.id, newId)
      return { ...it, id: newId }
    })
    const copy: Project = {
      ...src,
      id: uuid(),
      name: `${src.name} (копия)`,
      createdAt: now,
      updatedAt: now,
      items: newItems,
      manualPlacements: src.manualPlacements.map((m) => {
        const newId = uuid()
        placementIdMap.set(m.id, newId)
        return {
          ...m,
          id: newId,
          itemId: itemIdMap.get(m.itemId) ?? m.itemId,
          // The top-level itemId remap above only touches the placement's
          // OWN nominal identity — a composed placement's constituent
          // itemIds live one level deeper and were still pointing at the
          // ORIGINAL project's item ids until this, exactly the trap
          // flagged in the migration plan (J): silently dangling
          // references into a different project's catalog.
          composition: m.composition?.map((seg) => ({ ...seg, itemId: itemIdMap.get(seg.itemId) ?? seg.itemId })),
        }
      }),
      pinnedPlacementsByTrip: Object.fromEntries(
        Object.entries(src.pinnedPlacementsByTrip).map(([trip, list]) => [
          trip,
          list.map((p) => {
            const newId = uuid()
            placementIdMap.set(p.id, newId)
            return {
              ...p,
              id: newId,
              itemId: itemIdMap.get(p.itemId) ?? p.itemId,
              composition: p.composition?.map((seg) => ({ ...seg, itemId: itemIdMap.get(seg.itemId) ?? seg.itemId })),
            }
          }),
        ])
      ),
      // Without this, lashingPoints[].itemId/.placementId kept pointing at
      // the ORIGINAL project's items/placements — which don't exist in
      // this copy under those ids — leaving every securing arrangement
      // silently orphaned the moment a project was duplicated.
      deck: {
        ...src.deck,
        lashingPoints: src.deck.lashingPoints?.map((lp) => ({
          ...lp,
          itemId: lp.itemId ? itemIdMap.get(lp.itemId) ?? lp.itemId : lp.itemId,
          placementId: lp.placementId ? placementIdMap.get(lp.placementId) ?? lp.placementId : lp.placementId,
        })),
      },
    }
    set((s) => {
      const next = { projects: [...s.projects, copy], activeId: copy.id }
      saveToStorage(next.projects, next.activeId)
      return next
    })
    return copy.id
  },

  importProject: (raw) => {
    // Reject anything that doesn't at least structurally look like a
    // Project — otherwise normalizeProject would happily turn e.g. `{}`
    // into a silently-empty "imported" project instead of failing loudly.
    if (
      typeof raw !== 'object' ||
      raw === null ||
      !Array.isArray((raw as Record<string, unknown>).items) ||
      typeof (raw as Record<string, unknown>).deck !== 'object'
    ) {
      return null
    }
    // Always treat an imported file as a brand-new project: ignore its
    // id/timestamps so it can never collide with (or silently overwrite)
    // a project already saved locally, even if it came from this same app.
    const project = normalizeProject({
      ...(raw as Partial<Project>),
      id: undefined,
      createdAt: undefined,
      updatedAt: undefined,
    })
    set((s) => {
      const next = { projects: [...s.projects, project], activeId: project.id }
      saveToStorage(next.projects, next.activeId)
      return next
    })
    return project.id
  },

  getActive: () => {
    const { projects, activeId } = get()
    return projects.find((p) => p.id === activeId) ?? null
  },
}))
