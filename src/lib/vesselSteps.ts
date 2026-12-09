// «Судно» as steps (spec 8.1, revision 2026-10-30): each block folds to its
// title and one line of what it holds, so the section reads as an order of
// things to fill in — the vessel, its deck, its limits, the load zones, its
// stability — with what's optional below. A folded block still says when
// something in it needs looking at; that block, or the first step of a new
// calculation, is the one open on entering the section.
import type { CheckStatus } from './checks'
import { NO_DECK_HEIGHT, STATE_LABEL } from './stabilityConditions'
import { fmtNumber, pluralRu } from './utils'
import { deckWords } from './deckDrawing'
import { OBJECT_KIND_LABEL, type ObjectKind } from './objectKind'
import type { SemiSubData, SemiSubResult } from './semiSub'
import type { JackUpData, JackUpResult } from './jackUp'

export type VesselStepId =
  | 'library'
  | 'deck'
  | 'card'
  | 'zones'
  | 'stability'
  | 'obstacles'
  | 'photo'
  | 'sockets'
  | 'lashing'
  | 'marks'
  // A semi-submersible's (spec 2026-11-06, 7.1).
  | 'semi-data'
  | 'semi-report'
  | 'semi-transfers'
  // A self-elevating unit's (spec 2026-11-06, 11.2).
  | 'jack-data'
  | 'jack-report'
  | 'jack-transfers'

// The steps in the order they are filled in; the rest are optional.
export const REQUIRED_STEPS: readonly VesselStepId[] = ['library', 'deck', 'card', 'zones', 'stability']
export const OPTIONAL_STEPS: readonly VesselStepId[] = ['obstacles', 'photo', 'sockets', 'lashing', 'marks']

// A platform's go from what it is (spec 2026-11-06, 14), as a vessel's go
// from the vessel: which one — from the library, or a new one — then its
// card, its manual's data, its deck and zones, and last the day's report,
// what changes every day. No vessel stability, no lashing points.
export const PLATFORM_REQUIRED_STEPS: readonly VesselStepId[] = ['library', 'card', 'deck', 'zones']
export const PLATFORM_OPTIONAL_STEPS: readonly VesselStepId[] = ['obstacles', 'photo', 'sockets', 'marks']

// A semi-submersible's (spec 7.1); the run's other transfers are optional.
export const SEMI_SUB_REQUIRED_STEPS: readonly VesselStepId[] = ['library', 'card', 'semi-data', 'deck', 'zones', 'semi-report']

export const JACK_UP_REQUIRED_STEPS: readonly VesselStepId[] = ['library', 'card', 'jack-data', 'deck', 'zones', 'jack-report']

export function requiredSteps(kind: ObjectKind = 'vessel'): readonly VesselStepId[] {
  return kind === 'vessel' ? REQUIRED_STEPS : kind === 'semi-sub' ? SEMI_SUB_REQUIRED_STEPS : kind === 'jack-up' ? JACK_UP_REQUIRED_STEPS : PLATFORM_REQUIRED_STEPS
}

export interface VesselStep {
  // One line for the folded header.
  summary: string
  // Unset — nothing to say either way.
  status?: 'ok' | 'warn' | 'error'
}

export interface VesselStepsInput {
  // What the deck is of; unset — a vessel.
  kind?: ObjectKind
  // A platform's name, as its card gives it.
  platformName?: string
  // The platforms of this kind saved in the library.
  librarySaved?: number
  // The library vessel applied; unset for the user's own deck.
  vesselLabel?: string
  // Nothing is chosen for the vessel yet: no library vessel, the new
  // calculation's deck, nothing placed (workflow.ts).
  fresh: boolean
  deck: {
    width: number
    length: number
    unitLabel: string
    // The drawing's edge the bow is at, in words («справа»).
    bow: string
    // The library vessel's data doesn't say which end is the bow.
    bowAssumed: boolean
    maxDeckCargoT?: number
    // The library vessel's deck strength: the value chosen, or pending
    // while its sources disagree and none is.
    strength?: { chosenTPerM2?: number; pending: boolean }
    zones: number
    obstacles: number
    // Whether someone checked the obstacles against the deck (deckSurvey.ts).
    obstacleSurvey?: 'confirmed' | 'changed' | 'unconfirmed'
    // Obstacles over the deck with no room under them given.
    obstacleNoRoom?: number
    photo: boolean
    sockets: number
    // Lashing points on the deck tied to no stack.
    lashingPoints: number
    marks: number
  }
  checks: { deckWeight?: CheckStatus; zones?: CheckStatus }
  // A semi-submersible's data and what it gives (semiSub.ts).
  semiSub?: { data?: SemiSubData; result?: SemiSubResult }
  // A self-elevating unit's (jackUp.ts).
  jackUp?: { data?: JackUpData; result?: JackUpResult }
  stability: {
    gm?: { valueM: number; status: 'ok' | 'warn' | 'error'; estimated: boolean; state: 'departure' | 'arrival' }
    // Why it isn't worked out though the vessel's data is there.
    missing?: string
    hasVessel: boolean
  }
}

