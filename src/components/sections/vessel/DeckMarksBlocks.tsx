'use client'

import { useState } from 'react'
import { Anchor, ArrowUpToLine, Ban, Circle, Diamond, MessageSquare, Pencil, Plug, Ruler, ShieldAlert, ShieldCheck, Square, Trash2, Triangle } from 'lucide-react'
import { PanelBlock } from '@/components/shell/SectionPanel'
import { NumberField } from '@/components/calculator/NumberField'
import { TextField } from '@/components/calculator/TextField'
import { Input } from '@/components/ui/input'
import { useCalculator, UNIT_LABEL } from '@/store/calculator'
import { isOverheadZone, type RestrictionZone, type RestrictionZoneShape } from '@/lib/packing'
import { ValueTable } from '@/components/stability/ValueTable'
import { isCraneZone, type LiftRating } from '@/lib/cranes'
import { cn, fmtNumber } from '@/lib/utils'
import { OBSTACLE_KINDS, OBSTACLE_KIND_LABEL, isObstacleKind, newTypedObstacle, obstacleCornerFor, obstacleKindOf, obstacleKindPatch, obstaclePosition } from '@/lib/obstacles'
import { DECK_SURVEY_SOURCE_LABEL, deckSurveyLine, deckSurveyState } from '@/lib/deckSurvey'
import { capitalised } from '@/lib/placementProblem'

// Stable empty-array references for zustand selectors — a fresh `[]` every
// selector call reads as "the snapshot changed" and re-renders forever.
const EMPTY_ZONES: never[] = []
const EMPTY_SOCKETS: never[] = []
const EMPTY_MARKS: never[] = []
const EMPTY_POINTS: never[] = []

// What «Судно» keeps of the deck that isn't cargo (spec 7.5, 8.1): the
// obstacles cargo can't stand on, the marks written on the drawing and the
// reefer sockets. They were in «Пресеты» with the cargo templates.

const SHAPES: { shapeType: RestrictionZoneShape; label: string; Icon: typeof Square }[] = [
  { shapeType: 'rect', label: 'Прямоугольник', Icon: Square },
  { shapeType: 'triangle', label: 'Треугольник', Icon: Triangle },
  { shapeType: 'oval', label: 'Овал', Icon: Circle },
  { shapeType: 'diamond', label: 'Ромб', Icon: Diamond },
]

// A tool that stays on until it's pressed again, Esc, or another tool.
function ToolButton({ pressed, onClick, children, label }: { pressed: boolean; onClick: () => void; children: React.ReactNode; label?: string }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        pressed ? 'border-line-strong bg-accent font-medium' : 'border-line hover:bg-accent'
      )}
    >
      {children}
    </button>
  )
}

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-ink-2">{children}</p>
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-2 hover:bg-accent hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  )
}

