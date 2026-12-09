import { describe, it, expect } from 'vitest'
import {
  craneCandidates,
  craneLabel,
  cranesOf,
  cranesUnsaid,
  fmtLiftT,
  heaviestUnitT,
  liftAt,
  liftChartOf,
  liftReachOf,
  liftRing,
  liftsAt,
  swlAt,
  type Crane,
  type LiftRating,
} from './cranes'
import { packDeck, type CargoItem, type RestrictionZone } from './packing'
import { buildChecks, checkDetails } from './checks'
import { gatherPlanFacts } from './planFacts'
import { autoPlacementKey } from './stackSelection'
import { vesselFromDeck } from './vesselLibrary'
import { deckForVessel } from './vesselDeck'
import { normalizeProject } from '@/store/projects'
import { useCalculator, DEMO_DECK, type DeckConfig } from '@/store/calculator'

// Spec 2026-12-02 §5: a crane's load chart — the load it takes at each
// radius — and its rigging. Cargo goes only where a crane lifts it, and
// «Проверки» says of every stack whether one does.

const CHART: LiftRating[] = [
  { radius: 1, swl: 20 },
  { radius: 3, swl: 10 },
  { radius: 6, swl: 3 },
]
// A crane on a 20 × 1 deck's port end: its pedestal the first metre, its
// axis 0.5 in. A unit's middle at x + 0.5 is x out from it.
const craneZone = (over: Partial<RestrictionZone> = {}): RestrictionZone => ({
  id: 'k',
  name: 'Кран 1',
  shapeType: 'rect',
  x: 0,
  y: 0,
  width: 1,
  length: 1,
  kind: 'crane',
  liftChart: CHART,
  ...over,
})
const crane = (over: Partial<Crane> = {}): Crane => ({ id: 'k', name: 'Кран 1', x: 0, y: 0, chart: CHART, ...over })
const unit = (over: Partial<CargoItem> = {}): CargoItem => ({
  id: 'a',
  name: 'Ящик',
  width: 1,
  length: 1,
  height: 1,
  quantity: 1,
  maxLayers: 1,
  color: '#000',
  allowRotation: false,
  weight: 8000,
  ...over,
})
const middles = (r: { placed: { x: number; width: number }[] }) => r.placed.map((p) => p.x + p.width / 2).sort((a, b) => a - b)

