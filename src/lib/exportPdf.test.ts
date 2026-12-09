// Round 19 (lashing per-segment). buildLashingRequirementRows is the pure,
// composition-aware core of handleExportPdf's (page.tsx) lashing table —
// extracted specifically so it's testable without jsPDF/canvas. Sidebar.tsx
// uses the same underlying segmentLashingInputs + assessLashingRequirement
// combination for its own live verdict blocks; this file is the "PDF" half
// of the mutation gate the review asked for.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { jsPDF } from 'jspdf'
import {
  buildLashingRequirementRows,
  buildPlanPdf,
  buildStabilityPdfBlock,
  CARGO_HEAD_FOR,
  groupLashingRows,
  lashingPlacementsForPlan,
  layOutPlanPdf,
  tripChecks,
  type PlanPdfInput,
  buildSemiSubPdfBlock,
  buildJackUpPdfBlock,
} from './exportPdf'
import { decomposePipePyramid, packMultiTrip, type CargoItem, type PackingResult, type PinnedPlacement, type PlacedItem } from './packing'
import { cargoNumbers, cargoToneForNumber } from './cargoPalette'
import { gatherPlanFacts } from './planFacts'
import { deckForVessel } from './vesselDeck'
import { VESSEL_TEMPLATES } from './vesselTemplates'
import { createDemoItems, DEMO_DECK, type DeckConfig } from '@/store/calculator'
import { evaluateTripStability, type TripStabilityInput } from './stabilityConditions'
import type { VesselStabilityData } from './stability'
import type { LashingCatalogItem } from './placementComposition'

const METAL: LashingCatalogItem = { id: 'A', name: 'Труба', category: 'Металлопродукция', weight: 500 }
const GENERAL: LashingCatalogItem = { id: 'B', name: 'Ящик', category: 'Обычный груз', weight: 800 }
const DANGEROUS: LashingCatalogItem = { id: 'C', name: 'Реагент', category: 'Опасный груз', weight: 300 }
const catalog = [METAL, GENERAL, DANGEROUS]

describe('buildLashingRequirementRows', () => {
  it('dormancy: an uncomposed placement produces exactly one row, byte-for-byte the same shape as before Round 19', () => {
    const placements = [
      { id: 'p1', itemId: 'A', layers: 2, name: 'Труба стек', lashingWireType: 'wire_19_5_g1zhn_1670' as const, lashingJustification: undefined },
    ]
    const { rows, dangerousGoodsNames } = buildLashingRequirementRows(placements, catalog, [])
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe('Труба стек') // no segment suffix — single-segment placement
    expect(rows[0].category).toBe('Металлопродукция')
    expect(rows[0].methodology).toBe('metal-rd')
    expect(dangerousGoodsNames).toHaveLength(0)
  })

  it('[A(metal)x2, B(general)x3]: two independent rows, each with its OWN category/methodology, neither poisons the other', () => {
    const placements = [
      {
        id: 'p1', itemId: 'A', layers: 5, name: 'Смешанный груз',
        composition: [{ itemId: 'A', layers: 2 }, { itemId: 'B', layers: 3 }],
      },
    ]
    const { rows, dangerousGoodsNames } = buildLashingRequirementRows(placements, catalog, [])
    expect(rows).toHaveLength(2)
    const metalRow = rows.find((r) => r.category === 'Металлопродукция')
    const generalRow = rows.find((r) => r.category === 'Обычный груз')
    expect(metalRow?.methodology).toBe('metal-rd')
    expect(generalRow?.methodology).toBe('general')
    expect(metalRow?.name).toBe('Смешанный груз — Труба')
    expect(generalRow?.name).toBe('Смешанный груз — Ящик')
    expect(dangerousGoodsNames).toHaveLength(0)
  })

  it('[A(metal)x2, C(dangerous)x1]: the dangerous segment is excluded as not-applicable, the metal segment is NOT swallowed by it', () => {
    const placements = [
      {
        id: 'p1', itemId: 'A', layers: 3, name: 'Смешанный груз',
        composition: [{ itemId: 'A', layers: 2 }, { itemId: 'C', layers: 1 }],
      },
    ]
    const { rows, dangerousGoodsNames } = buildLashingRequirementRows(placements, catalog, [])
    expect(rows).toHaveLength(1)
    expect(rows[0].category).toBe('Металлопродукция')
    expect(rows[0].methodology).toBe('metal-rd')
    expect(dangerousGoodsNames).toEqual(['Смешанный груз — Реагент'])
  })

  // Mandatory reversed-order scenario from the review: the result must not
  // depend on which constituent happens to be the nominal itemId.
  it('[C(dangerous)x1, A(metal)x2] (REVERSED order): identical result to the forward order — nominal itemId never determines the verdict', () => {
    const placements = [
      {
        id: 'p1', itemId: 'C', layers: 3, name: 'Смешанный груз',
        composition: [{ itemId: 'C', layers: 1 }, { itemId: 'A', layers: 2 }],
      },
    ]
    const { rows, dangerousGoodsNames } = buildLashingRequirementRows(placements, catalog, [])
    expect(rows).toHaveLength(1)
    expect(rows[0].category).toBe('Металлопродукция')
    expect(rows[0].methodology).toBe('metal-rd')
    expect(dangerousGoodsNames).toEqual(['Смешанный груз — Реагент'])
  })

  it('attachedCount, wireLabel and justification are SHARED (placement-level) across every row of the same composed placement, never split/duplicated differently', () => {
    const placements = [
      {
        id: 'p1', itemId: 'A', layers: 5, name: 'Смешанный груз',
        composition: [{ itemId: 'A', layers: 2 }, { itemId: 'B', layers: 3 }],
        lashingWireType: 'wire_19_5_g1zhn_1670' as const,
        lashingJustification: 'закреплено по проекту №42',
      },
    ]
    const points = [{ placementId: 'p1' }, { placementId: 'p1' }, { placementId: 'other' }]
    const { rows } = buildLashingRequirementRows(placements, catalog, points)
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row.attachedCount).toBe(2) // only the 2 points belonging to p1, shared across both rows
      expect(row.justification).toBe('закреплено по проекту №42')
      expect(row.wireLabel).toBeTruthy()
    }
  })

  it('multiple placements: each keeps its own rows independent, no cross-placement leakage', () => {
    const placements = [
      { id: 'p1', itemId: 'A', layers: 2, name: 'Труба' },
      {
        id: 'p2', itemId: 'B', layers: 4, name: 'Смешанный',
        composition: [{ itemId: 'B', layers: 3 }, { itemId: 'C', layers: 1 }],
      },
    ]
    const { rows, dangerousGoodsNames } = buildLashingRequirementRows(placements, catalog, [])
    expect(rows).toHaveLength(2) // p1's single row + p2's general row (p2's dangerous segment excluded)
    expect(rows.some((r) => r.name === 'Труба')).toBe(true)
    expect(rows.some((r) => r.name === 'Смешанный — Ящик')).toBe(true)
    expect(dangerousGoodsNames).toEqual(['Смешанный — Реагент'])
  })
})

