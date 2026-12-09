// The checks of a calculation (spec 8.4) and their statuses: ✓ fine, ⚠ a
// warning, ✕ an error, «—» not checked for lack of data. Built from facts the
// app has already worked out (planFacts.ts) — nothing here calculates, it
// only says what each fact means for the plan. The status line counts ✕ and
// ⚠ from this list (8.3), the «Проверки» tab carries the same counts, and the
// section lists it.
//
// The checks cover the whole plan, every trip: an overloaded zone on trip 2
// is the plan's problem while trip 1 is on screen. A detail names the trips
// when there is more than one.
import type { LoadingState } from './stability'
import { NO_DECK_HEIGHT, NO_HYDROSTATICS, prefixedReason } from './stabilityConditions'
import { fmtNumber, fmtTonnes, pluralRu } from './utils'
import type { SectionId } from './workflow'
import type { VesselStepId } from './vesselSteps'
import type { SemiSubCheckId, SemiSubResult } from './semiSub'
import type { JackUpCheckId, JackUpResult } from './jackUp'
import { deckSurveyLine, type DeckSurveyState } from './deckSurvey'
import { fmtLiftT } from './cranes'

export type CheckStatus = 'ok' | 'warn' | 'error' | 'none'

export type CheckId = 'capacity' | 'deck-weight' | 'zones' | 'deck-survey' | 'cranes' | 'separation' | 'lashing' | 'stability' | 'attention' | SemiSubCheckId | JackUpCheckId

export interface Check {
  id: CheckId
  title: string
  status: CheckStatus
  // What it found, in one line.
  detail: string
  // Every reason, one line each, when there are several to list (the
  // stability check's, by trips and states — spec 2026-10-24, 5).
  lines?: { status: 'warn' | 'error'; text: string }[]
  // Where its settings are (8.4, «Где настройки»): a section, or the
  // stability workspace in the deck's place.
  target: SectionId | 'stability'
  // The block of «Судно» that opens with it.
  targetStep?: VesselStepId
}

// One trip's stability by the booklet check (stabilityConditions.ts); a
// trip has none when the vessel's data can't give it (no hydrostatics).
export interface TripStability {
  verdict: 'ok' | 'warn' | 'error'
  // The reasons for ✕ and ⚠, each with the states it holds in.
  reasons: { status: 'warn' | 'error'; text: string; states: LoadingState[] }[]
}

export interface TripFacts {
  weightKg: number
  overloadedZones: number
  // Stacks pressing on the deck harder than the zone under them allows
  // (computeFootprintPressures): a zone's average can hide a heavy stack on
  // a small footprint.
  overPressureStacks?: number
  // The trip's stacks with lashing points attached (the plan counts its own
  // in PlanFacts.lashing): the PDF judges each trip on its sheet.
  securedStacks?: number
  separationViolations: number
  stability?: TripStability
  // Why stability isn't worked out though the vessel's data is there
  // (stabilityMissing): no hydrostatics, or no deck height under cargo.
  stabilityMissing?: string
  // Units on the trip with no weight given: the weight and the zones read
  // them as nothing.
  weightlessUnits?: number
  // What the checks found, stack by stack — the counts above, itemised.
  found?: TripFindings
}

// A stack the checks name: the key the deck finds it by (autoPlacementKey)
// and its cargo's name.
export interface StackRef {
  key: string
  name: string
}

// What the checks found on one trip (8.4: a click on a check says what is
// wrong and lights up the stacks at fault).
export interface TripFindings {
  // Zones over their limit by their average load, with the stacks in them.
  zones: { label: string; densityTPerM2: number; limitTPerM2: number; stacks: StackRef[] }[]
  pressure: { stack: StackRef; pressureTPerM2: number; limitTPerM2: number }[]
  // Pairs closer than a separation rule allows, in the deck's unit.
  separation: { a: StackRef; b: StackRef; distance: number; minDistance: number }[]
  // Secured stacks short of securing: fewer points than required with no
  // justification written, or the force balance failing.
  lashingShort: { stack: StackRef; required: number; attached: number; balanceFails: boolean }[]
  // Secured stacks whose balance of forces isn't worked out for lack of a
  // figure (CSS Code, annex 13: the vessel's speed, GM…), and which.
  lashingUnchecked?: { stack: StackRef; reason: string }[]
  dangerousGoods: StackRef[]
  // «Требуют внимания», on the deck…
  unknownMakeup: { stack: StackRef; recordId: string }[]
  conflicts: { stack: StackRef; recordId: string; reason: string }[]
  // …and off it.
  rejectedPins: { recordId: string; name: string; reason: string }[]
  quarantined: { recordId: string; name: string }[]
  // Stacks no crane lifts where they stand (cranes.ts): the heaviest unit
  // with the rigging, t, against the crane that comes nearest to lifting
  // it — the radius to it, in the deck's unit, and what it takes there
  // (null: out of its reach); and stacks with a unit of no weight given,
  // whose lift isn't checked.
  craneShort?: { stack: StackRef; hookT: number; crane: string; radius: number; swl: number | null; reach: { min: number; max: number } }[]
  craneUnweighed?: StackRef[]
}