describe('a load chart, read as crane manuals have it read', () => {
  it('keeps lines of a radius and a load, by radius out; a radius twice keeps the lower load', () => {
    expect(
      liftChartOf([
        { radius: 6, swl: 3 },
        { radius: 1, swl: 20 },
        { radius: 6, swl: 2.5 },
        { radius: -1, swl: 5 },
        { radius: 4, swl: 0 },
        { radius: Number.NaN, swl: 3 },
      ])
    ).toEqual([
      { radius: 1, swl: 20 },
      { radius: 6, swl: 2.5 },
    ])
    expect(liftChartOf(undefined)).toEqual([])
  })

  it('between two lines takes the next one out — never a figure between them; nearer than the first or past the last, nothing', () => {
    expect(swlAt(CHART, 1)).toBe(20)
    expect(swlAt(CHART, 2)).toBe(10)
    expect(swlAt(CHART, 3)).toBe(10)
    expect(swlAt(CHART, 3.01)).toBe(3)
    expect(swlAt(CHART, 6)).toBe(3)
    expect(swlAt(CHART, 6.01)).toBeNull()
    expect(swlAt(CHART, 0.99)).toBeNull()
    expect(swlAt(CHART, Number.NaN)).toBeNull()
    expect(swlAt([], 2)).toBeNull()
  })

  it('a chart rising outwards: between its lines, the lower of the two', () => {
    const rising = [
      { radius: 2, swl: 5 },
      { radius: 4, swl: 8 },
    ]
    expect(swlAt(rising, 3)).toBe(5)
    expect(swlAt(rising, 4)).toBe(8)
  })

  it('round the crane, where a unit is lifted with the rigging: from the first line that takes it to the last', () => {
    const c = crane({ rigging: 1 })
    expect(liftRing(c, 8)).toEqual({ min: 1, max: 3 })
    expect(liftRing(c, 2)).toEqual({ min: 1, max: 6 })
    expect(liftRing(c, 19.5)).toBeNull()
    expect(liftRing(crane({ chart: [{ radius: 2, swl: 5 }, { radius: 4, swl: 8 }] }), 6)).toEqual({ min: 4, max: 4 })
    expect(liftReachOf([c], 8)).toBe(3)
    expect(liftReachOf([c, crane({ id: 'k2', chart: [{ radius: 10, swl: 9 }] })], 8)).toBe(10)
    expect(liftReachOf([c], 30)).toBe(-1)
  })

  it('a lift at a point: the crane with the most to spare; with none, the one in reach taking most, then the nearest', () => {
    const port = crane({ name: 'Левый' })
    const starboard = crane({ id: 'k2', name: 'Правый', x: 10, chart: [{ radius: 5, swl: 14 }, { radius: 8, swl: 12 }], rigging: 0.5 })
    expect(liftsAt([port], { x: 3, y: 0 }, 10)).toBe(true)
    expect(liftsAt([port], { x: 3, y: 0 }, 10.01)).toBe(false)
    // The rigging is on the hook too.
    expect(liftsAt([crane({ rigging: 0.5 })], { x: 3, y: 0 }, 9.5)).toBe(true)
    expect(liftsAt([crane({ rigging: 0.5 })], { x: 3, y: 0 }, 9.6)).toBe(false)
    // At 3 m from the port crane (10 t) and 7 m from the starboard one (12 t, 0.5 rigging).
    expect(liftAt([port, starboard], { x: 3, y: 0 }, 8)).toMatchObject({ ok: true, crane: { name: 'Правый' }, radius: 7, swl: 12, hook: 8.5 })
    expect(liftAt([port, starboard], { x: 3, y: 0 }, 13)).toMatchObject({ ok: false, crane: { name: 'Правый' }, swl: 12, hook: 13.5 })
    expect(liftAt([port], { x: 9, y: 0 }, 1)).toMatchObject({ ok: false, swl: null, radius: 9 })
    // Nearer than its least radius, a crane doesn't lift either.
    expect(liftAt([starboard], { x: 6, y: 0 }, 1)).toMatchObject({ ok: false, swl: null, radius: 4 })
    expect(liftAt([], { x: 0, y: 0 }, 1)).toBeNull()
  })

  it('a stack lifts its heaviest unit — a mixed stack\'s of all its parts; none with a unit of no weight given', () => {
    const items = [
      { id: 'a', weight: 2000 },
      { id: 'b', weight: 5500 },
      { id: 'c', weight: 0 },
    ]
    expect(heaviestUnitT({ itemId: 'a', layers: 3 }, items)).toBe(2)
    // The heaviest part wherever it is in the stack.
    expect(heaviestUnitT({ itemId: 'b', layers: 3, composition: [{ itemId: 'b', layers: 2 }, { itemId: 'a', layers: 1 }] }, items)).toBe(5.5)
    expect(heaviestUnitT({ itemId: 'a', layers: 3, composition: [{ itemId: 'a', layers: 1 }, { itemId: 'b', layers: 2 }] }, items)).toBe(5.5)
    expect(heaviestUnitT({ itemId: 'c', layers: 1 }, items)).toBeUndefined()
    expect(heaviestUnitT({ itemId: 'a', layers: 1, composition: [{ itemId: 'a', layers: 1 }, { itemId: 'x', layers: 1 }] }, items)).toBeUndefined()
    expect(fmtLiftT(10.004)).toBe('10.004')
    expect(craneLabel(crane(), 'м')).toBe('Кран 1 · 20 т на 1 м … 3 т на 6 м')
    expect(craneLabel(crane({ chart: [{ radius: 4, swl: 2 }] }), 'фут', false)).toBe('2 т на 4 фут')
    expect(fmtLiftT(12.5)).toBe('12.5')
  })

  it('a deck\'s cranes: those with a chart, at the obstacle\'s middle; the rest named', () => {
    const zones = [
      craneZone({ x: 2, y: 4, width: 2, length: 2, rigging: Number.NaN }),
      craneZone({ id: 'k2', name: 'Кран 2', liftChart: undefined }),
      craneZone({ id: 'k3', name: 'Кран 3', rigging: 0.4 }),
      craneZone({ id: 'h', name: 'Люк', kind: 'hatch' }),
    ]
    expect(cranesOf(zones)).toEqual([
      { id: 'k', name: 'Кран 1', x: 3, y: 5, chart: CHART },
      { id: 'k3', name: 'Кран 3', x: 0.5, y: 0.5, chart: CHART, rigging: 0.4 },
    ])
    expect(cranesUnsaid(zones)).toEqual({ uncharted: ['Кран 2'], noRigging: ['Кран 1'] })
  })

  it('offers a place in a free rect where its far side is under the hook, though its corner is out of reach', () => {
    const c = crane({ x: 19.5, y: 0.5 })
    const offered = craneCandidates([{ x: 0, y: 0, width: 19, height: 1 }], [c], 8, [[1, 1]])
    const lifted = offered.filter((r) => liftsAt([c], { x: r.x + 0.5, y: r.y + 0.5 }, 8))
    expect(lifted.length).toBeGreaterThan(0)
    for (const r of offered) expect(r.x >= 0 && r.x + r.width <= 19 + 1e-9 && r.width >= 1 - 1e-9).toBe(true)
    // A unit no crane takes is offered nothing.
    expect(craneCandidates([{ x: 0, y: 0, width: 19, height: 1 }], [c], 25, [[1, 1]])).toEqual([])
  })
})