// Phase 0, L16: in auto mode the lashing table took only pinned stacks, so
// cargo the packer placed by itself fell out of it; the cargo table showed
// one trip without saying which.
describe('groupLashingRows', () => {
  const row = (name: string, required: number, attached: number, justification?: string) => ({
    name, requiredCount: required, attachedCount: attached, wireLabel: 'Канат', category: 'Металлопродукция', methodology: 'metal-rd' as const, justification,
  })

  it('takes the stacks of one cargo together, summing what they need and have', () => {
    const rows = groupLashingRows([row('Труба', 2, 2), row('Ящик', 1, 0), row('Труба', 3, 1, 'по чертежу')])
    expect(rows).toEqual([
      { ...row('Труба', 5, 3, 'по чертежу'), stacks: 2 },
      { ...row('Ящик', 1, 0), stacks: 1 },
    ])
  })

  it('keeps a reason only for stacks short of points, each once', () => {
    const rows = groupLashingRows([row('Труба', 2, 2, 'лишнее'), row('Труба', 2, 0, 'А'), row('Труба', 2, 0, 'А'), row('Труба', 2, 1, 'Б')])
    expect(rows[0].justification).toBe('А; Б')
  })
})

describe('lashingPlacementsForPlan', () => {
  const stack = (itemId: string, x: number, stackedCount: number): PlacedItem => ({
    itemId, name: itemId === 'A' ? 'Труба' : 'Ящик', x, y: 1, width: 1, length: 1, height: 1,
    layers: stackedCount, stackedCount, rotated: false, color: '#000', index: 0,
  })
  const trip = (placed: PlacedItem[]): PackingResult => ({
    placed, unplaced: [], quarantined: [], breakdown: [], requestedCount: 0, placedCount: 0,
    totalArea: 100, usedArea: 0, freeArea: 100, utilization: 0, totalWeight: 0, maxStackHeight: 0, deckWidth: 10, deckLength: 10,
  })
  const pin: PinnedPlacement = {
    id: 'pin-1', itemId: 'A', name: 'Труба', x: 1, y: 1, width: 1, length: 1, layers: 2, rotated: false, color: '#000',
    lashingWireType: 'wire_19_5_g1zhn_1670', lashingJustification: 'Принайтовлено к соседнему',
  }

  it('auto mode takes every placed stack of every trip, pinned or not', () => {
    const list = lashingPlacementsForPlan('auto', [], [trip([stack('A', 1, 2), stack('B', 3, 1)]), trip([stack('A', 1, 3)])], { 0: [pin] })
    expect(list).toHaveLength(3)
    expect(list[0]).toMatchObject({ id: 'pin-1', layers: 2, lashingJustification: 'Принайтовлено к соседнему' })
    expect(new Set(list.map((p) => p.id)).size).toBe(3)
  })

  it('a stack the packer placed by itself gets its lashing row', () => {
    const { rows } = buildLashingRequirementRows(lashingPlacementsForPlan('auto', [], [trip([stack('A', 1, 2)])], {}), catalog, [])
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe('Труба')
  })

  it('manual mode takes the hand-placed stacks, except a quarantined one', () => {
    const manual = [
      { id: 'm1', itemId: 'A', name: 'Труба', x: 1, y: 1, width: 1, length: 1, layers: 1, rotated: false, color: '#000' },
      { id: 'm2', itemId: 'A', name: 'Труба', x: 3, y: 1, width: 1, length: 1, layers: 1, rotated: false, color: '#000', malformed: { invalidComposition: true as const } },
    ]
    expect(lashingPlacementsForPlan('manual', manual, [], { 0: [pin] }).map((p) => p.id)).toEqual(['m1'])
  })
})