const count = (n: number, one: string, few: string, many: string) => (n === 0 ? 'нет' : `${n} ${pluralRu(n, one, few, many)}`)
// A check's ✕ and ⚠ carry over; its ✓ and «—» say nothing a summary doesn't.
const fromCheck = (status: CheckStatus | undefined) => (status === 'error' || status === 'warn' ? status : undefined)

export function vesselSteps(s: VesselStepsInput): Record<VesselStepId, VesselStep> {
  const d = s.deck
  const strength = d.strength
  const kind = s.kind ?? 'vessel'
  const platform = kind !== 'vessel'
  const name = s.platformName ?? s.vesselLabel
  const card: VesselStep = platform
    ? {
        summary: [
          name ? `${OBJECT_KIND_LABEL[kind]} «${name}»` : OBJECT_KIND_LABEL[kind],
          d.maxDeckCargoT !== undefined ? `до ${fmtNumber(d.maxDeckCargoT)} т` : 'нагрузка не ограничена',
        ].join(' · '),
        status: fromCheck(s.checks.deckWeight) ?? (name ? 'ok' : undefined),
      }
    : {
    summary: [
      d.maxDeckCargoT !== undefined ? `до ${fmtNumber(d.maxDeckCargoT)} т` : 'вес груза не ограничен',
      strength?.pending ? 'прочность палубы не выбрана' : strength?.chosenTPerM2 !== undefined && `${fmtNumber(strength.chosenTPerM2)} т/м²`,
    ]
      .filter(Boolean)
      .join(' · '),
    status:
      s.checks.deckWeight === 'error'
        ? 'error'
        : strength?.pending
          ? 'warn'
          : (fromCheck(s.checks.deckWeight) ?? (d.maxDeckCargoT !== undefined ? 'ok' : undefined)),
  }
  const gm = s.stability.gm
  const stability: VesselStep = gm
    ? {
        summary: `GM ${gm.estimated ? '≈' : ''}${gm.valueM.toFixed(2)} м (${STATE_LABEL[gm.state].toLowerCase()})`,
        status: gm.status,
      }
    : s.stability.missing === NO_DECK_HEIGHT
      ? { summary: 'не задана высота палубы над килем', status: 'warn' }
      : { summary: s.stability.hasVessel ? 'нет гидростатики судна' : 'нет данных судна' }
  return {
    // A calculation under way has its vessel and deck, if only its own.
    // A platform's: the saved one it is, or a new one.
    library: platform
      ? s.vesselLabel
        ? { summary: `«${s.vesselLabel}»`, status: 'ok' }
        : { summary: `новая · в библиотеке ${s.librarySaved ? s.librarySaved : 'нет'}` }
      : { summary: s.vesselLabel ?? 'Своя палуба', status: s.fresh ? undefined : 'ok' },
    deck: {
      summary: `${fmtNumber(d.width)} × ${fmtNumber(d.length)} ${d.unitLabel} · ${deckWords(kind).bow} ${d.bow}`,
      status: d.bowAssumed ? 'warn' : s.fresh ? undefined : 'ok',
    },
    card,
    zones: {
      summary: count(d.zones, 'зона', 'зоны', 'зон'),
      // The deck strength left to choose is the card's to say.
      status: strength?.pending ? undefined : (fromCheck(s.checks.zones) ?? (d.zones > 0 ? 'ok' : undefined)),
    },
    stability,
    obstacles: {
      summary: `${count(d.obstacles, 'препятствие', 'препятствия', 'препятствий')} · ${
        d.obstacleSurvey === 'confirmed' ? 'сверены' : d.obstacleSurvey === 'changed' ? 'изменены после сверки' : 'не сверены'
      }${d.obstacleNoRoom ? ' · просвет не задан' : ''}`,
      status: d.obstacleSurvey === 'changed' || (d.obstacleSurvey === 'confirmed' && d.obstacleNoRoom) ? 'warn' : d.obstacleSurvey === 'confirmed' ? 'ok' : undefined,
    },
    photo: { summary: d.photo ? 'загружено' : 'нет' },
    sockets: { summary: count(d.sockets, 'розетка', 'розетки', 'розеток') },
    lashing: { summary: count(d.lashingPoints, 'точка', 'точки', 'точек') },
    marks: { summary: count(d.marks, 'метка', 'метки', 'меток') },
    ...semiSubSteps(s.semiSub),
    ...jackUpSteps(s.jackUp),
  }
}