describe('the packer with a crane\'s chart given', () => {
  it('stands a unit only where a crane lifts it', () => {
    const r = packDeck(20, 1, [unit({ quantity: 3 })], { restrictionZones: [craneZone()] })
    // 8 t: from 1 m out to 3 m (10 t there).
    expect(middles(r)).toEqual([1.5, 2.5, 3.5])
    // Without the chart, as before: from the deck's end.
    const plain = packDeck(20, 1, [unit({ quantity: 3 })], { restrictionZones: [craneZone({ liftChart: undefined })] })
    expect(plain.placedCount).toBe(3)
  })

  it('the rigging narrows where a unit goes: 8 t with 2.5 t of rigging only where the crane takes 10.5 t', () => {
    const r = packDeck(20, 1, [unit({ quantity: 3 })], { restrictionZones: [craneZone({ rigging: 2.5 })] })
    expect(middles(r)).toEqual([1.5])
    expect(r.unplaced.map((u) => u.reason)).toEqual(['Нет места там, где кран поднимет этот вес (2 ед.)'])
  })

  it('a unit heavier than any crane lifts — with the rigging — is «кран не поднимет», with the figures', () => {
    const r = packDeck(20, 1, [unit({ quantity: 2, weight: 19800 })], { restrictionZones: [craneZone({ rigging: 0.5 })] })
    expect(r.placed).toHaveLength(0)
    expect(r.unplaced.map((u) => u.reason)).toEqual(['Кран не поднимет: подъём 20.3 т, наибольшая грузоподъёмность 20 т (2 ед.)'])
  })

  it('with the deck free only out of reach, the rest is «нет места там, где кран поднимет»', () => {
    const r = packDeck(20, 1, [unit({ quantity: 5 })], { restrictionZones: [craneZone()] })
    expect(r.placedCount).toBe(3)
    expect(r.unplaced.map((u) => u.reason)).toEqual(['Нет места там, где кран поднимет этот вес (2 ед.)'])
  })

  it('stands the units it restricts most first: the heavy ones near the crane, the light further out', () => {
    // Listed first, the light boxes would take the 8 t units' places.
    const light = unit({ id: 'l', name: 'Лёгкий', weight: 2000, quantity: 3 })
    const heavy = unit({ id: 'h', name: 'Тяжёлый', quantity: 3 })
    const r = packDeck(20, 1, [light, heavy], { restrictionZones: [craneZone()] })
    expect(r.placedCount).toBe(6)
    expect(middles({ placed: r.placed.filter((p) => p.itemId === 'h') })).toEqual([1.5, 2.5, 3.5])
  })

  it('finds the deck under the hook off a free rect\'s corner', () => {
    // The crane at the deck's far end: every free rect's corner is 19 m off.
    const r = packDeck(20, 1, [unit({ quantity: 3, weight: 5000 })], { restrictionZones: [craneZone({ x: 19 })] })
    expect(middles(r)).toEqual([16.5, 17.5, 18.5])
  })

  it('where a crane lifts it only under a walkway too low for it, it is «выше просвета»', () => {
    const walkway: RestrictionZone = { id: 'w', name: 'Мосток', shapeType: 'rect', x: 1, y: 0, width: 5, length: 1, kind: 'overhead', height: 0.5 }
    const r = packDeck(20, 1, [unit({ quantity: 2 })], { restrictionZones: [craneZone(), walkway] })
    expect(r.unplaced.map((u) => u.reason)).toEqual(['Выше просвета под «Мосток» (2 ед.)'])
  })

  it('a pin out of reach stands — the user put it there; «Проверки» says so', () => {
    const pin = { id: 'p', itemId: 'a', name: 'Ящик', x: 10, y: 0, width: 1, length: 1, layers: 1, rotated: false, color: '#000' }
    const r = packDeck(20, 1, [unit()], { restrictionZones: [craneZone()], pinned: [pin] })
    expect(r.placed.map((p) => p.x)).toEqual([10])
  })
})