// Spec 11: what goes on the sheets — one per trip, then the totals.
describe('buildPlanPdf', () => {
  let n = 0
  const genId = () => `id-${++n}`
  const date = new Date('2026-10-30T09:15:00Z')

  function input(deck: DeckConfig, items: CargoItem[], over: Partial<PlanPdfInput> = {}): PlanPdfInput {
    const trips = packMultiTrip(deck.width, deck.length, items, {
      gap: deck.gap,
      boardOffset: deck.boardOffset,
      clearance: deck.clearance,
      unit: deck.unit,
      maxTotalWeightKg: deck.maxDeckCargoT !== undefined ? deck.maxDeckCargoT * 1000 : undefined,
    }).filter((t) => t.placedCount > 0)
    const facts = gatherPlanFacts({ mode: 'auto', trips, pinnedPlacementsByTrip: {}, manualPlacements: [], items, deck, separationRules: [] })
    return {
      projectName: 'Рейс на Сабетту',
      deck,
      items,
      mode: 'auto',
      trips,
      manualPlacements: [],
      pinnedPlacementsByTrip: {},
      facts,
      numbers: cargoNumbers(items),
      date,
      ...over,
    }
  }

  // Spec 2026-11-06, 8: a platform's PDF is one sheet «План палубы» — the
  // deck after the supply run, each cargo's status, the cargo leaving listed
  // under it — with no lashing and no vessel stability.
  it('makes a platform\'s plan: its name, «План палубы», statuses and the cargo leaving', () => {
    const deck = { ...DEMO_DECK, objectKind: 'fixed', platformName: 'МСП-2', maxDeckCargoT: 300 } as DeckConfig
    const items: CargoItem[] = [
      { id: 'a', name: 'Контейнер', width: 2.44, length: 6.06, height: 2.59, quantity: 2, color: '#000', allowRotation: true, weight: 5000, platformStatus: 'onboard' },
      { id: 'b', name: 'Паллета', width: 1.2, length: 0.8, height: 1.5, quantity: 4, color: '#000', allowRotation: true, weight: 500 },
      { id: 'c', name: 'Бочки', width: 1.2, length: 1.2, height: 1, quantity: 3, color: '#000', allowRotation: true, weight: 1000, platformStatus: 'outgoing' },
    ]
    const onDeck = items.filter((it) => it.platformStatus !== 'outgoing')
    // The list numbers every cargo, the one leaving too.
    const model = buildPlanPdf({ ...input(deck, onDeck), items, numbers: cargoNumbers(items) })
    expect(model.platform).toBe(true)
    expect(model.vessel).toBe('Стационарная платформа «МСП-2»')
    const sheet = model.trips[0]
    expect(sheet.title).toBe('План палубы')
    expect(sheet.cargo.map((r) => r.cells[1])).toEqual(['Контейнер · на борту', 'Паллета · приход', 'Отгрузка — не на плане', 'Бочки'])
    expect(sheet.cargo.at(-1)!.cells).toEqual(['3', 'Бочки', '3', '1.2×1.2×1', '1', '3', '—', '—'])
    expect(sheet.cargoTotal[1]).toBe('Итого на палубе')
    expect(sheet.weight.text).toBe('Груз на палубе: 12 т из 300 т — допускаемая нагрузка')
    expect(sheet.stability.only).toBe('Стационарная платформа: остойчивость не считается')
    expect(sheet.lashing.rows).toEqual([])
    expect(sheet.checks.map((c) => c.title)).not.toContain('Крепление')
  })

  // Revision 2026-11-06: a pile's «Ярусов» is its rows, as the plan's label
  // says, not the pipes in it.
  it('gives a pile of pipe its tiers, not its pipes', () => {
    const items: CargoItem[] = [{ id: 'd', name: 'Бурильная труба', width: 0.15, length: 9.5, height: 0.15, quantity: 20, color: '#334155', allowRotation: false, weight: 400, shape: 'cylinder' }]
    const model = buildPlanPdf(input({ ...DEMO_DECK, width: 8, length: 20, clearance: 3 } as DeckConfig, items))
    const [row] = model.trips[0].cargo
    const pipesPerPile = Number(row.cells[2]) / Number(row.cells[7])
    expect(row.cells[6]).toBe(String(decomposePipePyramid(pipesPerPile).length))
    expect(Number(row.cells[6])).toBeLessThan(pipesPerPile)
  })

  it('gives each trip a sheet with its cargo: number, name, count, size, weights, tiers, stacks and the trip\'s total', () => {
    const items = createDemoItems(genId)
    const model = buildPlanPdf(input({ ...DEMO_DECK } as DeckConfig, items))
    expect(model.trips).toHaveLength(1)
    const sheet = model.trips[0]
    expect(sheet.title).toBe('Рейс 1 из 1')
    expect(CARGO_HEAD_FOR('м')).toEqual(['№', 'Груз', 'Кол-во, шт', 'Вдоль×поперёк×выс., м', 'Вес ед., т', 'Вес всего, т', 'Ярусов', 'Штабелей'])
    expect(sheet.cargo.map((r) => r.cells)).toEqual([
      ['1', 'Контейнер 20ft', '4', '2.44×6.06×2.59', '2.2', '8.8', '1', '4'],
      ['2', 'Паллета EUR', '12', '0.8×1.2×1.5', '0.5', '6', '1', '12'],
      ['3', 'Ящик', '6', '1×1.5×1', '0.3', '1.8', '1', '6'],
    ])
    expect(sheet.cargo.map((r) => r.tone)).toEqual([cargoToneForNumber(1), cargoToneForNumber(2), cargoToneForNumber(3)])
    expect(sheet.cargoTotal).toEqual(['', 'Итого по рейсу', '22', '', '', '16.6', '', '22'])
    expect(model.fileName).toBe('deckload-рейс-на-сабетту-2026-10-30.pdf')
  })

  it('names the library vessel with its IMO, or the deck when it is the user\'s own', () => {
    const items = createDemoItems(genId)
    expect(buildPlanPdf(input({ ...DEMO_DECK } as DeckConfig, items)).vessel).toBe('Своя палуба 8 × 20 м')
    const tpl = VESSEL_TEMPLATES[0]
    const model = buildPlanPdf(input(deckForVessel(tpl, { ...DEMO_DECK } as DeckConfig), items))
    expect(model.vessel).toBe(tpl.label)
    expect(model.vessel).toMatch(/IMO \d{7}/)
  })

  it('sums the trip up: the weight against the vessel\'s limit, the area, its checks in words', () => {
    const items = createDemoItems(genId)
    const sheet = buildPlanPdf(input({ ...DEMO_DECK, maxDeckCargoT: 10 } as DeckConfig, items)).trips[0]
    expect(sheet.weight.text).toMatch(/^Вес груза: [\d.]+ т из 10 т — лимит судна$/)
    expect(sheet.area).toMatch(/^Загрузка площади: \d+% — занято [\d.]+ из 160 м²$/)
    expect(sheet.checks.map((c) => c.title)).toEqual(['Вместимость и рейсы', 'Вес палубы', 'Зоны т/м²', 'Ограничения палубы', 'Сепарация', 'Крепление', 'Остойчивость'])
    // The sheet the crew gets says the deck's obstacles weren't checked.
    expect(sheet.checks.find((c) => c.title === 'Ограничения палубы')).toMatchObject({ status: 'none', detail: 'Не сверены с палубой' })
    expect(sheet.checks.find((c) => c.title === 'Остойчивость')).toMatchObject({ status: 'none', word: 'не проверялось', detail: 'Нет данных судна' })
    expect(sheet.stability.only).toBe('Остойчивость не рассчитывалась: нет данных судна')
    const unlimited = buildPlanPdf(input({ ...DEMO_DECK } as DeckConfig, items)).trips[0]
    expect(unlimited.weight).toEqual({ text: 'Вес груза: 16.6 т — лимит судна не задан', over: false })
  })

  it('judges each trip on its own sheet, and lists every trip on the totals sheet with the operation\'s lashing', () => {
    const items: CargoItem[] = [
      { id: genId(), name: 'Труба', width: 1, length: 1, height: 1, quantity: 30, color: '#000', allowRotation: true, weight: 500, category: 'Металлопродукция' },
    ]
    const model = buildPlanPdf(input({ ...DEMO_DECK, width: 4, length: 4, clearance: 0 } as DeckConfig, items))
    expect(model.trips.length).toBeGreaterThan(1)
    expect(model.trips.map((t) => t.title)).toEqual(model.trips.map((_, i) => `Рейс ${i + 1} из ${model.trips.length}`))
    // How the cargo goes into trips is the plan's matter, the same on every sheet.
    for (const t of model.trips) expect(t.checks[0]).toMatchObject({ title: 'Вместимость и рейсы', status: 'ok' })
    expect(model.totals.rows.map((r) => r[0])).toEqual(model.trips.map((_, i) => `Рейс ${i + 1}`))
    expect(model.totals.total.slice(0, 3)).toEqual(['Всего', '30', '15'])
    // Each stack's lashing on its trip's sheet; all of them for the operation,
    // one row for the one cargo.
    expect(model.trips.reduce((n, t) => n + t.lashing.rows.reduce((m, r) => m + r.stacks, 0), 0)).toBe(30)
    expect(model.totals.lashing.rows).toHaveLength(1)
    expect(model.totals.lashing.rows[0]).toMatchObject({ name: 'Труба', stacks: 30 })
  })

  it('a trip\'s overloaded zone is that trip\'s error, not the others\'', () => {
    const facts = {
      mode: 'auto' as const,
      totalUnits: 2,
      unplacedUnits: 0,
      trips: [
        { weightKg: 1000, overloadedZones: 1, separationViolations: 0 },
        { weightKg: 1000, overloadedZones: 0, separationViolations: 0 },
      ],
      zoneCount: 1,
      separationRuleCount: 0,
      lashing: { securedStacks: 0, shortStacks: 0, dangerousGoodsStacks: 0 },
      hasVessel: false,
      attention: { malformed: 0, legacyUnknown: 0, rejectedPins: 0, manualConflicts: 0 },
    }
    expect(tripChecks(facts, 0).find((c) => c.id === 'zones')?.status).toBe('error')
    expect(tripChecks(facts, 1).find((c) => c.id === 'zones')?.status).toBe('ok')
  })

  // Spec 2026-12-02: the deck's obstacles on a sheet of their own, for the
  // crew to check on board.
  it('adds a sheet of the deck\'s obstacles, numbered, with where each is, its size, height and distance', () => {
    const items = createDemoItems(genId)
    expect(buildPlanPdf(input({ ...DEMO_DECK } as DeckConfig, items)).deckSheet).toBeUndefined()
    const deck = {
      ...DEMO_DECK,
      deckForwardIsPositiveY: false,
      restrictionZones: [
        { id: 'c', name: 'Кран', shapeType: 'rect', x: 1, y: 2, width: 2, length: 3, kind: 'crane', height: 4, margin: 0.5 },
        { id: 'o', name: 'Старое', shapeType: 'oval', x: 5, y: 10, width: 1, length: 1 },
      ],
    } as DeckConfig
    const sheet = buildPlanPdf(input(deck, items)).deckSheet!
    expect(sheet.head).toEqual(['№', 'Препятствие', 'Тип', 'От кормы, м', 'От левого борта, м', 'Вдоль×поперёк, м', 'Высота, м', 'Запас, м'])
    // The bow at the deck's low end: the crane's aft end is 15 m from the stern.
    expect(sheet.rows).toEqual([
      ['1', 'Кран', 'Кран', '15', '1', '3×2', '4', '0.5'],
      ['2', 'Старое', '—', '9', '5', '1×1', '—', '—'],
    ])
    expect(sheet).toMatchObject({ survey: 'Ограничения палубы: не сверены с палубой', surveyOk: false })
    // Each obstacle by its number on the drawing, no names.
    const texts = sheet.drawing.shapes.flatMap((s) => (s.kind === 'text' ? [s.text] : []))
    expect(texts).toEqual(expect.arrayContaining(['1', '2']))
    expect(texts).not.toContain('Кран')
  })

  // Spec 2026-12-02 §5: a crane's reach on every plan, on the deck only, and
  // what it lifts written by it; its chart on the deck sheet.
  it('draws a crane\'s reach on the deck only, writes what it lifts by it, and lists its chart on the deck sheet', () => {
    const items = createDemoItems(genId)
    const deck = {
      ...DEMO_DECK,
      restrictionZones: [
        { id: 'c', name: 'Кран', shapeType: 'rect', x: 3, y: 9, width: 2, length: 2, kind: 'crane', liftChart: [{ radius: 3, swl: 20 }, { radius: 6, swl: 2.5 }], rigging: 0.4 },
        { id: 'k', name: 'Без таблицы', shapeType: 'rect', x: 0, y: 0, width: 1, length: 1, kind: 'crane' },
      ],
    } as DeckConfig
    // Packed round the cranes, as the app packs.
    const trips = packMultiTrip(deck.width, deck.length, items, { gap: deck.gap, boardOffset: deck.boardOffset, unit: deck.unit, restrictionZones: deck.restrictionZones })
    const facts = gatherPlanFacts({ mode: 'auto', trips, pinnedPlacementsByTrip: {}, manualPlacements: [], items, deck, separationRules: [] })
    const model = buildPlanPdf(input(deck, items, { trips, facts }))
    const plan = model.trips[0].drawing
    // The 6 m round about the crane's axis (4, 10) crosses the 8 m deck's
    // sides: dashes, every one on the deck.
    const dashes = plan.shapes.filter((s) => s.kind === 'line' && s.stroke.width === 0.9 && !s.stroke.dash)
    expect(dashes.length).toBeGreaterThan(10)
    // Its least radius, 3 m, dotted — all of it on the deck.
    const dots = plan.shapes.filter((s) => s.kind === 'line' && s.stroke.width === 0.6)
    expect(dots.length).toBeGreaterThan(10)
    const d = plan.deck
    for (const s of [...dashes, ...dots])
      if (s.kind === 'line')
        for (const p of [s.from, s.to]) expect(p.x >= d.x - 0.02 && p.x <= d.x + d.w + 0.02 && p.y >= d.y - 0.02 && p.y <= d.y + d.h + 0.02).toBe(true)
    const texts = (shapes: typeof plan.shapes) => shapes.flatMap((s) => (s.kind === 'text' ? [s.text] : []))
    expect(texts(plan.shapes)).toContain('Кран · 20 т на 3 м … 2.5 т на 6 м')
    // The deck sheet numbers its obstacles: no name by the crane.
    const sheet = model.deckSheet!
    expect(texts(sheet.drawing.shapes)).toContain('20 т на 3 м … 2.5 т на 6 м')
    expect(sheet.cranes).toEqual(['№ 1 «Кран»: грузоподъёмность по вылету 3 м — 20 т; 6 м — 2.5 т; такелаж 0.4 т.'])
  })

  // Spec 2026-12-09: over the deck, its height is the room under it, and
  // nothing is kept clear round it.
  it('gives an obstacle over the deck its room on the sheet, no distance', () => {
    const items = createDemoItems(genId)
    const deck = {
      ...DEMO_DECK,
      restrictionZones: [{ id: 'w', name: 'Мосток', shapeType: 'rect', x: 0, y: 2, width: 2, length: 10, kind: 'overhead', height: 2.5, margin: 0.5 }],
    } as DeckConfig
    expect(buildPlanPdf(input(deck, items)).deckSheet!.rows).toEqual([['1', 'Мосток', 'Над палубой', '2', '0', '10×2', 'просвет 2.5', '—']])
  })

  it('lays the sheets out: a sheet per trip and the totals, each numbered «Лист K из L»', () => {
    const items: CargoItem[] = [
      { id: genId(), name: 'Труба', width: 1, length: 1, height: 1, quantity: 30, color: '#000', allowRotation: true, weight: 500, category: 'Металлопродукция' },
    ]
    const model = buildPlanPdf(input({ ...DEMO_DECK, width: 4, length: 4, clearance: 0 } as DeckConfig, items))
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' })
    const font = (f: string) => readFileSync(`${process.cwd()}/public/fonts/${f}`).toString('base64')
    pdf.addFileToVFS('PTSans-Regular.ttf', font('PTSans-Regular.ttf'))
    pdf.addFont('PTSans-Regular.ttf', 'PTSans', 'normal')
    pdf.addFileToVFS('PTSans-Bold.ttf', font('PTSans-Bold.ttf'))
    pdf.addFont('PTSans-Bold.ttf', 'PTSans', 'bold')
    layOutPlanPdf(pdf, model, CARGO_HEAD_FOR('м'))
    expect(pdf.getNumberOfPages()).toBeGreaterThanOrEqual(model.trips.length + 1)
    // With obstacles on the deck, one sheet more, after the totals.
    const withObstacles = buildPlanPdf(
      input({ ...DEMO_DECK, width: 4, length: 4, clearance: 0, restrictionZones: [{ id: 'c', name: 'Кран', shapeType: 'rect', x: 0, y: 0, width: 1, length: 1 }] } as DeckConfig, items)
    )
    const pdf2 = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' })
    pdf2.addFileToVFS('PTSans-Regular.ttf', font('PTSans-Regular.ttf'))
    pdf2.addFont('PTSans-Regular.ttf', 'PTSans', 'normal')
    pdf2.addFileToVFS('PTSans-Bold.ttf', font('PTSans-Bold.ttf'))
    pdf2.addFont('PTSans-Bold.ttf', 'PTSans', 'bold')
    layOutPlanPdf(pdf2, withObstacles, CARGO_HEAD_FOR('м'))
    expect(pdf2.getNumberOfPages()).toBe(pdf.getNumberOfPages() + 1)
  })
})