export function ObstaclesBlock() {
  const zones = useCalculator((s) => s.deck.restrictionZones ?? EMPTY_ZONES)
  const unit = useCalculator((s) => s.deck.unit)
  const deckLength = useCalculator((s) => s.deck.length)
  const forward = useCalculator((s) => s.deck.deckForwardIsPositiveY ?? true)
  const drawingShape = useCalculator((s) => s.drawingRestrictionShape)
  const setDrawingShape = useCalculator((s) => s.setDrawingRestrictionShape)
  const freeform = useCalculator((s) => s.drawingRestrictionZoneFreeform)
  const setFreeform = useCalculator((s) => s.setDrawingRestrictionZoneFreeform)
  const addZone = useCalculator((s) => s.addRestrictionZone)
  const updateZone = useCalculator((s) => s.updateRestrictionZone)
  const removeZone = useCalculator((s) => s.removeRestrictionZone)
  const u = UNIT_LABEL[unit]
  const deck = { length: deckLength, unit, deckForwardIsPositiveY: forward }

  return (
    <PanelBlock title="Препятствия" fold="obstacles">
      <DeckSurveyBox />
      <Hint>
        Груз в препятствие и в его запас не ставится — ни вручную, ни авторасстановкой. Под препятствие «Над палубой» (мосток, стрела
        крана по-походному) — не выше просвета под ним.
      </Hint>
      <div role="group" aria-label="Нарисовать препятствие" className="flex flex-wrap gap-1.5">
        {SHAPES.map(({ shapeType, label, Icon }) => (
          <ToolButton key={shapeType} label={label} pressed={drawingShape === shapeType} onClick={() => setDrawingShape(drawingShape === shapeType ? null : shapeType)}>
            <Icon className="h-4 w-4" aria-hidden="true" />
          </ToolButton>
        ))}
        <ToolButton pressed={freeform} onClick={() => setFreeform(!freeform)}>
          <Pencil className="h-4 w-4" aria-hidden="true" />
          Нарисовать
        </ToolButton>
        <ToolButton pressed={false} onClick={() => addZone(newTypedObstacle(zones.length + 1, deck))}>
          <Ruler className="h-4 w-4" aria-hidden="true" />
          Цифрами
        </ToolButton>
      </div>
      {drawingShape && <Hint>Потяните на палубе, чтобы задать размер. Название — в форме, которая появится; Esc — отмена.</Hint>}
      {freeform && <Hint>Кликайте по палубе, ставя точки контура (не меньше 3), и замкните его кликом у первой точки. Backspace — убрать точку, Esc — отмена.</Hint>}
      {zones.length > 0 && (
        <ul className="space-y-1.5" aria-label="Препятствия на палубе">
          {zones.map((z) => {
            // A drawn obstacle's outline is in deck coordinates: it moves
            // with its corner.
            const moveTo = (to: { fromStern?: number; fromPort?: number }) => {
              const { x, y } = obstacleCornerFor(z, to, deck)
              const dx = x - z.x
              const dy = y - z.y
              updateZone(z.id, { x, y, ...(z.outline ? { outline: z.outline.map((p) => ({ x: p.x + dx, y: p.y + dy })) } : {}) })
            }
            const at = obstaclePosition(z, deck)
            const field = 'h-7 w-14 px-1.5 text-right text-xs tabular-nums'
            // Over the deck: cargo stands under it, its height is the room
            // under it, nothing is kept clear round it.
            const overhead = isOverheadZone(z)
            return (
              <li key={z.id} className="space-y-1 rounded-md border border-line p-1.5" data-obstacle={z.id}>
                <div className="flex items-center gap-1.5">
                  {overhead ? (
                    <ArrowUpToLine className="h-3.5 w-3.5 shrink-0 text-ink-2" aria-hidden="true" />
                  ) : (
                    <Ban className="h-3.5 w-3.5 shrink-0 text-danger" aria-hidden="true" />
                  )}
                  <TextField
                    label={`Название препятствия «${z.name}»`}
                    value={z.name}
                    onCommit={(v) => v.trim() && updateZone(z.id, { name: v.trim() })}
                    className="h-7 min-w-0 flex-1 text-sm"
                  />
                  <select
                    aria-label={`Тип «${z.name}»`}
                    value={obstacleKindOf(z)}
                    onChange={(e) => {
                      if (isObstacleKind(e.target.value)) updateZone(z.id, obstacleKindPatch(z, e.target.value, unit))
                    }}
                    className="h-7 w-28 shrink-0 rounded border border-input bg-background px-1 text-xs text-ink"
                  >
                    {OBSTACLE_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {OBSTACLE_KIND_LABEL[k]}
                      </option>
                    ))}
                  </select>
                  <RemoveButton label={`Удалить препятствие «${z.name}»`} onClick={() => removeZone(z.id)} />
                </div>
                <div className="flex flex-wrap items-center gap-1 pl-5 text-xs text-ink-2">
                  от кормы
                  <NumberField aria-label={`От кормы «${z.name}», ${u}`} value={at.fromStern} onCommit={(v) => moveTo({ fromStern: v })} className={field} />
                  от лев. борта
                  <NumberField aria-label={`От левого борта «${z.name}», ${u}`} value={at.fromPort} onCommit={(v) => moveTo({ fromPort: v })} className={field} />
                  {u}
                </div>
                <div className="flex flex-wrap items-center gap-1 pl-5 text-xs text-ink-2">
                  {z.shapeType === 'custom' ? (
                    <span>
                      своя форма, {fmtNumber(z.length)}×{fmtNumber(z.width)} {u}
                    </span>
                  ) : (
                    <>
                      вдоль
                      <NumberField aria-label={`Вдоль «${z.name}», ${u}`} value={z.length} min={0.01} onCommit={(v) => updateZone(z.id, { length: v })} className={field} />
                      поперёк
                      <NumberField aria-label={`Поперёк «${z.name}», ${u}`} value={z.width} min={0.01} onCommit={(v) => updateZone(z.id, { width: v })} className={field} />
                      {u}
                    </>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1 pl-5 text-xs text-ink-2">
                  {overhead ? 'просвет под ним' : 'высота'}
                  <NumberField
                    aria-label={overhead ? `Просвет под «${z.name}», ${u}` : `Высота «${z.name}», ${u}`}
                    value={z.height}
                    min={0}
                    placeholder="—"
                    onCommit={(v) => updateZone(z.id, { height: v })}
                    onClear={() => updateZone(z.id, { height: undefined })}
                    className={field}
                  />
                  {!overhead && (
                    <>
                      запас
                      <NumberField
                        aria-label={`Запас вокруг «${z.name}», ${u}`}
                        value={z.margin ?? 0}
                        min={0}
                        onCommit={(v) => updateZone(z.id, { margin: v > 0 ? v : undefined })}
                        className={field}
                      />
                    </>
                  )}
                  {u}
                </div>
                {isCraneZone(z) && <CraneChart zone={z} unitLabel={u} />}
              </li>
            )
          })}
        </ul>
      )}
    </PanelBlock>
  )
}

