// Obstacles on a deck by what they are (spec 2026-12-02): a crane's
// pedestal, a ladder, a hatch… A kind starts an obstacle with a keep-clear
// distance cargo stays from it — the user's to change. It takes up a
// tracing error of a few tens of centimetres and leaves room to reach a
// ladder or open a hatch. No code gives these figures: they are a start,
// not a rule. A passage is itself the room to keep: nothing around it.
import type { ObstacleKind, RestrictionZone } from './packing'
import { convertLength, type Unit } from './units'

export const OBSTACLE_KINDS: readonly ObstacleKind[] = ['crane', 'ladder', 'hatch', 'vent', 'bollard', 'passage', 'overhead', 'other']

export const OBSTACLE_KIND_LABEL: Record<ObstacleKind, string> = {
  crane: 'Кран',
  ladder: 'Трап',
  hatch: 'Люк',
  vent: 'Вентиляция, трубы',
  bollard: 'Кнехты',
  passage: 'Проход',
  overhead: 'Над палубой',
  other: 'Прочее',
}

// The keep-clear distance a kind starts with, in metres.
export const OBSTACLE_DEFAULT_MARGIN_M: Record<ObstacleKind, number> = {
  crane: 0.5,
  ladder: 0.6,
  hatch: 0.5,
  vent: 0.3,
  bollard: 0.3,
  passage: 0,
  // Over the deck (a walkway, a boom at rest): cargo stands under it, as high
  // as the room under it (packing.ts overheadOver) — nothing kept round it.
  overhead: 0,
  other: 0,
}

export const obstacleKindOf = (z: { kind?: ObstacleKind }): ObstacleKind => z.kind ?? 'other'

// Obstacles over the deck with no room under them given: cargo under one
// isn't held to a height there (packing.ts overheadOver).
export const overheadsWithoutRoom = (zones: readonly RestrictionZone[] | undefined): RestrictionZone[] =>
  (zones ?? []).filter((z) => z.kind === 'overhead' && z.height === undefined)

export const isObstacleKind = (v: unknown): v is ObstacleKind => typeof v === 'string' && (OBSTACLE_KINDS as readonly string[]).includes(v)

// A kind's starting distance in the deck's unit.
export function defaultObstacleMargin(kind: ObstacleKind, unit: Unit): number {
  return convertLength(OBSTACLE_DEFAULT_MARGIN_M[kind], 'm', unit)
}

// The patch a change of kind makes: the new kind, and its starting distance
// in place of the old one's — unless the user set a distance of their own,
// which stays. Over the deck or onto it, the height goes: over the deck it
// is the room under the obstacle, on it the obstacle's own — a figure for
// one is no figure for the other.
export function obstacleKindPatch(
  z: Pick<RestrictionZone, 'kind' | 'margin'>,
  kind: ObstacleKind,
  unit: Unit
): Pick<RestrictionZone, 'kind' | 'margin' | 'height'> {
  const was = defaultObstacleMargin(obstacleKindOf(z), unit)
  const own = z.margin !== undefined && Math.abs(z.margin - was) > 1e-9
  const patch = { kind, margin: own ? z.margin : defaultObstacleMargin(kind, unit) || undefined }
  return (obstacleKindOf(z) === 'overhead') !== (kind === 'overhead') ? { ...patch, height: undefined } : patch
}

// Where an obstacle is, as a stack's position is typed (spec 6.5, page.tsx
// deckPointFor): its port side from the port edge, its aft end from the
// stern edge — which end of its length that is follows the bow.
export function obstaclePosition(
  z: Pick<RestrictionZone, 'x' | 'y' | 'length'>,
  deck: { length: number; deckForwardIsPositiveY?: boolean }
): { fromStern: number; fromPort: number } {
  return {
    fromStern: (deck.deckForwardIsPositiveY ?? true) ? z.y : deck.length - z.y - z.length,
    fromPort: z.x,
  }
}

// The corner (x, y) an obstacle's typed position puts it at.
export function obstacleCornerFor(
  z: Pick<RestrictionZone, 'x' | 'y' | 'length'>,
  to: { fromStern?: number; fromPort?: number },
  deck: { length: number; deckForwardIsPositiveY?: boolean }
): { x: number; y: number } {
  return {
    x: to.fromPort ?? z.x,
    y: to.fromStern === undefined ? z.y : (deck.deckForwardIsPositiveY ?? true) ? to.fromStern : deck.length - to.fromStern - z.length,
  }
}

// An obstacle typed in rather than drawn: a metre square at the stern's port
// corner, to be moved and sized by its figures.
export function newTypedObstacle(
  n: number,
  deck: { length: number; unit: Unit; deckForwardIsPositiveY?: boolean }
): Omit<RestrictionZone, 'id'> {
  const side = convertLength(1, 'm', deck.unit)
  const { x, y } = obstacleCornerFor({ x: 0, y: 0, length: side }, { fromStern: 0, fromPort: 0 }, deck)
  return { name: `Препятствие ${n}`, shapeType: 'rect', x, y, width: side, length: side, kind: 'other' }
}
