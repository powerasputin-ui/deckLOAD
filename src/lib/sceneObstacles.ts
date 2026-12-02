// The deck's obstacles as the 3D view draws them (spec 2026-12-02): each its
// own outline raised to its height, coloured by what it is. One with no
// height given is drawn as a thin see-through slab — its place, not a
// height the app would have made up. A passage is flat: it is room to keep.
import type { ObstacleKind, RestrictionZone } from './packing'
import { restrictionZonePolygon } from './packing'
import { obstacleKindOf } from './obstacles'

export const OBSTACLE_COLOR: Record<ObstacleKind, string> = {
  crane: '#d97706',
  ladder: '#475569',
  hatch: '#64748b',
  vent: '#94a3b8',
  bollard: '#1f2937',
  passage: '#16a34a',
  other: '#b91c1c',
}

// How thick the flat ones are, in the deck's unit (a hair over the deck).
export const FLAT_OBSTACLE = 0.04

export interface SceneObstacle {
  key: string
  kind: ObstacleKind
  // Its outline in the plan's own frame, ready for a THREE.Shape: x from the
  // deck's middle, and −(y from the middle) — the shape is laid down onto
  // the deck by a −90° turn about x, as the deck's own outline is.
  points: { x: number; y: number }[]
  height: number
  color: string
  // False when no height is given: drawn flat and see-through.
  heightGiven: boolean
}

export function sceneObstacles(zones: readonly RestrictionZone[] | undefined, deckWidth: number, deckLength: number): SceneObstacle[] {
  return (zones ?? []).map((z) => {
    const kind = obstacleKindOf(z)
    const heightGiven = kind !== 'passage' && z.height !== undefined && z.height > 0
    return {
      key: `obstacle-${z.id}`,
      kind,
      points: restrictionZonePolygon(z).map((p) => ({ x: p.x - deckWidth / 2, y: -(p.y - deckLength / 2) })),
      height: heightGiven ? z.height! : FLAT_OBSTACLE,
      color: OBSTACLE_COLOR[kind],
      heightGiven,
    }
  })
}