// A crane's load chart and rigging (cranes.ts): with a chart, cargo goes
// only where a crane lifts it, and «Проверки» says of each stack whether it
// does. Lines are kept as typed; a new or pasted one goes in by radius.
function CraneChart({ zone: z, unitLabel: u }: { zone: RestrictionZone; unitLabel: string }) {
  const updateZone = useCalculator((s) => s.updateRestrictionZone)
  const chart = z.liftChart ?? []
  const set = (lines: LiftRating[]) => updateZone(z.id, { liftChart: lines.length > 0 ? lines : undefined })
  const byRadius = (lines: LiftRating[]) => [...lines].sort((a, b) => a.radius - b.radius)
  return (
    <div className="space-y-1.5 pl-5" data-crane-chart={z.id}>
      <p className="text-xs text-ink-2">
        Грузоподъёмность по вылету — из таблицы крана, для подъёма с судна при расчётной волне. Вылет — от центра препятствия (ось
        поворота) до центра груза. Первая строка — наименьший вылет: ближе кран груз не ставит. Между строками берётся меньшая
        грузоподъёмность.
      </p>
      <ValueTable
        label={`Грузоподъёмность «${z.name}»`}
        columns={[
          { key: 'radius', label: 'Вылет', unit: u, min: 0 },
          { key: 'swl', label: 'Грузоподъёмность', unit: 'т', min: 0 },
        ]}
        rows={chart.map((r) => [r.radius, r.swl])}
        onChange={(row, column, value) => {
          if (typeof value !== 'number') return
          set(chart.map((r, i) => (i !== row ? r : column === 0 ? { ...r, radius: value } : { ...r, swl: value })))
        }}
        onAdd={([radius, swl]) => {
          if (typeof radius === 'number' && typeof swl === 'number') set(byRadius([...chart, { radius, swl }]))
        }}
        onRemove={(row) => set(chart.filter((_, i) => i !== row))}
        onPaste={(rows) => set(byRadius(rows.flatMap(([radius, swl]) => (typeof radius === 'number' && typeof swl === 'number' ? [{ radius, swl }] : []))))}
        pasteHint="Строка на строку таблицы крана: вылет и грузоподъёмность, два столбца — для одной высоты волны."
        addLabel="Строка"
        emptyText="Таблицы нет — кран только препятствие, подъём не проверяется."
      />
      <div className="flex flex-wrap items-center gap-1 text-xs text-ink-2">
        вес такелажа
        <NumberField
          aria-label={`Вес такелажа «${z.name}», т`}
          value={z.rigging}
          min={0}
          placeholder="—"
          onCommit={(v) => updateZone(z.id, { rigging: v })}
          onClear={() => updateZone(z.id, { rigging: undefined })}
          className="h-7 w-14 px-1.5 text-right text-xs tabular-nums"
        />
        т (стропы, скобы, траверса)
      </div>
    </div>
  )
}

