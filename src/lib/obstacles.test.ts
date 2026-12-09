import { describe, it, expect } from 'vitest'
import {
  clipToDeckRect,
  packDeck,
  packingResultFromManual,
  polygonsOverlap,
  restrictionZoneExclusions,
  restrictionZoneSlabs,
  zoneKeepClearPieces,
  type CargoItem,
  type RestrictionZone,
} from './packing'
import { placementProblem } from './placementProblem'
import { newTypedObstacle, obstacleCornerFor, obstacleKindPatch, obstaclePosition } from './obstacles'
import { sceneObstacles, FLAT_OBSTACLE } from './sceneObstacles'

// Spec 2026-12-02: obstacles by kind, with a height and a keep-clear distance.

const square = (x: number, y: number, side: number) => [
  { x, y },
  { x: x + side, y },
  { x: x + side, y: y + side },
  { x, y: y + side },
]
// A point stands in the grown obstacle when a tiny square at it overlaps a piece.
const blocked = (z: RestrictionZone, x: number, y: number) => zoneKeepClearPieces(z).some((piece) => polygonsOverlap(square(x - 0.001, y - 0.001, 0.002), piece))

describe('the keep-clear distance around an obstacle', () => {
  const crane: RestrictionZone = { id: 'c', name: 'Кран', shapeType: 'rect', x: 4, y: 4, width: 2, length: 2, kind: 'crane', margin: 0.5 }

  it('grows a rectangle by the distance every way, square corners and all', () => {
    const [itself, grown] = zoneKeepClearPieces(crane)
    expect(itself).toHaveLength(4)
    const xs = grown.map((p) => p.x)
    const ys = grown.map((p) => p.y)
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([3.5, 6.5, 3.5, 6.5])
    expect(blocked(crane, 3.55, 3.55)).toBe(true)
    expect(blocked(crane, 3.45, 5)).toBe(false)
  })

  it('is the obstacle alone with none', () => {
    expect(zoneKeepClearPieces({ ...crane, margin: undefined })).toHaveLength(1)
    expect(restrictionZoneExclusions([{ ...crane, margin: undefined }]).map((e) => e.keepClear)).toEqual([false])
  })

  it('keeps a hand-drawn obstacle\'s notch free beyond the distance', () => {
    // An L: 4 × 4 with the top-right 2 × 2 cut out, 0.3 m around it.
    const l: RestrictionZone = {
      id: 'l',
      name: 'Г',
      shapeType: 'custom',
      x: 0,
      y: 0,
      width: 4,
      length: 4,
      outline: [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 4, y: 2 },
        { x: 2, y: 2 },
        { x: 2, y: 4 },
        { x: 0, y: 4 },
      ],
      margin: 0.3,
    }
    // Deep in the notch: free. Within 0.3 of its edges: kept clear.
    expect(blocked(l, 3, 3)).toBe(false)
    expect(blocked(l, 2.25, 3)).toBe(true)
    expect(blocked(l, 3, 2.25)).toBe(true)
    expect(blocked(l, 2.4, 2.4)).toBe(false)
    // Outside the L's outer edges too.
    expect(blocked(l, -0.25, 1)).toBe(true)
    expect(blocked(l, -0.35, 1)).toBe(false)
  })

  it('grows a slanted shape along its slant, not as its bounding box', () => {
    const tri: RestrictionZone = { id: 't', name: 'Т', shapeType: 'triangle', x: 0, y: 0, width: 4, length: 4, margin: 0.2 }
    // The bounding box's empty top corner stays free.
    expect(blocked(tri, 0.3, 0.3)).toBe(false)
    expect(blocked(tri, 2, -0.15)).toBe(true)
  })

  it('reserves its cells in the packer grown by the distance', () => {
    const slabs = restrictionZoneSlabs(crane, 20, 20)
    expect(Math.min(...slabs.map((r) => r.x))).toBeCloseTo(3.5, 9)
    expect(Math.max(...slabs.map((r) => r.x + r.width))).toBeCloseTo(6.5, 9)
  })
})

describe('the keep-clear area as drawn', () => {
  it('is cut to the deck: past its edge there is no cargo to keep off', () => {
    // A square reaching 0.5 past the deck's left and bottom edges.
    const cut = clipToDeckRect(square(-0.5, -0.5, 2), 10, 20)
    const xs = cut.map((p) => p.x)
    const ys = cut.map((p) => p.y)
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([0, 1.5, 0, 1.5])
    // Wholly on the deck: as it was. Wholly off it: nothing.
    expect(clipToDeckRect(square(2, 2, 1), 10, 20)).toHaveLength(4)
    expect(clipToDeckRect(square(-3, 2, 1), 10, 20)).toEqual([])
  })
})