export interface PlanFacts {
  mode: 'auto' | 'manual'
  // A platform's plan (spec 2026-11-06, 6): one deck after the supply run,
  // no trips, no lashing check, no vessel stability.
  platform?: boolean
  // A semi-submersible's VDL, KG and ballast against its manual (spec
  // 2026-11-06, 7.3) — in place of a vessel's stability.
  semiSub?: SemiSubResult
  // A self-elevating unit's VDL and, afloat, its KG and draught, elevated,
  // its leg loads (spec 2026-11-06, 11.4).
  jackUp?: JackUpResult
  totalUnits: number
  // Auto mode: units no trip can take. Manual mode: units not placed yet.
  unplacedUnits: number
  trips: TripFacts[]
  maxDeckCargoT?: number
  zoneCount: number
  // A library vessel's deck strength, when it needs attention: not chosen
  // yet, or chosen but the zone over the whole deck that carries it is gone.
  deckStrength?: 'pending' | 'unchecked'
  separationRuleCount: number
  // The deck's obstacles and whether someone checked them against the deck
  // (deckSurvey.ts, spec 2026-12-02).
  deckSurvey?: {
    state: DeckSurveyState
    obstacles: number
    // Obstacles given no kind (drawn before kinds, or not since), and with
    // no height given.
    untyped: number
    noHeight: number
    // Obstacles over the deck with no room under them given, by name: cargo
    // under them isn't held to a height (spec 2026-12-09).
    noRoom?: string[]
  }
  // The deck's cranes (cranes.ts, spec 2026-12-02 §5) — when one has a load
  // chart, or on a platform, where cargo comes aboard by crane: how many
  // have a chart; those with none, and those with one but no rigging given,
  // by name.
  cranes?: { charted: number; uncharted: string[]; noRigging: string[] }
  lashing: {
    // Stacks with lashing points attached, and those of them short of
    // securing: the force balance fails, or fewer points than the required
    // count with no justification written.
    securedStacks: number
    shortStacks: number
    // Of them, those whose balance of forces fails (CSS Code, annex 13).
    balanceFailStacks?: number
    // Secured stacks whose balance isn't worked out for lack of data, and
    // the first one's reason.
    uncheckedStacks?: number
    uncheckedReason?: string
    // Stacks holding dangerous goods: their securing and segregation follow
    // the IMDG Code, which the app doesn't calculate.
    dangerousGoodsStacks: number
  }
  hasVessel: boolean
  // The cargo no trip takes (auto) or not placed yet (manual), with why.
  unfit?: { name: string; reason: string }[]
  // A library vessel's 10-foot container capacity, against each trip's
  // 10-foot units (informational: the figure holds for a full load of pipe).
  tenFoot?: { capacity: number; byTrip: number[] }
  // The deck's unit, for distances.
  unitLabel?: string
  // Cases that need the user's decision (8.4, «Требуют внимания»).
  attention: {
    // Stacks whose data couldn't be read; they aren't on the deck.
    malformed: number
    // Stacks merged before compositions were kept: what they hold is unknown.
    legacyUnknown: number
    // Locked positions the packer can't use: off the deck, in an obstacle…
    rejectedPins: number
    // Manual stacks standing where they may not.
    manualConflicts: number
  }
}

const stacksWord = (n: number) => pluralRu(n, 'штабель', 'штабеля', 'штабелей')
// «без веса не учтено 3 ед.» — the units of a trip whose weight isn't given.
const weightlessWords = (n: number) => `без веса не учтено ${n} ед.`