// Stage 2a (spec 2026-10-24, 7): the «Остойчивость» block of the PDF.
describe('buildSemiSubPdfBlock', () => {
  it('gives VDL and KG in operation and on the way to survival, marked as an estimate', () => {
    const block = buildSemiSubPdfBlock({
      netT: 500,
      momentTm: 0,
      vdlAfterT: 4_500,
      vdlMaxOperatingT: 5_000,
      vdlMaxSurvivalT: 4_600,
      kgOperatingM: 20.36,
      kgOperatingMaxM: 20.9,
      kgSurvivalM: 22.58,
      kgSurvivalMaxM: 22.5,
      checks: [{ id: 'semi-ballast', title: 'Балласт', status: 'ok', detail: 'После рейса 8500 т · в шторм 3500 т' }],
    })
    expect(block.head).toEqual(['Режим', 'VDL, т', 'Предел VDL, т', 'KG, м', 'Допустимый KG, м', 'Итог'])
    expect(block.rows).toEqual([
      ['В работе', '4500', '5000', '20.36', '20.90', 'в пределах'],
      ['При уходе в шторм', '4500', '4600', '22.58', '22.50', 'превышено'],
    ])
    expect(block.verdicts).toEqual(['ok', 'error'])
    expect(block.verdictColumn).toBe(5)
    expect(block.notes.at(-1)).toBe('Оценка для планирования. Окончательно считает бортовой компьютер установки.')
    expect(buildSemiSubPdfBlock(undefined).only).toBe('ППБУ: VDL и KG не рассчитывались')
  })

  // Audit 2026-11-07: cargo arriving without a weight is in no figure.
  it('passes no mode while some cargo arriving has no weight, and says so', () => {
    const block = buildSemiSubPdfBlock({
      netT: 0,
      momentTm: 0,
      vdlAfterT: 4_000,
      vdlMaxOperatingT: 5_000,
      vdlMaxSurvivalT: 4_600,
      kgOperatingM: 20,
      kgOperatingMaxM: 21,
      kgSurvivalM: 21.5,
      kgSurvivalMaxM: 23,
      checks: [],
      unweighed: 3,
    })
    expect(block.verdicts).toEqual(['warn', 'warn'])
    expect(block.rows.map((r) => r.at(-1))).toEqual(['не проверено', 'не проверено'])
    expect(block.notes).toContain('Груз без веса не учтён: 3 ед. — задайте вес, иначе VDL и KG занижены.')
  })
})