describe('cargo keeps the distance, laid out and placed by hand alike', () => {
  const boxes: CargoItem[] = [{ id: 'a', name: 'Box', width: 1, length: 1, height: 1, quantity: 60, color: '#000', allowRotation: true }]
  const zone: RestrictionZone = { id: 'z', name: 'Кран', shapeType: 'rect', x: 3, y: 3, width: 2, length: 2, kind: 'crane' }
  // The gap between a stack and the obstacle, along whichever axis parts them.
  const apart = (p: { x: number; y: number; width: number; length: number }) =>
    Math.max(zone.x - (p.x + p.width), p.x - (zone.x + zone.width), zone.y - (p.y + p.length), p.y - (zone.y + zone.length))

  it('auto layout: no stack nearer the obstacle than its distance, though one comes right up to it with none', () => {
    const tight = packDeck(10, 10, boxes, { restrictionZones: [zone] })
    expect(Math.min(...tight.placed.map(apart))).toBeLessThan(0.5)
    const kept = packDeck(10, 10, boxes, { restrictionZones: [{ ...zone, margin: 1 }] })
    expect(kept.placed.length).toBeGreaterThan(0)
    for (const p of kept.placed) expect(apart(p)).toBeGreaterThanOrEqual(1 - 1e-9)
  })

  it('a pin within the distance is refused', () => {
    const pin = { id: 'p', itemId: 'a', name: 'Box', x: 1.5, y: 3, width: 1, length: 1, layers: 1, rotated: false, color: '#000' }
    const r = packDeck(10, 10, [{ ...boxes[0], quantity: 1 }], { restrictionZones: [{ ...zone, margin: 1 }], pinned: [pin] })
    expect(r.unplaced.some((u) => u.kind === 'pin')).toBe(true)
    const clear = packDeck(10, 10, [{ ...boxes[0], quantity: 1 }], { restrictionZones: [{ ...zone, margin: 0.4 }], pinned: [pin] })
    expect(clear.unplaced.some((u) => u.kind === 'pin')).toBe(false)
  })

  it('a stack standing by hand within the distance is flagged, one beyond it isn\'t', () => {
    const near = { id: 'm', itemId: 'a', name: 'Box', x: 1.5, y: 3, width: 1, length: 1, layers: 1, rotated: false, color: '#000' }
    const far = { ...near, id: 'f', x: 0.5 }
    const r = packingResultFromManual(10, 10, [near, far], 2, boxes, 0, undefined, { boardOffset: 0, gap: 0, restrictionZones: [{ ...zone, margin: 1 }] })
    expect(r.placed.map((p) => p.conflict)).toEqual(['В зоне ограничения', undefined])
  })

  it('a click says whether it is in the obstacle or only too near it', () => {
    const around = { others: [], gap: 0, unitLabel: 'м', restrictionZones: [{ ...zone, margin: 1 }] }
    expect(placementProblem({ x: 1.5, y: 3, width: 1, length: 1 }, around)).toBe('ближе 1 м к препятствию «Кран»')
    expect(placementProblem({ x: 2.5, y: 3, width: 1, length: 1 }, around)).toBe('препятствие «Кран»')
    expect(placementProblem({ x: 0.5, y: 3, width: 1, length: 1 }, around)).toBeNull()
  })
})

describe('an obstacle\'s kind and position', () => {
  it('a new kind brings its own distance, unless the user set one', () => {
    expect(obstacleKindPatch({}, 'ladder', 'm')).toEqual({ kind: 'ladder', margin: 0.6 })
    // The crane's 0.5 was the kind's: a ladder takes its own.
    expect(obstacleKindPatch({ kind: 'crane', margin: 0.5 }, 'ladder', 'm')).toEqual({ kind: 'ladder', margin: 0.6 })
    // 1.2 is the user's: it stays.
    expect(obstacleKindPatch({ kind: 'crane', margin: 1.2 }, 'ladder', 'm')).toEqual({ kind: 'ladder', margin: 1.2 })
    // A passage keeps nothing round it.
    expect(obstacleKindPatch({ kind: 'crane', margin: 0.5 }, 'passage', 'm')).toEqual({ kind: 'passage', margin: undefined })
    // In centimetres.
    expect(obstacleKindPatch({}, 'hatch', 'cm')).toEqual({ kind: 'hatch', margin: 50 })
  })

  it('is typed from the stern and the port side, the stern being whichever end the bow isn\'t', () => {
    const z = { x: 2, y: 3, length: 4 }
    expect(obstaclePosition(z, { length: 20 })).toEqual({ fromStern: 3, fromPort: 2 })
    expect(obstaclePosition(z, { length: 20, deckForwardIsPositiveY: false })).toEqual({ fromStern: 13, fromPort: 2 })
    expect(obstacleCornerFor(z, { fromStern: 13 }, { length: 20, deckForwardIsPositiveY: false })).toEqual({ x: 2, y: 3 })
    expect(obstacleCornerFor(z, { fromPort: 5 }, { length: 20 })).toEqual({ x: 5, y: 3 })
  })

  it('one typed in starts as a metre square at the stern\'s port corner', () => {
    expect(newTypedObstacle(3, { length: 20, unit: 'm' })).toMatchObject({ name: 'Препятствие 3', x: 0, y: 0, width: 1, length: 1, kind: 'other' })
    expect(newTypedObstacle(1, { length: 2000, unit: 'cm', deckForwardIsPositiveY: false })).toMatchObject({ x: 0, y: 1900, width: 100, length: 100 })
  })
})

describe('obstacles in 3D', () => {
  it('stand at their height by kind; with none given, or a passage, lie flat', () => {
    const [crane, hatch, passage] = sceneObstacles(
      [
        { id: 'c', name: 'Кран', shapeType: 'rect', x: 2, y: 4, width: 2, length: 2, kind: 'crane', height: 3 },
        { id: 'h', name: 'Люк', shapeType: 'rect', x: 0, y: 0, width: 1, length: 1, kind: 'hatch' },
        { id: 'p', name: 'Проход', shapeType: 'rect', x: 0, y: 8, width: 10, length: 1, kind: 'passage', height: 2 },
      ],
      10,
      20
    )
    expect(crane).toMatchObject({ kind: 'crane', height: 3, heightGiven: true })
    // Its outline from the deck's middle, the far end of the length negative.
    expect(crane.points[0]).toEqual({ x: -3, y: 6 })
    expect(hatch).toMatchObject({ height: FLAT_OBSTACLE, heightGiven: false })
    expect(passage).toMatchObject({ height: FLAT_OBSTACLE, heightGiven: false })
  })
})