export function buildChecks(f: PlanFacts): Check[] {
  const multiTrip = f.trips.length > 1
  // The trips (1-based) where something holds.
  const tripsWhere = (holds: (t: TripFacts) => boolean) => f.trips.flatMap((t, i) => (holds(t) ? [i + 1] : []))
  // « (рейс 2)», « (рейсы 1, 3)» — only when there is more than one trip.
  const onTrips = (trips: number[]) =>
    multiTrip && trips.length > 0 ? ` (${trips.length === 1 ? 'рейс' : 'рейсы'} ${trips.join(', ')})` : ''

  const checks: Check[] = []

  // Вместимость и рейсы.
  {
    const base = { id: 'capacity' as const, title: f.platform ? 'Вместимость' : 'Вместимость и рейсы', target: 'placement' as const }
    if (f.totalUnits === 0) checks.push({ ...base, status: 'none', detail: 'Груза нет' })
    else if (f.unplacedUnits > 0 && f.mode === 'auto')
      checks.push({ ...base, status: 'error', detail: `${f.unplacedUnits} ед. не помещаются ${f.platform ? 'на палубу' : 'ни в один рейс'}` })
    else if (f.unplacedUnits > 0) checks.push({ ...base, status: 'warn', detail: `Не размещено ${f.unplacedUnits} ед.` })
    else
      checks.push({
        ...base,
        status: 'ok',
        detail: multiTrip
          ? `Всё размещено за ${f.trips.length} ${pluralRu(f.trips.length, 'рейс', 'рейса', 'рейсов')}`
          : 'Всё размещено',
      })
  }

  // Вес палубы.
  {
    const base = { id: 'deck-weight' as const, title: f.platform ? 'Нагрузка на палубу' : 'Вес палубы', target: 'vessel' as const, targetStep: 'card' as const }
    const limit = f.maxDeckCargoT
    if (limit === undefined) checks.push({ ...base, status: 'none', detail: 'Лимит не задан' })
    else {
      const heaviest = Math.max(0, ...f.trips.map((t) => t.weightKg))
      const over = tripsWhere((t) => t.weightKg / 1000 > limit + 1e-9)
      // Cargo with no weight weighs nothing here: the total under the limit
      // is no pass while some of it isn't counted.
      const weightless = Math.max(0, ...f.trips.map((t) => t.weightlessUnits ?? 0))
      checks.push({
        ...base,
        status: over.length > 0 ? 'error' : weightless > 0 ? 'warn' : 'ok',
        detail: `${fmtTonnes(heaviest)} из ${limit} т${onTrips(over)}${weightless > 0 ? ` · ${weightlessWords(weightless)}` : ''}`,
      })
    }
  }

  // Зоны т/м².
  {
    // The deck strength left to choose is chosen on the vessel's card.
    const base = { id: 'zones' as const, title: 'Зоны т/м²', target: 'vessel' as const, targetStep: f.deckStrength === 'pending' ? ('card' as const) : ('zones' as const) }
    const overloaded = tripsWhere((t) => t.overloadedZones > 0)
    const pressed = tripsWhere((t) => (t.overPressureStacks ?? 0) > 0)
    if (overloaded.length > 0 || pressed.length > 0) {
      const most = Math.max(...f.trips.map((t) => t.overloadedZones))
      const mostPressed = Math.max(...f.trips.map((t) => t.overPressureStacks ?? 0))
      const parts = [
        overloaded.length > 0 && `Перегружено зон: ${most}${onTrips(overloaded)}`,
        pressed.length > 0 && `Давление под грузом выше лимита: ${mostPressed} ${stacksWord(mostPressed)}${onTrips(pressed)}`,
      ].filter((p): p is string => !!p)
      checks.push({ ...base, status: 'error', detail: parts.join(' · ') })
    } else if (f.deckStrength === 'pending')
      checks.push({ ...base, status: 'warn', detail: 'Не выбран лимит прочности палубы' })
    else if (f.deckStrength === 'unchecked')
      checks.push({ ...base, status: 'warn', detail: 'Нет зоны на всю палубу — прочность не проверяется' })
    else if (f.zoneCount === 0) checks.push({ ...base, status: 'none', detail: 'Зон нет' })
    else {
      const weightless = Math.max(0, ...f.trips.map((t) => t.weightlessUnits ?? 0))
      if (weightless > 0) checks.push({ ...base, status: 'warn', detail: `Зоны в лимите · ${weightlessWords(weightless)}` })
      else checks.push({ ...base, status: 'ok', detail: 'Все зоны в лимите' })
    }
  }

  // Ограничения палубы: no obstacles checked against the deck, no green —
  // nor with the room under one over the deck not given.
  if (f.deckSurvey) {
    const state = f.deckSurvey.state
    const noRoom = f.deckSurvey.noRoom ?? []
    const roomMissing = noRoom.length > 0 ? `не задан просвет под «${noRoom[0]}»${noRoom.length > 1 ? ` и ещё ${noRoom.length - 1}` : ''}` : undefined
    checks.push({
      id: 'deck-survey',
      title: 'Ограничения палубы',
      target: 'vessel',
      targetStep: 'obstacles',
      status: state.status !== 'confirmed' ? 'none' : roomMissing ? 'warn' : 'ok',
      detail: upperFirst(state.status === 'confirmed' && roomMissing ? roomMissing : deckSurveyLine(state)),
    })
  }

  // Краны: with a load chart given, a stack no crane lifts where it stands
  // is an error; no rigging given, or cargo with no weight, a warning — the
  // lift is worked out short. A platform's crane with no chart leaves it
  // unchecked («—»): its cargo comes aboard by crane. A crane drawn with no
  // chart, besides one with, only narrows where cargo goes.
  if (f.cranes) {
    const base = { id: 'cranes' as const, title: 'Краны', target: 'vessel' as const, targetStep: 'obstacles' as const }
    const { charted, noRigging } = f.cranes
    const short = tripsWhere((t) => (t.found?.craneShort?.length ?? 0) > 0)
    const unweighed = Math.max(0, ...f.trips.map((t) => t.found?.craneUnweighed?.length ?? 0))
    if (charted === 0) checks.push({ ...base, status: 'none', detail: 'Не задана грузоподъёмность по вылету — подъём не проверен' })
    else if (short.length > 0) {
      const most = Math.max(...f.trips.map((t) => t.found?.craneShort?.length ?? 0))
      checks.push({ ...base, status: 'error', detail: `Кран не поднимет: ${most} ${stacksWord(most)}${onTrips(short)}` })
    } else {
      const parts = [
        noRigging.length > 0 && `не задан вес такелажа: ${quotedNames(noRigging)}`,
        unweighed > 0 && `вес не задан: ${unweighed} ${stacksWord(unweighed)}`,
      ].filter((p): p is string => !!p)
      checks.push(
        parts.length > 0
          ? { ...base, status: 'warn', detail: upperFirst(parts.join(' · ')) }
          : { ...base, status: 'ok', detail: 'Все штабели в грузоподъёмности кранов' }
      )
    }
  }

  // Сепарация.
  {
    const base = { id: 'separation' as const, title: 'Сепарация', target: 'checks' as const }
    const broken = tripsWhere((t) => t.separationViolations > 0)
    if (f.separationRuleCount === 0) checks.push({ ...base, status: 'none', detail: 'Правил нет' })
    else if (broken.length > 0) {
      const count = f.trips.reduce((sum, t) => sum + t.separationViolations, 0)
      checks.push({ ...base, status: 'error', detail: `Нарушений: ${count}${onTrips(broken)}` })
    } else checks.push({ ...base, status: 'ok', detail: 'Нарушений нет' })
  }

  // Крепление — a vessel's: a platform's motions aren't the norm's. A stack
  // whose lashings don't hold by the balance of forces (CSS Code, annex 13)
  // is an error; fewer points than the norm's count with nothing said, a
  // warning; a balance not worked out for lack of data, «—» (decided
  // 2026-11-07: it said «Крепления хватает» on accelerations at half the
  // annex's, and on cargo with no weight).
  if (!f.platform) {
    const base = { id: 'lashing' as const, title: 'Крепление', target: 'checks' as const }
    const { securedStacks, shortStacks, dangerousGoodsStacks } = f.lashing
    const failing = f.lashing.balanceFailStacks ?? 0
    const unchecked = f.lashing.uncheckedStacks ?? 0
    const parts = [
      failing > 0 && `Не держит по расчёту сил: ${failing} ${stacksWord(failing)}`,
      shortStacks - failing > 0 && `Точек меньше, чем по РД, без обоснования: ${shortStacks - failing} ${stacksWord(shortStacks - failing)}`,
      dangerousGoodsStacks > 0 && 'Опасный груз: крепление и сегрегация — по IMDG Code, отдельно',
      unchecked > 0 && `Силы не проверены: ${unchecked} ${stacksWord(unchecked)} — ${f.lashing.uncheckedReason ?? 'нет данных'}`,
    ].filter((w): w is string => !!w)
    if (failing > 0) checks.push({ ...base, status: 'error', detail: parts.join(' · ') })
    else if (shortStacks > 0 || dangerousGoodsStacks > 0) checks.push({ ...base, status: 'warn', detail: parts.join(' · ') })
    else if (securedStacks === 0) checks.push({ ...base, status: 'none', detail: 'Точки крепления не заданы' })
    else if (unchecked > 0) checks.push({ ...base, status: 'none', detail: parts.join(' · ') })
    else checks.push({ ...base, status: 'ok', detail: `Держит по расчёту сил (CSS Code, прил. 13): ${securedStacks} ${stacksWord(securedStacks)}` })
  }

  // Остойчивость — a vessel's, by its booklet.
  if (!f.platform) {
    const base = { id: 'stability' as const, title: 'Остойчивость', target: 'stability' as const }
    const judged = f.trips.filter((t) => t.stability)
    const worst = judged.some((t) => t.stability!.verdict === 'error') ? 'error' : judged.some((t) => t.stability!.verdict === 'warn') ? 'warn' : 'ok'
    if (!f.hasVessel) checks.push({ ...base, status: 'none', detail: 'Нет данных судна' })
    // The deck's height is the deck's, so it is missing on every trip with
    // cargo — the only trips the plan has.
    else if (f.trips.some((t) => t.stabilityMissing === NO_DECK_HEIGHT))
      checks.push({ ...base, status: 'warn', detail: `${NO_DECK_HEIGHT} — остойчивость с грузом не считается` })
    else if (judged.length === 0) checks.push({ ...base, status: 'none', detail: NO_HYDROSTATICS })
    else if (worst === 'ok') checks.push({ ...base, status: 'ok', detail: 'Выполнено по формуляру' })
    else {
      const lines = stabilityLines(f.trips, multiTrip)
      checks.push({
        ...base,
        status: worst,
        detail: lines.filter((l) => l.status === worst).map((l) => l.text).join(' · '),
        lines,
      })
    }
  }

  // ППБУ: VDL, KG and ballast, in operation and on the way to survival.
  for (const c of f.semiSub?.checks ?? []) checks.push({ ...c, target: 'vessel', targetStep: 'semi-report' })
  // СПБУ: on its legs or afloat.
  for (const c of f.jackUp?.checks ?? []) checks.push({ ...c, target: 'vessel', targetStep: 'jack-report' })

  // Требуют внимания — only when there is something.
  {
    const a = f.attention
    const parts = [
      a.malformed > 0 && `Повреждённые штабели: ${a.malformed}`,
      a.legacyUnknown > 0 && `Штабели с неизвестным составом: ${a.legacyUnknown}`,
      a.rejectedPins > 0 && `Недопустимые закреплённые позиции: ${a.rejectedPins}`,
      a.manualConflicts > 0 && `Штабели там, где стоять нельзя: ${a.manualConflicts}`,
    ].filter((p): p is string => !!p)
    if (parts.length > 0)
      checks.push({ id: 'attention', title: 'Требуют внимания', status: 'error', detail: parts.join(' · '), target: 'checks' })
  }

  return checks
}

