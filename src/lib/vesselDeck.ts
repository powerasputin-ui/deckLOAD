// What applying a library vessel does to a deck (spec 8.1). It replaces what
// belongs to the vessel — the deck's size, outline and obstacles, its stack
// height and cargo limits, its stability data, frame and bow — drops what was
// tied to the old deck — the photo, load zones, sockets, lashing points and
// marks — and keeps the calculation's own settings: units, gaps, the voyage's
// conditions. The vessel's figures are in metres; they come over in the
// deck's unit. Pure, so the dialog can say what goes before anything does.
import type { DeckConfig } from '@/store/calculator'
import type { LoadZone, RestrictionZone } from './packing'
import { convertLength } from './units'
import { pluralRu } from './utils'
import { appliedVesselOf } from './vesselLibrary'
import type { VesselTemplate } from './vesselTemplates'

export function deckForVessel(tpl: VesselTemplate, current: DeckConfig): DeckConfig {
  const len = (m: number) => convertLength(m, 'm', current.unit)
  const point = (p: { x: number; y: number }) => ({ x: len(p.x), y: len(p.y) })
  const zone = (z: RestrictionZone): RestrictionZone => ({
    ...z,
    x: len(z.x),
    y: len(z.y),
    width: len(z.width),
    length: len(z.length),
    ...(z.outline ? { outline: z.outline.map(point) } : {}),
    ...(z.height !== undefined ? { height: len(z.height) } : {}),
    ...(z.margin !== undefined ? { margin: len(z.margin) } : {}),
    // A crane's chart: its radii are lengths, its loads tonnes.
    ...(z.liftChart ? { liftChart: z.liftChart.map((r) => ({ ...r, radius: len(r.radius) })) } : {}),
  })
  return {
    // The library entry says what the deck is of: a vessel, or a platform
    // the user saved (the library offers an entry only to a calculation of
    // its own kind).
    ...(tpl.objectKind && tpl.objectKind !== 'vessel' ? { objectKind: tpl.objectKind } : {}),
    // A semi-submersible's modes and ballast come with it; the daily report
    // is the calculation's own, to be entered for the day.
    ...(tpl.semiSub ? { semiSub: { ...tpl.semiSub, report: {}, transfers: [] } } : {}),
    ...(tpl.jackUp ? { jackUp: { ...tpl.jackUp, mode: 'elevated' as const, report: { legLoadsT: {} }, transfers: [] } } : {}),
    unit: current.unit,
    gap: current.gap,
    boardOffset: current.boardOffset,
    vesselMotion: current.vesselMotion,
    icing: current.icing,
    width: len(tpl.deck.width),
    length: len(tpl.deck.length),
    outline: tpl.deck.outline?.map(point),
    restrictionZones: tpl.restrictionZones?.map(zone),
    // Its obstacles' survey comes with them: the check holds for the deck
    // it was made on (deckSurvey.ts), in metres, whatever the unit.
    survey: tpl.survey,
    // A vessel saved from a calculation brings its load zones along.
    loadZones: tpl.loadZones?.map((z: LoadZone): LoadZone => ({ ...z, x: len(z.x), y: len(z.y), width: len(z.width), length: len(z.length) })),
    // The vessel's own approved figures bind as soon as it is applied — the
    // library already promises them: a stack no higher than allowed, no more
    // cargo than the deck takes.
    clearance: tpl.limits?.maxStackHeightM !== undefined ? len(tpl.limits.maxStackHeightM) : 0,
    maxDeckCargoT: tpl.limits?.maxDeckCargoT,
    tenFootContainerCapacity: tpl.limits?.tenFootContainerCapacity,
    vessel: tpl.vessel,
    shipFrame: tpl.shipFrame,
    deckForwardIsPositiveY: tpl.deckForwardIsPositiveY,
    vesselTemplateId: tpl.id,
    vesselInfo: appliedVesselOf(tpl),
    // A new vessel's deck strength is chosen anew when its sources disagree.
    deckStrengthChoiceTPerM2: undefined,
  }
}

// What the old deck loses, in words for the dialog: «фото палубы»,
// «2 зоны нагрузки», «12 закреплений»… The positions are the current mode's:
// the pins of every trip, or the stacks placed by hand.
export function deckForVesselDrops(current: DeckConfig, positions: { mode: 'auto' | 'manual'; count: number }): string[] {
  const count = (n: number, one: string, few: string, many: string) => (n > 0 ? [`${n} ${pluralRu(n, one, few, many)}`] : [])
  return [
    ...(current.backgroundImage ? ['фото палубы'] : []),
    ...count(current.loadZones?.length ?? 0, 'зона нагрузки', 'зоны нагрузки', 'зон нагрузки'),
    ...count(current.powerSockets?.length ?? 0, 'розетка', 'розетки', 'розеток'),
    ...count(current.lashingPoints?.length ?? 0, 'точка крепления', 'точки крепления', 'точек крепления'),
    ...count(current.annotations?.length ?? 0, 'метка', 'метки', 'меток'),
    ...(positions.mode === 'auto'
      ? count(positions.count, 'закрепление', 'закрепления', 'закреплений')
      : count(positions.count, 'ручная позиция', 'ручные позиции', 'ручных позиций')),
  ]
}

// A calculation still called what it was called at birth («Расчёт 3») takes
// the vessel's name.
export function isDefaultCalculationName(name: string): boolean {
  return /^Расчёт \d+$/.test(name.trim())
}