describe('«Краны» among the checks', () => {
  const deckWith = (zones: RestrictionZone[], over: Partial<DeckConfig> = {}): DeckConfig => ({
    ...(DEMO_DECK as DeckConfig),
    width: 20,
    length: 1,
    gap: 0,
    boardOffset: 0,
    restrictionZones: zones,
    ...over,
  })
  // The trip packed with no chart — the stacks anywhere — read on a deck
  // with one.
  const checkOf = (deck: DeckConfig, items: CargoItem[]) => {
    const trip = packDeck(20, 1, items, { restrictionZones: deck.restrictionZones?.map((z) => ({ ...z, liftChart: undefined })) })
    const facts = gatherPlanFacts({ mode: 'auto', trips: [trip], pinnedPlacementsByTrip: {}, manualPlacements: [], items, deck, separationRules: [] })
    return { trip, check: buildChecks(facts).find((c) => c.id === 'cranes'), details: checkDetails(facts, 'cranes') }
  }

  it('a vessel\'s crane with no chart is only an obstacle: no check', () => {
    expect(checkOf(deckWith([craneZone({ liftChart: undefined })]), [unit()]).check).toBeUndefined()
  })

  it('a platform\'s crane with no chart leaves the lift unchecked: «—», no tick', () => {
    const { check, details } = checkOf(deckWith([craneZone({ liftChart: undefined })], { objectKind: 'jack-up' }), [unit()])
    expect(check).toMatchObject({ status: 'none', detail: 'Не задана грузоподъёмность по вылету — подъём не проверен', target: 'vessel', targetStep: 'obstacles' })
    expect(details.lines).toEqual([{ status: 'info', text: '«Кран 1»: не задана грузоподъёмность по вылету' }])
  })

  it('✓ when a crane lifts every stack where it stands, with the rigging given', () => {
    const { check } = checkOf(deckWith([craneZone({ rigging: 0.5 })]), [unit({ quantity: 2, weight: 4000 })])
    expect(check).toMatchObject({ status: 'ok', detail: 'Все штабели в грузоподъёмности кранов' })
  })

  it('⚠ with no rigging given, and with cargo of no weight: the lift is worked out short', () => {
    const { check, details } = checkOf(deckWith([craneZone(), craneZone({ id: 'k2', name: 'Кран 2', x: 19, liftChart: undefined })]), [
      unit({ weight: 4000 }),
      unit({ id: 'b', name: 'Без веса', weight: undefined }),
    ])
    expect(check).toMatchObject({ status: 'warn', detail: 'Не задан вес такелажа: «Кран 1» · вес не задан: 1 штабель' })
    expect(details.lines).toEqual([
      { status: 'warn', text: '«Без веса»: вес не задан — подъём не проверен' },
      { status: 'warn', text: '«Кран 1»: не задан вес такелажа — подъём считается без него' },
      { status: 'info', text: '«Кран 2»: нет таблицы грузоподъёмности — груз ставится только в зону кранов с таблицей' },
    ])
  })

  it('✕ for a stack out of reach or over the load at its radius: which crane, how far, what it takes — and the stack lit up', () => {
    // Packed with no chart: 8 t from 1 m out, 4 t beyond.
    const { trip, check, details } = checkOf(deckWith([craneZone({ rigging: 0 })]), [
      unit({ quantity: 4 }),
      unit({ id: 'f', name: 'Далеко', weight: 1000, quantity: 3 }),
    ])
    expect(middles(trip)).toEqual([1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5])
    expect(check).toMatchObject({ status: 'error', detail: 'Кран не поднимет: 2 штабеля' })
    expect(details.lines).toEqual([
      { status: 'error', text: '«Ящик»: подъём 8 т, «Кран 1» на вылете 4 м берёт 3 т' },
      { status: 'error', text: '«Далеко»: вне досягаемости — «Кран 1» на вылете 7 м, достаёт от 1 до 6 м' },
    ])
    const lit = [...(details.stacks.get(0) ?? [])]
    const at = (x: number) => autoPlacementKey(trip.placed.find((p) => p.x === x)!)
    expect(lit.sort()).toEqual([at(4), at(7)].sort())
  })
})