// The stability reasons of the plan, errors first, by trips and states:
// «Рейс 2, приход: GM 1.12 м ниже предела…». A reason the same on several
// trips is one line naming them; the trips are named only when there is
// more than one, the state only when the reason holds in one of the two.
function stabilityLines(trips: TripFacts[], multiTrip: boolean): NonNullable<Check['lines']> {
  const STATE: Record<LoadingState, string> = { departure: 'отход', arrival: 'приход' }
  const grouped = new Map<string, { status: 'warn' | 'error'; text: string; states: LoadingState[]; trips: number[] }>()
  trips.forEach((t, i) => {
    for (const r of t.stability?.reasons ?? []) {
      const key = `${r.status}|${r.states.join(',')}|${r.text}`
      const g = grouped.get(key)
      if (g) g.trips.push(i + 1)
      else grouped.set(key, { ...r, trips: [i + 1] })
    }
  })
  return [...grouped.values()]
    .sort((a, b) => (a.status === b.status ? 0 : a.status === 'error' ? -1 : 1))
    .map((g) => {
      const where = [
        multiTrip && `${g.trips.length === 1 ? 'Рейс' : 'Рейсы'} ${g.trips.join(', ')}`,
        g.states.length === 1 && STATE[g.states[0]],
      ].filter((p): p is string => !!p)
      const prefix = where.join(', ')
      return { status: g.status, text: prefixedReason(prefix && prefix[0].toUpperCase() + prefix.slice(1), g.text) }
    })
}