describe('buildJackUpPdfBlock', () => {
  it('on its legs, gives each leg before and after the run against the allowable', () => {
    const block = buildJackUpPdfBlock({
      mode: 'elevated',
      netT: 300,
      vdlAfterT: 3_100,
      vdlMaxT: 3_500,
      legs: [
        { id: 'a', name: 'Опора 1', reportT: 4_000, addedT: 112.5, afterT: 4_112.5 },
        { id: 'b', name: 'Опора 2', reportT: 4_000, addedT: 37.5, afterT: 4_037.5 },
      ],
      maxLegLoadT: 4_100,
      checks: [{ id: 'jack-vdl', title: 'VDL', status: 'ok', detail: 'на опорах 3100 т при допустимом 3500 т' }],
    })
    expect(block.rows).toEqual([
      ['Опора 1', '4000', '113', '4113', '4100', 'превышено'],
      ['Опора 2', '4000', '38', '4038', '4100', 'в пределах'],
    ])
    expect(block.verdicts).toEqual(['error', 'ok'])
    expect(block.notes[0]).toBe('VDL: на опорах 3100 т при допустимом 3500 т.')
    expect(block.notes.at(-1)).toBe('Оценка для планирования. Окончательно считает бортовой компьютер установки.')
  })

  it('afloat, gives the draught, VDL and KG in one line', () => {
    const block = buildJackUpPdfBlock({ mode: 'afloat', netT: 300, draftAfterM: 4.15, maxDraftM: 4.5, vdlAfterT: 2_300, vdlMaxT: 2_500, kgAfterM: 11.86, kgMaxM: 12.35, checks: [] })
    expect(block.rows).toEqual([['На плаву', '4.15', '4.50', '2300', '2500', '11.86', '12.35', 'в пределах']])
    expect(block.verdictColumn).toBe(7)
    expect(buildJackUpPdfBlock(undefined).only).toBe('СПБУ: VDL и нагрузки не рассчитывались')
  })
})

