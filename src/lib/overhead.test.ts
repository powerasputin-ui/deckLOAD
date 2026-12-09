import { describe, it, expect } from 'vitest'
import {
  overheadOver,
  packDeck,
  packingResultFromManual,
  restrictionZoneExclusions,
  restrictionZoneSlabs,
  zoneMargin,
  type CargoItem,
  type RestrictionZone,
} from './packing'
import { placementProblem } from './placementProblem'
import { obstacleKindPatch, overheadsWithoutRoom } from './obstacles'
import { sceneObstacles, FLAT_OBSTACLE, OVERHEAD_SLAB } from './sceneObstacles'

// Spec 2026-12-09: an obstacle over the deck — a walkway, a crane's boom at
// rest — takes no deck: cargo stands under it as high as the room under it.

const walkway = (over: Partial<RestrictionZone> = {}): RestrictionZone => ({
  id: 'w',
  name: 'Мосток',
  shapeType: 'rect',
  x: 0,
  y: 0,
  width: 2,
  length: 2,
  kind: 'overhead',
  height: 2.5,
  ...over,
})
const box = (over: Partial<CargoItem> = {}): CargoItem => ({
  id: 'a',
  name: 'Ящик',
  width: 1.8,
  length: 1.8,
  height: 1,
  quantity: 3,
  maxLayers: 3,
  color: '#000',
  allowRotation: false,
  ...over,
})
const heightOf = (p: { height: number; stackedCount: number }) => p.height * p.stackedCount

describe('what stands under an obstacle over the deck', () => {
  it('a footprint under it gets its room; at its edge, beside it or with no room given, none', () => {
    expect(overheadOver({ x: 0.5, y: 0.5, width: 1, length: 1 }, [walkway()])).toMatchObject({ room: 2.5, zone: { name: 'Мосток' } })
    // Partly under is under.
    expect(overheadOver({ x: 1.5, y: 0.5, width: 1, length: 1 }, [walkway()])?.room).toBe(2.5)
    expect(overheadOver({ x: 2, y: 0, width: 1, length: 1 }, [walkway()])).toBeNull()
    expect(overheadOver({ x: 0.5, y: 0.5, width: 1, length: 1 }, [walkway({ height: undefined })])).toBeNull()
    // An obstacle on the deck holds no room over cargo.
    expect(overheadOver({ x: 0.5, y: 0.5, width: 1, length: 1 }, [walkway({ kind: 'crane' })])).toBeNull()
  })

  it('under two, the lower room holds', () => {
    const boom = walkway({ id: 'b', name: 'Стрела', x: 1, height: 1.2 })
    expect(overheadOver({ x: 0.5, y: 0.5, width: 1, length: 1 }, [walkway(), boom])).toMatchObject({ room: 1.2, zone: { name: 'Стрела' } })
  })

  it('takes no deck and keeps nothing clear round it, whatever distance it carries', () => {
    const z = walkway({ margin: 0.5 })
    expect(zoneMargin(z)).toBe(0)
    expect(restrictionZoneSlabs(z, 10, 10)).toEqual([])
    expect(restrictionZoneExclusions([z])).toEqual([])
  })
})

describe('the packer under an obstacle over the deck', () => {
  it('stands a full stack clear of it while there is deck clear of it', () => {
    // A 4 × 2 deck: two 2 × 2 places, the left one under a 2.5 m walkway.
    const r = packDeck(4, 2, [box({ quantity: 3 })], { restrictionZones: [walkway()] })
    expect(r.placed).toHaveLength(1)
    expect(r.placed[0].x).toBeGreaterThanOrEqual(2)
    expect(heightOf(r.placed[0])).toBe(3)
  })

  it('with only the deck under it left, stands as many tiers there as the room takes, the rest elsewhere or unplaced', () => {
    const r = packDeck(4, 2, [box({ quantity: 6 })], { restrictionZones: [walkway()] })
    const under = r.placed.filter((p) => p.x < 2)
    const clear = r.placed.filter((p) => p.x >= 2)
    expect(clear.map(heightOf)).toEqual([3])
    expect(under.map(heightOf)).toEqual([2])
    expect(r.placedCount).toBe(5)
    expect(r.unplaced.map((u) => u.reason)).toEqual(['Недостаточно свободного места (1 ед.)'])
  })

  it('one unit higher than the room under every place left is «выше просвета», named', () => {
    const r = packDeck(2, 2, [box({ height: 3, quantity: 2, maxLayers: 1 })], { restrictionZones: [walkway()] })
    expect(r.placed).toHaveLength(0)
    expect(r.unplaced.map((u) => u.reason)).toEqual(['Выше просвета под «Мосток» (2 ед.)'])
  })

  it('with no room given, it doesn\'t hold the cargo under it', () => {
    const r = packDeck(2, 2, [box({ quantity: 3 })], { restrictionZones: [walkway({ height: undefined })] })
    expect(r.placed.map(heightOf)).toEqual([3])
  })

  it('a pin higher than the room under it is refused; one within it stands', () => {
    const pin = { id: 'p', itemId: 'a', name: 'Ящик', x: 0.1, y: 0.1, width: 1.8, length: 1.8, layers: 3, rotated: false, color: '#000' }
    const tall = packDeck(4, 2, [box()], { restrictionZones: [walkway()], pinned: [pin] })
    expect(tall.unplaced.filter((u) => u.kind === 'pin').map((u) => u.reason)).toEqual(['Закреплённая позиция выше просвета под «Мосток»'])
    const low = packDeck(4, 2, [box()], { restrictionZones: [walkway()], pinned: [{ ...pin, layers: 2 }] })
    expect(low.unplaced.filter((u) => u.kind === 'pin')).toEqual([])
  })
})

