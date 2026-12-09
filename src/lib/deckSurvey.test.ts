import { describe, it, expect, beforeEach } from 'vitest'
import { confirmDeckSurvey, deckSurveyLine, deckSurveySnapshot, deckSurveyState, surveyDate, type DeckSurvey } from './deckSurvey'
import { buildChecks, checkDetails } from './checks'
import { gatherPlanFacts } from './planFacts'
import { vesselFromDeck } from './vesselLibrary'
import { deckForVessel } from './vesselDeck'
import { normalizeDeckSurvey, normalizeProject } from '@/store/projects'
import { useCalculator, DEMO_DECK, type DeckConfig } from '@/store/calculator'
import type { RestrictionZone } from './packing'

// Spec 2026-12-02: where the obstacles came from, and who checked them
// against the deck. No check, no green.

const crane: RestrictionZone = { id: 'c', name: 'Кран', shapeType: 'rect', x: 2, y: 3, width: 2, length: 2, kind: 'crane', height: 4, margin: 0.5 }
const deck = (over: Partial<DeckConfig> = {}): DeckConfig => ({ ...(DEMO_DECK as DeckConfig), restrictionZones: [crane], ...over })
const day = new Date(2026, 11, 2, 10, 0)

describe('the deck\'s survey', () => {
  it('is unchecked until someone checks it, by a drawing or measurements — never by «no data»', () => {
    expect(deckSurveyState(deck())).toEqual({ status: 'unconfirmed', source: undefined })
    const checked = deck({ survey: { source: 'drawing' } })
    const survey = confirmDeckSurvey(checked, ' Иванов, ст. пом. ', day)
    expect(survey).toMatchObject({ source: 'drawing', confirmedBy: 'Иванов, ст. пом.', confirmedAt: '2026-12-02' })
    expect(deckSurveyState({ ...checked, survey })).toEqual({ status: 'confirmed', by: 'Иванов, ст. пом.', at: '2026-12-02', source: 'drawing' })
    // A check claimed on no data holds nothing.
    expect(deckSurveyState({ ...checked, survey: { ...survey, source: 'none' } }).status).toBe('unconfirmed')
  })

  it('no longer holds once the deck or an obstacle changes — its place, size, height, distance, kind', () => {
    const base = deck({ survey: { source: 'measured' } })
    const survey = confirmDeckSurvey(base, 'Петров', day)
    const after = (z: Partial<RestrictionZone>, d: Partial<DeckConfig> = {}) =>
      deckSurveyState({ ...base, ...d, survey, restrictionZones: [{ ...crane, ...z }] }).status
    expect(after({})).toBe('confirmed')
    // Within 5 mm it is the same deck.
    expect(after({ x: 2.004 })).toBe('confirmed')
    expect(after({ x: 2.01 })).toBe('changed')
    expect(after({ width: 2.5 })).toBe('changed')
    expect(after({ height: 5 })).toBe('changed')
    expect(after({ margin: 0.6 })).toBe('changed')
    expect(after({ kind: 'hatch' })).toBe('changed')
    expect(after({}, { width: 9 })).toBe('changed')
    expect(after({}, { deckForwardIsPositiveY: false })).toBe('changed')
    expect(deckSurveyState({ ...base, survey, restrictionZones: [] }).status).toBe('changed')
  })

  it('holds for the same deck in another unit', () => {
    const base = deck({ survey: { source: 'drawing' } })
    const survey = confirmDeckSurvey(base, 'Иванов', day)
    const cm: DeckConfig = {
      ...base,
      unit: 'cm',
      width: base.width * 100,
      length: base.length * 100,
      restrictionZones: [{ ...crane, x: 200, y: 300, width: 200, length: 200, height: 400, margin: 50 }],
      survey,
    }
    expect(deckSurveyState(cm).status).toBe('confirmed')
  })

  it('says so in a line', () => {
    expect(deckSurveyLine({ status: 'confirmed', by: 'Иванов', at: '2026-12-02', source: 'drawing' })).toBe('сверены по чертежу, Иванов, 02.12.2026')
    expect(deckSurveyLine({ status: 'changed', by: 'Иванов', at: '2026-12-02' })).toBe('палуба изменена после сверки (Иванов, 02.12.2026) — сверьте заново')
    expect(deckSurveyLine({ status: 'unconfirmed', source: 'none' })).toBe('нет данных о препятствиях — план по чистой палубе')
    expect(deckSurveyLine({ status: 'unconfirmed' })).toBe('не сверены с палубой')
    expect(surveyDate('2026-01-09')).toBe('09.01.2026')
  })
})