describe('buildStabilityPdfBlock', () => {
  // 1000 t lightship at KG 5, KM 8 at 1000–3000 t; 500 t of ballast at
  // departure and 100 t at arrival, low down; a 100 t box on the deck at the
  // LCB — no list, no trim. Departure 1600 t, KG 3.875, GM 4.125, draught
  // 3.2 m; arrival 1200 t, GM 3.167, draught 2.4 m.
  const vessel = (over: Partial<VesselStabilityData> = {}): VesselStabilityData => ({
    particulars: { lengthBpp: 60, breadth: 14, lightshipWeightKg: 1_000_000, lightshipKG: 5, lightshipLCG: 30, lightshipTCG: 0, longitudinalOrigin: 'aft-perpendicular' },
    hydrostatics: {
      points: [
        { displacementKg: 1_000_000, draftM: 2, KM: 8, LCB: 30, LCF: 30, MTC: 50 },
        { displacementKg: 3_000_000, draftM: 6, KM: 8, LCB: 30, LCF: 30, MTC: 50 },
      ],
    },
    variableWeights: [{ id: 'b', name: 'Балласт', weightKg: 500_000, vcgM: 1, tcgM: 0, lcgM: 30, freeSurfaceMomentTm: 0 }],
    arrivalWeights: [{ id: 'b', name: 'Балласт', weightKg: 100_000, vcgM: 1, tcgM: 0, lcgM: 30, freeSurfaceMomentTm: 0 }],
    limit: { kind: 'min-gm-by-draft', rows: [{ arg: 2, value: 1 }, { arg: 6, value: 1 }], source: 'Информация об остойчивости, табл. 5' },
    ...over,
  })
  const box: CargoItem = { id: 'box', name: 'Ящик', width: 2, length: 2, height: 2, quantity: 1, color: '#000', allowRotation: true, weight: 100_000 }
  const evaluate = (v: VesselStabilityData) => {
    const input: TripStabilityInput = {
      vessel: v,
      shipFrame: { originOffsetFromCenterlineM: 0, originOffsetFromMidshipsM: 30, heightAboveBaselineM: 6 },
      deck: { width: 10, length: 20, unit: 'm' },
      deckForwardIsPositiveY: true,
      placements: [{ itemId: 'box', x: 4, y: 9, width: 2, length: 2, height: 2, layers: 1, weight: 100_000 }],
      items: [box],
      icing: false,
    }
    return evaluateTripStability(input)
  }

  it('is one line without the vessel\'s data or its hydrostatics', () => {
    expect(buildStabilityPdfBlock(undefined, undefined)).toMatchObject({ only: 'Остойчивость не рассчитывалась: нет данных судна', rows: [] })
    const noHydro = vessel({ hydrostatics: { points: [] } })
    expect(buildStabilityPdfBlock(evaluate(noHydro), noHydro)).toMatchObject({ only: 'Остойчивость не рассчитывалась: нет гидростатики судна' })
  })

  it('gives departure and arrival a row each, the verdict in words', () => {
    const v = vessel()
    const block = buildStabilityPdfBlock(evaluate(v), v)
    expect(block.title).toBe('Остойчивость')
    expect(block.head).toEqual(['Состояние', 'Водоизм., т', 'Осадка ср. / нос / корма, м', 'Крен, °', 'Дифферент, м', 'GM, м', 'Предел GM, м', 'Вода в трубах, т', 'Лёд, т', 'Итог'])
    expect(block.rows).toEqual([
      ['Отход', '1600', '3.20 / 3.20 / 3.20', '0', '0', '4.13', '1.00', '0', '—', 'выполнено'],
      ['Приход', '1200', '2.40 / 2.40 / 2.40', '0', '0', '3.17', '1.00', '0', '—', 'выполнено'],
    ])
    expect(block.verdicts).toEqual(['ok', 'ok'])
    expect(block.notes[0]).toBe('Предел по формуляру: мин. GM по осадке, 2 строки. Источник: Информация об остойчивости, табл. 5.')
    expect(block.notes.at(-2)).toBe('Оценка по введённым данным. Не заменяет одобренную Информацию об остойчивости и прибор загрузки судна.')
    expect(block.notes.at(-1)).toMatch(/^Не проверяется: критерий погоды/)
  })

  it('says why stability wasn\'t worked out though the vessel\'s data is there', () => {
    const v = vessel()
    expect(buildStabilityPdfBlock(undefined, v, 'Не задана высота палубы над килем').only).toBe(
      'Остойчивость не рассчитывалась: не задана высота палубы над килем — без неё груз на палубе не посчитать'
    )
    expect(buildStabilityPdfBlock(undefined, v).only).toBe('Остойчивость не рассчитывалась: нет гидростатики судна')
  })

  it('says when there is no limit, and gives the reasons with what they mean', () => {
    const v = vessel({ limit: undefined, arrivalWeights: [] })
    const block = buildStabilityPdfBlock(evaluate(v), v)
    expect(block.title).toBe('Остойчивость')
    expect(block.rows.map((r) => r[6])).toEqual(['—', '—'])
    expect(block.notes.slice(0, 2)).toEqual([
      'Предел по формуляру не задан — проверено только по общему минимуму GM 0.15 м.',
      'Нужна проверка: предел по формуляру не задан.',
    ])
  })

  it('stars the numbers read off the edge of the hydrostatic table, and turns a KG limit into GM', () => {
    const v = vessel({
      hydrostatics: { points: [{ displacementKg: 1_000_000, draftM: 2, KM: 8 }] },
      limit: { kind: 'max-kg-by-displacement', rows: [{ arg: 1_000_000, value: 6 }, { arg: 2_000_000, value: 6 }] },
    })
    const block = buildStabilityPdfBlock(evaluate(v), v)
    // Departure: GM 8 − 3.875, against KM 8 − KG 6 = 2.
    expect(block.rows[0].slice(1, 7)).toEqual(['*1600', '*2.00 / — / —', '*0', '*—', '*4.13', '2.00'])
    expect(block.notes).toContain('* Водоизмещение вне таблицы гидростатики: число взято по её крайней строке, это оценка.')
    // A reason of one state says which.
    const failing = vessel({ limit: { kind: 'min-gm-by-draft', rows: [{ arg: 2, value: 3.5 }, { arg: 6, value: 3.5 }] } })
    expect(buildStabilityPdfBlock(evaluate(failing), failing).notes).toContain('Не выполнено (приход): GM 3.17 м ниже предела 3.50 м при осадке 2.40 м.')
    expect(block.notes[0]).toBe('Предел по формуляру: макс. KG по водоизмещению, в таблице пересчитан в GM как KM − KG предельный, 2 строки.')
  })
})
