// How far the deck the plan stands on can be trusted (spec 2026-12-02). The
// app can't know a real deck: its obstacles are input, like a cargo's
// weight. So the deck says where they came from — a drawing, measurements
// on deck, nothing — and whether someone checked them against the deck
// itself, who and when. The check is kept as a snapshot of the deck it was
// made on: change the deck, an obstacle, its keep-clear distance, and the
// check no longer holds. No checked deck, no green (spec 8.4).
import type { ObstacleKind, RestrictionZone, RestrictionZoneShape } from './packing'
import { toMeters, type Unit } from './units'

export type DeckSurveySource = 'drawing' | 'measured' | 'none'

export const DECK_SURVEY_SOURCE_LABEL: Record<DeckSurveySource, string> = {
  drawing: 'По чертежу',
  measured: 'Замеры на палубе',
  none: 'Нет данных',
}

// The deck as it was checked, in metres: what a check holds for.
export interface DeckSurveySnapshot {
  width: number
  length: number
  forward: boolean
  outline?: { x: number; y: number }[]
  zones: {
    shapeType: RestrictionZoneShape
    kind?: ObstacleKind
    x: number
    y: number
    width: number
    length: number
    outline?: { x: number; y: number }[]
    height?: number
    margin?: number
  }[]
}

export interface DeckSurvey {
  source?: DeckSurveySource
  // Who checked the obstacles against the deck, and the day (YYYY-MM-DD).
  confirmedBy?: string
  confirmedAt?: string
  snapshot?: DeckSurveySnapshot
}

interface SurveyedDeck {
  unit: Unit
  width: number
  length: number
  deckForwardIsPositiveY?: boolean
  outline?: { x: number; y: number }[]
  restrictionZones?: RestrictionZone[]
  survey?: DeckSurvey
}

export function deckSurveySnapshot(deck: SurveyedDeck): DeckSurveySnapshot {
  const m = (v: number) => toMeters(v, deck.unit)
  const point = (p: { x: number; y: number }) => ({ x: m(p.x), y: m(p.y) })
  return {
    width: m(deck.width),
    length: m(deck.length),
    forward: deck.deckForwardIsPositiveY ?? true,
    ...(deck.outline && deck.outline.length >= 3 ? { outline: deck.outline.map(point) } : {}),
    zones: (deck.restrictionZones ?? []).map((z) => ({
      shapeType: z.shapeType,
      ...(z.kind ? { kind: z.kind } : {}),
      x: m(z.x),
      y: m(z.y),
      width: m(z.width),
      length: m(z.length),
      ...(z.shapeType === 'custom' && z.outline ? { outline: z.outline.map(point) } : {}),
      ...(z.height !== undefined ? { height: m(z.height) } : {}),
      ...(z.margin ? { margin: m(z.margin) } : {}),
    })),
  }
}

// Within 5 mm: a deck carried from one unit to another and back is the same
// deck; one moved by a centimetre isn't.
const SAME_M = 0.005

function sameNumber(a: number | undefined, b: number | undefined): boolean {
  if (a === undefined || b === undefined) return a === b
  return Math.abs(a - b) <= SAME_M
}

function samePoints(a: { x: number; y: number }[] | undefined, b: { x: number; y: number }[] | undefined): boolean {
  if (!a || !b) return !a === !b
  return a.length === b.length && a.every((p, i) => sameNumber(p.x, b[i].x) && sameNumber(p.y, b[i].y))
}

export function sameDeckSnapshot(a: DeckSurveySnapshot, b: DeckSurveySnapshot): boolean {
  return (
    sameNumber(a.width, b.width) &&
    sameNumber(a.length, b.length) &&
    a.forward === b.forward &&
    samePoints(a.outline, b.outline) &&
    a.zones.length === b.zones.length &&
    a.zones.every((z, i) => {
      const o = b.zones[i]
      return (
        z.shapeType === o.shapeType &&
        (z.kind ?? 'other') === (o.kind ?? 'other') &&
        sameNumber(z.x, o.x) &&
        sameNumber(z.y, o.y) &&
        sameNumber(z.width, o.width) &&
        sameNumber(z.length, o.length) &&
        samePoints(z.outline, o.outline) &&
        sameNumber(z.height, o.height) &&
        sameNumber(z.margin ?? 0, o.margin ?? 0)
      )
    })
  )
}

export type DeckSurveyState =
  | { status: 'confirmed'; by: string; at: string; source: DeckSurveySource }
  // Checked, but the deck or its obstacles changed since.
  | { status: 'changed'; by: string; at: string }
  | { status: 'unconfirmed'; source?: DeckSurveySource }

export function deckSurveyState(deck: SurveyedDeck): DeckSurveyState {
  const s = deck.survey
  if (!s?.confirmedBy || !s.confirmedAt || !s.snapshot || !s.source || s.source === 'none') return { status: 'unconfirmed', source: s?.source }
  if (!sameDeckSnapshot(s.snapshot, deckSurveySnapshot(deck))) return { status: 'changed', by: s.confirmedBy, at: s.confirmedAt }
  return { status: 'confirmed', by: s.confirmedBy, at: s.confirmedAt, source: s.source }
}

// 2026-12-02 → 02.12.2026.
export function surveyDate(at: string): string {
  const [y, m, d] = at.split('-')
  return d && m && y ? `${d}.${m}.${y}` : at
}

// Today, as the check keeps it.
export function surveyToday(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

// The check made now by someone: the deck as it stands.
export function confirmDeckSurvey(deck: SurveyedDeck, by: string, now = new Date()): DeckSurvey {
  return { source: deck.survey?.source, confirmedBy: by.trim(), confirmedAt: surveyToday(now), snapshot: deckSurveySnapshot(deck) }
}

const SOURCE_WORDS: Record<Exclude<DeckSurveySource, 'none'>, string> = { drawing: 'по чертежу', measured: 'по замерам на палубе' }

// One line of what the deck's state is, as the check and the block say it.
export function deckSurveyLine(state: DeckSurveyState): string {
  switch (state.status) {
    case 'confirmed':
      return `сверены ${state.source !== 'none' ? `${SOURCE_WORDS[state.source]}, ` : ''}${state.by}, ${surveyDate(state.at)}`
    case 'changed':
      return `палуба изменена после сверки (${state.by}, ${surveyDate(state.at)}) — сверьте заново`
    case 'unconfirmed':
      return state.source === 'none' ? 'нет данных о препятствиях — план по чистой палубе' : 'не сверены с палубой'
  }
}