describe('a crane\'s chart kept and carried', () => {
  it('a saved file keeps its lines as typed and its rigging; nonsense is dropped', () => {
    const p = normalizeProject({
      id: 'p',
      name: 'p',
      deck: {
        ...(DEMO_DECK as DeckConfig),
        restrictionZones: [
          craneZone({ liftChart: [{ radius: 6, swl: 3 }, { radius: 1, swl: 20 }, { radius: 'x', swl: 2 } as never, null as never], rigging: 0.4 }),
          craneZone({ id: 'k2', liftChart: 'много' as never, rigging: -1 }),
        ],
      },
      items: [],
    } as never)
    expect(p.deck.restrictionZones![0]).toMatchObject({ liftChart: [{ radius: 6, swl: 3 }, { radius: 1, swl: 20 }], rigging: 0.4 })
    expect(p.deck.restrictionZones![1]).not.toHaveProperty('liftChart')
    expect(p.deck.restrictionZones![1]).not.toHaveProperty('rigging')
  })

  it('a change of unit takes its radii along; tonnes stay tonnes', () => {
    useCalculator.setState({ deck: { ...(DEMO_DECK as DeckConfig), unit: 'm', restrictionZones: [craneZone({ rigging: 0.4 })] } })
    useCalculator.getState().setUnit('cm')
    expect(useCalculator.getState().deck.restrictionZones![0]).toMatchObject({
      liftChart: [
        { radius: 100, swl: 20 },
        { radius: 300, swl: 10 },
        { radius: 600, swl: 3 },
      ],
      rigging: 0.4,
    })
  })

  it('the vessel library keeps it in metres, and gives it back in the deck\'s unit', () => {
    const deck: DeckConfig = { ...(DEMO_DECK as DeckConfig), unit: 'cm', width: 800, length: 2000, restrictionZones: [craneZone({ liftChart: [{ radius: 300, swl: 10 }] })] }
    const saved = vesselFromDeck(deck, { id: 'v', label: 'Судно', note: '' })
    expect(saved.restrictionZones![0].liftChart).toEqual([{ radius: 3, swl: 10 }])
    const applied = deckForVessel(saved, { ...(DEMO_DECK as DeckConfig), unit: 'm' })
    expect(applied.restrictionZones![0].liftChart).toEqual([{ radius: 3, swl: 10 }])
    const inCm = deckForVessel(saved, { ...(DEMO_DECK as DeckConfig), unit: 'cm' })
    expect(inCm.restrictionZones![0].liftChart![0].radius).toBeCloseTo(300)
  })
})
