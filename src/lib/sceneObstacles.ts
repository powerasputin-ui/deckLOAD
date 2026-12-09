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
  overhead: '#0284c7',
  other: '#b91c1c',
}

// How thick the flat ones are, in the deck's unit (a hair over the deck).
export const FLAT_OBSTACLE = 0.04
// An obstacle over the deck is drawn as a slab this thick, its underside at
// the room under it.
export const OVERHEAD_SLAB = 0.25

export interface SceneObstacle {
  key: string
  kind: ObstacleKind
  // Its outline in the plan's own frame, ready for a THREE.Shape: x from the
  // deck's middle, and −(y from the middle) — the shape is laid down onto
  // the deck by a −90° turn about x, as the deck's own outline is.
  points: { x: number; y: number }[]
  height: number
  // How high its underside is: an obstacle over the deck is a slab up there;
  // 0 for one on the deck.
  lift: number
  color: string
  // False when no height is given: drawn flat and see-through.
  heightGiven: boolean
}

export function sceneObstacles(zones: readonly RestrictionZone[] | undefined, deckWidth: number, deckLength: number): SceneObstacle[] {
  return (zones ?? []).map((z) => {
    const kind = obstacleKindOf(z)
    const heightGiven = kind !== 'passage' && z.height !== undefined && z.height > 0
    // Over the deck: a slab at the room under it; with no room given, flat
    // on the deck like any obstacle of no height.
    const over = kind === 'overhead' && heightGiven
    return {
      key: `obstacle-${z.id}`,
      kind,
      points: restrictionZonePolygon(z).map((p) => ({ x: p.x - deckWidth / 2, y: -(p.y - deckLength / 2) })),
      height: over ? OVERHEAD_SLAB : heightGiven ? z.height! : FLAT_OBSTACLE,
      lift: over ? z.height! : 0,
      color: OBSTACLE_COLOR[kind],
      heightGiven,
    }
  })
}