// ✕ and ⚠ in the list, and «—»: a check not made for lack of data (8.4).
// The status line counts only ✕ and ⚠; the «Проверки» tab shows «—» too, so
// a plan with checks left undone gets no tick (decided 2026-11-07).
export function checkCounts(checks: readonly Check[]): { errors: number; warnings: number; unchecked: number } {
  return {
    errors: checks.filter((c) => c.status === 'error').length,
    warnings: checks.filter((c) => c.status === 'warn').length,
    unchecked: checks.filter((c) => c.status === 'none').length,
  }
}

// What «Требуют внимания» offers for a case (8.4), on the placement record
// it is about, on its trip (0-based).
export type CheckAction = {
  kind: 'delete' | 'keep-makeup' | 'unpin' | 'show'
  recordId: string
  trip: number
}

// A line of a check's details (8.4): what is wrong, where.
export interface CheckDetailLine {
  status: 'warn' | 'error' | 'info'
  text: string
  // The trip it is about (0-based) — set only when there is more than one.
  trip?: number
  actions?: CheckAction[]
}

export interface CheckDetails {
  lines: CheckDetailLine[]
  // The stacks at fault on each trip (0-based), by key: the deck lights up
  // those of the open trip.
  stacks: Map<number, Set<string>>
}

// What a check found, itemised, and the stacks it blames — read off the same
// facts the check's status comes from. Stability's reasons are the check's
// own `lines`.
export function checkDetails(f: PlanFacts, id: CheckId): CheckDetails {
  const multiTrip = f.trips.length > 1
  const lines: CheckDetailLine[] = []
  const stacks = new Map<number, Set<string>>()
  const add = (trip: number, status: CheckDetailLine['status'], text: string, ...blamed: StackRef[]) => {
    lines.push(multiTrip ? { status, text, trip } : { status, text })
    blame(trip, blamed)
  }
  // The last line added offers these.
  const offer = (...actions: CheckAction[]) => {
    lines[lines.length - 1].actions = actions
  }
  const blame = (trip: number, blamed: StackRef[]) => {
    if (blamed.length === 0) return
    const set = stacks.get(trip) ?? new Set<string>()
    for (const b of blamed) set.add(b.key)
    stacks.set(trip, set)
  }
  const unit = f.unitLabel ?? 'м'
  f.trips.forEach((t, i) => {
    const found = t.found
    switch (id) {
      case 'capacity':
        if (f.tenFoot) add(i, 'info', `10-футовых контейнеров: ${f.tenFoot.byTrip[i] ?? 0} из ${fmtNumber(f.tenFoot.capacity)}`)
        break
      case 'deck-weight':
        if (f.maxDeckCargoT !== undefined && multiTrip) {
          const over = t.weightKg / 1000 > f.maxDeckCargoT + 1e-9
          add(i, over ? 'error' : 'info', `${fmtTonnes(t.weightKg)} из ${f.maxDeckCargoT} т`)
        }
        break
      case 'zones':
        for (const z of found?.zones ?? [])
          add(i, 'error', `${z.label}: ${fmtNumber(z.densityTPerM2)} из ${fmtNumber(z.limitTPerM2)} т/м²`, ...z.stacks)
        for (const p of found?.pressure ?? [])
          add(i, 'error', `«${p.stack.name}»: под грузом ${fmtNumber(p.pressureTPerM2)} т/м² при лимите ${fmtNumber(p.limitTPerM2)}`, p.stack)
        break
      case 'separation':
        for (const v of found?.separation ?? [])
          add(i, 'error', `«${v.a.name}» и «${v.b.name}»: ${fmtNumber(v.distance)} из ${fmtNumber(v.minDistance)} ${unit}`, v.a, v.b)
        break
      case 'lashing':
        for (const l of found?.lashingShort ?? []) {
          const why = [
            l.attached < l.required && `нужно ${l.required}, задано ${l.attached}`,
            l.balanceFails && 'не держит по расчёту сил',
          ].filter((w): w is string => !!w)
          add(i, l.balanceFails ? 'error' : 'warn', `«${l.stack.name}»: ${why.join('; ')}`, l.stack)
        }
        // Not at fault, so not lit up.
        for (const u of found?.lashingUnchecked ?? []) add(i, 'info', `«${u.stack.name}»: силы не проверены — ${u.reason}`)
        for (const d of found?.dangerousGoods ?? [])
          add(i, 'warn', `«${d.name}»: опасный груз — крепление и сегрегация по IMDG Code`, d)
        break
      case 'cranes':
        for (const c of found?.craneShort ?? []) {
          const where = `«${c.crane}» на вылете ${fmtNumber(c.radius)} ${unit}`
          add(
            i,
            'error',
            c.swl === null
              ? `«${c.stack.name}»: вне досягаемости — ${where}, достаёт от ${fmtNumber(c.reach.min)} до ${fmtNumber(c.reach.max)} ${unit}`
              : `«${c.stack.name}»: подъём ${fmtLiftT(c.hookT)} т, ${where} берёт ${fmtLiftT(c.swl)} т`,
            c.stack
          )
        }
        for (const s of found?.craneUnweighed ?? []) add(i, 'warn', `«${s.name}»: вес не задан — подъём не проверен`, s)
        break
      case 'attention':
        for (const q of found?.quarantined ?? []) {
          add(i, 'error', `«${q.name}»: данные штабеля повреждены, на палубе его нет`)
          offer({ kind: 'delete', recordId: q.recordId, trip: i })
        }
        for (const u of found?.unknownMakeup ?? []) {
          add(i, 'error', `«${u.stack.name}»: состав неизвестен — штабель объединили до того, как расчёт стал хранить состав`, u.stack)
          offer({ kind: 'keep-makeup', recordId: u.recordId, trip: i }, { kind: 'delete', recordId: u.recordId, trip: i })
        }
        // The packer's reason names the position already: «Закреплённая
        // позиция вне палубы».
        for (const r of found?.rejectedPins ?? []) {
          add(i, 'error', `«${r.name}»: ${lowerFirst(r.reason)}`)
          offer({ kind: 'unpin', recordId: r.recordId, trip: i })
        }
        for (const c of found?.conflicts ?? []) {
          add(i, 'error', `«${c.stack.name}»: ${lowerFirst(c.reason)}`, c.stack)
          offer({ kind: 'show', recordId: c.recordId, trip: i })
        }
        break
    }
  })
  // The deck's, not a trip's: what its obstacles leave unsaid.
  if (id === 'deck-survey' && f.deckSurvey) {
    const d = f.deckSurvey
    lines.push({ status: 'info', text: `Препятствий на палубе: ${d.obstacles}` })
    if (d.untyped > 0) lines.push({ status: 'info', text: `Без типа: ${d.untyped}` })
    if (d.noHeight > 0) lines.push({ status: 'info', text: `Без высоты: ${d.noHeight}` })
    for (const name of d.noRoom ?? []) lines.push({ status: 'warn', text: `«${name}»: не задан просвет — высота груза под ним не проверяется` })
  }
  // The deck's cranes, not a trip's: what they leave unsaid.
  if (id === 'cranes' && f.cranes) {
    for (const name of f.cranes.noRigging) lines.push({ status: 'warn', text: `«${name}»: не задан вес такелажа — подъём считается без него` })
    // With another crane's chart, one without only narrows where cargo goes;
    // with none, nothing is lifted by the plan.
    for (const name of f.cranes.uncharted)
      lines.push({
        status: 'info',
        text:
          f.cranes.charted > 0
            ? `«${name}»: нет таблицы грузоподъёмности — груз ставится только в зону кранов с таблицей`
            : `«${name}»: не задана грузоподъёмность по вылету`,
      })
  }
  // The cargo itself, not a trip's: what fits nowhere, or waits to be placed.
  if (id === 'capacity')
    lines.unshift(...(f.unfit ?? []).map((u) => ({ status: f.mode === 'auto' ? ('error' as const) : ('warn' as const), text: `«${u.name}»: ${lowerFirst(u.reason)}` })))
  return { lines, stacks }
}

// «A», «B» и ещё 2.
function quotedNames(names: readonly string[]): string {
  return names.length > 2 ? `«${names[0]}», «${names[1]}» и ещё ${names.length - 2}` : names.map((n) => `«${n}»`).join(', ')
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLocaleLowerCase('ru') + text.slice(1)
}

function upperFirst(text: string): string {
  return text.charAt(0).toLocaleUpperCase('ru') + text.slice(1)
}