// A self-elevating unit's steps in a line each: its legs and limits, the
// day's report and how it holds, the run's other transfers.
function jackUpSteps(jack: VesselStepsInput['jackUp']): Pick<Record<VesselStepId, VesselStep>, 'jack-data' | 'jack-report' | 'jack-transfers'> {
  const data = jack?.data
  const legs = data?.legs.length ?? 0
  const e = data?.elevated
  const r = data?.report
  const checks = jack?.result?.checks ?? []
  const worst = checks.some((c) => c.status === 'error') ? 'error' : checks.length > 0 && checks.every((c) => c.status === 'ok') ? 'ok' : undefined
  const loads = data ? data.legs.filter((l) => r?.legLoadsT[l.id] !== undefined).length : 0
  const transfers = data?.transfers.length ?? 0
  return {
    'jack-data': {
      summary:
        legs > 0 || e?.vdlMaxT !== undefined
          ? [`${legs} ${pluralRu(legs, 'опора', 'опоры', 'опор')}`, e?.vdlMaxT !== undefined && `VDL на опорах ${fmtNumber(e.vdlMaxT)} т`, e?.maxLegLoadT !== undefined && `опора до ${fmtNumber(e.maxLegLoadT)} т`]
              .filter(Boolean)
              .join(' · ')
          : 'не заданы',
    },
    'jack-report': {
      summary:
        r && (r.vdlT !== undefined || loads > 0 || r.kgM !== undefined)
          ? [
              data?.mode === 'afloat' ? 'на плаву' : 'на опорах',
              r.date && `от ${r.date.split('-').reverse().join('.')}`,
              r.vdlT !== undefined && `VDL ${fmtNumber(r.vdlT)} т`,
              data?.mode === 'afloat' ? r.kgM !== undefined && `KG ${r.kgM.toFixed(2)} м` : `нагрузки: ${loads} из ${legs}`,
            ]
              .filter(Boolean)
              .join(' · ')
          : 'не внесён',
      status: worst,
    },
    'jack-transfers': { summary: transfers === 0 ? 'нет' : `${transfers} ${pluralRu(transfers, 'строка', 'строки', 'строк')}` },
  }
}

// A semi-submersible's steps in a line each: what its manual gives, the
// day's report and how it holds, the run's other transfers.
function semiSubSteps(semi: VesselStepsInput['semiSub']): Pick<Record<VesselStepId, VesselStep>, 'semi-data' | 'semi-report' | 'semi-transfers'> {
  const data = semi?.data
  const op = data?.operating
  const rows = (op?.kgLimit?.length ?? 0) + (data?.survival.kgLimit?.length ?? 0)
  const r = data?.report
  const checks = semi?.result?.checks ?? []
  const worst = checks.some((c) => c.status === 'error') ? 'error' : checks.length > 0 && checks.every((c) => c.status === 'ok') ? 'ok' : undefined
  const transfers = data?.transfers.length ?? 0
  return {
    'semi-data': {
      summary:
        op?.vdlMaxT !== undefined || rows > 0
          ? [op?.draftM !== undefined && `в работе ${fmtNumber(op.draftM)} м`, op?.vdlMaxT !== undefined && `VDL ${fmtNumber(op.vdlMaxT)} т`, `KG: ${rows} ${pluralRu(rows, 'строка', 'строки', 'строк')}`]
              .filter(Boolean)
              .join(' · ')
          : 'не заданы',
    },
    'semi-report': {
      summary:
        r && (r.vdlT !== undefined || r.kgM !== undefined)
          ? [r.date && `от ${r.date.split('-').reverse().join('.')}`, r.vdlT !== undefined && `VDL ${fmtNumber(r.vdlT)} т`, r.kgM !== undefined && `KG ${r.kgM.toFixed(2)} м`]
              .filter(Boolean)
              .join(' · ')
          : 'не внесён',
      status: worst,
    },
    'semi-transfers': { summary: transfers === 0 ? 'нет' : `${transfers} ${pluralRu(transfers, 'строка', 'строки', 'строк')}` },
  }
}

// The step open on entering the section: the first step with a problem,
// else the first step of a calculation nothing is chosen for yet, else none
// — every block folded to its line. A new platform's first step is its
// library when it keeps platforms of the kind; with none there's nothing to
// choose, and it starts at its card.
export function firstOpenStep(steps: Record<VesselStepId, VesselStep>, fresh: boolean, kind: ObjectKind = 'vessel', librarySaved = 0): VesselStepId | undefined {
  const required = requiredSteps(kind)
  const problem = required.find((id) => steps[id].status === 'error' || steps[id].status === 'warn')
  if (problem) return problem
  if (!fresh) return undefined
  return kind !== 'vessel' && required[0] === 'library' && librarySaved === 0 ? 'card' : required[0]
}