// Where the obstacles came from, and who checked them against the deck
// (deckSurvey.ts): the check holds for the deck it was made on — a changed
// obstacle takes it back.
function DeckSurveyBox() {
  const deck = useCalculator((s) => s.deck)
  const setSource = useCalculator((s) => s.setDeckSurveySource)
  const confirm = useCalculator((s) => s.confirmDeckSurvey)
  const clear = useCalculator((s) => s.clearDeckSurveyCheck)
  const state = deckSurveyState(deck)
  const source = deck.survey?.source
  const [by, setBy] = useState(deck.survey?.confirmedBy ?? '')
  const canConfirm = !!source && source !== 'none' && by.trim().length > 0
  return (
    <div className="space-y-1.5 rounded-md border border-line p-2" data-testid="deck-survey">
      <label className="flex items-center justify-between gap-2 text-xs text-ink-2">
        Откуда препятствия
        <select
          aria-label="Откуда препятствия"
          value={source ?? ''}
          onChange={(e) => {
            const v = e.target.value
            if (v === 'drawing' || v === 'measured' || v === 'none') setSource(v)
          }}
          className="h-7 rounded border border-input bg-background px-1 text-xs text-ink"
        >
          <option value="" disabled>
            Не указано
          </option>
          {(['drawing', 'measured', 'none'] as const).map((k) => (
            <option key={k} value={k}>
              {DECK_SURVEY_SOURCE_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <p
        role="status"
        data-survey-state={state.status}
        className={cn('flex items-start gap-1.5 text-xs', state.status === 'confirmed' ? 'text-ok' : state.status === 'changed' ? 'text-warn' : 'text-ink-2')}
      >
        {state.status === 'confirmed' ? <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
        <span>{capitalised(deckSurveyLine(state))}</span>
      </p>
      {state.status === 'confirmed' ? (
        <button type="button" onClick={clear} className="text-xs text-ink-2 underline underline-offset-4 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Снять отметку
        </button>
      ) : (
        source !== 'none' && (
          <div className="flex items-center gap-1.5">
            <Input
              aria-label="Кто сверил"
              value={by}
              placeholder="Кто сверил: фамилия, должность"
              onChange={(e) => setBy(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && canConfirm) confirm(by)
              }}
              className="h-7 min-w-0 flex-1 text-xs"
            />
            <button
              type="button"
              disabled={!canConfirm}
              onClick={() => confirm(by)}
              className="inline-flex h-7 shrink-0 items-center rounded-md border border-line px-2 text-xs font-medium hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Сверено
            </button>
          </div>
        )
      )}
      {state.status !== 'confirmed' && source !== 'none' && (
        <Hint>Сверьте препятствия с палубой — по чертежу или замерами на борту — и отметьте, кто сверил. Изменение палубы или препятствий снимает отметку.</Hint>
      )}
    </div>
  )
}

export function SocketsBlock() {
  const sockets = useCalculator((s) => s.deck.powerSockets ?? EMPTY_SOCKETS)
  const placing = useCalculator((s) => s.placingPowerSocket)
  const setPlacing = useCalculator((s) => s.setPlacingPowerSocket)
  const removeSocket = useCalculator((s) => s.removePowerSocket)
  return (
    <PanelBlock title="Розетки" fold="sockets">
      <ToolButton pressed={placing} onClick={() => setPlacing(!placing)}>
        <Plug className="h-4 w-4" aria-hidden="true" />
        Поставить розетку
      </ToolButton>
      {placing && <Hint>Кликните у края палубы — розетка встанет на ближайшую точку контура. Это метка для рефконтейнеров, груз рядом ставить можно.</Hint>}
      {sockets.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Розетки на палубе">
          {sockets.map((s, i) => (
            <li key={s.id} className="flex items-center gap-1 rounded-md border border-line pl-2 text-sm">
              <Plug className="h-3.5 w-3.5 text-ink-2" aria-hidden="true" />
              {i + 1}
              <RemoveButton label={`Удалить розетку ${i + 1}`} onClick={() => removeSocket(s.id)} />
            </li>
          ))}
        </ul>
      )}
    </PanelBlock>
  )
}

// «Точки крепления на палубе» (spec 8.1): lashing points tied to no stack —
// put on the empty deck. A point tied to a stack is its inspector's.
export function DeckLashingPointsBlock() {
  const points = useCalculator((s) => s.deck.lashingPoints ?? EMPTY_POINTS)
  const unit = useCalculator((s) => s.deck.unit)
  const placing = useCalculator((s) => s.placingLashingPoint)
  const setPlacing = useCalculator((s) => s.setPlacingLashingPoint)
  const removePoint = useCalculator((s) => s.removeLashingPoint)
  const free = points.filter((p) => !p.placementId)
  const u = UNIT_LABEL[unit]
  return (
    <PanelBlock title="Точки крепления на палубе" fold="lashing">
      <ToolButton pressed={placing} onClick={() => setPlacing(!placing)}>
        <Anchor className="h-4 w-4" aria-hidden="true" />
        Поставить точку
      </ToolButton>
      {placing && <Hint>Клик по пустой палубе ставит точку; клик у угла штабеля — крепление этого штабеля. Esc — готово.</Hint>}
      {free.length > 0 && (
        <ul className="space-y-1" aria-label="Точки крепления без штабеля">
          {free.map((p, i) => {
            const name = p.label ?? `Точка ${i + 1}`
            return (
              <li key={p.id} className="flex items-center gap-1.5 text-sm">
                <Anchor className="h-3.5 w-3.5 shrink-0 text-ink-2" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <span className="text-xs tabular-nums text-ink-2">
                  {fmtNumber(p.x)}; {fmtNumber(p.y)} {u}
                </span>
                <RemoveButton label={`Удалить «${name}»`} onClick={() => removePoint(p.id)} />
              </li>
            )
          })}
        </ul>
      )}
    </PanelBlock>
  )
}

export function MarksBlock() {
  const marks = useCalculator((s) => s.deck.annotations ?? EMPTY_MARKS)
  const placing = useCalculator((s) => s.placingAnnotation)
  const setPlacing = useCalculator((s) => s.setPlacingAnnotation)
  const updateMark = useCalculator((s) => s.updateAnnotation)
  const removeMark = useCalculator((s) => s.removeAnnotation)
  const armed = placing?.kind === 'note'
  return (
    <PanelBlock title="Метки" fold="marks">
      <div className="flex flex-wrap gap-1.5">
        <ToolButton pressed={armed && !placing.withLeader} onClick={() => setPlacing(armed && !placing.withLeader ? null : { kind: 'note', withLeader: false })}>
          <MessageSquare className="h-4 w-4" aria-hidden="true" />
          Заметка
        </ToolButton>
        <ToolButton pressed={armed && placing.withLeader} onClick={() => setPlacing(armed && placing.withLeader ? null : { kind: 'note', withLeader: true })}>
          <MessageSquare className="h-4 w-4" aria-hidden="true" />
          Со сноской
        </ToolButton>
      </div>
      {placing && (
        <Hint>
          {placing.withLeader
            ? 'Клик 1 — точка, на которую указывает сноска (можно на груз). Клик 2 — где встанет текст.'
            : 'Кликните по палубе — текст встанет в этой точке. Сам текст задайте в списке ниже.'}
        </Hint>
      )}
      {marks.length > 0 && (
        <ul className="space-y-1.5" aria-label="Метки на палубе">
          {marks.map((a, i) => (
            <li key={a.id} className="flex items-center gap-1.5">
              <TextField
                label={`Текст метки ${i + 1}`}
                value={a.text}
                placeholder="Текст"
                onCommit={(text) => updateMark(a.id, { text })}
                className="h-7 min-w-0 flex-1 px-1.5 text-sm"
              />
              {a.leaderX !== undefined && (
                <button
                  type="button"
                  onClick={() => updateMark(a.id, { leaderX: undefined, leaderY: undefined })}
                  className="shrink-0 text-xs text-ink-2 underline hover:text-ink"
                >
                  Без сноски
                </button>
              )}
              <RemoveButton label={`Удалить метку ${i + 1}`} onClick={() => removeMark(a.id)} />
            </li>
          ))}
        </ul>
      )}
    </PanelBlock>
  )
}