describe('«Ограничения палубы» among the checks', () => {
  const checkOf = (d: DeckConfig) => {
    const facts = gatherPlanFacts({
      mode: 'manual',
      trips: [],
      pinnedPlacementsByTrip: {},
      manualPlacements: [],
      items: [],
      deck: d,
      separationRules: [],
    })
    return { check: buildChecks(facts).find((c) => c.id === 'deck-survey')!, details: checkDetails(facts, 'deck-survey') }
  }

  it('is ✓ only for a deck checked as it stands', () => {
    const base = deck({ survey: { source: 'drawing' } })
    expect(checkOf(base).check).toMatchObject({ status: 'none', detail: 'Не сверены с палубой', target: 'vessel', targetStep: 'obstacles' })
    const checked = { ...base, survey: confirmDeckSurvey(base, 'Иванов', day) }
    expect(checkOf(checked).check).toMatchObject({ status: 'ok', detail: 'Сверены по чертежу, Иванов, 02.12.2026' })
    expect(checkOf({ ...checked, restrictionZones: [{ ...crane, x: 5 }] }).check.status).toBe('none')
  })

  // Spec 2026-12-09: with no room given under an obstacle over the deck,
  // cargo under it isn't held to a height — checked or not, no green.
  it('warns of an obstacle over the deck with no room under it given', () => {
    const walkway = { id: 'w', name: 'Мосток', shapeType: 'rect' as const, x: 0, y: 0, width: 2, length: 8, kind: 'overhead' as const }
    const base = deck({ survey: { source: 'drawing' }, restrictionZones: [walkway] })
    const checked = { ...base, survey: confirmDeckSurvey(base, 'Иванов', day) }
    expect(checkOf(checked).check).toMatchObject({ status: 'warn', detail: 'Не задан просвет под «Мосток»' })
    expect(checkOf(checked).details.lines.map((l) => [l.status, l.text])).toEqual([
      ['info', 'Препятствий на палубе: 1'],
      ['warn', '«Мосток»: не задан просвет — высота груза под ним не проверяется'],
    ])
    expect(checkOf(base).check.status).toBe('none')
    const given = { ...base, restrictionZones: [{ ...walkway, height: 2.5 }] }
    expect(checkOf({ ...given, survey: confirmDeckSurvey(given, 'Иванов', day) }).check.status).toBe('ok')
  })

  it('lists what the obstacles leave unsaid', () => {
    const d = deck({ restrictionZones: [crane, { id: 'o', name: 'Старое', shapeType: 'oval', x: 6, y: 6, width: 1, length: 1 }] })
    expect(checkOf(d).details.lines.map((l) => l.text)).toEqual(['Препятствий на палубе: 2', 'Без типа: 1', 'Без высоты: 1'])
  })
})

describe('a survey kept and carried', () => {
  beforeEach(() => {
    useCalculator.setState({ deck: deck() })
  })

  it('the store: a source, then a check — not on «no data», not without a name — and taken back', () => {
    const s = useCalculator.getState()
    s.confirmDeckSurvey('Иванов')
    expect(useCalculator.getState().deck.survey).toBeUndefined()
    s.setDeckSurveySource('none')
    s.confirmDeckSurvey('Иванов')
    expect(useCalculator.getState().deck.survey).toEqual({ source: 'none' })
    s.setDeckSurveySource('drawing')
    s.confirmDeckSurvey('   ')
    expect(useCalculator.getState().deck.survey?.confirmedBy).toBeUndefined()
    s.confirmDeckSurvey('Иванов')
    expect(deckSurveyState(useCalculator.getState().deck).status).toBe('confirmed')
    s.clearDeckSurveyCheck()
    expect(useCalculator.getState().deck.survey).toEqual({ source: 'drawing' })
  })

  it('a change of unit carries the obstacles\' height and distance, and the check still holds', () => {
    const s = useCalculator.getState()
    s.setDeckSurveySource('measured')
    s.confirmDeckSurvey('Иванов')
    s.setUnit('cm')
    const d = useCalculator.getState().deck
    expect(d.restrictionZones![0]).toMatchObject({ x: 200, height: 400, margin: 50 })
    expect(deckSurveyState(d).status).toBe('confirmed')
  })

  it('a saved file: kind, height and distance kept, nonsense dropped; a check only whole', () => {
    const survey: DeckSurvey = confirmDeckSurvey(deck({ survey: { source: 'drawing' } }), 'Иванов', day)
    const p = normalizeProject({
      id: 'p',
      name: 'p',
      deck: {
        ...deck(),
        restrictionZones: [
          crane,
          { id: 'x', name: 'Х', shapeType: 'rect', x: 0, y: 0, width: 1, length: 1, kind: 'spaceship' as never, height: -2, margin: Number.NaN },
        ],
        survey,
      },
      items: [],
    } as never)
    expect(p.deck.restrictionZones![0]).toMatchObject({ kind: 'crane', height: 4, margin: 0.5 })
    expect(p.deck.restrictionZones![1]).not.toHaveProperty('kind')
    expect(p.deck.restrictionZones![1]).not.toHaveProperty('height')
    expect(p.deck.restrictionZones![1]).not.toHaveProperty('margin')
    expect(p.deck.survey).toMatchObject({ source: 'drawing', confirmedBy: 'Иванов', confirmedAt: '2026-12-02' })
    // Without the deck it was made on, a check is none.
    expect(normalizeDeckSurvey({ source: 'measured', confirmedBy: 'Иванов', confirmedAt: '2026-12-02' })).toEqual({ source: 'measured' })
    expect(normalizeDeckSurvey({ source: 'nonsense' })).toBeUndefined()
    expect(normalizeDeckSurvey({ ...survey, confirmedAt: 'вчера' })).toEqual({ source: 'drawing' })
  })

  it('the vessel library: saved checked, applied to a deck in another unit — still checked', () => {
    const base = deck({ survey: { source: 'drawing' } })
    const saved = vesselFromDeck({ ...base, survey: confirmDeckSurvey(base, 'Иванов', day) }, { id: 'v', label: 'Судно', note: '' })
    expect(saved.restrictionZones![0]).toMatchObject({ kind: 'crane', height: 4, margin: 0.5 })
    const applied = deckForVessel(saved, { ...(DEMO_DECK as DeckConfig), unit: 'cm' })
    expect(applied.restrictionZones![0]).toMatchObject({ x: 200, height: 400, margin: 50 })
    expect(deckSurveyState(applied)).toMatchObject({ status: 'confirmed', by: 'Иванов' })
    expect(deckSurveySnapshot(applied).zones[0]).toMatchObject({ x: 2, height: 4, margin: 0.5 })
  })
})