describe('placed by hand under an obstacle over the deck', () => {
  const placement = { id: 'm', itemId: 'a', name: 'Ящик', x: 0.1, y: 0.1, width: 1.8, length: 1.8, layers: 3, rotated: false, color: '#000' }
  const checks = { boardOffset: 0, gap: 0, restrictionZones: [walkway()] }

  it('a stack higher than the room is flagged, a lower one isn\'t', () => {
    const tall = packingResultFromManual(4, 2, [placement], 3, [box()], 0, undefined, checks)
    expect(tall.placed.map((p) => p.conflict)).toEqual(['Выше просвета под «Мосток»'])
    const low = packingResultFromManual(4, 2, [{ ...placement, layers: 2 }], 2, [box()], 0, undefined, checks)
    expect(low.placed.map((p) => p.conflict)).toEqual([undefined])
  })

  it('a click or a move says the room, and only for a column higher than it', () => {
    const around = { others: [], gap: 0, unitLabel: 'м', restrictionZones: [walkway()] }
    const at = { x: 0.1, y: 0.1, width: 1.8, length: 1.8 }
    expect(placementProblem({ ...at, stackHeight: 3 }, around)).toBe('штабель 3 м выше просвета 2.50 м под «Мосток»')
    expect(placementProblem({ ...at, stackHeight: 2.5 }, around)).toBeNull()
    expect(placementProblem({ ...at, x: 2.1, stackHeight: 3 }, around)).toBeNull()
    // Not told the height: not checked.
    expect(placementProblem(at, around)).toBeNull()
  })
})

describe('an obstacle over the deck in «Судно» and in 3D', () => {
  it('its height is the room under it: a change over the deck or onto it drops the figure', () => {
    // Applied as the store applies it ({ ...zone, ...patch }): toEqual alone
    // can't tell a patch that drops the height from one that leaves it.
    const crane = { kind: 'crane' as const, margin: 0.5, height: 4 }
    const walk = { kind: 'overhead' as const, height: 2.5 }
    expect({ ...crane, ...obstacleKindPatch(crane, 'overhead', 'm') }).toStrictEqual({ kind: 'overhead', margin: undefined, height: undefined })
    expect({ ...walk, ...obstacleKindPatch(walk, 'ladder', 'm') }).toStrictEqual({ kind: 'ladder', margin: 0.6, height: undefined })
    // On the deck either way, the height stays.
    expect({ ...crane, ...obstacleKindPatch(crane, 'ladder', 'm') }.height).toBe(4)
  })

  it('one with no room given is named', () => {
    expect(overheadsWithoutRoom([walkway(), walkway({ id: 'b', name: 'Стрела', height: undefined }), walkway({ id: 'c', kind: 'crane', height: undefined })]).map((z) => z.name)).toEqual(['Стрела'])
  })

  it('3D: a slab with its underside at the room; with no room given, flat on the deck', () => {
    const [given, unknown] = sceneObstacles([walkway(), walkway({ id: 'b', height: undefined })], 10, 10)
    expect(given).toMatchObject({ kind: 'overhead', lift: 2.5, height: OVERHEAD_SLAB, heightGiven: true })
    expect(unknown).toMatchObject({ lift: 0, height: FLAT_OBSTACLE, heightGiven: false })
  })
})
