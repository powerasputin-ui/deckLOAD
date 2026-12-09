'use client'

import { useMemo, useRef, useState, useCallback, useEffect, forwardRef } from 'react'
import { createPortal } from 'react-dom'
import { useTheme } from '@/components/ThemeProvider'
import { craneLabel, cranesOf, fmtLiftT, liftRing, reachOf } from '@/lib/cranes'
import { THEME_TOKENS } from '@/lib/theme'
import { deckCornerOfScreenCorner, deckDrawnMirrored, deckDrawnTransposed, footprintOutlineOnDrawing, hullSideEdges, scaleBarSteps, sideLabels, zoneLevelSuffix } from '@/lib/deckDrawing'
import type { ObjectKind } from '@/lib/objectKind'
import { DeckDrawingFrame, DRAWING_MARGINS_PX } from './DeckDrawingFrame'
import { ZoomIn, ZoomOut, Maximize, Plug, Ruler, Ratio } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { readDeckPhoto } from '@/lib/deckPhoto'
import {
  computeGridStep,
  clampToDeck,
  collidesWithClearance,
  rectInsidePolygon,
  erodePolygon,
  dedupePolygonVertices,
  lashingPointExclusionRects,
  resolveSnappedDragPosition,
  checkZoneLoads,
  zoneIdsOverlapping,
  violatesSeparationForCategories,
  pipePyramidSpreadMargin,
  decomposePipePyramid,
  withHardBlockFootprint,
  addClearanceMargins,
  pyramidSpreadAsClearance,
  type PackingResult,
  type PlacedItem,
  type ManualPlacement,
  type PinnedPlacement,
  type LoadZone,
  type SeparationRule,
  type SeparationViolation,
  edgeClosestPoints,
  type LashingPoint,
  type PowerSocket,
  type DeckAnnotation,
  type AnnotationKind,
  nearestPointOnPolygon,
  type ClearanceMargin,
  type RestrictionZone,
  type RestrictionZoneShape,
  restrictionZoneExclusions,
  isOverheadZone,
  overheadOver,
  stackHeightOf,
  zoneKeepClearPieces,
  zoneMargin,
  clipToDeckRect,
  restrictionZonePolygon,
  polygonArea,
} from '@/lib/packing'
import { segmentsOf } from '@/lib/placementComposition'
import type { StackSecuring } from '@/lib/planFacts'
import { securingTitle } from '@/lib/securingWords'
import { UNIT_LABEL, autoPlacementKey } from '@/store/calculator'
import { DRAG_THRESHOLD_PX } from '@/lib/stackSelection'
import { capitalised, placementProblem, type PlacementSurroundings, type PlacementTarget } from '@/lib/placementProblem'
import { NAME_FONT_SIZE, layoutStackLabels, measureTextWidth, ownLabelSize, type StackLabelPlan } from '@/lib/labelLayout'
import { CARGO_INK, cargoToneForNumber } from '@/lib/cargoPalette'
import {
  ConflictHatch,
  HatchPatterns,
  LayerGhosts,
  LockBadge,
  LashingShortBadge,
  MergeTargetBadge,
  MixedLoadMarker,
  OverloadBadge,
  PowerSocketGlyph,
  RotatedMark,
  SELECTION_HALO_WIDTH,
  StackNumber,
  UnknownMakeupBadge,
  cornerMarksFit,
  lashingPointColor,
  stackOutline,
} from './deckMarks'
import { fmtNumber, cn } from '@/lib/utils'
import { v4 as uuid } from 'uuid'
import { toast } from 'sonner'
import { pipeLabelLine, pipeLines, pipeStrips, stripAcross, drawsAsPipe, footprintIsPipe } from '@/lib/pipeDrawing'

interface DeckVisualizationProps {
  result: PackingResult
  unit: 'm' | 'cm' | 'ft'
  // Where the canvas tools (zoom, fit, ruler, photo) go: the row above the
  // deck (spec 6.10). Without it they float over the deck's corner.
  toolbarContainer?: HTMLElement | null
  // The mini-panel of the selected stack (spec 6.6), placed over that stack
  // (deck units); page.tsx builds it from the selection and its actions.
  selectionTools?: React.ReactNode
  selectionAnchor?: { x: number; y: number; width: number; length: number }
  // The right-click menu of a stack: the inspector's actions. A right-click
  // selects the stack first, so they act on it.
  selectionMenu?: React.ReactNode
  // Pixels of the deck's box the inspector covers while it is open (spec
  // 5.4), on the side this view picks for it — reported by onInspectorSide.
  inspectorWidth?: number
  onInspectorSide?: (side: 'left' | 'right') => void
  // Which end of the deck length is the bow (stability.ts's convention) —
  // for the side labels around the deck.
  deckForwardIsPositiveY?: boolean
  // What the deck is of: a fixed platform's sides go by the compass.
  objectKind?: ObjectKind
  gap: number
  boardOffset: number
  showFreeSpace: boolean
  showGrid: boolean
  showLabels: boolean
  showCargoContents: boolean
  backgroundImage?: string
  backgroundImageOpacity?: number
  // The photo being moved or scaled, or calibrated by a known distance —
  // armed from «Судно» → «Фото палубы» (spec 8.1); null when neither.
  photoTool?: 'move' | 'calibrate' | null
  onSetPhotoTool?: (tool: 'move' | 'calibrate' | null) => void
  // Where/how big the photo is drawn — see DeckConfig.backgroundImageRect's
  // own doc comment. Undefined with backgroundImage set means a project
  // saved before this field existed; DeckVisualization falls back to the
  // deck's own rect in that one legacy case.
  backgroundImageRect?: { x: number; y: number; width: number; length: number }
  onSetBackgroundImage?: (dataUrl: string | null, rect?: { x: number; y: number; width: number; length: number }) => void
  onSetBackgroundImageRect?: (rect: { x: number; y: number; width: number; length: number }) => void
  // Real (possibly non-rectangular) deck silhouette — see DeckConfig.outline
  // in calculator.ts. Undefined = plain rectangle, today's behavior.
  deckOutline?: { x: number; y: number }[]
  editingDeckOutline?: boolean
  onSetDeckOutline?: (outline: { x: number; y: number }[] | undefined) => void
  onSetEditingDeckOutline?: (v: boolean) => void
  hoveredItemId: string | null
  onHover: (id: string | null) => void
  mode: 'auto' | 'manual'
  activeStamp: { id: string; width: number; length: number; height?: number; color: string; name: string; weight?: number; shape?: PlacedItem['shape']; outline?: { x: number; y: number }[] } | null
  stampRotated: boolean
  // Why the armed cargo can't be put down anywhere — all of it is placed,
  // or the deck's cargo limit is reached (the page decides; spec 7.1). The
  // shadow turns red with it; a click still goes to onPlace, which refuses.
  stampBlocked?: string | null
  onPlace?: (p: ManualPlacement) => void
  onMoveManual?: (id: string, x: number, y: number) => void
  onUpdateManualClearance?: (id: string, margin: ClearanceMargin) => void
  // Dragging one placement onto another merges them into a single stacked
  // footprint (layers add up, the dragged one is removed) — either the same
  // item, or a different item with the exact same footprint (e.g. a
  // "Дублировать" copy); the handler verifies the latter case is truly
  // physically identical (shape/height too) before committing.
  onMergeManual?: (draggedId: string, targetId: string) => void
  // What dropping the dragged stack on the target would give, for the label
  // next to the target (spec 6.7) — page.tsx checks merges.
  previewMerge?: (draggedId: string, targetId: string) => { ok: boolean; text: string } | null
  // A stack is being dragged (moved past the threshold): the page hides the
  // inspector meanwhile, so it doesn't cover where the stack may be dropped.
  onDragChange?: (dragging: boolean) => void
  manualPlacements: ManualPlacement[]
  // Interactive auto mode
  pinnedPlacements: PinnedPlacement[]
  selectedPinIds: string[]
  // Auto-placed stacks selected without pinning them (see the store's
  // selectedAutoKeys / autoPlacementKey).
  selectedAutoKeys?: string[]
  onToggleAutoSelection?: (key: string, additive: boolean) => void
  // `locked`: the position is the user's choice (lock badge, kept by
  // «Автораспределение») — set for every pin a user action creates.
  onPinPlaced?: (placed: { itemId: string; name: string; x: number; y: number; width: number; length: number; layers: number; rotated: boolean; color: string; weight?: number; locked?: boolean }) => string | undefined
  onUpdatePinned?: (id: string, x: number, y: number) => void
  onUpdatePinnedClearance?: (id: string, margin: ClearanceMargin) => void
  onMergePinned?: (draggedId: string, targetId: string) => void
  // Marks a pinned placement as the user's own choice («Закреплён»: lock
  // badge, kept by «Автораспределение»). No longer a drag gate — a fixed
  // stack can still be dragged, and stays fixed where it's dropped.
  onTogglePinLock?: (id: string, locked: boolean) => void
  onTogglePinSelection?: (id: string, additive: boolean) => void
  onClearSelection?: () => void
  // Manual multi-selection
  selectedManualIds?: string[]
  onToggleManualSelection?: (id: string, additive: boolean) => void
  onClearManualSelection?: () => void
  // Maritime/offshore extras
  loadZones?: LoadZone[]
  lashingPoints?: LashingPoint[]
  categoryByItemId?: Map<string, string | undefined>
  // Cargo id → number (its place in the cargo list): drawn on the stack and
  // picks its tone (spec 9.2). Cargo missing from it keeps its saved colour.
  cargoNumberByItemId?: Map<string, number>
  separationRules?: SeparationRule[]
  // Pairs of stacks (indices into result.placed) closer than a separation
  // rule allows: a dashed line between them with the distance (spec 6.3).
  separationPairs?: readonly SeparationViolation[]
  // Pins or manual stacks whose lashing falls short: an amber chain (6.3).
  lashingShortIds?: ReadonlySet<string>
  // The stacks a check opened in «Проверки» blames (spec 8.4), by
  // autoPlacementKey: the rest are dimmed so these stand out. Null: no check
  // open, or none of its stacks on this trip.
  focusKeys?: ReadonlySet<string> | null
  placingLashingPoint?: boolean
  onPlaceLashingPoint?: (
    x: number,
    y: number,
    corner?: { placementId: string; cornerX: number; cornerY: number }
  ) => void
  onUpdateLashingPoint?: (id: string, patch: { x?: number; y?: number }) => void
  // A secured stack's balance of forces (CSS Code, annex 13 — planFacts'
  // stackSecuring), by its placement record's id: what colours its points.
  securingOf?: (placementId: string) => StackSecuring | undefined
  // Power-socket markers — visual only, never affect collision/placement.
  powerSockets?: PowerSocket[]
  placingPowerSocket?: boolean
  onPlacePowerSocket?: (x: number, y: number) => void
  onUpdatePowerSocket?: (id: string, patch: { x?: number; y?: number }) => void
  // Free-text annotations (AutoCAD-style leader notes + bow/stern/port/
  // starboard labels) — purely visual, never affect collision/placement or
  // any calculation. `withLeader` picks a two-click flow (first click = the
  // point being pointed AT, any deck-local coordinate including on top of
  // cargo; second click = where the text sits) vs. a single click that
  // just drops the text with no leader. This component stays "dumb" about
  // what TEXT a placement gets — that's decided by the caller from
  // placingAnnotation.kind, same reasoning as drawingCustomShape/
  // onFinishDrawing leaving CargoItem creation to the caller.
  annotations?: DeckAnnotation[]
  placingAnnotation?: { kind: AnnotationKind; withLeader: boolean } | null
  onPlaceAnnotation?: (x: number, y: number, leader?: { x: number; y: number }) => void
  onUpdateAnnotation?: (id: string, patch: { x?: number; y?: number }) => void
  onUpdateLoadZone?: (id: string, patch: { x?: number; y?: number; width?: number; length?: number }) => void
  // Custom hand-drawn cargo outline ("Нарисовать"): armed boolean + finish
  // callback, mirroring placingLashingPoint/onPlaceLashingPoint. Points are
  // raw deck-meter coordinates in click order; normalization into a
  // local-origin outline happens in page.tsx, keeping this component "dumb".
  drawingCustomShape?: boolean
  onFinishDrawing?: (points: { x: number; y: number }[]) => void
  // A closed drawing waiting for its name (spec 7.2): its outline (local to
  // x/y) stays drawn on the deck until it's placed or cancelled.
  pendingCustomShape?: { outline: { x: number; y: number }[]; x: number; y: number } | null
  // Restriction (obstacle) zones — hard-blocked everywhere (manual + auto).
  // Drawn PPT-style: pick a shape, drag on the deck to size its bbox.
  restrictionZones?: RestrictionZone[]
  drawingRestrictionShape?: RestrictionZoneShape | null
  onAddRestrictionZone?: (zone: { shapeType: RestrictionZoneShape; name: string; x: number; y: number; width: number; length: number; outline?: { x: number; y: number }[] }) => void
  onUpdateRestrictionZone?: (id: string, patch: { x?: number; y?: number; width?: number; length?: number; name?: string; outline?: { x: number; y: number }[] }) => void
  onRemoveRestrictionZone?: (id: string) => void
  // Point-by-point freehand drawing of a restriction zone — same click-to-
  // append/close-loop mechanics as drawingCustomShape/onFinishDrawing above,
  // just producing a zone instead of a cargo item.
  drawingRestrictionZoneFreeform?: boolean
  // Disarms the shape-drag / freeform tool the MOMENT a zone's outline is
  // finished (bbox drag released, or the point-by-point loop closed) — not
  // only once "Добавить" is confirmed. Without this, the tool stayed armed
  // and a stray click while the name form was still open started drawing a
  // second zone right on top of the first one.
  onSetDrawingRestrictionShape?: (shape: RestrictionZoneShape | null) => void
  onSetDrawingRestrictionZoneFreeform?: (v: boolean) => void
}


// The frame the deck is drawn in for the PDF, and wherever nothing is laid
// out (tests). On screen the frame is the SVG's own box (see `frame`).
const CANVAS_W = 900
const CANVAS_H = 560

// How near on screen a dragged stack has to come to a neighbour or the deck
// edge before it locks flush against it.
const MAGNET_PX = 8

export const DeckVisualization = forwardRef<SVGSVGElement, DeckVisualizationProps>(function DeckVisualization({
  result,
  unit,
  toolbarContainer,
  selectionTools,
  selectionAnchor,
  selectionMenu,
  inspectorWidth = 0,
  onInspectorSide,
  deckForwardIsPositiveY = true,
  objectKind,
  gap,
  boardOffset,
  showFreeSpace,
  showGrid,
  showLabels,
  showCargoContents,
  backgroundImage,
  backgroundImageOpacity,
  photoTool = null,
  onSetPhotoTool,
  backgroundImageRect,
  onSetBackgroundImage,
  onSetBackgroundImageRect,
  deckOutline,
  editingDeckOutline,
  onSetDeckOutline,
  onSetEditingDeckOutline,
  hoveredItemId,
  onHover,
  mode,
  activeStamp,
  stampRotated,
  stampBlocked,
  onPlace,
  onMoveManual,
  onUpdateManualClearance,
  onMergeManual,
  previewMerge,
  onDragChange,
  manualPlacements,
  pinnedPlacements,
  selectedPinIds,
  selectedAutoKeys = [],
  onToggleAutoSelection,
  onPinPlaced,
  onUpdatePinned,
  onUpdatePinnedClearance,
  onMergePinned,
  onTogglePinLock,
  onTogglePinSelection,
  onClearSelection,
  selectedManualIds,
  onToggleManualSelection,
  onClearManualSelection,
  loadZones,
  lashingPoints,
  categoryByItemId,
  cargoNumberByItemId,
  separationRules,
  separationPairs,
  lashingShortIds,
  focusKeys,
  placingLashingPoint,
  onPlaceLashingPoint,
  onUpdateLashingPoint,
  securingOf,
  onUpdateLoadZone,
  drawingCustomShape,
  onFinishDrawing,
  pendingCustomShape,
  powerSockets,
  placingPowerSocket,
  onPlacePowerSocket,
  onUpdatePowerSocket,
  annotations,
  placingAnnotation,
  onPlaceAnnotation,
  onUpdateAnnotation,
  restrictionZones,
  drawingRestrictionShape,
  onAddRestrictionZone,
  onUpdateRestrictionZone,
  onRemoveRestrictionZone,
  drawingRestrictionZoneFreeform,
  onSetDrawingRestrictionShape,
  onSetDrawingRestrictionZoneFreeform,
}: DeckVisualizationProps, forwardedRef) {
  const { deckWidth, deckLength } = result
  // The deck's own colours are values from the theme, not CSS variables.
  const { resolved: screenTheme } = useTheme()
  const palette = THEME_TOKENS[screenTheme]
  const svgRef = useRef<SVGSVGElement>(null)
  // The SVG's size on screen: the canvas frame, and it places the mini-panel
  // over a stack.
  const [svgBox, setSvgBox] = useState<{ width: number; height: number } | null>(null)
  // The box the deck was last fitted to (spec 5.4). Opening or closing a
  // panel resizes the canvas but keeps the scale; the deck is fitted again
  // by «Вписать», when its size changes and when the window's does.
  const [fitBox, setFitBox] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const svg = svgRef.current
    if (!svg || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const box = svg.getBoundingClientRect()
      return box.width > 0 && box.height > 0 ? box : null
    }
    const observer = new ResizeObserver(() => {
      const box = measure()
      if (!box) return
      setSvgBox({ width: box.width, height: box.height })
      setFitBox((fit) => fit ?? { w: box.width, h: box.height })
    })
    observer.observe(svg)
    const onWindowResize = () => {
      const box = measure()
      if (box) setFitBox({ w: box.width, h: box.height })
    }
    window.addEventListener('resize', onWindowResize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', onWindowResize)
    }
  }, [])
  // A new deck size is fitted to the canvas as it is now.
  const [fittedDeck, setFittedDeck] = useState({ width: deckWidth, length: deckLength })
  if (fittedDeck.width !== deckWidth || fittedDeck.length !== deckLength) {
    setFittedDeck({ width: deckWidth, length: deckLength })
    setFitBox(svgBox ? { w: svgBox.width, h: svgBox.height } : null)
  }
  // The canvas: on screen the SVG's own box, a viewBox unit to a screen pixel
  // at zoom 1, so the deck takes the whole area whatever its proportions
  // (spec 5.4, 12.5). The PDF and the tests draw the fixed frame.
  const frame = svgBox ? { w: svgBox.width, h: svgBox.height } : { w: CANVAS_W, h: CANVAS_H }
  const frameW = frame.w
  const frameH = frame.h
  // Screen pixels per viewBox unit at zoom 1. The drawing's labels are sized
  // in screen pixels (spec 9.5: 12 px) whatever the window.
  const measuredScreenPx = svgBox ? Math.min(svgBox.width / frame.w, svgBox.height / frame.h) : 1
  const screenPx = measuredScreenPx
  const setSvgRef = useCallback(
    (node: SVGSVGElement | null) => {
      svgRef.current = node
      if (typeof forwardedRef === 'function') forwardedRef(node)
      else if (forwardedRef) forwardedRef.current = node
    },
    [forwardedRef]
  )
  // Zoom/pan: viewBox stays at the canvas frame (deck-unit conversion below is
  // unaffected), but we can show a smaller/shifted window into it. Since
  // screenToDeck reads getScreenCTM() (which already reflects the current
  // viewBox), all existing click/drag placement math keeps working unchanged.
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  // Deck background photo: uploaded WHOLE, never cropped — only downscaled/
  // re-encoded for storage size (compressImageToDataUrl). It lands as a free
  // rectangle (backgroundImageRect) in the same deck-local coordinate space
  // as everything else, sized to fit the deck's current width at the
  // photo's own natural aspect ratio and vertically centered — a starting
  // guess the user then drags/resizes/calibrates into place (below), not a
  // forced fit.
  const backgroundFileInputRef = useRef<HTMLInputElement>(null)
  const handleBackgroundFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // allow re-selecting the same file later
    if (!file) return
    try {
      const { dataUrl, rect } = await readDeckPhoto(file, deckWidth, deckLength)
      onSetBackgroundImage?.(dataUrl, rect)
    } catch {
      toast.error('Не удалось загрузить фото палубы')
    }
  }
  // Position/scale editing for the placed photo, armed from «Фото палубы»
  // in «Судно» (photoTool); calibrating is part of it.
  const editingBackgroundImage = !!photoTool && !!backgroundImage
  const effectiveBgRect = backgroundImageRect ?? (backgroundImage ? { x: 0, y: 0, width: deckWidth, length: deckLength } : null)
  type BgImageDrag = {
    kind: 'move' | 'resize'
    corner?: 'nw' | 'ne' | 'sw' | 'se'
    startMouse: { x: number; y: number }
    startRect: { x: number; y: number; width: number; length: number }
  }
  const [bgImageDrag, setBgImageDrag] = useState<BgImageDrag | null>(null)
  const handleBgImageBodyPointerDown = (e: React.PointerEvent) => {
    if (!editingBackgroundImage || !effectiveBgRect) return
    e.stopPropagation()
    setBgImageDrag({ kind: 'move', startMouse: { x: e.clientX, y: e.clientY }, startRect: effectiveBgRect })
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
  }
  const handleBgImageCornerPointerDown = (e: React.PointerEvent, corner: 'nw' | 'ne' | 'sw' | 'se') => {
    if (!editingBackgroundImage || !effectiveBgRect) return
    e.stopPropagation()
    setBgImageDrag({ kind: 'resize', corner, startMouse: { x: e.clientX, y: e.clientY }, startRect: effectiveBgRect })
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
  }
  // Calibrate-by-distance: click two points on the placed photo whose real
  // distance you know, type it, and the whole rect is uniformly rescaled
  // (aspect preserved, no per-axis stretch) around the clicked segment's own
  // midpoint — that point stays visually put, everything else scales
  // around it. Reuses the same click-two-points mechanic as the ruler,
  // operating directly in deck coordinates since the photo already lives
  // there (no separate letterboxed dialog view needed anymore).
  const bgCalibrateMode = photoTool === 'calibrate' && !!backgroundImage
  const [bgCalibratePoints, setBgCalibratePoints] = useState<{ x: number; y: number }[]>([])
  const [bgCalibrateText, setBgCalibrateText] = useState('')
  const handleBgCalibrateClick = (e: React.MouseEvent): boolean => {
    if (!bgCalibrateMode) return false
    const pos = screenToDeck(e.clientX, e.clientY)
    if (!pos) return true
    setBgCalibratePoints((pts) => (pts.length >= 2 ? [pos] : [...pts, pos]))
    return true
  }
  const applyBgCalibration = () => {
    if (bgCalibratePoints.length !== 2 || !effectiveBgRect) return
    const real = Number(bgCalibrateText.replace(',', '.'))
    if (isNaN(real) || real <= 0) return
    const cur = Math.hypot(bgCalibratePoints[1].x - bgCalibratePoints[0].x, bgCalibratePoints[1].y - bgCalibratePoints[0].y)
    if (cur <= 0) return
    const scale = real / cur
    const midX = (bgCalibratePoints[0].x + bgCalibratePoints[1].x) / 2
    const midY = (bgCalibratePoints[0].y + bgCalibratePoints[1].y) / 2
    const r = effectiveBgRect
    const newWidth = r.width * scale
    const newLength = r.length * scale
    const fracX = (midX - r.x) / r.width
    const fracY = (midY - r.y) / r.length
    onSetBackgroundImageRect?.({ x: midX - fracX * newWidth, y: midY - fracY * newLength, width: newWidth, length: newLength })
    setBgCalibratePoints([])
    setBgCalibrateText('')
  }
  // Right-click menu of a stack: the inspector's actions (selectionMenu, spec
  // 6.6). The right-click selects the stack, so they act on it.
  const [itemContextMenu, setItemContextMenu] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => {
    if (!itemContextMenu) return
    const close = () => setItemContextMenu(null)
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [itemContextMenu])
  // Right-click deck menu: "Редактировать" (deck outline) / "Загрузить
  // фото" (same upload flow as the toolbar button — reuses the same hidden
  // file input, no duplicate upload logic). Screen-space {x,y}, not deck
  // coords, since the menu is a position:fixed overlay.
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null)
  const [contentsTooltip, setContentsTooltip] = useState<{ text: string; x: number; y: number } | null>(null)
  const handleDeckContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    setContextMenu({ x: e.clientX, y: e.clientY })
  }
  useEffect(() => {
    if (!contextMenu) return
    const close = () => setContextMenu(null)
    // Only a scroll that moves the deck takes the menu off the spot it was
    // opened on — not one in the side panel, which a section switch makes
    // as the panel's content gets shorter.
    const scrolled = (e: Event) => {
      const deck = svgRef.current
      if (!deck || e.target === document || (e.target instanceof Node && e.target.contains(deck))) close()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    window.addEventListener('scroll', scrolled, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
      window.removeEventListener('scroll', scrolled, true)
      window.removeEventListener('resize', close)
    }
  }, [contextMenu])
  const [panDrag, setPanDrag] = useState<{ startMouse: { x: number; y: number }; startPan: { x: number; y: number } } | null>(null)
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null)
  const [lashingHoverPos, setLashingHoverPos] = useState<{ x: number; y: number } | null>(null)
  // Two-step lashing placement: first click picks the nearest corner of a
  // pinned/manual cargo placement (a still-auto-placed item isn't eligible —
  // its position can move on the next repack), second click drops the deck
  // anchor. Cleared whenever placement mode is disarmed.
  const [pendingLashingCorner, setPendingLashingCorner] = useState<{
    placementId: string
    itemId: string
    cornerX: number
    cornerY: number
  } | null>(null)
  const [selectedLashingId, setSelectedLashingId] = useState<string | null>(null)
  const [lashingAnchorDrag, setLashingAnchorDrag] = useState<{
    id: string
    startMouse: { x: number; y: number }
    startPos: { x: number; y: number }
  } | null>(null)
  // Reset the pending corner when placement mode is disarmed. Done inline
  // during render, comparing against a plain-state "previous value" — the
  // React-documented way to adjust state on a prop change ("You Might Not
  // Need an Effect") — rather than a useEffect (extra render pass) or a ref
  // read during render (disallowed by this project's lint rules).
  const [prevPlacingLashingPoint, setPrevPlacingLashingPoint] = useState(placingLashingPoint)
  if (placingLashingPoint !== prevPlacingLashingPoint) {
    setPrevPlacingLashingPoint(placingLashingPoint)
    if (!placingLashingPoint && pendingLashingCorner) setPendingLashingCorner(null)
  }
  // Power-socket marker: always a single click (no corner-attach step), so
  // it only needs a cursor-follow hover position and drag state for
  // repositioning an already-placed marker — no "pending" step to reset.
  const [socketHoverPos, setSocketHoverPos] = useState<{ x: number; y: number } | null>(null)
  const [selectedSocketId, setSelectedSocketId] = useState<string | null>(null)
  const [socketDrag, setSocketDrag] = useState<{
    id: string
    startMouse: { x: number; y: number }
    startPos: { x: number; y: number }
  } | null>(null)
  // Annotation placement: same two-step split as pendingLashingCorner, but
  // the "pending" point is ANY deck-local coordinate (no findAttachableCorner
  // restriction — the whole point is being able to point at empty space,
  // cargo, or nothing at all). withLeader=false skips straight to a single
  // click. Reset on disarm via the same "compare against previous prop"
  // pattern as placingLashingPoint.
  const [annotationHoverPos, setAnnotationHoverPos] = useState<{ x: number; y: number } | null>(null)
  const [pendingAnnotationLeaderPoint, setPendingAnnotationLeaderPoint] = useState<{ x: number; y: number } | null>(null)
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null)
  const [annotationDrag, setAnnotationDrag] = useState<{
    id: string
    startMouse: { x: number; y: number }
    startPos: { x: number; y: number }
  } | null>(null)
  const [prevPlacingAnnotation, setPrevPlacingAnnotation] = useState(placingAnnotation)
  if (placingAnnotation !== prevPlacingAnnotation) {
    setPrevPlacingAnnotation(placingAnnotation)
    if (!placingAnnotation && pendingAnnotationLeaderPoint) setPendingAnnotationLeaderPoint(null)
  }
  // Ruler: purely local, measurement-only tool — click two points anywhere
  // on the deck (over the background photo or not) to read off the real
  // distance between them, for spot-checking a trace against a known
  // dimension without leaving the main canvas. Never touches any deck data
  // — deriving deck.width/deck.length from a photo lives in the upload/crop
  // dialog instead (PhotoCropDialog), where the frame can be previewed
  // before anything is committed; doing it here, live against the already-
  // placed photo, showed a badly distorted intermediate frame the instant
  // only one axis was set.
  const [rulerMode, setRulerMode] = useState(false)
  const [rulerPoints, setRulerPoints] = useState<{ x: number; y: number }[]>([])
  const [rulerHoverPos, setRulerHoverPos] = useState<{ x: number; y: number } | null>(null)
  const handleRulerClick = (e: React.MouseEvent): boolean => {
    if (!rulerMode) return false
    const pos = screenToDeck(e.clientX, e.clientY)
    if (!pos) return true
    setRulerPoints((pts) => (pts.length >= 2 ? [pos] : [...pts, pos]))
    return true
  }
  // Custom-shape drawing: confirmed points + live cursor position, same
  // local-state split as pendingLashingCorner/lashingHoverPos. Reset on
  // disarm via the same "compare against previous prop" render-time pattern
  // (not useEffect — this project's lint rules forbid setState in effects).
  const [drawingPoints, setDrawingPoints] = useState<{ x: number; y: number }[]>([])
  const [drawHoverPos, setDrawHoverPos] = useState<{ x: number; y: number } | null>(null)
  const [prevDrawingCustomShape, setPrevDrawingCustomShape] = useState(drawingCustomShape)
  if (drawingCustomShape !== prevDrawingCustomShape) {
    setPrevDrawingCustomShape(drawingCustomShape)
    if (!drawingCustomShape && drawingPoints.length) setDrawingPoints([])
  }
  // Deck outline editor: drag existing vertices, click a mid-edge to insert
  // a new one, "×" a vertex to remove it (min 3 kept). Seeded fresh every
  // time the mode is armed — from the current deck.outline if one exists,
  // else the plain bounding-box rectangle's 4 corners (editing always starts
  // from "currently a rectangle" when nothing's been drawn yet).
  const [editingOutline, setEditingOutline] = useState<{ x: number; y: number }[]>([])
  const [draggingVertexIndex, setDraggingVertexIndex] = useState<number | null>(null)
  const [prevEditingDeckOutline, setPrevEditingDeckOutline] = useState(editingDeckOutline)
  if (editingDeckOutline !== prevEditingDeckOutline) {
    setPrevEditingDeckOutline(editingDeckOutline)
    if (editingDeckOutline) {
      setEditingOutline(
        deckOutline && deckOutline.length >= 3
          ? deckOutline
          : [
              { x: 0, y: 0 },
              { x: deckWidth, y: 0 },
              { x: deckWidth, y: deckLength },
              { x: 0, y: deckLength },
            ]
      )
    } else {
      setDraggingVertexIndex(null)
    }
  }
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null)
  type ZoneDrag = {
    id: string
    kind: 'move' | 'resize'
    corner?: 'nw' | 'ne' | 'sw' | 'se'
    startMouse: { x: number; y: number }
    startRect: { x: number; y: number; width: number; length: number }
    // Restriction zones only ('custom' shapeType): the outline as it was
    // AT DRAG START, so every pointermove recomputes the translation from
    // this fixed reference (nx - startRect.x) instead of re-reading the
    // zone's CURRENT (already-shifted-by-a-previous-frame) outline — the
    // latter compounds the same delta on every single pointermove event,
    // sending the polygon drifting far away from where x/y says it is
    // (looked like the zone "flying off the deck and vanishing").
    startOutline?: { x: number; y: number }[]
  }
  const [zoneDrag, setZoneDrag] = useState<ZoneDrag | null>(null)
  // Restriction zones: created PPT-style (pick a shape, drag on the deck to
  // size its bbox, then a small name form), edited via the same
  // move/corner-resize pattern as LoadZone (zoneDrag above), kept as its own
  // parallel state so editing a load zone can never interfere with editing
  // a restriction zone.
  const [zoneDrawDrag, setZoneDrawDrag] = useState<{
    shapeType: RestrictionZoneShape
    startX: number
    startY: number
    curX: number
    curY: number
  } | null>(null)
  const [pendingZoneDraft, setPendingZoneDraft] = useState<{
    shapeType: RestrictionZoneShape
    x: number
    y: number
    width: number
    length: number
    outline?: { x: number; y: number }[]
  } | null>(null)
  const [zoneDraftName, setZoneDraftName] = useState('')
  const zoneDraftNameInputRef = useRef<HTMLInputElement>(null)
  const [selectedRestrictionZoneId, setSelectedRestrictionZoneId] = useState<string | null>(null)
  const [rzDrag, setRzDrag] = useState<ZoneDrag | null>(null)
  // Freehand point-by-point zone drawing — same click-to-append/close-loop
  // mechanics as drawingCustomShape/drawingPoints above, producing a
  // pendingZoneDraft with shapeType 'custom' + an explicit outline instead
  // of a bbox-derived shape.
  const [zoneFreeformPoints, setZoneFreeformPoints] = useState<{ x: number; y: number }[]>([])
  const [prevDrawingRestrictionZoneFreeform, setPrevDrawingRestrictionZoneFreeform] = useState(drawingRestrictionZoneFreeform)
  if (drawingRestrictionZoneFreeform !== prevDrawingRestrictionZoneFreeform) {
    setPrevDrawingRestrictionZoneFreeform(drawingRestrictionZoneFreeform)
    if (!drawingRestrictionZoneFreeform && zoneFreeformPoints.length) setZoneFreeformPoints([])
  }
  // Dragging a clearance-zone corner handle changes 1-2 adjacent margin
  // sides at once (not a freestanding rect move/resize like LoadZone —
  // the rect is always cargo footprint + margin, so the handle edits the
  // margin, and the cargo itself never moves).
  const [clearanceDrag, setClearanceDrag] = useState<{
    kind: 'manual' | 'pin'
    id: string
    corner: 'nw' | 'ne' | 'sw' | 'se'
    startMouse: { x: number; y: number }
    startMargin: ClearanceMargin
  } | null>(null)
  // While dragging a placement over another same-item placement, this holds
  // the id of the potential merge target (see handlePointerMove).
  const [mergeTargetId, setMergeTargetId] = useState<string | null>(null)
  // The merge a drag would make, named next to its target: asked once per
  // target, not on every move.
  const [mergePreview, setMergePreview] = useState<{ targetId: string; ok: boolean; text: string } | null>(null)
  const armMergeTarget = (draggedId: string, target: string | null) => {
    setMergeTargetId(target)
    if (!target) {
      if (mergePreview) setMergePreview(null)
      return
    }
    if (mergePreview?.targetId === target) return
    const preview = previewMerge?.(draggedId, target)
    setMergePreview(preview ? { targetId: target, ...preview } : null)
  }
  const [dragState, setDragState] = useState<{
    id: string
    startMouse: { x: number; y: number }
    startPlace: { x: number; y: number }
    moved?: boolean
  } | null>(null)
  // `id` is null while the pressed stack is still purely auto-placed: it only
  // becomes a pin once the pointer has really moved (see DRAG_THRESHOLD_PX).
  const [pinDrag, setPinDrag] = useState<{
    id: string | null
    placed: PlacedItem
    startClient: { x: number; y: number }
    startDeck: { x: number; y: number }
    startPlace: { x: number; y: number }
    moved: boolean
  } | null>(null)
  const stackDragging = !!(dragState?.moved || pinDrag?.moved)
  useEffect(() => {
    onDragChange?.(stackDragging)
  }, [stackDragging, onDragChange])
  // Purely visual, updated on every pointermove (unthrottled) so the
  // dragged box tracks the cursor smoothly — the store commit below stays
  // throttled (it triggers a full auto-packer recompute), but nothing
  // stopped the RENDER from reflecting the already-computed, already
  // collision-resolved position on every move too. Without this, the
  // rendered item only moved once per throttled commit (~every 50ms),
  // which reads as stutter/lag against a real mouse's much higher event
  // rate — the numbers were always right, they just arrived in visible
  // steps instead of continuously.
  const [dragPreviewPos, setDragPreviewPos] = useState<{ x: number; y: number } | null>(null)
  // Single-selection for manual mode uses selectedManualIds[0] from store (single source of truth)
  const selectedManual = selectedManualIds?.[0] ?? null

  // Throttle drag commits so the store (and the expensive auto-packer) is not
  // updated on every pointermove event. We keep the latest position in a ref and
  // flush it at most every 50 ms, plus always on pointerup.
  const lastDragCommit = useRef(0)
  const pendingDrag = useRef<{
    id: string
    x: number
    y: number
    kind: 'manual' | 'pin'
  } | null>(null)
  const dragTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Round 30 (existing-placement separation warning). Tracks the actual
  // resolved candidate position that WILL be (or was just) committed for
  // the current drag — updated in lockstep with every scheduleDragCommit
  // call, unlike `pendingDrag` above, which flushPendingDrag nulls out on
  // each individual commit. The drop-time separation check reads THIS ref
  // rather than recomputing anything from raw pointerup screen coordinates,
  // so it can never check a stale/different position than what actually
  // lands in the store. Cleared on every new drag start and whenever a
  // drag resolves into a merge (see handlePointerUp) so a check can never
  // fire using a position left over from a DIFFERENT, already-finished drag.
  const lastResolvedDrag = useRef<{
    id: string
    x: number
    y: number
    kind: 'manual' | 'pin'
  } | null>(null)

  useEffect(() => {
    return () => {
      if (dragTimeout.current) {
        clearTimeout(dragTimeout.current)
        dragTimeout.current = null
      }
    }
  }, [])

  const flushPendingDrag = useCallback(() => {
    if (!pendingDrag.current) return
    const { id, x, y, kind } = pendingDrag.current
    pendingDrag.current = null
    if (dragTimeout.current) {
      clearTimeout(dragTimeout.current)
      dragTimeout.current = null
    }
    if (kind === 'manual') {
      onMoveManual?.(id, x, y)
    } else {
      onUpdatePinned?.(id, x, y)
    }
  }, [onMoveManual, onUpdatePinned])

  const scheduleDragCommit = useCallback(
    (id: string, x: number, y: number, kind: 'manual' | 'pin') => {
      lastResolvedDrag.current = { id, x, y, kind }
      pendingDrag.current = { id, x, y, kind }
      const now = performance.now()
      if (now - lastDragCommit.current >= 50) {
        if (dragTimeout.current) clearTimeout(dragTimeout.current)
        dragTimeout.current = null
        lastDragCommit.current = now
        flushPendingDrag()
      } else if (!dragTimeout.current) {
        dragTimeout.current = setTimeout(() => {
          dragTimeout.current = null
          lastDragCommit.current = performance.now()
          flushPendingDrag()
        }, 50 - (now - lastDragCommit.current))
      }
    },
    [flushPendingDrag]
  )

  // Round 30 (bug #15: dragging an EXISTING manual/pinned placement never
  // checked separation rules at all — only the brand-new-stamp click-place
  // path in handleDeckClick did). Runs ONCE per completed drag, at drop
  // time, reading lastResolvedDrag (the real committed position, not a
  // freshly-recomputed pointerup coordinate — see that ref's own comment)
  // — never on every pointermove, which would spam a toast every ~50ms for
  // a slow drag sitting over a violating spot. Deliberately warning-only:
  // this NEVER gates or reverses the position commit, which has already
  // happened (via flushPendingDrag, called by handlePointerUp before this)
  // by the time this runs — reuses violatesSeparationForCategories
  // unmodified (packing.ts, R29) rather than any new spatial/geometry logic.
  //
  // Self-exclusion is by the placement's own stable `.id` (ManualPlacement/
  // PinnedPlacement both have one), filtered directly out of the raw
  // manualPlacements/pinnedPlacements prop arrays — NOT the fuzzy
  // itemId+position `draggedRendered` match the collision code above uses
  // for PlacedItem lookups, and not object-reference equality either. `.id`
  // is a real, stable identity key, so this holds regardless of whether the
  // dragged placement is composed.
  //
  // Compares only against OTHER placements of the SAME kind (other manual
  // placements when dragging manual, other pins when dragging a pin) — not
  // against auto-filled (non-pinned) cargo in AUTO mode. MANUAL mode has no
  // auto-fill concept at all, so this is a complete check there; for PINNED
  // drag, an auto-filled neighbor is a disclosed, narrow limitation (see
  // the Round 30 report), not something this fix silently claims to cover.
  const checkDroppedPlacementSeparation = useCallback(() => {
    const pending = lastResolvedDrag.current
    lastResolvedDrag.current = null
    if (!pending) return
    if (!separationRules || separationRules.length === 0) return
    const { id, x, y, kind } = pending
    const list: (ManualPlacement | PinnedPlacement)[] = kind === 'manual' ? manualPlacements : pinnedPlacements
    const moving = list.find((p) => p.id === id)
    if (!moving) return
    // Real declared categories only — mirrors the existing mixed-load label
    // logic a few hundred lines down (segmentsOf + categoryByItemId,
    // dropping constituents with no category set at all rather than
    // treating "no category" as its own category that could conflict with
    // a real one). Never the synthetic 'Смешанный груз' display label.
    const categoriesOf = (p: ManualPlacement | PinnedPlacement): string[] =>
      segmentsOf(p)
        .map((seg) => categoryByItemId?.get(seg.itemId))
        .filter((c): c is string => !!c)
    const movingCategories = categoriesOf(moving)
    if (movingCategories.length === 0) return
    const others = list
      .filter((p) => p.id !== id)
      .map((p) => ({ x: p.x, y: p.y, width: p.width, length: p.length, categories: categoriesOf(p) }))
    if (
      violatesSeparationForCategories(
        { x, y, width: moving.width, length: moving.length },
        movingCategories,
        others,
        separationRules
      )
    ) {
      toast.warning('Перемещённый груз нарушает правило сепарации грузов')
    }
  }, [manualPlacements, pinnedPlacements, separationRules, categoryByItemId])

  const isInteractiveAuto = mode === 'auto' && onPinPlaced && onUpdatePinned
  const toneFor = (itemId: string, savedColor: string) => {
    const n = cargoNumberByItemId?.get(itemId)
    return n ? cargoToneForNumber(n) : savedColor
  }
  // With a click-to-act tool armed, a press belongs to the tool alone — it
  // used to also select (and in auto mode pin) the cargo or deck object under
  // the cursor, and start dragging it. A stamp is the one exception for cargo
  // (not counted here): it can't place on top of a stack, and placing a unit
  // and then dragging it into position is the manual-mode routine.
  const deckToolArmed =
    !!placingLashingPoint ||
    !!placingPowerSocket ||
    !!placingAnnotation ||
    !!drawingCustomShape ||
    !!editingDeckOutline ||
    !!drawingRestrictionShape ||
    !!drawingRestrictionZoneFreeform ||
    rulerMode ||
    editingBackgroundImage ||
    bgCalibrateMode
  // Zones, labels and sockets: a stamp takes the press there too — cargo is
  // placed inside a load zone all the time.
  const anyToolArmed = !!activeStamp || deckToolArmed
  // Pins an auto-placed stack as the user's choice — for actions that are
  // one (drag, layers, rotate, lashing, «Закрепить»), never for a selection.
  const pinPlacedStack = (placed: PlacedItem): string | undefined =>
    onPinPlaced?.({
      itemId: placed.itemId,
      name: placed.name,
      x: placed.x,
      y: placed.y,
      width: placed.width,
      length: placed.length,
      layers: placed.layers,
      rotated: placed.rotated,
      color: placed.color,
      weight: placed.weight,
      locked: true,
    })

  const edgePad = boardOffset

  // Board offset along the real contour, not the bounding box — see
  // erodePolygon's own comment in packing.ts. Used everywhere a placement
  // needs to stay clear of both the deck's cut edges AND its normal board
  // offset margin; undefined when there's no custom outline (rectangle deck
  // keeps using the existing edgePad-based clamp/checks, unchanged).
  const usableOutline = useMemo(
    () => (deckOutline && deckOutline.length >= 3 ? erodePolygon(deckOutline, boardOffset) : undefined),
    [deckOutline, boardOffset]
  )

  // The deck's TRUE physical perimeter (not board-offset-eroded) — a
  // rectangle when there's no custom outline. Power sockets are a fixed
  // installation on the real deck edge, not cargo, so they snap onto this
  // rather than the cargo-clearance usableOutline above.
  const deckPerimeter = useMemo(
    () =>
      deckOutline && deckOutline.length >= 3
        ? deckOutline
        : [
            { x: 0, y: 0 },
            { x: deckWidth, y: 0 },
            { x: deckWidth, y: deckLength },
            { x: 0, y: deckLength },
          ],
    [deckOutline, deckWidth, deckLength]
  )

  // Layout geometry
  // A real ship's cargo deck is far longer than it is wide. Screen-x is
  // always the horizontal (landscape) extent and screen-y the vertical one,
  // so an elongated deck is drawn "transposed" (deckLength on screen-x,
  // deckWidth on screen-y) whenever length exceeds width — otherwise it
  // renders as a tall, unreadable strip. Transposing is a diagonal
  // reflection (self-inverse), not a rotation: every screen-point build and
  // screen-size build below goes through `rotated` consistently so deck-local
  // (x, y, width, length) — and everything derived from them elsewhere, e.g.
  // stability.ts's TCG/LCG — never change; only the on-screen picture does.
  const rotated = deckDrawnTransposed(deckWidth, deckLength)
  // The deck's x runs the other way on the drawing in two of the four
  // orientations, so the plan is the deck seen from above in all of them
  // (deckDrawing.ts, decided 2026-11-07). Like the transpose it only moves
  // the picture: deck-local coordinates never change.
  const mirrored = deckDrawnMirrored(deckWidth, deckLength, deckForwardIsPositiveY)
  const viewX = useCallback((x: number) => (mirrored ? deckWidth - x : x), [mirrored, deckWidth])
  // Room around the deck for the drawing's labels (DeckDrawingFrame), in
  // viewBox units for this window's scale: two rows on the left, the top and
  // the bottom, one on the right.
  const padFor = (marginPx: number) => Math.min(80, Math.max(16, Math.ceil(marginPx / screenPx)))
  const pads = {
    top: padFor(DRAWING_MARGINS_PX.top),
    right: padFor(DRAWING_MARGINS_PX.right),
    bottom: padFor(DRAWING_MARGINS_PX.bottom),
    left: padFor(DRAWING_MARGINS_PX.left),
  }
  const rDeckWidth = rotated ? deckLength : deckWidth
  const rDeckHeight = rotated ? deckWidth : deckLength
  const fitScale = (box: { w: number; h: number }) =>
    Math.min(
      (box.w - pads.left - pads.right) / Math.max(rDeckWidth, 1),
      (box.h - pads.top - pads.bottom) / Math.max(rDeckHeight, 1)
    )
  // As fitted, and never larger than the canvas can show.
  const scale = !fitBox ? fitScale(frame) : Math.min(fitScale(fitBox), fitScale(frame))
  const w = rDeckWidth * scale
  const h = rDeckHeight * scale
  // Centred in the room the labels leave.
  const offX = pads.left + (frame.w - pads.left - pads.right - w) / 2
  const offY = pads.top + (frame.h - pads.top - pads.bottom - h) / 2
  // Deck-unit equivalent of the screen-px margin reserved around the deck
  // rectangle in the canvas — the natural "how far outside the hull is
  // still visible" distance, reused as the standard clearance for
  // annotation placement (see handleAnnotationClick).
  const annotationEdgeMarginDeckUnits = pads.left / scale

  const gridStep = computeGridStep(deckWidth, deckLength, unit)

  // Zoom/pan window into the canvas's user-space coordinate system.
  const MIN_ZOOM = 1
  const MAX_ZOOM = 4
  const viewBoxW = frameW / zoom
  const viewBoxH = frameH / zoom
  const clampPan = useCallback(
    (p: { x: number; y: number }, vbW: number, vbH: number) => ({
      x: Math.min(Math.max(p.x, 0), Math.max(0, frameW - vbW)),
      y: Math.min(Math.max(p.y, 0), Math.max(0, frameH - vbH)),
    }),
    [frameW, frameH]
  )

  // Convert a screen point to the current viewBox's user-space coordinates
  // (i.e. same units as pan.x/pan.y — NOT deck units like screenToDeck below).
  const screenToViewBox = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current
      if (!svg) return null
      const pt = svg.createSVGPoint()
      pt.x = clientX
      pt.y = clientY
      const ctm = svg.getScreenCTM()
      if (!ctm) return null
      const p = pt.matrixTransform(ctm.inverse())
      return { x: p.x, y: p.y }
    },
    []
  )

  // Zooms so that the given point, expressed in the same user-space units as
  // pan.x/pan.y (0..frame.w / 0..frame.h), stays visually fixed under itself.
  const zoomAtPoint = useCallback(
    (anchor: { x: number; y: number }, nextZoom: number) => {
      const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextZoom))
      setZoom((prevZoom) => {
        const nextW = frameW / clamped
        const nextH = frameH / clamped
        const fracX = (anchor.x - pan.x) / (frameW / prevZoom)
        const fracY = (anchor.y - pan.y) / (frameH / prevZoom)
        setPan(clampPan({ x: anchor.x - fracX * nextW, y: anchor.y - fracY * nextH }, nextW, nextH))
        return clamped
      })
    },
    [clampPan, pan, frameW, frameH]
  )

  const zoomAtScreenPoint = useCallback(
    (clientX: number, clientY: number, nextZoom: number) => {
      const anchor = screenToViewBox(clientX, clientY)
      if (!anchor) {
        setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextZoom)))
        return
      }
      zoomAtPoint(anchor, nextZoom)
    },
    [screenToViewBox, zoomAtPoint]
  )

  const zoomAtCenter = useCallback(
    (nextZoom: number) => {
      zoomAtPoint({ x: pan.x + viewBoxW / 2, y: pan.y + viewBoxH / 2 }, nextZoom)
    },
    [zoomAtPoint, pan, viewBoxW, viewBoxH]
  )

  // «Вписать»: the whole deck, fitted to the canvas as it is now.
  const fitsCanvas = !svgBox || (fitBox?.w === svgBox.width && fitBox?.h === svgBox.height)
  const resetZoom = () => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
    if (svgBox) setFitBox({ w: svgBox.width, h: svgBox.height })
  }

  // zoomAtScreenPoint reads the latest zoom via a ref so the wheel listener
  // below (which subscribes once per svg mount) doesn't need to be
  // re-attached on every zoom/pan change.
  const zoomRef = useRef(zoom)
  useEffect(() => {
    zoomRef.current = zoom
  }, [zoom])
  const zoomAtScreenPointRef = useRef(zoomAtScreenPoint)
  useEffect(() => {
    zoomAtScreenPointRef.current = zoomAtScreenPoint
  }, [zoomAtScreenPoint])

  // Native (non-passive) wheel listener — React's onWheel prop is attached
  // as a passive listener, so calling preventDefault() inside a JSX onWheel
  // handler does NOT stop the page from scrolling.
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault()
      const step = e.deltaY > 0 ? -0.25 : 0.25
      zoomAtScreenPointRef.current(e.clientX, e.clientY, zoomRef.current + step)
    }
    svg.addEventListener('wheel', handleWheel, { passive: false })
    return () => svg.removeEventListener('wheel', handleWheel)
  }, [])

  // Suppresses the click-through that would otherwise place a cargo stamp
  // (manual mode) right after a pan-drag gesture releases over the deck.
  const panMovedRef = useRef(false)

  const handleBackgroundPointerDown = (e: React.PointerEvent) => {
    // While armed, every non-interactive descendant (grid, free-space
    // hatch, outline stroke) is fair game to start the drag-to-create on —
    // every REAL interactive element (cargo, zone handles, markers) already
    // calls e.stopPropagation() in its own onPointerDown, so this handler
    // never even fires for those. Unlike the pan-drag branch below, this one
    // deliberately does NOT restrict to svgRef.current/data-deck-background
    // only, since the free-space hatch path (drawn on top, pointer-events
    // not disabled) would otherwise swallow most clicks over open deck.
    if (drawingRestrictionShape) {
      const pos = screenToDeck(e.clientX, e.clientY)
      if (!pos) return
      const x = Math.max(0, Math.min(deckWidth, pos.x))
      const y = Math.max(0, Math.min(deckLength, pos.y))
      setZoneDrawDrag({ shapeType: drawingRestrictionShape, startX: x, startY: y, curX: x, curY: y })
      ;(e.target as Element).setPointerCapture?.(e.pointerId)
      return
    }
    const target = e.target as Element
    if (!(target === svgRef.current || target.hasAttribute('data-deck-background'))) return
    if (zoom <= 1) return
    panMovedRef.current = false
    setPanDrag({ startMouse: { x: e.clientX, y: e.clientY }, startPan: pan })
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
  }

  // Convert screen px (inside deck) -> deck coords
  const screenToDeck = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current
      if (!svg) return null
      const pt = svg.createSVGPoint()
      pt.x = clientX
      pt.y = clientY
      const ctm = svg.getScreenCTM()
      if (!ctm) return null
      const p = pt.matrixTransform(ctm.inverse())
      const dx = (p.x - offX) / scale
      const dy = (p.y - offY) / scale
      return rotated ? { x: viewX(dy), y: dx } : { x: viewX(dx), y: dy }
    },
    [offX, offY, scale, rotated, viewX]
  )

  const toX = (v: number) => offX + v * scale
  const toY = (v: number) => offY + v * scale
  // Build a screen point from deck-local (x, y), applying the same transpose
  // as screenToDeck's inverse above — the single pairing point for anything
  // that currently does `{ x: toX(p.x), y: toY(p.y) }`.
  const deckToScreen = (x: number, y: number) => ({ sx: toX(rotated ? y : viewX(x)), sy: toY(rotated ? viewX(x) : y) })
  // The top-left corner on screen of a deck-local rectangle at (x, y), `width`
  // across: mirrored, that is its corner at x + width.
  const rectOrigin = (x: number, y: number, width: number) => deckToScreen(mirrored ? x + width : x, y)
  const SNAP_PIXEL_RADIUS = 9
  // Every vertex worth aligning a newly-added or dragged point to: the
  // deck's own outline (if it's a custom polygon, not the plain rectangle)
  // and every restriction zone's own corners — keeps a hand-traced zone's
  // edge exactly flush with the deck contour or another zone instead of a
  // few invisible sub-pixel stray px of gap/overlap that only shows up as a
  // hairline seam once zoomed in.
  const snapCandidateVertices = useMemo(() => {
    const pts: { x: number; y: number }[] = []
    if (deckOutline) pts.push(...deckOutline)
    for (const rz of restrictionZones ?? []) pts.push(...restrictionZonePolygon(rz))
    return pts
  }, [deckOutline, restrictionZones])
  const snapToNearbyVertex = (x: number, y: number): { x: number; y: number } => {
    let best: { x: number; y: number } | null = null
    let bestDistPx = SNAP_PIXEL_RADIUS
    const q = deckToScreen(x, y)
    for (const p of snapCandidateVertices) {
      const s = deckToScreen(p.x, p.y)
      const d = Math.hypot(s.sx - q.sx, s.sy - q.sy)
      if (d < bestDistPx) {
        bestDistPx = d
        best = p
      }
    }
    return best ?? { x, y }
  }
  // Screen-pixel width/height from a deck-local footprint size.
  const screenSpanW = (width: number, length: number) => (rotated ? length : width) * scale
  const screenSpanH = (width: number, length: number) => (rotated ? width : length) * scale
  // Under transpose, the on-screen 'ne'/'sw' handles swap which deck-space
  // corner they grab; 'nw'/'se' (the diagonal the reflection is across) stay
  // put. Use this to translate a screen-visual corner key into the logical
  // (deck-space) corner key before applying x/y/width/length deltas.
  const cornerKey = (k: 'nw' | 'ne' | 'sw' | 'se'): 'nw' | 'ne' | 'sw' | 'se' =>
    deckCornerOfScreenCorner(k, rotated, mirrored)
  const fmt = fmtNumber
  // ViewBox units per screen pixel: labels drawn on the deck are sized in
  // screen pixels (12 px), whatever the window and zoom.
  const labelPx = 1 / (screenPx * zoom)
  // The cranes with a load chart (cranes.ts): their reach, what each lifts at
  // its greatest radius, and — a stamp of a weight given armed — the round
  // where one unit of it is lifted (null: nowhere).
  const stampLiftT = activeStamp?.weight !== undefined && activeStamp.weight > 0 ? activeStamp.weight / 1000 : undefined
  const craneRounds = useMemo(
    () =>
      cranesOf(restrictionZones).map((crane) => ({
        crane,
        zone: restrictionZones?.find((z) => z.id === crane.id),
        reach: reachOf(crane),
        ring: stampLiftT === undefined ? undefined : liftRing(crane, stampLiftT),
      })),
    [restrictionZones, stampLiftT]
  )
  // The selected stack in the SVG box's own pixels, for the mini-panel and
  // for moving the view from under the inspector. The SVG keeps the canvas's
  // proportions centred in its box, so a viewBox point maps to the box by
  // the view's scale and that margin. While the stack is dragged, where the
  // drag started: the view mustn't slide under the pointer.
  const box = svgBox ?? { width: CANVAS_W, height: CANVAS_H }
  const selectionRect = (() => {
    if (!selectionAnchor) return null
    const start = dragState?.moved ? dragState.startPlace : pinDrag?.moved ? pinDrag.startPlace : null
    const anchor = start ? { ...selectionAnchor, x: start.x, y: start.y } : selectionAnchor
    const k = measuredScreenPx * zoom
    const { sx, sy } = rectOrigin(anchor.x, anchor.y, anchor.width)
    return {
      left: (box.width - frame.w * measuredScreenPx) / 2 + (sx - pan.x) * k,
      top: (box.height - frame.h * measuredScreenPx) / 2 + (sy - pan.y) * k,
      width: screenSpanW(anchor.width, anchor.length) * k,
      height: screenSpanH(anchor.width, anchor.length) * k,
    }
  })()
  // The inspector opens on the side away from the selected stack (spec
  // 5.4): on the right unless the stack is more under the right than under
  // the left. It always opened on the right and slid the plan left from
  // under the stack, so after a drop on the right of the deck the plan —
  // and the stack just put down — jumped by up to the inspector's width.
  // While a stack is dragged the inspector is hidden, and the side follows
  // where the drag started.
  const inspectorSide: 'left' | 'right' = (() => {
    if (!inspectorWidth || !selectionRect) return 'right'
    const underRight = selectionRect.left + selectionRect.width - (box.width - inspectorWidth)
    const underLeft = inspectorWidth - selectionRect.left
    return underRight > 0 && underRight > underLeft ? 'left' : 'right'
  })()
  useEffect(() => {
    onInspectorSide?.(inspectorSide)
  }, [inspectorSide, onInspectorSide])
  const coveredLeft = inspectorSide === 'left' ? inspectorWidth : 0
  const coveredRight = inspectorSide === 'right' ? inspectorWidth : 0
  // A stack too wide for the part the inspector leaves open still shows as
  // much as it can: the view moves it out from under the inspector just far
  // enough, and no further than its own far edge allows. The scale stays.
  const viewShift = (() => {
    if (!selectionRect) return 0
    const MARGIN = 16
    if (coveredRight) {
      const need = selectionRect.left + selectionRect.width + MARGIN - (box.width - coveredRight)
      return Math.max(0, Math.min(need, selectionRect.left - MARGIN))
    }
    if (coveredLeft) {
      const need = coveredLeft + MARGIN - selectionRect.left
      return -Math.max(0, Math.min(need, box.width - MARGIN - (selectionRect.left + selectionRect.width)))
    }
    return 0
  })()

  // The scale bar under the deck: whole grid steps, about 96 px on screen,
  // and the grid step named next to it (spec 6.1).
  const scaleBarStepCount = scaleBarSteps(gridStep * scale * screenPx * zoom)
  const shortNumber = (v: number) => String(Math.round(v * 100) / 100)
  const scaleBar = {
    stepUnits: gridStep * scale,
    steps: scaleBarStepCount,
    label:
      `${shortNumber(scaleBarStepCount * gridStep)} ${UNIT_LABEL[unit]}` +
      (showGrid ? ` · сетка ${shortNumber(gridStep)} ${UNIT_LABEL[unit]}` : ''),
  }

  // A stamp that doesn't fit the deck the way it lies, but fits turned, is
  // turned. The presets keep a long item's long side in «ширина», across the
  // ship, so a 9.5 m pipe would not fit an 8 m wide deck as it lies.
  const stampFits = (w: number, l: number) => w <= deckWidth - 2 * edgePad + 1e-9 && l <= deckLength - 2 * edgePad + 1e-9
  const [stampW, stampL] = !activeStamp
    ? [0, 0]
    : stampRotated
      ? [activeStamp.length, activeStamp.width]
      : [activeStamp.width, activeStamp.length]
  const stampTurned = !!activeStamp && stampRotated !== (!stampFits(stampW, stampL) && stampFits(stampL, stampW))
  const stampDims = activeStamp
    ? stampTurned
      ? { w: activeStamp.length, l: activeStamp.width }
      : { w: activeStamp.width, l: activeStamp.length }
    : null

  // Where a click puts the armed cargo (spec 7.1): centred on the pointer,
  // then inside the deck less the board offset. The shadow under the cursor
  // stands at the same place. It used to hang from the pointer by its corner
  // nearest the deck's origin, so a container clicked onto a spot sat
  // mostly beside it.
  const stampCornerAt = (pos: { x: number; y: number }, dims: { w: number; l: number }) =>
    clampToDeck({ x: pos.x - dims.w / 2, y: pos.y - dims.l / 2, width: dims.w, length: dims.l }, deckWidth, deckLength, edgePad)

  // First click of lashing placement: if it lands on a pinned (auto mode) or
  // manual placement, return that placement's stable id + nearest corner so
  // the lashing can be attached to it. A still-auto-placed (unpinned) item
  // isn't eligible — its position can move on the next repack — so it falls
  // through to the plain-unattached-point behavior below, same as clicking
  // empty deck.
  const findAttachableCorner = (
    deckX: number,
    deckY: number
  ): { placementId: string; itemId: string; cornerX: number; cornerY: number } | null => {
    for (const p of renderedItems) {
      if (deckX < p.x || deckX > p.x + p.width || deckY < p.y || deckY > p.y + p.length) continue
      // A lashing ties to a placement record. An auto-placed stack gets one
      // here — tying it down is the user's explicit choice of its position,
      // so it becomes a locked pin. (It used to be pinned by the press that
      // came before this click, as a side effect of merely selecting it.)
      const placementId =
        mode === 'manual'
          ? p.manualId
          : (pinnedPlacements.find(
              (pin) => pin.itemId === p.itemId && Math.abs(pin.x - p.x) < 0.01 && Math.abs(pin.y - p.y) < 0.01
            )?.id ?? (isInteractiveAuto ? pinPlacedStack(p) : undefined))
      if (!placementId) return null
      const corners = [
        { x: p.x, y: p.y },
        { x: p.x + p.width, y: p.y },
        { x: p.x, y: p.y + p.length },
        { x: p.x + p.width, y: p.y + p.length },
      ]
      let best = corners[0]
      let bestDist = Infinity
      for (const c of corners) {
        const d = Math.hypot(c.x - deckX, c.y - deckY)
        if (d < bestDist) {
          bestDist = d
          best = c
        }
      }
      return { placementId, itemId: p.itemId, cornerX: best.x, cornerY: best.y }
    }
    return null
  }

  // Lashing-point placement is independent of auto/manual mode. Two-step when
  // the first click lands on an attachable placement (see above): the click
  // arms the corner instead of placing anything, and the NEXT click drops the
  // deck anchor and creates the attached point. Otherwise (empty deck, or an
  // unpinned auto-placed item) a single click drops a plain unattached point,
  // same as before this feature existed — no edge margin, real lashing
  // points are often right at the rail.
  const handleLashingClick = (e: React.MouseEvent): boolean => {
    if (!placingLashingPoint || !onPlaceLashingPoint) return false
    const pos = screenToDeck(e.clientX, e.clientY)
    if (!pos) return true
    const x = Math.max(0, Math.min(deckWidth, pos.x))
    const y = Math.max(0, Math.min(deckLength, pos.y))
    if (!pendingLashingCorner) {
      const corner = findAttachableCorner(x, y)
      if (corner) {
        setPendingLashingCorner(corner)
        return true
      }
      onPlaceLashingPoint(x, y)
      return true
    }
    onPlaceLashingPoint(x, y, pendingLashingCorner)
    setPendingLashingCorner(null)
    return true
  }

  // Power-socket placement — always a single click, no corner/attach step.
  // A power socket is a fixed deck installation — it only ever sits on the
  // ship's real edge, never out on open deck. Every click snaps to the
  // nearest point on the true perimeter (deckPerimeter), wherever it was
  // actually clicked.
  const handlePowerSocketClick = (e: React.MouseEvent): boolean => {
    if (!placingPowerSocket || !onPlacePowerSocket) return false
    const pos = screenToDeck(e.clientX, e.clientY)
    if (!pos) return true
    const snapped = nearestPointOnPolygon(pos, deckPerimeter)
    onPlacePowerSocket(snapped.x, snapped.y)
    return true
  }

  // Annotation placement. withLeader=false: single click drops the text
  // right there, no leader — used by the quick bow/stern/port/starboard
  // stamps and a plain "Заметка" without a pointer line. withLeader=true:
  // AutoCAD-style two-click leader — first click is the point being
  // pointed AT (deliberately no attach-to-cargo restriction, unlike
  // handleLashingClick's findAttachableCorner — this can be literally any
  // deck-local coordinate, on top of a cargo footprint or on open deck),
  // second click is where the text itself sits.
  const handleAnnotationClick = (e: React.MouseEvent): boolean => {
    if (!placingAnnotation || !onPlaceAnnotation) return false
    const pos = screenToDeck(e.clientX, e.clientY)
    if (!pos) return true
    // Orientation stamps (Нос/Корма/Лево/Право) are a hull-relative label,
    // not a free note — snapping the click to the deck's own perimeter and
    // standing off a fixed distance along its outward normal (same
    // nearestPointOnPolygon idiom PowerSocket already uses) gives every one
    // of them the SAME clearance from the hull line, regardless of exactly
    // where on the edge the user clicked. Previously the raw click was
    // clamped straight to [0,deckWidth]x[0,deckLength], which glued a
    // near-edge click flush onto the contour itself.
    if (placingAnnotation.kind !== 'note') {
      const nearest = nearestPointOnPolygon(pos, deckPerimeter)
      const margin = annotationEdgeMarginDeckUnits * 0.6
      onPlaceAnnotation(nearest.x + nearest.normalX * margin, nearest.y + nearest.normalY * margin)
      return true
    }
    // A free note is documentation, not cargo — it isn't clamped to the
    // deck rectangle at all, only to the same padding margin already
    // reserved around the deck for the rest of the UI (zoom controls,
    // dimension labels), so it can sit off the hull entirely without
    // flying off the visible canvas.
    const x = Math.max(-annotationEdgeMarginDeckUnits, Math.min(deckWidth + annotationEdgeMarginDeckUnits, pos.x))
    const y = Math.max(-annotationEdgeMarginDeckUnits, Math.min(deckLength + annotationEdgeMarginDeckUnits, pos.y))
    if (placingAnnotation.withLeader && !pendingAnnotationLeaderPoint) {
      setPendingAnnotationLeaderPoint({ x, y })
      return true
    }
    onPlaceAnnotation(x, y, pendingAnnotationLeaderPoint ?? undefined)
    setPendingAnnotationLeaderPoint(null)
    return true
  }

  const CLOSE_LOOP_PIXEL_RADIUS = 10

  // Point-by-point outline drawing: each click appends a vertex; clicking
  // near the first vertex (once >=3 exist) closes the loop and hands the raw
  // points to onFinishDrawing. Same short-circuit shape as handleLashingClick.
  const handleDrawClick = (e: React.MouseEvent): boolean => {
    if (!drawingCustomShape || !onFinishDrawing) return false
    const pos = screenToDeck(e.clientX, e.clientY)
    if (!pos) return true
    const x = Math.max(0, Math.min(deckWidth, pos.x))
    const y = Math.max(0, Math.min(deckLength, pos.y))
    if (drawingPoints.length >= 3) {
      const first = drawingPoints[0]
      const a = deckToScreen(x, y)
      const b = deckToScreen(first.x, first.y)
      const distPx = Math.hypot(a.sx - b.sx, a.sy - b.sy)
      if (distPx <= CLOSE_LOOP_PIXEL_RADIUS) {
        onFinishDrawing(drawingPoints)
        setDrawingPoints([])
        return true
      }
    }
    setDrawingPoints((pts) => [...pts, { x, y }])
    return true
  }

  // Point-by-point freehand zone drawing — same close-loop mechanics as
  // handleDrawClick above, but produces a pendingZoneDraft with an explicit
  // world-space outline (shapeType 'custom') instead of handing raw points
  // to a cargo-shape callback.
  const handleZoneFreeformClick = (e: React.MouseEvent): boolean => {
    if (!drawingRestrictionZoneFreeform) return false
    const pos = screenToDeck(e.clientX, e.clientY)
    if (!pos) return true
    const x = Math.max(0, Math.min(deckWidth, pos.x))
    const y = Math.max(0, Math.min(deckLength, pos.y))
    if (zoneFreeformPoints.length >= 3) {
      const first = zoneFreeformPoints[0]
      const a = deckToScreen(x, y)
      const b = deckToScreen(first.x, first.y)
      const distPx = Math.hypot(a.sx - b.sx, a.sy - b.sy)
      if (distPx <= CLOSE_LOOP_PIXEL_RADIUS) {
        const xs = zoneFreeformPoints.map((p) => p.x)
        const ys = zoneFreeformPoints.map((p) => p.y)
        const minX = Math.min(...xs)
        const minY = Math.min(...ys)
        const maxX = Math.max(...xs)
        const maxY = Math.max(...ys)
        setZoneDraftName('')
        setPendingZoneDraft({
          shapeType: 'custom',
          x: minX,
          y: minY,
          width: Math.max(0.2, maxX - minX),
          length: Math.max(0.2, maxY - minY),
          outline: zoneFreeformPoints,
        })
        setZoneFreeformPoints([])
        // Disarm the freehand tool the moment the loop closes — the cursor
        // has no active drawing action again until the user re-arms it,
        // instead of a stray click on the deck (while the name form is
        // still open) starting a second zone right on top of the first.
        onSetDrawingRestrictionZoneFreeform?.(false)
        return true
      }
    }
    const snapped = snapToNearbyVertex(x, y)
    setZoneFreeformPoints((pts) => [...pts, snapped])
    return true
  }

  const EDGE_INSERT_PIXEL_RADIUS = 10

  // Editor click: clicking near an existing vertex handle is handled by
  // that handle's own onPointerDown (drag), so any click that reaches here
  // means "insert a new vertex" — find the nearest edge segment (by
  // perpendicular screen-px distance) and splice a point in after it. Short
  // clicks that land far from every edge are ignored (dead corner-click,
  // same as clicking empty deck space elsewhere in this file).
  const handleOutlineEditClick = (e: React.MouseEvent): boolean => {
    if (!editingDeckOutline) return false
    const pos = screenToDeck(e.clientX, e.clientY)
    if (!pos) return true
    const x = Math.max(0, Math.min(deckWidth, pos.x))
    const y = Math.max(0, Math.min(deckLength, pos.y))
    let bestIndex = -1
    let bestDistPx = Infinity
    for (let i = 0; i < editingOutline.length; i++) {
      const a = editingOutline[i]
      const b = editingOutline[(i + 1) % editingOutline.length]
      const { sx: ax, sy: ay } = deckToScreen(a.x, a.y)
      const { sx: bx, sy: by } = deckToScreen(b.x, b.y)
      const { sx: qx, sy: qy } = deckToScreen(x, y)
      const dx = bx - ax, dy = by - ay
      const lenSq = dx * dx + dy * dy
      const t = lenSq > 0 ? Math.max(0, Math.min(1, ((qx - ax) * dx + (qy - ay) * dy) / lenSq)) : 0
      const cx = ax + t * dx, cy = ay + t * dy
      const distPx = Math.hypot(qx - cx, qy - cy)
      if (distPx < bestDistPx) {
        bestDistPx = distPx
        bestIndex = i
      }
    }
    if (bestIndex >= 0 && bestDistPx <= EDGE_INSERT_PIXEL_RADIUS) {
      const snapped = snapToNearbyVertex(x, y)
      setEditingOutline((pts) => [...pts.slice(0, bestIndex + 1), snapped, ...pts.slice(bestIndex + 1)])
    }
    return true
  }

  const handleOutlineVertexPointerDown = (e: React.PointerEvent, index: number) => {
    e.stopPropagation()
    setDraggingVertexIndex(index)
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
  }

  const handleOutlineVertexRemove = (index: number) => {
    if (editingOutline.length <= 3) return
    setEditingOutline((pts) => pts.filter((_, i) => i !== index))
  }

  const handleOutlineConfirm = () => {
    // Cleans up any near-duplicate vertex a drag/insert interaction may have
    // left behind (see dedupePolygonVertices) before it ever reaches the
    // store — every downstream consumer (erosion, exclusion rects, area,
    // 3D extrusion) then always works with a well-formed polygon.
    onSetDeckOutline?.(dedupePolygonVertices(editingOutline))
    onSetEditingDeckOutline?.(false)
  }
  const handleOutlineCancel = () => {
    onSetEditingDeckOutline?.(false)
  }

  // Backspace removes the last placed vertex while drawing (Escape cancels
  // the whole in-progress drawing — handled in page.tsx's combined disarm
  // handler, alongside placingLashingPoint/activeStampId/pendingPresetStamp).
  useEffect(() => {
    if (!drawingCustomShape) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Backspace') return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      e.preventDefault()
      setDrawingPoints((pts) => pts.slice(0, -1))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [drawingCustomShape])

  useEffect(() => {
    if (!drawingRestrictionZoneFreeform) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Backspace') return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      e.preventDefault()
      setZoneFreeformPoints((pts) => pts.slice(0, -1))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [drawingRestrictionZoneFreeform])

  const handleDeckClick = (e: React.MouseEvent) => {
    if (panMovedRef.current) {
      panMovedRef.current = false
      return
    }
    if (handleBgCalibrateClick(e)) return
    if (handleRulerClick(e)) return
    if (drawingRestrictionShape) return // handled entirely via pointerdown/up drag-to-create
    if (handleZoneFreeformClick(e)) return
    if (handleDrawClick(e)) return
    if (handleOutlineEditClick(e)) return
    if (handleLashingClick(e)) return
    if (handlePowerSocketClick(e)) return
    if (handleAnnotationClick(e)) return
    if (!activeStamp || !stampDims || !onPlace) return
    const pos = screenToDeck(e.clientX, e.clientY)
    if (!pos) return
    const clamped = stampCornerAt(pos, stampDims)
    // The same question the shadow under the cursor asks (spec 7.1): a
    // click is refused for exactly the reason the shadow shows in red.
    const problem = placementProblem(stampTarget(clamped), stampSurroundings())
    if (problem) {
      toast.warning(`Здесь нельзя — ${problem}`)
      return
    }
    onPlace({
      id: uuid(),
      itemId: activeStamp.id,
      name: activeStamp.name,
      x: clamped.x,
      y: clamped.y,
      width: stampDims.w,
      length: stampDims.l,
      layers: 1,
      rotated: stampTurned,
      color: activeStamp.color,
      weight: activeStamp.weight,
    })
    // Clear preview after placement
    setHoverPos(null)
  }

  const handleManualPointerDown = (
    e: React.PointerEvent,
    mp: ManualPlacement
  ) => {
    if (mode !== 'manual') return
    if (deckToolArmed) return
    // Right-click is handled entirely by the item's onContextMenu instead —
    // don't let it toggle selection or start a drag.
    if (e.button !== 0) return
    e.stopPropagation()
    const additive = e.shiftKey || e.ctrlKey || e.metaKey
    if (additive) {
      onToggleManualSelection?.(mp.id, true)
      return
    }
    // Single selection via store
    onToggleManualSelection?.(mp.id, false)
    setDragState({
      id: mp.id,
      startMouse: { x: e.clientX, y: e.clientY },
      startPlace: { x: mp.x, y: mp.y },
    })
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
  }

  // Auto-mode press on a placed item: selects it and arms a drag. Selecting
  // never changes saved data — a press used to pin the stack on the spot,
  // after which the auto-packer stopped placing it, with nothing on screen
  // to say so. A purely auto-placed stack is selected by its
  // autoPlacementKey and only becomes a (locked) pin once it's really
  // dragged (handlePointerMove) or edited.
  const handlePinPointerDown = (
    e: React.PointerEvent,
    placed: PlacedItem,
    existingPin?: PinnedPlacement
  ) => {
    if (!isInteractiveAuto) return
    if (e.button !== 0) return
    if (deckToolArmed) return
    e.stopPropagation()
    const additive = e.shiftKey || e.ctrlKey || e.metaKey
    if (existingPin) onTogglePinSelection?.(existingPin.id, additive)
    else onToggleAutoSelection?.(autoPlacementKey(placed), additive)
    if (additive) return
    const startDeck = screenToDeck(e.clientX, e.clientY)
    if (!startDeck) return
    setPinDrag({
      id: existingPin?.id ?? null,
      placed,
      startClient: { x: e.clientX, y: e.clientY },
      startDeck,
      startPlace: { x: placed.x, y: placed.y },
      moved: false,
    })
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
  }

  // Right-click on a stack selects it and opens its menu. Stops propagation
  // so this never also opens the deck-background menu (handleDeckContextMenu)
  // — the two used to fire together before.
  const handleAutoContextMenu = (
    e: React.MouseEvent,
    placed: PlacedItem,
    existingPin?: PinnedPlacement
  ) => {
    if (!isInteractiveAuto) return
    e.preventDefault()
    e.stopPropagation()
    if (deckToolArmed) return
    if (existingPin) onTogglePinSelection?.(existingPin.id, false)
    else onToggleAutoSelection?.(autoPlacementKey(placed), false)
    setItemContextMenu({ x: e.clientX, y: e.clientY })
  }

  const handleManualContextMenu = (e: React.MouseEvent, manualId: string) => {
    e.preventDefault()
    e.stopPropagation()
    if (deckToolArmed) return
    onToggleManualSelection?.(manualId, false)
    setItemContextMenu({ x: e.clientX, y: e.clientY })
  }

  // Finds another placement of the SAME item substantially overlapped by the
  // dragged rect's raw (pre-collision-resolution) target position — used to
  // arm a drag-to-stack merge instead of the usual collision-avoided move.
  const findMergeTarget = <T extends { id: string; itemId: string; x: number; y: number; width: number; length: number }>(
    draggedItemId: string,
    draggedId: string,
    x: number,
    y: number,
    width: number,
    length: number,
    placements: T[]
  ): string | null => {
    const draggedArea = width * length
    if (draggedArea <= 0) return null
    let best: { id: string; overlap: number } | null = null
    for (const p of placements) {
      if (p.id === draggedId) continue
      // Same item, or a DIFFERENT item that happens to share the exact same
      // footprint (either orientation) — e.g. an item and its "Дублировать"
      // copy. Matching on footprint alone here is a cheap, generous filter
      // for "is this even a plausible drop target"; the actual merge
      // handler (onMergeManual/onMergePinned in page.tsx, which has the
      // full CargoItem list) does the rigorous shape/height check and
      // rejects with a toast if the two aren't truly physically identical —
      // this function only decides where the drag visually latches.
      const sameFootprint =
        (p.width === width && p.length === length) || (p.width === length && p.length === width)
      if (p.itemId !== draggedItemId && !sameFootprint) continue
      const ox = Math.max(0, Math.min(x + width, p.x + p.width) - Math.max(x, p.x))
      const oy = Math.max(0, Math.min(y + length, p.y + p.length) - Math.max(y, p.y))
      const overlapArea = ox * oy
      if (overlapArea <= 0) continue
      const frac = overlapArea / draggedArea
      // 0.35 was low enough that merely dragging PAST a same-type neighbour
      // on the way to somewhere else — routine with several identical
      // containers/pallets clustered together, a very common layout —
      // latched into merge-to-stack mode for most of the drag path. Once
      // latched, the move-resolution branch is skipped entirely (see the
      // two call sites), so the item visually froze in place until the
      // cursor cleared every neighbour's 35% zone — reading as "dragging
      // is stuck/sticky" even though nothing was actually broken. Raising
      // this to a large majority overlap means only a drag that ends up
      // MOSTLY on top of a sibling (i.e. an actual "drop it here to stack"
      // gesture) latches on; merely crossing over one in transit no longer
      // does.
      if (frac > 0.65 && (!best || overlapArea > best.overlap)) {
        best = { id: p.id, overlap: overlapArea }
      }
    }
    return best?.id ?? null
  }

  // Tetris-style snap/lock drag resolution: magnetically locks flush against
  // neighbours/margins when close enough, falling back to gap-aware
  // vector-sliding when nothing is nearby to lock onto.
  //
  // The magnet reaches MAGNET_PX on screen (spec 6.8), so zoomed in it is a
  // few centimetres; Alt held during the drag (`free`) turns it off. It used
  // to reach a grid step whatever the zoom — 5 m on a 50 m deck, where a
  // stack let go 2 m from the side jumped to it.
  const resolveDragPosition = (
    targetX: number,
    targetY: number,
    width: number,
    length: number,
    currentX: number,
    currentY: number,
    others: { x: number; y: number; width: number; length: number }[],
    selfMargin: ClearanceMargin | undefined,
    free: boolean
  ): { x: number; y: number } =>
    resolveSnappedDragPosition(
      targetX,
      targetY,
      width,
      length,
      currentX,
      currentY,
      others,
      deckWidth,
      deckLength,
      edgePad,
      gap,
      gridStep,
      free ? 0 : MAGNET_PX / (scale * screenPx * zoom),
      selfMargin
    )

  // A dragged column higher than the room under an obstacle over the deck
  // stops short of it (spec 2026-12-09).
  const tooHighUnderOverhead = (
    at: { x: number; y: number; width: number; length: number },
    column: { height: number; stackedCount: number } | undefined
  ) => {
    const over = column && restrictionZones?.length ? overheadOver(at, restrictionZones) : null
    return !!over && stackHeightOf(column!) > over.room + 1e-9
  }

  const handlePointerMove = (e: React.PointerEvent) => {
    if (panDrag) {
      const svg = svgRef.current
      const rect = svg?.getBoundingClientRect()
      if (rect && rect.width > 0) {
        // Screen-px delta -> viewBox-unit delta, using the current render scale.
        const unitsPerPx = viewBoxW / rect.width
        const dx = (e.clientX - panDrag.startMouse.x) * unitsPerPx
        const dy = (e.clientY - panDrag.startMouse.y) * unitsPerPx
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) panMovedRef.current = true
        setPan(clampPan({ x: panDrag.startPan.x - dx, y: panDrag.startPan.y - dy }, viewBoxW, viewBoxH))
      }
      return
    }
    if (placingLashingPoint) {
      const pos = screenToDeck(e.clientX, e.clientY)
      setLashingHoverPos(pos)
    }
    if (placingPowerSocket) {
      const pos = screenToDeck(e.clientX, e.clientY)
      setSocketHoverPos(pos ? nearestPointOnPolygon(pos, deckPerimeter) : null)
    }
    if (placingAnnotation) {
      const pos = screenToDeck(e.clientX, e.clientY)
      setAnnotationHoverPos(pos)
    }
    if (drawingCustomShape || drawingRestrictionZoneFreeform) {
      const pos = screenToDeck(e.clientX, e.clientY)
      setDrawHoverPos(pos)
    }
    if (rulerMode && rulerPoints.length === 1) {
      setRulerHoverPos(screenToDeck(e.clientX, e.clientY))
    }
    if (bgImageDrag) {
      const pos = screenToDeck(e.clientX, e.clientY)
      const startPos = screenToDeck(bgImageDrag.startMouse.x, bgImageDrag.startMouse.y)
      if (pos && startPos) {
        const dx = pos.x - startPos.x
        const dy = pos.y - startPos.y
        const r = bgImageDrag.startRect
        if (bgImageDrag.kind === 'move') {
          onSetBackgroundImageRect?.({ ...r, x: r.x + dx, y: r.y + dy })
        } else if (bgImageDrag.corner) {
          // Anchor = the FIXED opposite corner; the dragged corner follows
          // the cursor delta, and the whole rect scales UNIFORMLY (never
          // per-axis) from the anchor so the photo's own aspect ratio never
          // distorts — only its overall size and position change.
          const logical = cornerKey(bgImageDrag.corner)
          let anchorX: number, anchorY: number, cornerX: number, cornerY: number
          switch (logical) {
            case 'nw': anchorX = r.x + r.width; anchorY = r.y + r.length; cornerX = r.x; cornerY = r.y; break
            case 'ne': anchorX = r.x; anchorY = r.y + r.length; cornerX = r.x + r.width; cornerY = r.y; break
            case 'sw': anchorX = r.x + r.width; anchorY = r.y; cornerX = r.x; cornerY = r.y + r.length; break
            case 'se': anchorX = r.x; anchorY = r.y; cornerX = r.x + r.width; cornerY = r.y + r.length; break
          }
          const origDist = Math.hypot(cornerX - anchorX, cornerY - anchorY) || 1
          const newCornerX = cornerX + dx
          const newCornerY = cornerY + dy
          const newDist = Math.hypot(newCornerX - anchorX, newCornerY - anchorY)
          const scale = Math.max(0.05, newDist / origDist)
          const newWidth = r.width * scale
          const newLength = r.length * scale
          let newX: number, newY: number
          switch (logical) {
            case 'nw': newX = anchorX - newWidth; newY = anchorY - newLength; break
            case 'ne': newX = anchorX; newY = anchorY - newLength; break
            case 'sw': newX = anchorX - newWidth; newY = anchorY; break
            case 'se': newX = anchorX; newY = anchorY; break
          }
          onSetBackgroundImageRect?.({ x: newX, y: newY, width: newWidth, length: newLength })
        }
      }
    }
    if (draggingVertexIndex !== null) {
      const pos = screenToDeck(e.clientX, e.clientY)
      if (pos) {
        const x = Math.max(0, Math.min(deckWidth, pos.x))
        const y = Math.max(0, Math.min(deckLength, pos.y))
        const snapped = snapToNearbyVertex(x, y)
        setEditingOutline((pts) => pts.map((p, i) => (i === draggingVertexIndex ? snapped : p)))
      }
    }
    if (activeStamp && !dragState && !pinDrag) {
      const pos = screenToDeck(e.clientX, e.clientY)
      if (pos) {
        // Only show preview if cursor is inside the deck usable area
        const off = edgePad
        const inside =
          pos.x >= off &&
          pos.y >= off &&
          pos.x <= deckWidth - off &&
          pos.y <= deckLength - off
        if (inside) {
          setHoverPos(pos)
        } else {
          setHoverPos(null)
        }
      }
    }
    if (dragState && onMoveManual) {
      if (!dragState.moved) {
        if (Math.hypot(e.clientX - dragState.startMouse.x, e.clientY - dragState.startMouse.y) < DRAG_THRESHOLD_PX) return
        setDragState((d) => (d ? { ...d, moved: true } : d))
      }
      const pos = screenToDeck(e.clientX, e.clientY)
      if (!pos) return
      const startDeck = screenToDeck(dragState.startMouse.x, dragState.startMouse.y)
      if (!startDeck) return
      const deltaX = pos.x - startDeck.x
      const deltaY = pos.y - startDeck.y
      const nx = dragState.startPlace.x + deltaX
      const ny = dragState.startPlace.y + deltaY
      const mp = manualPlacements.find((m) => m.id === dragState.id)
      if (mp) {
        const target = onMergeManual
          ? findMergeTarget(mp.itemId, mp.id, nx, ny, mp.width, mp.length, manualPlacements)
          : null
        armMergeTarget(mp.id, target)
        if (!target) {
          // Source "others" from renderedItems (not raw manualPlacements) so
          // outline data is available for the precise post-check below —
          // ManualPlacement itself never carries outline, only PlacedItem
          // (resolved fresh from the source CargoItem) does.
          const draggedRendered = renderedItems.find((m) => m.manualId === dragState.id)
          const lashingExclusions = lashingPoints?.length ? lashingPointExclusionRects(lashingPoints, gap) : []
          const zoneExclusions = restrictionZones?.length ? restrictionZoneExclusions(restrictionZones) : []
          const preciseOthers: { x: number; y: number; width: number; length: number; rotated?: boolean; outline?: { x: number; y: number }[]; clearanceMargin?: ClearanceMargin; shape?: PlacedItem['shape']; height?: number; stackedCount?: number }[] = [
            ...renderedItems.filter((m) => m.manualId !== dragState.id),
            ...lashingExclusions,
            ...zoneExclusions,
          ]
          const others = preciseOthers.map((m) => withHardBlockFootprint(m))
          // A dragged PIPE STACK needs the same "search agrees with the
          // final gate" self-widening the zoned-item fix already gives
          // clearanceMargin — otherwise the search can return a position
          // that then fails the final collidesWithClearance gate below
          // (its own self-widen branch), silently freezing the drag.
          const selfMargin = addClearanceMargins(
            mp.clearanceMargin,
            draggedRendered ? pyramidSpreadAsClearance(draggedRendered, draggedRendered.stackedCount) : undefined
          )
          const resolved = resolveDragPosition(
            nx, ny, mp.width, mp.length, mp.x, mp.y, others, selfMargin, e.altKey
          )
          const resolvedTarget = { x: resolved.x, y: resolved.y, width: mp.width, length: mp.length, rotated: mp.rotated, outline: draggedRendered?.outline, clearanceMargin: mp.clearanceMargin, shape: draggedRendered?.shape, height: draggedRendered?.height, stackedCount: draggedRendered?.stackedCount }
          const insideDeck = !usableOutline || rectInsidePolygon(resolvedTarget, usableOutline)
          if (insideDeck && !collidesWithClearance(resolvedTarget, preciseOthers, gap) && !tooHighUnderOverhead(resolvedTarget, draggedRendered)) {
            setDragPreviewPos({ x: resolved.x, y: resolved.y })
            scheduleDragCommit(dragState.id, resolved.x, resolved.y, 'manual')
          }
        }
      }
    }
    if (zoneDrag && onUpdateLoadZone) {
      const pos = screenToDeck(e.clientX, e.clientY)
      if (!pos) return
      const minSize = 0.3
      // Deliberately only clamped to the bounding box here, not hard-
      // gated against the deck outline like cargo dragging is — a load
      // zone can be sized larger than the polygon's extent at some point
      // (e.g. a wide zone on a deck with a corner cut), and requiring full
      // containment on every move made dragging/resizing freeze solid the
      // moment no position satisfied it. The zone's visible extent already
      // clips to the real contour on render (see the load-zone <g>
      // wrapped in deck-outline-clip below); a zone rect is a soft-warning
      // area anyway, unlike a hard-blocked cargo footprint.
      if (zoneDrag.kind === 'move') {
        const startDeck = screenToDeck(zoneDrag.startMouse.x, zoneDrag.startMouse.y)
        if (!startDeck) return
        const deltaX = pos.x - startDeck.x
        const deltaY = pos.y - startDeck.y
        const nx = Math.max(0, Math.min(deckWidth - zoneDrag.startRect.width, zoneDrag.startRect.x + deltaX))
        const ny = Math.max(0, Math.min(deckLength - zoneDrag.startRect.length, zoneDrag.startRect.y + deltaY))
        onUpdateLoadZone(zoneDrag.id, { x: nx, y: ny })
      } else if (zoneDrag.corner) {
        const r = zoneDrag.startRect
        const clampedX = Math.max(0, Math.min(deckWidth, pos.x))
        const clampedY = Math.max(0, Math.min(deckLength, pos.y))
        let opp: { x: number; y: number }
        switch (cornerKey(zoneDrag.corner)) {
          case 'nw': opp = { x: r.x + r.width, y: r.y + r.length }; break
          case 'ne': opp = { x: r.x, y: r.y + r.length }; break
          case 'sw': opp = { x: r.x + r.width, y: r.y }; break
          case 'se': opp = { x: r.x, y: r.y }; break
        }
        const newX = Math.min(clampedX, opp.x - minSize)
        const newY = Math.min(clampedY, opp.y - minSize)
        const logicalCorner = cornerKey(zoneDrag.corner)
        const patch =
          logicalCorner === 'nw'
            ? { x: Math.max(0, newX), y: Math.max(0, newY), width: opp.x - Math.max(0, newX), length: opp.y - Math.max(0, newY) }
            : logicalCorner === 'ne'
              ? { x: opp.x, y: Math.max(0, newY), width: Math.max(minSize, clampedX - opp.x), length: opp.y - Math.max(0, newY) }
              : logicalCorner === 'sw'
                ? { x: Math.max(0, newX), y: opp.y, width: opp.x - Math.max(0, newX), length: Math.max(minSize, clampedY - opp.y) }
                : { x: opp.x, y: opp.y, width: Math.max(minSize, clampedX - opp.x), length: Math.max(minSize, clampedY - opp.y) }
        onUpdateLoadZone(zoneDrag.id, patch)
      }
    }
    if (zoneDrawDrag) {
      const pos = screenToDeck(e.clientX, e.clientY)
      if (!pos) return
      const x = Math.max(0, Math.min(deckWidth, pos.x))
      const y = Math.max(0, Math.min(deckLength, pos.y))
      setZoneDrawDrag((d) => (d ? { ...d, curX: x, curY: y } : d))
    }
    if (rzDrag && onUpdateRestrictionZone) {
      const pos = screenToDeck(e.clientX, e.clientY)
      if (!pos) return
      const minSize = 0.3
      if (rzDrag.kind === 'move') {
        const startDeck = screenToDeck(rzDrag.startMouse.x, rzDrag.startMouse.y)
        if (!startDeck) return
        const deltaX = pos.x - startDeck.x
        const deltaY = pos.y - startDeck.y
        const nx = Math.max(0, Math.min(deckWidth - rzDrag.startRect.width, rzDrag.startRect.x + deltaX))
        const ny = Math.max(0, Math.min(deckLength - rzDrag.startRect.length, rzDrag.startRect.y + deltaY))
        // A 'custom' (hand-drawn outline) zone's polygon is the source of
        // truth, not its bbox. Translate from rzDrag.startOutline — a fixed
        // snapshot taken once at drag-start — never from the zone's CURRENT
        // (already-patched-by-a-previous-frame) outline: re-reading the
        // live outline here would apply the same start->now delta on top of
        // an already-shifted polygon on every single pointermove, compounding
        // across frames and sending it drifting far from where x/y says it
        // is (this is what made a dragged zone appear to "fly off the deck
        // and vanish" after enough mouse movement).
        const outline = rzDrag.startOutline
          ? rzDrag.startOutline.map((p) => ({
              x: p.x + (nx - rzDrag.startRect.x),
              y: p.y + (ny - rzDrag.startRect.y),
            }))
          : undefined
        onUpdateRestrictionZone(rzDrag.id, { x: nx, y: ny, ...(outline ? { outline } : {}) })
      } else if (rzDrag.corner) {
        const r = rzDrag.startRect
        const clampedX = Math.max(0, Math.min(deckWidth, pos.x))
        const clampedY = Math.max(0, Math.min(deckLength, pos.y))
        let opp: { x: number; y: number }
        const logicalCorner = cornerKey(rzDrag.corner)
        switch (logicalCorner) {
          case 'nw': opp = { x: r.x + r.width, y: r.y + r.length }; break
          case 'ne': opp = { x: r.x, y: r.y + r.length }; break
          case 'sw': opp = { x: r.x + r.width, y: r.y }; break
          case 'se': opp = { x: r.x, y: r.y }; break
        }
        const newX = Math.min(clampedX, opp.x - minSize)
        const newY = Math.min(clampedY, opp.y - minSize)
        const patch =
          logicalCorner === 'nw'
            ? { x: Math.max(0, newX), y: Math.max(0, newY), width: opp.x - Math.max(0, newX), length: opp.y - Math.max(0, newY) }
            : logicalCorner === 'ne'
              ? { x: opp.x, y: Math.max(0, newY), width: Math.max(minSize, clampedX - opp.x), length: opp.y - Math.max(0, newY) }
              : logicalCorner === 'sw'
                ? { x: Math.max(0, newX), y: opp.y, width: opp.x - Math.max(0, newX), length: Math.max(minSize, clampedY - opp.y) }
                : { x: opp.x, y: opp.y, width: Math.max(minSize, clampedX - opp.x), length: Math.max(minSize, clampedY - opp.y) }
        // A 'custom' (hand-drawn outline) zone's polygon is the source of
        // truth — resizing its bbox alone would leave the stored outline
        // pointing at the OLD shape/position. Scale rzDrag.startOutline (a
        // fixed snapshot from drag-start, same reasoning as the move branch
        // above) proportionally from the old bbox into the new one, so
        // corner-resize handles work for freehand zones too, not just the
        // 4 bbox-derived shapes.
        const outline = rzDrag.startOutline
          ? rzDrag.startOutline.map((p) => ({
              x: patch.x + ((p.x - r.x) / (r.width || 1)) * patch.width,
              y: patch.y + ((p.y - r.y) / (r.length || 1)) * patch.length,
            }))
          : undefined
        onUpdateRestrictionZone(rzDrag.id, { ...patch, ...(outline ? { outline } : {}) })
      }
    }
    if (clearanceDrag) {
      const pos = screenToDeck(e.clientX, e.clientY)
      if (!pos) return
      const startDeck = screenToDeck(clearanceDrag.startMouse.x, clearanceDrag.startMouse.y)
      if (!startDeck) return
      const deltaX = pos.x - startDeck.x
      const deltaY = pos.y - startDeck.y
      const m = clearanceDrag.startMargin
      const next: ClearanceMargin = { ...m }
      const logicalCorner = cornerKey(clearanceDrag.corner)
      if (logicalCorner === 'nw' || logicalCorner === 'ne') next.top = Math.max(0, m.top - deltaY)
      else next.bottom = Math.max(0, m.bottom + deltaY)
      if (logicalCorner === 'nw' || logicalCorner === 'sw') next.left = Math.max(0, m.left - deltaX)
      else next.right = Math.max(0, m.right + deltaX)
      if (clearanceDrag.kind === 'manual') onUpdateManualClearance?.(clearanceDrag.id, next)
      else onUpdatePinnedClearance?.(clearanceDrag.id, next)
    }
    if (lashingAnchorDrag && onUpdateLashingPoint) {
      const pos = screenToDeck(e.clientX, e.clientY)
      if (!pos) return
      const startDeck = screenToDeck(lashingAnchorDrag.startMouse.x, lashingAnchorDrag.startMouse.y)
      if (!startDeck) return
      const deltaX = pos.x - startDeck.x
      const deltaY = pos.y - startDeck.y
      const nx = Math.max(0, Math.min(deckWidth, lashingAnchorDrag.startPos.x + deltaX))
      const ny = Math.max(0, Math.min(deckLength, lashingAnchorDrag.startPos.y + deltaY))
      onUpdateLashingPoint(lashingAnchorDrag.id, { x: nx, y: ny })
    }
    if (socketDrag && onUpdatePowerSocket) {
      const pos = screenToDeck(e.clientX, e.clientY)
      if (!pos) return
      const startDeck = screenToDeck(socketDrag.startMouse.x, socketDrag.startMouse.y)
      if (!startDeck) return
      const deltaX = pos.x - startDeck.x
      const deltaY = pos.y - startDeck.y
      const nx = Math.max(0, Math.min(deckWidth, socketDrag.startPos.x + deltaX))
      const ny = Math.max(0, Math.min(deckLength, socketDrag.startPos.y + deltaY))
      const snapped = nearestPointOnPolygon({ x: nx, y: ny }, deckPerimeter)
      onUpdatePowerSocket(socketDrag.id, { x: snapped.x, y: snapped.y })
    }
    if (annotationDrag && onUpdateAnnotation) {
      const pos = screenToDeck(e.clientX, e.clientY)
      if (!pos) return
      const startDeck = screenToDeck(annotationDrag.startMouse.x, annotationDrag.startMouse.y)
      if (!startDeck) return
      const deltaX = pos.x - startDeck.x
      const deltaY = pos.y - startDeck.y
      // Same expanded bound as a freshly-placed note (see
      // handleAnnotationClick) — dragging an existing label shouldn't be
      // more restrictive than placing a new one.
      const nx = Math.max(-annotationEdgeMarginDeckUnits, Math.min(deckWidth + annotationEdgeMarginDeckUnits, annotationDrag.startPos.x + deltaX))
      const ny = Math.max(-annotationEdgeMarginDeckUnits, Math.min(deckLength + annotationEdgeMarginDeckUnits, annotationDrag.startPos.y + deltaY))
      onUpdateAnnotation(annotationDrag.id, { x: nx, y: ny })
    }
    if (pinDrag && onUpdatePinned) {
      let pinId = pinDrag.id
      if (!pinDrag.moved) {
        if (Math.hypot(e.clientX - pinDrag.startClient.x, e.clientY - pinDrag.startClient.y) < DRAG_THRESHOLD_PX) return
        // The first real movement is the user choosing this stack's place:
        // only now does a purely auto-placed stack become a pin, and any
        // pin being moved becomes «Закреплён».
        if (!pinId) {
          pinId = pinPlacedStack(pinDrag.placed) ?? null
          if (!pinId) return
        } else if (!pinnedPlacements.find((p) => p.id === pinId)?.locked) {
          onTogglePinLock?.(pinId, true)
        }
        const id = pinId
        setPinDrag((d) => (d ? { ...d, id, moved: true } : d))
      }
      if (!pinId) return
      const pos = screenToDeck(e.clientX, e.clientY)
      if (!pos) return
      const deltaX = pos.x - pinDrag.startDeck.x
      const deltaY = pos.y - pinDrag.startDeck.y
      // A pin created on this very move isn't in the props yet — fall back
      // to the stack it was made from (same id, position and size).
      const pin: Pick<PinnedPlacement, 'id' | 'itemId' | 'x' | 'y' | 'width' | 'length' | 'rotated' | 'clearanceMargin'> =
        pinnedPlacements.find((p) => p.id === pinId) ?? { ...pinDrag.placed, id: pinId }
      const nx = pinDrag.startPlace.x + deltaX
      const ny = pinDrag.startPlace.y + deltaY
      const target = onMergePinned
        ? findMergeTarget(pin.itemId, pin.id, nx, ny, pin.width, pin.length, pinnedPlacements)
        : null
      armMergeTarget(pin.id, target)
      if (!target) {
        // Prevent overlap with OTHER pinned items (auto-packed items reflow).
        // Sourced from renderedItems (not raw pinnedPlacements) so outline
        // data is available — same reasoning as the manual-drag branch above.
        const draggedRendered = renderedItems.find(
          (p2) => p2.itemId === pin.itemId && Math.abs(p2.x - pin.x) < 0.01 && Math.abs(p2.y - pin.y) < 0.01
        )
        const lashingExclusions = lashingPoints?.length ? lashingPointExclusionRects(lashingPoints, gap) : []
        const zoneExclusions = restrictionZones?.length ? restrictionZoneExclusions(restrictionZones) : []
        const preciseOthers: { x: number; y: number; width: number; length: number; rotated?: boolean; outline?: { x: number; y: number }[]; clearanceMargin?: ClearanceMargin; shape?: PlacedItem['shape']; height?: number; stackedCount?: number }[] = [
          ...renderedItems.filter((p2) => p2 !== draggedRendered),
          ...lashingExclusions,
          ...zoneExclusions,
        ]
        const others = preciseOthers.map((p2) => withHardBlockFootprint(p2))
        // Same pipe-pyramid self-widening as the manual-drag branch above.
        const selfMargin = addClearanceMargins(
          pin.clearanceMargin,
          draggedRendered ? pyramidSpreadAsClearance(draggedRendered, draggedRendered.stackedCount) : undefined
        )
        const resolved = resolveDragPosition(
          nx, ny, pin.width, pin.length, pin.x, pin.y, others, selfMargin, e.altKey
        )
        const resolvedTarget = { x: resolved.x, y: resolved.y, width: pin.width, length: pin.length, rotated: pin.rotated, outline: draggedRendered?.outline, clearanceMargin: pin.clearanceMargin, shape: draggedRendered?.shape, height: draggedRendered?.height, stackedCount: draggedRendered?.stackedCount }
        const insideDeck = !usableOutline || rectInsidePolygon(resolvedTarget, usableOutline)
        if (insideDeck && !collidesWithClearance(resolvedTarget, preciseOthers, gap) && !tooHighUnderOverhead(resolvedTarget, draggedRendered)) {
          setDragPreviewPos({ x: resolved.x, y: resolved.y })
          scheduleDragCommit(pinId, resolved.x, resolved.y, 'pin')
        }
      }
    }
  }

  const handlePointerUp = (e: React.PointerEvent) => {
    // A merge target was armed while dragging — merge instead of the usual
    // position commit (skip flushPendingDrag: no move was scheduled for this
    // drag while a merge target was active, see handlePointerMove).
    if (mergeTargetId) {
      if (dragState && onMergeManual) onMergeManual(dragState.id, mergeTargetId)
      else if (pinDrag?.id && onMergePinned) onMergePinned(pinDrag.id, mergeTargetId)
      pendingDrag.current = null
      // Round 30 (contract): a drag that resolves into a merge is NOT an
      // "existing placement settled at a new position" — the dragged
      // placement's own identity is being absorbed into the target, not
      // staying separate at these coordinates, so no separation check
      // applies here. lastResolvedDrag may still hold a stale position from
      // before merge-targeting armed (scheduleDragCommit stops being called
      // the moment a merge target is active — see handlePointerMove) —
      // discarded, never checked.
      lastResolvedDrag.current = null
      setMergeTargetId(null)
      setMergePreview(null)
      setDragState(null)
      setPinDrag(null)
      setDragPreviewPos(null)
      setZoneDrag(null)
      setRzDrag(null)
      setClearanceDrag(null)
      setPanDrag(null)
      return
    }
    // Drag-to-create a restriction zone: finalize the bbox and open the
    // name-confirmation form (below, near pendingZoneDraft). A near-zero
    // drag (accidental click, not a deliberate drag) is discarded silently.
    if (zoneDrawDrag) {
      const x = Math.min(zoneDrawDrag.startX, zoneDrawDrag.curX)
      const y = Math.min(zoneDrawDrag.startY, zoneDrawDrag.curY)
      const width = Math.abs(zoneDrawDrag.curX - zoneDrawDrag.startX)
      const length = Math.abs(zoneDrawDrag.curY - zoneDrawDrag.startY)
      setZoneDrawDrag(null)
      if (width > 0.2 && length > 0.2) {
        setZoneDraftName('')
        setPendingZoneDraft({ shapeType: zoneDrawDrag.shapeType, x, y, width, length })
        // Disarm the shape tool now that a real zone has been drawn — same
        // reasoning as the freeform close-loop path above (see there for
        // why this can't wait until "Добавить" is clicked).
        onSetDrawingRestrictionShape?.(null)
      }
      return
    }
    // Always flush any pending drag position before releasing the pointer
    flushPendingDrag()
    // Round 30: separation is checked strictly AFTER the position commit
    // above, never before/instead of it — this is warning-only and must
    // never gate or reverse a drop (see checkDroppedPlacementSeparation's
    // own doc comment).
    checkDroppedPlacementSeparation()
    // Click on empty deck area clears selection (pins/unpinned highlight in
    // auto mode, manual selection, load zones always) — but not while a
    // stamp or any deck tool is armed: that click is the tool's (L8), not a
    // dismissal. Clearing it first (pointerup fires before the click that
    // does the tool's work) closed the inspector of the very stack a
    // lashing point was being put on.
    if (!pinDrag && !dragState && !zoneDrag && !rzDrag && !clearanceDrag && !panDrag && !anyToolArmed) {
      const target = e.target as Element
      // Only clear if clicked directly on the deck background (marked via a
      // data attribute) or the SVG root itself — not coupled to fill colors,
      // which can change with theming.
      if (target === svgRef.current || target.hasAttribute('data-deck-background')) {
        if (isInteractiveAuto) {
          onClearSelection?.()
        } else {
          onClearManualSelection?.()
        }
        setSelectedZoneId(null)
        setSelectedRestrictionZoneId(null)
      }
    }
    setDragState(null)
    setPinDrag(null)
    setDragPreviewPos(null)
    setZoneDrag(null)
    setRzDrag(null)
    setClearanceDrag(null)
    setPanDrag(null)
    setLashingAnchorDrag(null)
    setSocketDrag(null)
    setAnnotationDrag(null)
    setDraggingVertexIndex(null)
    setBgImageDrag(null)
  }

  // A cancelled gesture (browser gesture, tab switch, context menu) never fires
  // pointerup, so without this the drag state machine could get stuck and a
  // pending throttled commit could fire later on stale data.
  const handlePointerCancel = (e: React.PointerEvent) => {
    ;(e.target as Element).releasePointerCapture?.(e.pointerId)
    pendingDrag.current = null
    // Round 30: a cancelled gesture never commits a position (no
    // flushPendingDrag call below), so there's nothing to separation-check
    // — discard rather than let it leak into a later, unrelated drag.
    lastResolvedDrag.current = null
    if (dragTimeout.current) {
      clearTimeout(dragTimeout.current)
      dragTimeout.current = null
    }
    setDragState(null)
    setPinDrag(null)
    setDragPreviewPos(null)
    setZoneDrag(null)
    setRzDrag(null)
    setZoneDrawDrag(null)
    setClearanceDrag(null)
    setPanDrag(null)
    setMergeTargetId(null)
    setMergePreview(null)
    setLashingAnchorDrag(null)
    setSocketDrag(null)
    setAnnotationDrag(null)
    setDraggingVertexIndex(null)
    setBgImageDrag(null)
  }

  const handleManualLeave = () => {
    setHoverPos(null)
  }

  const handleZonePointerDown = (e: React.PointerEvent, zone: LoadZone) => {
    if (!onUpdateLoadZone) return
    if (anyToolArmed) return
    e.stopPropagation()
    setSelectedZoneId(zone.id)
    setZoneDrag({
      id: zone.id,
      kind: 'move',
      startMouse: { x: e.clientX, y: e.clientY },
      startRect: { x: zone.x, y: zone.y, width: zone.width, length: zone.length },
    })
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
  }

  const handleZoneCornerPointerDown = (
    e: React.PointerEvent,
    zone: LoadZone,
    corner: 'nw' | 'ne' | 'sw' | 'se'
  ) => {
    if (!onUpdateLoadZone) return
    e.stopPropagation()
    setSelectedZoneId(zone.id)
    setZoneDrag({
      id: zone.id,
      kind: 'resize',
      corner,
      startMouse: { x: e.clientX, y: e.clientY },
      startRect: { x: zone.x, y: zone.y, width: zone.width, length: zone.length },
    })
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
  }

  const handleClearanceCornerPointerDown = (
    e: React.PointerEvent,
    kind: 'manual' | 'pin',
    id: string,
    margin: ClearanceMargin,
    corner: 'nw' | 'ne' | 'sw' | 'se'
  ) => {
    e.stopPropagation()
    setClearanceDrag({
      kind,
      id,
      corner,
      startMouse: { x: e.clientX, y: e.clientY },
      startMargin: margin,
    })
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
  }

  const hasContent = result.placed.length > 0 || deckWidth > 0

  // Both modes render from `result.placed` — it's already the correctly
  // computed PlacedItem list (packingResultFromManual for manual mode,
  // packDeck for auto), including fields like `shape` and real `height`
  // that a hand-rebuilt object here previously had to remember to copy one
  // by one and silently could (and did) drop. `manualId` is resolved the
  // same index-matching way Deck3DView already does it (placementIdFor) —
  // packingResultFromManual sets each placed[i].index to that placement's
  // position in this exact manualPlacements array (quarantined placements
  // are left out of `placed` but keep their slot), so the two stay aligned.
  const renderedItems: (PlacedItem & { manualId?: string })[] =
    mode === 'manual'
      ? result.placed.map((p) => ({ ...p, manualId: manualPlacements[p.index]?.id }))
      : result.placed

  // The armed cargo where a click would put it, and what it would run into
  // there (spec 7.1): the click and the shadow ask placementProblem the
  // same question about the same stacks.
  const stampTarget = (at: { x: number; y: number }): PlacementTarget => ({
    x: at.x,
    y: at.y,
    width: stampDims?.w ?? 0,
    length: stampDims?.l ?? 0,
    rotated: stampTurned,
    outline: activeStamp?.outline,
    category: activeStamp ? categoryByItemId?.get(activeStamp.id) : undefined,
    // A click puts one unit down.
    stackHeight: activeStamp?.height,
  })
  const stampSurroundings = (): PlacementSurroundings => ({
    // In auto mode the packer moves the armed cargo's own stacks it placed
    // itself out of the way of the new one, so they don't block it; a stack
    // the user fixed (a pin) does.
    others: renderedItems
      .filter(
        (m) =>
          !(
            mode === 'auto' &&
            m.itemId === activeStamp?.id &&
            !pinnedPlacements.some((pin) => pin.itemId === m.itemId && Math.abs(pin.x - m.x) < 0.01 && Math.abs(pin.y - m.y) < 0.01)
          )
      )
      .map((m) => ({ ...m, category: categoryByItemId?.get(m.itemId) })),
    gap,
    usableOutline,
    lashingPoints,
    restrictionZones,
    separationRules,
    unitLabel: UNIT_LABEL[unit],
  })

  // Aggregate weight per zone (every placement overlapping it, summed) —
  // NOT any single item's own footprint density. Computed once per render,
  // not per item, since it needs the whole rendered set.
  const overloadedZonesById =
    loadZones && loadZones.length > 0
      ? new Map(
          checkZoneLoads(
            renderedItems.map((p) => ({
              x: p.x,
              y: p.y,
              width: p.width,
              length: p.length,
              totalWeightKg: (p.weight ?? 0) * p.stackedCount,
            })),
            loadZones,
            deckOutline,
            unit
          ).map((z) => [z.zoneId, z])
        )
      : new Map<string, ReturnType<typeof checkZoneLoads>[number]>()

  // Stack labels (spec 6.2), laid out together: a number that fits none of a
  // group of neighbouring stacks of the same cargo is written once over the
  // group. In screen pixels, from where the stacks stand (not mid-drag).
  const stackKeyOf = (p: (typeof renderedItems)[number], idx: number) => (mode === 'manual' ? `m-${p.manualId}` : `p-${idx}`)
  const { plans: labelPlans, groups: labelGroups } = layoutStackLabels(
    renderedItems.flatMap((p, idx) => {
      const numbers = segmentsOf(p)
        .map((seg) => cargoNumberByItemId?.get(seg.itemId))
        .filter((n): n is number => n !== undefined)
      if (numbers.length === 0) return []
      const spread = pipePyramidSpreadMargin(p, p.stackedCount)
      const deckRect = { x: p.x - spread.onWidth, y: p.y - spread.onLength, width: p.width + spread.onWidth * 2, length: p.length + spread.onLength * 2 }
      const { sx, sy } = rectOrigin(deckRect.x, deckRect.y, deckRect.width)
      return [
        {
          key: stackKeyOf(p, idx),
          numbers,
          layers: p.stackedCount,
          // A pipe stack's second line is its pipe — Ø, pipes, tiers — not
          // its name (src/lib/pipeDrawing.ts).
          name: new Set(numbers).size !== 1 ? undefined : drawsAsPipe(p) ? pipeLabelLine(p, unit) : p.name,
          rect: {
            x: sx / labelPx,
            y: sy / labelPx,
            w: screenSpanW(deckRect.width, deckRect.length) / labelPx,
            h: screenSpanH(deckRect.width, deckRect.length) / labelPx,
          },
          deck: deckRect,
        },
      ]
    }),
    gap,
    measureTextWidth
  )

  const backgroundCursor = panDrag
    ? 'grabbing'
    : zoom > 1
      ? 'grab'
      : placingLashingPoint || placingPowerSocket || placingAnnotation || activeStamp || drawingCustomShape || editingDeckOutline || rulerMode || bgCalibrateMode
        ? 'crosshair'
        : 'default'

  const canvasTools = (
    <>
        {/* Spec 6.10: Уменьшить, Увеличить, Вписать, Линейка; the photo stays
            here until stage 4 moves it to «Судно». The wheel zooms at the
            cursor too. */}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-7 w-7 pointer-events-auto"
          aria-label="Уменьшить"
          title="Уменьшить (колесо мыши — у курсора)"
          disabled={zoom <= MIN_ZOOM}
          onClick={() => zoomAtCenter(zoom - 0.5)}
        >
          <ZoomOut className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-7 w-7 pointer-events-auto"
          aria-label="Увеличить"
          title="Увеличить (колесо мыши — у курсора)"
          disabled={zoom >= MAX_ZOOM}
          onClick={() => zoomAtCenter(zoom + 0.5)}
        >
          <ZoomIn className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-7 w-7 pointer-events-auto"
          aria-label="Вписать"
          title="Вписать палубу целиком"
          disabled={zoom === 1 && pan.x === 0 && pan.y === 0 && fitsCanvas}
          onClick={resetZoom}
        >
          <Maximize className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant={rulerMode ? 'secondary' : 'ghost'}
          className="h-7 w-7 pointer-events-auto"
          aria-label="Линейка"
          aria-pressed={rulerMode}
          title="Линейка — измерить расстояние на палубе"
          onClick={() => { setRulerMode((v) => !v); setRulerPoints([]); setRulerHoverPos(null) }}
        >
          <Ruler className="h-4 w-4" />
        </Button>
        <input
          ref={backgroundFileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleBackgroundFileChange}
        />
    </>
  )

  return (
    <div className="relative h-full w-full overflow-hidden" onMouseLeave={handleManualLeave}>
      {/* The canvas tools sit in the row above the deck when the page gives
          them a place there (spec 6.10) — floating over the deck's corner
          they covered the outline editor's corner handle once the deck
          filled the width. Without a place they float as before;
          pointer-events-none on that container + pointer-events-auto on
          each button keeps its padding from swallowing clicks meant for the
          SVG under it. */}
      {toolbarContainer
        ? createPortal(<div className="flex items-center gap-0.5 rounded-md border bg-surface p-0.5">{canvasTools}</div>, toolbarContainer)
        : (
          <div className="absolute right-2 top-2 z-10 flex flex-col gap-1 rounded-lg border bg-card/95 p-1 shadow-sm backdrop-blur-sm pointer-events-none">
            {canvasTools}
          </div>
        )}
      <div
        className="relative h-full transition-transform duration-150 motion-reduce:transition-none"
        style={viewShift !== 0 ? { transform: `translateX(${-viewShift}px)` } : undefined}
      >
      <svg
        ref={setSvgRef}
        data-deck-plan="true"
        viewBox={`${pan.x} ${pan.y} ${viewBoxW} ${viewBoxH}`}
        // The whole area the page gives the deck (spec 5.4).
        className="block h-full w-full font-sans"
        // For the PDF, which draws this SVG without the page's fonts.
        fontFamily="'IBM Plex Sans', Arial, sans-serif"
        style={{ cursor: backgroundCursor, touchAction: 'none' }}
        onClick={mode === 'manual' || placingLashingPoint || placingPowerSocket || placingAnnotation || activeStamp || drawingCustomShape || editingDeckOutline || drawingRestrictionShape || drawingRestrictionZoneFreeform || rulerMode || bgCalibrateMode ? handleDeckClick : undefined}
        onPointerDown={handleBackgroundPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={() => { setHoverPos(null); setLashingHoverPos(null) }}
        onContextMenu={handleDeckContextMenu}
      >
        <defs>
          <pattern
            id="deck-grid"
            width={gridStep * scale}
            height={gridStep * scale}
            patternUnits="userSpaceOnUse"
          >
            <path
              d={`M ${gridStep * scale} 0 L 0 0 0 ${gridStep * scale}`}
              fill="none"
              stroke={palette.deckGrid}
              strokeWidth={0.75}
            />
          </pattern>
          <HatchPatterns palette={palette} ids={{ free: 'free-hatch', obstacle: 'obstacle-hatch', conflict: 'conflict-hatch', overload: 'overload-hatch' }} />
          {deckOutline && deckOutline.length >= 3 && (
            <clipPath id="deck-outline-clip">
              <polygon points={deckOutline.map((p) => { const { sx, sy } = deckToScreen(p.x, p.y); return `${sx},${sy}` }).join(' ')} />
            </clipPath>
          )}
        </defs>

        {/* Deck background — clipped to the real (possibly non-rectangular)
            outline when one is set, so the white fill/grid/photo all
            respect the cut shape instead of drawing a full rectangle with
            cargo just silently blocked in the excluded corners. Every rect
            below stays untouched; only the wrapping clip changes. */}
        <g clipPath={deckOutline && deckOutline.length >= 3 ? 'url(#deck-outline-clip)' : undefined}>
          <rect
            data-deck-background="true"
            x={offX}
            y={offY}
            width={w}
            height={h}
            rx={6}
            fill={palette.deck}
            stroke={palette.deckOutline}
            strokeWidth={2}
          />
        </g>

        {/* Optional real deck photo/drawing — a free rectangle in its OWN
            position/size (backgroundImageRect), deliberately NOT clipped to
            the deck outline: the whole point of this shape is that it's
            allowed to extend past the deck's own edges (a real photo
            usually shows more than just the deck — surrounding hull,
            water), same as the user drags/resizes it via the handles
            below. preserveAspectRatio="none" is safe here because width/
            height are always kept in the photo's own aspect ratio by the
            move/resize/calibrate math (never independently stretched).
            pointer-events stay off unless the position/scale editor is
            armed, so it never intercepts ordinary cargo-placement clicks. */}
        {backgroundImage && effectiveBgRect && (() => {
          const { sx, sy } = rectOrigin(effectiveBgRect.x, effectiveBgRect.y, effectiveBgRect.width)
          const bw = screenSpanW(effectiveBgRect.width, effectiveBgRect.length)
          const bh = screenSpanH(effectiveBgRect.width, effectiveBgRect.length)
          return (
            <image
              href={backgroundImage}
              x={sx}
              y={sy}
              width={bw}
              height={bh}
              opacity={backgroundImageOpacity ?? 0.5}
              preserveAspectRatio="none"
              style={{ pointerEvents: editingBackgroundImage ? 'auto' : 'none', cursor: editingBackgroundImage ? 'move' : undefined }}
              onPointerDown={handleBgImageBodyPointerDown}
            />
          )
        })()}

        <g clipPath={deckOutline && deckOutline.length >= 3 ? 'url(#deck-outline-clip)' : undefined}>
          {showGrid && hasContent && (
            <rect data-deck-background="true" x={offX} y={offY} width={w} height={h} rx={6} fill="url(#deck-grid)" />
          )}
        </g>

        {/* The cut edge itself, drawn as a visible stroke so it reads as an
            intentional boundary rather than a clip artifact. */}
        {deckOutline && deckOutline.length >= 3 && (
          <polygon
            points={deckOutline.map((p) => { const { sx, sy } = deckToScreen(p.x, p.y); return `${sx},${sy}` }).join(' ')}
            fill="none"
            stroke={palette.deckOutline}
            strokeWidth={2}
            className="pointer-events-none"
          />
        )}

        <DeckDrawingFrame
          offX={offX}
          offY={offY}
          w={w}
          h={h}
          px={labelPx}
          sides={hullSideEdges(deckWidth, deckLength, deckForwardIsPositiveY)}
          labels={sideLabels(objectKind)}
          horizontalDimension={`${fmt(rotated ? deckLength : deckWidth)} ${UNIT_LABEL[unit]}`}
          verticalDimension={`${fmt(rotated ? deckWidth : deckLength)} ${UNIT_LABEL[unit]}`}
          scaleBar={scaleBar}
          palette={palette}
        />

        {/* Edge padding border (usable region) — follows the real contour
            (usableOutline) on a non-rectangular deck instead of a plain
            inset rectangle, matching what click/drag/auto-pack actually
            enforce. */}
        {edgePad > 0 &&
          (usableOutline ? (
            <polygon
              points={usableOutline.map((p) => { const { sx, sy } = deckToScreen(p.x, p.y); return `${sx},${sy}` }).join(' ')}
              fill="none"
              stroke={palette.lineStrong}
              strokeWidth={0.75}
              strokeDasharray="3 3"
              opacity={0.8}
              className="pointer-events-none"
            />
          ) : (
            <rect
              x={toX(edgePad)}
              y={toY(edgePad)}
              // A board offset larger than half the deck's own width/length
              // (easy to hit — the two fields have no cross-validation
              // against each other) drove this negative, which SVG rejects
              // outright ("<rect> attribute width: A negative value is not
              // valid") — the free-space hatching a few dozen lines below
              // already guards the identical formula with this same clamp.
              width={Math.max(0, screenSpanW(deckWidth - edgePad * 2, deckLength - edgePad * 2))}
              height={Math.max(0, screenSpanH(deckWidth - edgePad * 2, deckLength - edgePad * 2))}
              fill="none"
              stroke={palette.lineStrong}
              strokeWidth={0.75}
              strokeDasharray="3 3"
              opacity={0.8}
            />
          ))}

        {/* Free space — a SINGLE filled path (outer boundary minus each
            placed item as a hole, fill-rule="evenodd"), not one <rect> per
            freeRects-style entry — on a sloped outline edge that would be
            many narrow adjacent rects (see deckOutlineExclusionRects), and
            rendering that many separately-filled/anti-aliased rects side by
            side produced visibly "thick, coarse" hatching where they met.
            A single path has no seams. No dimension label — it only ever
            described whichever one sub-rect happened to be largest, not the
            free area as a whole, so it wasn't a meaningful number. */}
        {showFreeSpace && (() => {
          const halfGap = gap / 2
          const outerPts =
            deckOutline && deckOutline.length >= 3
              ? erodePolygon(deckOutline, Math.max(0, edgePad - halfGap))
              : (() => {
                  const ux = Math.max(0, edgePad - halfGap)
                  const uy = Math.max(0, edgePad - halfGap)
                  const uw = Math.max(0, deckWidth - edgePad * 2 + gap)
                  const ul = Math.max(0, deckLength - edgePad * 2 + gap)
                  return [
                    { x: ux, y: uy },
                    { x: ux + uw, y: uy },
                    { x: ux + uw, y: uy + ul },
                    { x: ux, y: uy + ul },
                  ]
                })()
          if (outerPts.length < 3) return null

          const holes = renderedItems
            .map((p) => ({
              x: p.x - halfGap,
              y: p.y - halfGap,
              width: p.width + gap,
              length: p.length + gap,
            }))
            .filter((r) => r.width > 0 && r.length > 0)

          const outerPath = `M ${outerPts.map((p) => { const { sx, sy } = deckToScreen(p.x, p.y); return `${sx},${sy}` }).join(' L ')} Z`
          const holePath = holes
            .map((r) => {
              const c0 = deckToScreen(r.x, r.y)
              const c1 = deckToScreen(r.x + r.width, r.y + r.length)
              return `M ${c0.sx},${c0.sy} L ${c1.sx},${c0.sy} L ${c1.sx},${c1.sy} L ${c0.sx},${c1.sy} Z`
            })
            .join(' ')

          return (
            // Purely visual: clicks fall through to the deck background, so a
            // click on open deck deselects and a drag there pans — the hatch
            // used to swallow both.
            <g pointerEvents="none" clipPath={deckOutline && deckOutline.length >= 3 ? 'url(#deck-outline-clip)' : undefined}>
              <path d={`${outerPath} ${holePath}`} fillRule="evenodd" fill="url(#free-hatch)" />
            </g>
          )
        })()}

        {/* Load zones (deck load capacity per m²) — clipped to the real
            outline like every other deck-shape element (grid/background,
            free-space hatching), so a zone positioned over a cut/excluded
            area renders following the true contour instead of as a full
            untouched rectangle. */}
        <g clipPath={deckOutline && deckOutline.length >= 3 ? 'url(#deck-outline-clip)' : undefined}>
        {loadZones?.map((z) => {
          const zw = screenSpanW(z.width, z.length)
          const zh = screenSpanH(z.width, z.length)
          const { sx: zx, sy: zy } = rectOrigin(z.x, z.y, z.width)
          const isSelected = selectedZoneId === z.id
          const interactive = !!onUpdateLoadZone
          // Carrying more than its limit (spec 6.3): hatched red — the stacks
          // on it get «!». Its label is drawn over the stacks, further down.
          const overloaded = !!overloadedZonesById.get(z.id)?.exceeded
          const corners: { key: 'nw' | 'ne' | 'sw' | 'se'; cx: number; cy: number }[] = [
            { key: 'nw', cx: zx, cy: zy },
            { key: 'ne', cx: zx + zw, cy: zy },
            { key: 'sw', cx: zx, cy: zy + zh },
            { key: 'se', cx: zx + zw, cy: zy + zh },
          ]
          return (
            <g key={`zone-${z.id}`} data-load-zone={overloaded ? 'overloaded' : 'ok'}>
              <rect
                x={zx}
                y={zy}
                width={zw}
                height={zh}
                fill={overloaded ? 'url(#overload-hatch)' : palette.ink2}
                fillOpacity={overloaded ? 1 : 0.04}
                stroke={isSelected ? palette.accent : overloaded ? palette.danger : palette.ink2}
                strokeWidth={isSelected || overloaded ? 2 : 1.25}
                strokeDasharray="6 3"
                style={{ cursor: interactive ? 'move' : 'default' }}
                onPointerDown={interactive ? (e) => handleZonePointerDown(e, z) : undefined}
              />
              {interactive && isSelected &&
                corners.map((c) => (
                  <circle
                    key={c.key}
                    data-zone-handle={c.key}
                    cx={c.cx}
                    cy={c.cy}
                    r={5}
                    fill={palette.accent}
                    stroke="#fff"
                    strokeWidth={1.2}
                    style={{ cursor: (c.key === 'nw' || c.key === 'se') ? 'nwse-resize' : 'nesw-resize' }}
                    onPointerDown={(e) => handleZoneCornerPointerDown(e, z, c.key)}
                  />
                ))}
            </g>
          )
        })}
        </g>

        {/* Hard-blocking clearance zones — the alternative to individual
            lashing points (see clearanceMargin on ManualPlacement/
            PinnedPlacement). Red, not blue like LoadZone, since this is an
            actual placement-blocking boundary rather than an informational
            load-density warning. Per-side margin, so the rect isn't
            necessarily centered on the cargo. Corner drag-handles (same
            visual language as LoadZone's) appear only on the selected
            placement's zone, to avoid cluttering the screen with handles on
            every cargo that has one. */}
        {renderedItems
          .filter((p) => !!p.clearanceMargin)
          .map((p, i) => {
            const margin = p.clearanceMargin!
            const matchingPin = isInteractiveAuto
              ? pinnedPlacements.find(
                  (pin) =>
                    pin.itemId === p.itemId &&
                    Math.abs(pin.x - p.x) < 0.01 &&
                    Math.abs(pin.y - p.y) < 0.01
                )
              : undefined
            const kind: 'manual' | 'pin' = mode === 'manual' ? 'manual' : 'pin'
            const placementId = mode === 'manual' ? p.manualId : matchingPin?.id
            const isSelected =
              mode === 'manual'
                ? selectedManualIds?.includes(p.manualId ?? '') ?? false
                : !!placementId && selectedPinIds.includes(placementId)
            const canDrag = isSelected && !!placementId
            const { sx: zx, sy: zy } = rectOrigin(p.x - margin.left, p.y - margin.top, p.width + margin.left + margin.right)
            const zw = screenSpanW(p.width + margin.left + margin.right, p.length + margin.top + margin.bottom)
            const zh = screenSpanH(p.width + margin.left + margin.right, p.length + margin.top + margin.bottom)
            const corners: { key: 'nw' | 'ne' | 'sw' | 'se'; x: number; y: number }[] = [
              { key: 'nw', x: zx, y: zy },
              { key: 'ne', x: zx + zw, y: zy },
              { key: 'sw', x: zx, y: zy + zh },
              { key: 'se', x: zx + zw, y: zy + zh },
            ]
            return (
              <g key={`clearance-${p.itemId}-${p.index}-${i}`}>
                <rect
                  x={zx}
                  y={zy}
                  width={zw}
                  height={zh}
                  fill="none"
                  stroke={palette.danger}
                  strokeOpacity={0.6}
                  strokeWidth={1.5}
                  strokeDasharray="5 3"
                  className="pointer-events-none"
                />
                {canDrag &&
                  corners.map((c) => (
                    <rect
                      key={c.key}
                      x={c.x - 4}
                      y={c.y - 4}
                      width={8}
                      height={8}
                      fill="#fff"
                      stroke="rgba(220,38,38,0.9)"
                      strokeWidth={1.5}
                      style={{ cursor: c.key === 'nw' || c.key === 'se' ? 'nwse-resize' : 'nesw-resize' }}
                      onPointerDown={(e) => handleClearanceCornerPointerDown(e, kind, placementId!, margin, c.key)}
                    />
                  ))}
              </g>
            )
          })}

        {/* Restriction (obstacle) zones — hard-blocked everywhere, same red
            "hard block" visual language as the clearance-zone rect above
            (not blue/soft like LoadZone). Shape follows shapeType via
            restrictionZonePolygon, so a triangle/oval/diamond zone renders
            its true silhouette, matching exactly what actually blocks
            placement. Corner handles (bbox-based, same as LoadZone) appear
            only on the selected zone. */}
        {restrictionZones?.map((z) => {
          const poly = restrictionZonePolygon(z)
          const points = poly.map((p) => { const { sx, sy } = deckToScreen(p.x, p.y); return `${sx},${sy}` }).join(' ')
          const { sx: zx, sy: zy } = rectOrigin(z.x, z.y, z.width)
          const zw = screenSpanW(z.width, z.length)
          const zh = screenSpanH(z.width, z.length)
          const isSelected = selectedRestrictionZoneId === z.id
          const interactive = !!onUpdateRestrictionZone
          const overhead = isOverheadZone(z)
          const corners: { key: 'nw' | 'ne' | 'sw' | 'se'; cx: number; cy: number }[] = [
            { key: 'nw', cx: zx, cy: zy },
            { key: 'ne', cx: zx + zw, cy: zy },
            { key: 'sw', cx: zx, cy: zy + zh },
            { key: 'se', cx: zx + zw, cy: zy + zh },
          ]
          // Its keep-clear distance (zoneKeepClearPieces): a light area all
          // round, exactly where cargo may not stand for it. The pieces are
          // filled at full strength and the group made light as one, so
          // where they overlap reads the same.
          const keepClear =
            zoneMargin(z) > 0
              ? zoneKeepClearPieces(z)
                  .slice(1)
                  .map((piece) => clipToDeckRect(piece, deckWidth, deckLength))
                  .filter((piece) => piece.length >= 3)
              : []
          return (
            <g key={`rzone-${z.id}`}>
              {keepClear.length > 0 && (
                <g data-keep-clear={z.id} opacity={0.2} className="pointer-events-none">
                  {keepClear.map((piece, i) => (
                    <polygon
                      key={i}
                      points={piece.map((p) => { const { sx, sy } = deckToScreen(p.x, p.y); return `${sx},${sy}` }).join(' ')}
                      fill={palette.danger}
                    />
                  ))}
                </g>
              )}
              <polygon
                data-restriction-zone={z.id}
                data-overhead={overhead || undefined}
                points={points}
                // Over the deck: cargo stands under it — no hatching, the
                // outline long-dashed like a line out of sight on a drawing.
                fill={overhead ? palette.ink2 : 'url(#obstacle-hatch)'}
                fillOpacity={overhead ? 0.08 : undefined}
                stroke={overhead ? palette.ink2 : palette.danger}
                strokeOpacity={isSelected ? 1 : 0.8}
                strokeWidth={isSelected ? 2 : 1.5}
                strokeDasharray={overhead ? '10 4' : '5 3'}
                style={{ cursor: interactive ? 'move' : 'default' }}
                onPointerDown={
                  interactive
                    ? (e) => {
                        if (anyToolArmed) return
                        e.stopPropagation()
                        setSelectedRestrictionZoneId(z.id)
                        setRzDrag({
                          id: z.id,
                          kind: 'move',
                          startMouse: { x: e.clientX, y: e.clientY },
                          startRect: { x: z.x, y: z.y, width: z.width, length: z.length },
                          startOutline: z.outline,
                        })
                        ;(e.target as Element).setPointerCapture?.(e.pointerId)
                      }
                    : undefined
                }
              />
              {!overhead && zw > 24 * labelPx && zh > 16 * labelPx && (
                <text
                  x={zx + zw / 2}
                  y={zy + zh / 2 - (isSelected ? 7 * labelPx : 0)}
                  fontSize={12 * labelPx}
                  fontWeight={600}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill={palette.danger}
                  className="select-none pointer-events-none"
                >
                  {z.name}
                </text>
              )}
              {/* Live size readout — only while selected, so it doesn't
                  clutter the deck for every zone at once. Exact editing
                  happens via the width/length fields in the Presets bar's
                  zone chip; this is a "what am I looking at" readout. */}
              {isSelected && zw > 24 * labelPx && zh > 30 * labelPx && (
                <text
                  x={zx + zw / 2}
                  y={zy + zh / 2 + 8 * labelPx}
                  fontSize={12 * labelPx}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill={overhead ? palette.ink2 : palette.danger}
                  className="select-none pointer-events-none font-mono"
                >
                  {fmt(z.width)} × {fmt(z.length)} {UNIT_LABEL[unit]}
                </text>
              )}
              {/* Corner resize handles — for the 4 bbox-derived shapes they
                  resize the bbox directly; for a 'custom' hand-drawn
                  outline they scale the stored outline proportionally from
                  its bbox (see the resize branch in handlePointerMove), so
                  freehand zones get real stretch handles too, not just
                  whole-zone move. The delete button sits further outside
                  the NE corner than the resize handle there, so the two
                  never overlap and both stay separately clickable. */}
              {interactive && isSelected && (
                <>
                  {corners.map((c) => (
                    <rect
                      key={c.key}
                      data-restriction-zone-handle={c.key}
                      x={c.cx - 5}
                      y={c.cy - 5}
                      width={10}
                      height={10}
                      fill="#fff"
                      stroke={palette.danger}
                      strokeWidth={1.5}
                      style={{ cursor: c.key === 'nw' || c.key === 'se' ? 'nwse-resize' : 'nesw-resize' }}
                      onPointerDown={(e) => {
                        if (anyToolArmed) return
                        e.stopPropagation()
                        setSelectedRestrictionZoneId(z.id)
                        setRzDrag({
                          id: z.id,
                          kind: 'resize',
                          corner: c.key,
                          startMouse: { x: e.clientX, y: e.clientY },
                          startRect: { x: z.x, y: z.y, width: z.width, length: z.length },
                          startOutline: z.outline,
                        })
                        ;(e.target as Element).setPointerCapture?.(e.pointerId)
                      }}
                    />
                  ))}
                  {/* Same round red delete control as placed cargo
                      (onRemovePinned/onRemoveManual below) — a bigger
                      transparent hit circle around a smaller solid one, so
                      it's a real target on a small zone too. Offset further
                      up-and-out from the NE corner than the resize handle
                      there sits, so the two controls don't overlap. */}
                  <g
                    style={{ cursor: 'pointer' }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      onRemoveRestrictionZone?.(z.id)
                      setSelectedRestrictionZoneId(null)
                    }}
                  >
                    <circle cx={zx + zw + 12} cy={zy - 12} r={16} fill="transparent" />
                    <circle cx={zx + zw + 12} cy={zy - 12} r={9} fill="#ef4444" stroke="#fff" strokeWidth={1.5} pointerEvents="none" />
                    <text x={zx + zw + 12} y={zy - 11} textAnchor="middle" dominantBaseline="middle" fontSize={12} fontWeight={700} fill="#fff" pointerEvents="none">✕</text>
                  </g>
                </>
              )}
            </g>
          )
        })}

        {/* Drag-to-create preview for a new restriction zone, while still
            actively dragging its bbox */}
        {zoneDrawDrag && (() => {
          const x = Math.min(zoneDrawDrag.startX, zoneDrawDrag.curX)
          const y = Math.min(zoneDrawDrag.startY, zoneDrawDrag.curY)
          const width = Math.abs(zoneDrawDrag.curX - zoneDrawDrag.startX)
          const length = Math.abs(zoneDrawDrag.curY - zoneDrawDrag.startY)
          const poly = restrictionZonePolygon({ shapeType: zoneDrawDrag.shapeType, x, y, width, length })
          return (
            <polygon
              points={poly.map((p) => { const { sx, sy } = deckToScreen(p.x, p.y); return `${sx},${sy}` }).join(' ')}
              fill="rgba(220,38,38,0.15)"
              stroke="#dc2626"
              strokeWidth={1.5}
              strokeDasharray="4 3"
              className="pointer-events-none"
            />
          )
        })()}

        {/* The just-drawn shape, kept visible on the deck between drag-
            release/loop-close and confirming the name form — without this,
            the zone appeared to "vanish" the moment the drag ended, only to
            reappear once "Добавить" was clicked, which read as broken. */}
        {pendingZoneDraft && (
          <polygon
            data-restriction-zone="draft"
            points={restrictionZonePolygon(pendingZoneDraft).map((p) => { const { sx, sy } = deckToScreen(p.x, p.y); return `${sx},${sy}` }).join(' ')}
            fill="rgba(220,38,38,0.15)"
            stroke="#dc2626"
            strokeWidth={1.5}
            strokeDasharray="4 3"
            className="pointer-events-none"
          />
        )}

        {/* Freehand zone-outline drawing preview — same visual language as
            the custom-cargo-shape drawing preview below, in red to match
            every other restriction-zone element. */}
        {drawingRestrictionZoneFreeform && zoneFreeformPoints.length > 0 && (
          <g className="pointer-events-none" opacity={0.85}>
            <polyline
              points={zoneFreeformPoints.map((p) => { const { sx, sy } = deckToScreen(p.x, p.y); return `${sx},${sy}` }).join(' ')}
              fill="none"
              stroke="#dc2626"
              strokeWidth={1.5}
            />
            {drawHoverPos && (() => {
              const lastPt = zoneFreeformPoints[zoneFreeformPoints.length - 1]
              const last = deckToScreen(lastPt.x, lastPt.y)
              const hover = deckToScreen(drawHoverPos.x, drawHoverPos.y)
              const segmentLen = Math.hypot(drawHoverPos.x - lastPt.x, drawHoverPos.y - lastPt.y)
              const previewArea = zoneFreeformPoints.length >= 2 ? polygonArea([...zoneFreeformPoints, drawHoverPos]) : 0
              return (
                <>
                  <line
                    x1={last.sx}
                    y1={last.sy}
                    x2={hover.sx}
                    y2={hover.sy}
                    stroke="#dc2626"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                  />
                  <text
                    x={hover.sx + 10}
                    y={hover.sy - 10}
                    fontSize={11}
                    fill="#dc2626"
                    className="pointer-events-none"
                    style={{ paintOrder: 'stroke', stroke: '#fff', strokeWidth: 3 }}
                  >
                    {fmtNumber(segmentLen)} {UNIT_LABEL[unit]}
                    {zoneFreeformPoints.length >= 2 && ` · S ${fmtNumber(previewArea)} ${UNIT_LABEL[unit]}²`}
                  </text>
                </>
              )
            })()}
            {zoneFreeformPoints.map((p, i) => { const { sx, sy } = deckToScreen(p.x, p.y); return (
              <circle
                key={i}
                cx={sx}
                cy={sy}
                r={i === 0 && zoneFreeformPoints.length >= 3 ? 7 : 4}
                fill={i === 0 && zoneFreeformPoints.length >= 3 ? 'rgba(34,197,94,0.9)' : '#dc2626'}
                stroke="#fff"
                strokeWidth={1.2}
              />
            )})}
          </g>
        )}

        {/* Ruler: two clicked points + the real distance between them, live
            while placing the second point. Pure measurement HUD — never
            written to any deck data, so it works identically over a
            background photo, a traced outline, or plain empty deck. */}
        {rulerMode && rulerPoints.length > 0 && (() => {
          const p0 = deckToScreen(rulerPoints[0].x, rulerPoints[0].y)
          const second = rulerPoints[1] ?? rulerHoverPos
          if (!second) return (
            <circle cx={p0.sx} cy={p0.sy} r={5} fill="#2563eb" stroke="#fff" strokeWidth={1.5} className="pointer-events-none" />
          )
          const p1 = deckToScreen(second.x, second.y)
          const dist = Math.hypot(second.x - rulerPoints[0].x, second.y - rulerPoints[0].y)
          const midX = (p0.sx + p1.sx) / 2
          const midY = (p0.sy + p1.sy) / 2
          return (
            <g className="pointer-events-none">
              <line x1={p0.sx} y1={p0.sy} x2={p1.sx} y2={p1.sy} stroke="#2563eb" strokeWidth={1.5} strokeDasharray={rulerPoints.length < 2 ? '4 3' : undefined} />
              <circle cx={p0.sx} cy={p0.sy} r={5} fill="#2563eb" stroke="#fff" strokeWidth={1.5} />
              <circle cx={p1.sx} cy={p1.sy} r={5} fill="#2563eb" stroke="#fff" strokeWidth={1.5} />
              <text
                x={midX}
                y={midY - 10}
                textAnchor="middle"
                fontSize={12}
                fontWeight={600}
                fill="#2563eb"
                style={{ paintOrder: 'stroke', stroke: '#fff', strokeWidth: 3 }}
              >
                {fmtNumber(dist)} {UNIT_LABEL[unit]}
              </text>
            </g>
          )
        })()}

        {/* Lashing-point placement preview (follows cursor while armed) */}
        {placingLashingPoint && lashingHoverPos && (() => {
          const hover = deckToScreen(lashingHoverPos.x, lashingHoverPos.y)
          return (
            <g className="pointer-events-none" opacity={0.55}>
              {pendingLashingCorner && (() => {
                const corner = deckToScreen(pendingLashingCorner.cornerX, pendingLashingCorner.cornerY)
                return (
                  <line
                    x1={corner.sx}
                    y1={corner.sy}
                    x2={hover.sx}
                    y2={hover.sy}
                    stroke="rgba(220,38,38,0.9)"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                  />
                )
              })()}
              <circle cx={hover.sx} cy={hover.sy} r={6} fill="rgba(220,38,38,0.9)" stroke="#fff" strokeWidth={1.5} />
              <line x1={hover.sx - 3} y1={hover.sy} x2={hover.sx + 3} y2={hover.sy} stroke="#fff" strokeWidth={1.2} />
              <line x1={hover.sx} y1={hover.sy - 3} x2={hover.sx} y2={hover.sy + 3} stroke="#fff" strokeWidth={1.2} />
            </g>
          )
        })()}

        {/* Power-socket placement preview (follows cursor while armed) */}
        {placingPowerSocket && socketHoverPos && (() => {
          const s = deckToScreen(socketHoverPos.x, socketHoverPos.y)
          return (
            <g className="pointer-events-none" opacity={0.55}>
              <PowerSocketGlyph x={s.sx} y={s.sy} />
            </g>
          )
        })()}

        {/* Annotation placement preview (follows cursor while armed) */}
        {placingAnnotation && annotationHoverPos && (() => {
          const hover = deckToScreen(annotationHoverPos.x, annotationHoverPos.y)
          return (
            <g className="pointer-events-none" opacity={0.55}>
              {pendingAnnotationLeaderPoint && (() => {
                const leader = deckToScreen(pendingAnnotationLeaderPoint.x, pendingAnnotationLeaderPoint.y)
                return (
                  <line
                    x1={leader.sx}
                    y1={leader.sy}
                    x2={hover.sx}
                    y2={hover.sy}
                    stroke="rgba(71,85,105,0.9)"
                    strokeWidth={1.2}
                    strokeDasharray="3 2"
                  />
                )
              })()}
              <circle cx={hover.sx} cy={hover.sy} r={4} fill="rgba(71,85,105,0.9)" stroke="#fff" strokeWidth={1.2} />
            </g>
          )
        })()}

        {/* Custom-shape drawing preview: confirmed points + a dashed segment
            to the cursor, with the first vertex highlighted once the loop
            can be closed (>=3 points placed). */}
        {drawingCustomShape && drawingPoints.length > 0 && (
          <g className="pointer-events-none" opacity={0.8}>
            <polyline
              points={drawingPoints.map((p) => { const { sx, sy } = deckToScreen(p.x, p.y); return `${sx},${sy}` }).join(' ')}
              fill="none"
              stroke="rgba(37,99,235,0.9)"
              strokeWidth={1.5}
            />
            {drawHoverPos && (() => {
              const lastPt = drawingPoints[drawingPoints.length - 1]
              const last = deckToScreen(lastPt.x, lastPt.y)
              const hover = deckToScreen(drawHoverPos.x, drawHoverPos.y)
              // The segment's length and the outline's area so far, as the
              // obstacle drawing shows them (spec 7.2).
              const segmentLen = Math.hypot(drawHoverPos.x - lastPt.x, drawHoverPos.y - lastPt.y)
              const previewArea = drawingPoints.length >= 2 ? polygonArea([...drawingPoints, drawHoverPos]) : 0
              return (
                <>
                  <line
                    x1={last.sx}
                    y1={last.sy}
                    x2={hover.sx}
                    y2={hover.sy}
                    stroke="rgba(37,99,235,0.9)"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                  />
                  <text
                    x={hover.sx + 10}
                    y={hover.sy - 10}
                    fontSize={11}
                    fill="rgba(29,78,216,1)"
                    style={{ paintOrder: 'stroke', stroke: '#fff', strokeWidth: 3 }}
                    data-testid="shape-drawing-measure"
                  >
                    {fmtNumber(segmentLen)} {UNIT_LABEL[unit]}
                    {drawingPoints.length >= 2 && ` · S ${fmtNumber(previewArea)} ${UNIT_LABEL[unit]}²`}
                  </text>
                </>
              )
            })()}
            {drawingPoints.map((p, i) => { const { sx, sy } = deckToScreen(p.x, p.y); return (
              <circle
                key={i}
                cx={sx}
                cy={sy}
                r={i === 0 && drawingPoints.length >= 3 ? 7 : 4}
                fill={i === 0 && drawingPoints.length >= 3 ? 'rgba(34,197,94,0.9)' : 'rgba(37,99,235,0.9)'}
                stroke="#fff"
                strokeWidth={1.2}
              />
            )})}
          </g>
        )}

        {/* The closed outline waits for its name in «Каталог» → «Фигуры»:
            it stays on the deck, where it will be placed (spec 7.2). */}
        {pendingCustomShape && pendingCustomShape.outline.length >= 3 && (() => {
          const pts = pendingCustomShape.outline.map((p) => deckToScreen(pendingCustomShape.x + p.x, pendingCustomShape.y + p.y))
          const cx = pts.reduce((sum, p) => sum + p.sx, 0) / pts.length
          const cy = pts.reduce((sum, p) => sum + p.sy, 0) / pts.length
          return (
            <g className="pointer-events-none" data-testid="pending-custom-shape">
              <polygon
                points={pts.map((p) => `${p.sx},${p.sy}`).join(' ')}
                fill="rgba(37,99,235,0.12)"
                stroke="rgba(37,99,235,0.9)"
                strokeWidth={1.5}
                strokeDasharray="4 3"
              />
              <text
                x={cx}
                y={cy}
                fontSize={11}
                textAnchor="middle"
                dominantBaseline="middle"
                fill="rgba(29,78,216,1)"
                style={{ paintOrder: 'stroke', stroke: '#fff', strokeWidth: 3 }}
              >
                S {fmtNumber(polygonArea(pendingCustomShape.outline))} {UNIT_LABEL[unit]}²
              </text>
            </g>
          )
        })()}

        {/* Background-photo position/scale editor: dashed bounding box + 4
            corner handles (uniform-scale resize, see handlePointerMove's
            bgImageDrag branch) around the free rect from the block above.
            The rect itself already has pointer-events enabled (move) while
            this is armed — this overlay only adds the resize corners and a
            visual boundary so the rect's current extent is legible even
            past the deck's own edges. */}
        {editingBackgroundImage && effectiveBgRect && (() => {
          const { sx, sy } = rectOrigin(effectiveBgRect.x, effectiveBgRect.y, effectiveBgRect.width)
          const bw = screenSpanW(effectiveBgRect.width, effectiveBgRect.length)
          const bh = screenSpanH(effectiveBgRect.width, effectiveBgRect.length)
          const corners: { key: 'nw' | 'ne' | 'sw' | 'se'; cx: number; cy: number }[] = [
            { key: 'nw', cx: sx, cy: sy },
            { key: 'ne', cx: sx + bw, cy: sy },
            { key: 'sw', cx: sx, cy: sy + bh },
            { key: 'se', cx: sx + bw, cy: sy + bh },
          ]
          return (
            <g>
              <rect
                x={sx}
                y={sy}
                width={bw}
                height={bh}
                fill="none"
                stroke="#2563eb"
                strokeWidth={1.5}
                strokeDasharray="6 4"
                className="pointer-events-none"
              />
              {/* The photo lies under the deck's own layers, which take the
                  pointer where the two overlap: this takes the drag there.
                  Not while calibrating, when clicks mark points. */}
              {!bgCalibrateMode && (
                <rect
                  data-photo-drag="true"
                  x={sx}
                  y={sy}
                  width={bw}
                  height={bh}
                  fill="transparent"
                  style={{ cursor: 'move' }}
                  onPointerDown={handleBgImageBodyPointerDown}
                />
              )}
              {corners.map((c) => (
                <circle
                  key={c.key}
                  cx={c.cx}
                  cy={c.cy}
                  r={7}
                  fill="rgba(37,99,235,0.9)"
                  stroke="#fff"
                  strokeWidth={1.5}
                  style={{ cursor: (c.key === 'nw' || c.key === 'se') ? 'nwse-resize' : 'nesw-resize' }}
                  onPointerDown={(e) => handleBgImageCornerPointerDown(e, c.key)}
                />
              ))}
            </g>
          )
        })()}

        {/* Background-photo calibrate-by-distance: two clicked points +
            live line, same visual language as the ruler. */}
        {bgCalibrateMode && bgCalibratePoints.length > 0 && (() => {
          const p0 = deckToScreen(bgCalibratePoints[0].x, bgCalibratePoints[0].y)
          const second = bgCalibratePoints[1]
          if (!second) return <circle cx={p0.sx} cy={p0.sy} r={5} fill="#16a34a" stroke="#fff" strokeWidth={1.5} className="pointer-events-none" />
          const p1 = deckToScreen(second.x, second.y)
          return (
            <g className="pointer-events-none">
              <line x1={p0.sx} y1={p0.sy} x2={p1.sx} y2={p1.sy} stroke="#16a34a" strokeWidth={1.5} />
              <circle cx={p0.sx} cy={p0.sy} r={5} fill="#16a34a" stroke="#fff" strokeWidth={1.5} />
              <circle cx={p1.sx} cy={p1.sy} r={5} fill="#16a34a" stroke="#fff" strokeWidth={1.5} />
            </g>
          )
        })()}

        {/* Deck outline editor: live closed polygon, draggable vertex
            handles, and a small "×" per vertex to remove it (min 3 kept).
            Unlike the open-path custom-shape drawing above, this edits an
            already-closed shape — every vertex is always visible/draggable
            at once, not built up sequentially. */}
        {editingDeckOutline && editingOutline.length > 0 && (
          <g opacity={0.9}>
            <polygon
              points={editingOutline.map((p) => { const { sx, sy } = deckToScreen(p.x, p.y); return `${sx},${sy}` }).join(' ')}
              fill="rgba(37,99,235,0.08)"
              stroke="rgba(37,99,235,0.9)"
              strokeWidth={1.5}
              className="pointer-events-none"
            />
            {editingOutline.map((p, i) => { const { sx, sy } = deckToScreen(p.x, p.y); return (
              <g key={i}>
                <circle
                  cx={sx}
                  cy={sy}
                  r={6}
                  fill="rgba(37,99,235,0.9)"
                  stroke="#fff"
                  strokeWidth={1.5}
                  style={{ cursor: 'grab' }}
                  onPointerDown={(e) => handleOutlineVertexPointerDown(e, i)}
                />
                {editingOutline.length > 3 && (
                  <g
                    style={{ cursor: 'pointer' }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      handleOutlineVertexRemove(i)
                    }}
                  >
                    <circle cx={sx + 10} cy={sy - 10} r={7} fill="#ef4444" stroke="#fff" strokeWidth={1.2} />
                    <text x={sx + 10} y={sy - 9} textAnchor="middle" dominantBaseline="middle" fontSize={10} fontWeight={700} fill="#fff">
                      ×
                    </text>
                  </g>
                )}
              </g>
            )})}
            {/* Live area readout, so a mismatch against a known printed area
                (a GA drawing's own cargo-deck figure, say) shows up while
                still dragging vertices, not only after confirming and
                checking the trip's summary afterward. */}
            {editingOutline.length >= 3 && (() => {
              const first = deckToScreen(editingOutline[0].x, editingOutline[0].y)
              return (
                <text
                  x={first.sx}
                  y={first.sy - 18}
                  fontSize={11}
                  fill="rgba(37,99,235,0.95)"
                  fontWeight={600}
                  className="pointer-events-none"
                  style={{ paintOrder: 'stroke', stroke: '#fff', strokeWidth: 3 }}
                >
                  S {fmtNumber(polygonArea(editingOutline))} {UNIT_LABEL[unit]}²
                </text>
              )
            })()}
            {/* While actively dragging one vertex, label its two adjacent
                edge lengths — the numbers that matter most for lining a
                vertex up against a printed frame/dimension on a background
                photo. */}
            {draggingVertexIndex !== null && editingOutline.length >= 3 && (() => {
              const n = editingOutline.length
              const cur = editingOutline[draggingVertexIndex]
              const prev = editingOutline[(draggingVertexIndex - 1 + n) % n]
              const next = editingOutline[(draggingVertexIndex + 1) % n]
              const curScreen = deckToScreen(cur.x, cur.y)
              const lenPrev = Math.hypot(cur.x - prev.x, cur.y - prev.y)
              const lenNext = Math.hypot(next.x - cur.x, next.y - cur.y)
              return (
                <text
                  x={curScreen.sx + 12}
                  y={curScreen.sy + 16}
                  fontSize={11}
                  fill="rgba(37,99,235,0.95)"
                  className="pointer-events-none"
                  style={{ paintOrder: 'stroke', stroke: '#fff', strokeWidth: 3 }}
                >
                  {fmtNumber(lenPrev)} / {fmtNumber(lenNext)} {UNIT_LABEL[unit]}
                </text>
              )
            })()}
          </g>
        )}

        {/* Placed items */}
        {renderedItems.map((p, idx) => {
          // A stacked pipe pyramid's true occupied footprint is wider than a
          // single pipe's own cross-section the moment more than one layer
          // is placed — the packing engine already reserves this exact
          // widened cell (pipePyramidSpreadMargin) so pyramids don't
          // overlap their neighbours, but the rect drawn here used to stay
          // single-pipe width regardless, making the reserved gap to a
          // neighbour look like unexplained empty space. Drawing the real
          // footprint fixes that — what's on screen now matches what's
          // actually blocked. Returns zero margin for non-pipe shapes and
          // single-layer placements, so nothing else changes.
          const spreadMargin = pipePyramidSpreadMargin(p, p.stackedCount)
          const visWidth = p.width + spreadMargin.onWidth * 2
          const visLength = p.length + spreadMargin.onLength * 2
          const itemPw = screenSpanW(visWidth, visLength)
          const itemPh = screenSpanH(visWidth, visLength)
          const isHover = hoveredItemId === p.itemId
          const isManualSelected =
            mode === 'manual' &&
            (selectedManual === p.manualId ||
              (selectedManualIds?.includes(p.manualId ?? '') ?? false))
          // Find pinned placement matching this placed item (same position + itemId)
          const matchingPin = isInteractiveAuto
            ? pinnedPlacements.find(
                (pin) =>
                  pin.itemId === p.itemId &&
                  Math.abs(pin.x - p.x) < 0.01 &&
                  Math.abs(pin.y - p.y) < 0.01
              )
            : undefined
          const isPinnedSelected = !!matchingPin && selectedPinIds.includes(matchingPin.id)
          const isAutoSelected = !!isInteractiveAuto && !matchingPin && selectedAutoKeys.includes(autoPlacementKey(p))
          const isSelected = isManualSelected || isPinnedSelected || isAutoSelected
          // Round 22: a composed stack holds more than one cargo — the
          // mixed-load marker says so (its numbers, «3+4 ×16», too).
          const isMixedLoad = segmentsOf(p).length > 1
          const overlappingOverloadedZones =
            overloadedZonesById.size > 0
              ? zoneIdsOverlapping({ x: p.x, y: p.y, width: p.width, length: p.length }, loadZones)
                  .map((id) => overloadedZonesById.get(id))
                  .filter((z): z is NonNullable<typeof z> => !!z)
              : []
          const overLoad =
            overlappingOverloadedZones.length > 0
              ? overlappingOverloadedZones.reduce((worst, z) =>
                  z.densityTPerM2 / z.limitTPerM2 > worst.densityTPerM2 / worst.limitTPerM2 ? z : worst
                )
              : null
          const placementId = mode === 'manual' ? p.manualId : matchingPin?.id
          const isMergeTarget = !!mergeTargetId && placementId === mergeTargetId
          const isBeingDragged =
            (mode === 'manual' && !!dragState && p.manualId === dragState.id) ||
            (isInteractiveAuto && !!pinDrag && matchingPin?.id === pinDrag.id)
          // While this exact item is mid-drag, render at the live preview
          // position (updated every pointermove) instead of p.x/p.y (which
          // only reflects the throttled store commit) — see dragPreviewPos.
          const renderX = isBeingDragged && dragPreviewPos ? dragPreviewPos.x : p.x
          const renderY = isBeingDragged && dragPreviewPos ? dragPreviewPos.y : p.y
          // p.x/p.y is the pipe's own (unwidened) rect origin — the widened
          // cell is centered on it, so shift the drawn origin back by the
          // margin on each side to keep the pyramid centered where it
          // actually sits.
          const drawX = renderX - spreadMargin.onWidth
          const drawY = renderY - spreadMargin.onLength
          const { sx: drawSx, sy: drawSy } = rectOrigin(drawX, drawY, visWidth)
          return (
            <PlacedRect
              key={stackKeyOf(p, idx)}
              stackKey={stackKeyOf(p, idx)}
              label={labelPlans.get(stackKeyOf(p, idx))}
              labelPx={labelPx}
              item={p}
              tone={toneFor(p.itemId, p.color)}
              cargoNumber={cargoNumberByItemId?.get(p.itemId)}
              x={drawSx}
              y={drawSy}
              w={itemPw}
              h={itemPh}
              scale={scale}
              deckTransposed={rotated}
              deckMirrored={mirrored}
              hovered={isHover}
              selected={isSelected}
              selectionColor={palette.accent}
              showLabels={showLabels}
              onHover={onHover}
              manualMode={mode === 'manual'}
              locked={!!matchingPin?.locked}
              mixedLoad={isMixedLoad}
              overLoad={!!overLoad}
              overLoadTitle={overLoad ? `Зона перегружена: ${overLoad.densityTPerM2.toFixed(2)} т/м² > лимит ${overLoad.limitTPerM2} т/м²` : undefined}
              lashingShort={!!placementId && (lashingShortIds?.has(placementId) ?? false)}
              unknownMakeup={
                !!(mode === 'manual' ? manualPlacements.find((m) => m.id === p.manualId) : matchingPin)?.legacyUnknownComposition
              }
              conflict={mode === 'manual' ? p.conflict : undefined}
              contentsTitle={showCargoContents && p.contents ? p.contents : undefined}
              onContentsHover={(text, cx, cy) => setContentsTooltip(text ? { text, x: cx, y: cy } : null)}
              mergeTarget={isMergeTarget}
              mergeBlocked={isMergeTarget && mergePreview?.targetId === placementId && !mergePreview.ok}
              dimmed={(isBeingDragged && !!mergeTargetId) || (!!focusKeys && !focusKeys.has(autoPlacementKey(p)))}
              onPointerDown={
                mode === 'manual' && p.manualId
                  ? (e) => handleManualPointerDown(e, manualPlacements.find((m) => m.id === p.manualId)!)
                  : isInteractiveAuto
                    ? (e) => handlePinPointerDown(e, p, matchingPin)
                    : undefined
              }
              onItemContextMenu={
                mode === 'manual' && p.manualId
                  ? (e) => handleManualContextMenu(e, p.manualId!)
                  : isInteractiveAuto
                    ? (e) => handleAutoContextMenu(e, p, matchingPin)
                    : undefined
              }
            />
          )
        })}

        {/* An obstacle over the deck (spec 2026-12-09) is over the cargo
            under it: its outline and its room drawn over the stacks, on a
            halo of the deck, so a stack under it doesn't hide it. */}
        {restrictionZones?.some(isOverheadZone) && (
          <g data-overhead-overlay className="pointer-events-none">
            {restrictionZones.filter(isOverheadZone).map((z) => {
              const points = restrictionZonePolygon(z)
                .map((p) => {
                  const { sx, sy } = deckToScreen(p.x, p.y)
                  return `${sx},${sy}`
                })
                .join(' ')
              const { sx: zx, sy: zy } = rectOrigin(z.x, z.y, z.width)
              const zw = screenSpanW(z.width, z.length)
              const zh = screenSpanH(z.width, z.length)
              const room = z.height !== undefined ? `просвет ${fmt(z.height)} ${UNIT_LABEL[unit]}` : 'просвет не задан'
              const text = `${z.name} · ${room}`
              const fits = (t: string) => measureTextWidth(t, 12, 600) + 8 <= zw / labelPx && zh > 16 * labelPx
              const label = fits(text) ? text : fits(room) ? room : null
              return (
                <g key={`overhead-${z.id}`} data-overhead-zone={z.id}>
                  <polygon points={points} fill="none" stroke={palette.ink2} strokeWidth={1.5} strokeDasharray="10 4" />
                  {label && (
                    <text
                      x={zx + zw / 2}
                      y={zy + zh / 2}
                      fontSize={12 * labelPx}
                      fontWeight={600}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fill={z.height === undefined ? palette.danger : palette.ink2}
                      style={{ paintOrder: 'stroke', stroke: palette.deck, strokeWidth: 3 * labelPx, strokeLinejoin: 'round' }}
                      className="select-none"
                    >
                      {label}
                    </text>
                  )}
                </g>
              )
            })}
          </g>
        )}

        {/* The cranes' reach (cranes.ts): round each crane with a load chart,
            its greatest radius dashed and its least dotted; how far it
            reaches and what it lifts there written by the crane — a rig's
            crane often reaches past the whole deck, its round nowhere on
            it. With a stamp of a weight given armed, the round where that
            weight is lifted, solid: where it can go. */}
        {craneRounds.length > 0 && (
          <g data-crane-overlay className="pointer-events-none">
            {craneRounds.map(({ crane: c, zone, reach, ring }) => {
              const { sx, sy } = deckToScreen(c.x, c.y)
              const label = craneLabel(c, UNIT_LABEL[unit])
              const halo = { paintOrder: 'stroke' as const, stroke: palette.deck, strokeWidth: 3 * labelPx, strokeLinejoin: 'round' as const }
              // Below the crane, or above it at the deck's edge.
              const { sx: zx, sy: zy } = zone ? rectOrigin(zone.x, zone.y, zone.width) : { sx, sy }
              const zh = zone ? screenSpanH(zone.width, zone.length) : 0
              const deckBottom = Math.max(deckToScreen(0, 0).sy, deckToScreen(deckWidth, deckLength).sy)
              const below = zy + zh + 16 * labelPx <= deckBottom
              const labelY = below ? zy + zh + 12 * labelPx : zy - 6 * labelPx
              return (
                <g key={`crane-${c.id}`} data-crane-reach={c.id}>
                  <circle cx={sx} cy={sy} r={reach.max * scale} fill="none" stroke={palette.ink2} strokeWidth={1.5} strokeDasharray="10 5" />
                  {reach.min > 0 && (
                    <circle cx={sx} cy={sy} r={reach.min * scale} fill="none" stroke={palette.ink2} strokeWidth={1} strokeDasharray="2 4" />
                  )}
                  <text x={zone ? zx + screenSpanW(zone.width, zone.length) / 2 : sx} y={labelY} fontSize={12 * labelPx} fontWeight={600} textAnchor="middle" fill={palette.ink2} style={halo} className="select-none">
                    {label}
                  </text>
                  {ring !== undefined &&
                    (ring ? (
                      <g data-crane-lift-ring={c.id}>
                        <circle cx={sx} cy={sy} r={ring.max * scale} fill="none" stroke={palette.accent} strokeWidth={2} />
                        {ring.min > 0 && <circle cx={sx} cy={sy} r={ring.min * scale} fill="none" stroke={palette.accent} strokeWidth={1.5} />}
                        <text x={sx} y={sy + ring.max * scale + 14 * labelPx} fontSize={12 * labelPx} fontWeight={600} textAnchor="middle" fill={palette.accent} style={halo} className="select-none">
                          {`подъём ${fmtLiftT(stampLiftT! + (c.rigging ?? 0))} т — ${ring.min > 0 ? `${fmt(ring.min)}–` : 'до '}${fmt(ring.max)} ${UNIT_LABEL[unit]}`}
                        </text>
                      </g>
                    ) : (
                      <text data-crane-lift-ring={c.id} x={sx} y={sy + 14 * labelPx} fontSize={12 * labelPx} fontWeight={600} textAnchor="middle" fill={palette.danger} style={halo} className="select-none">
                        {`подъём ${fmtLiftT(stampLiftT! + (c.rigging ?? 0))} т — не поднимет`}
                      </text>
                    ))}
                </g>
              )
            })}
          </g>
        )}

        {/* A load zone's limit — and its load, when over it — over the stacks,
            on a halo of the deck: a stack in the zone's corner used to cut
            it. Written only where it fits the zone whole; its own level
            beside it where that fits too. */}
        <g clipPath={deckOutline && deckOutline.length >= 3 ? 'url(#deck-outline-clip)' : undefined}>
          {loadZones?.map((z) => {
            const overload = overloadedZonesById.get(z.id)
            const limit = `${overload?.exceeded ? `${shortNumber(overload.densityTPerM2)} из ` : ''}${shortNumber(z.maxLoadPerArea)} т/м²`
            const zw = screenSpanW(z.width, z.length)
            const zh = screenSpanH(z.width, z.length)
            const fits = (t: string) => measureTextWidth(t, 12, 600) + 8 <= zw / labelPx
            const withLevel = limit + zoneLevelSuffix(z.elevationM)
            const text = fits(withLevel) ? withLevel : limit
            if (!fits(text) || zh <= 18 * labelPx) return null
            const { sx: zx, sy: zy } = rectOrigin(z.x, z.y, z.width)
            return (
              <text
                key={`zone-label-${z.id}`}
                data-load-zone-label={z.id}
                x={zx + 4 * labelPx}
                y={zy + 14 * labelPx}
                fontSize={12 * labelPx}
                fontWeight={600}
                fill={overload?.exceeded ? palette.danger : palette.ink2}
                style={{ paintOrder: 'stroke', stroke: palette.deck, strokeWidth: 3 * labelPx, strokeLinejoin: 'round' }}
                className="select-none pointer-events-none"
              >
                {text}
              </text>
            )
          })}
        </g>

        {/* Numbers written once over a group of stacks they fit none of, and
            a number that fits nowhere — shown on its selected stack, or on
            its stacks while the pointer is over its cargo (spec 6.2). */}
        {labelGroups.map((g) => (
          <g key={`label-${g.keys.join('-')}`} data-stack-label="group" data-stack-keys={g.keys.join(' ')}>
            <StackNumber
              cx={g.cx * labelPx}
              cy={g.cy * labelPx}
              text={g.text}
              fontSize={g.fontSize * labelPx}
              halo={cargoToneForNumber(Number(g.text.split('+')[0]))}
            />
          </g>
        ))}
        {renderedItems.map((p, idx) => {
          const key = stackKeyOf(p, idx)
          const plan = labelPlans.get(key)
          if (!plan || plan.kind === 'own') return null
          const selectedHere =
            (mode === 'manual' && !!p.manualId && (selectedManualIds?.includes(p.manualId) ?? false)) ||
            (isInteractiveAuto &&
              (selectedPinIds.some((id) => pinnedPlacements.some((pin) => pin.id === id && pin.itemId === p.itemId && Math.abs(pin.x - p.x) < 0.01 && Math.abs(pin.y - p.y) < 0.01)) ||
                selectedAutoKeys.includes(autoPlacementKey(p))))
          const hoveredHere = plan.kind === 'none' && hoveredItemId === p.itemId
          if (!selectedHere && !hoveredHere) return null
          const spread = pipePyramidSpreadMargin(p, p.stackedCount)
          const visWidth = p.width + spread.onWidth * 2
          const visLength = p.length + spread.onLength * 2
          const { sx, sy } = rectOrigin(p.x - spread.onWidth, p.y - spread.onLength, p.width + spread.onWidth * 2)
          const fontSize = 12 * labelPx
          return (
            <g key={`label-over-${key}`} data-stack-label="over" data-stack-keys={key}>
              <StackNumber
                cx={sx + screenSpanW(visWidth, visLength) / 2}
                cy={sy + screenSpanH(visWidth, visLength) / 2}
                text={plan.full}
                fontSize={fontSize}
                halo={palette.surface}
              />
            </g>
          )
        })}

        {/* Persisted lashing points — a plain pin, or (if attached to a
            placement) a line from the cargo corner to the deck anchor plus a
            pass/fail badge from the CSS-Code-style securing check. Rendered
            AFTER placed items so a point/line near or under a cargo box's
            edge (very common — the corner IS a cargo corner) always paints
            on top and stays visible/clickable instead of being hidden
            underneath the cargo's fill. */}
        {lashingPoints?.map((pt) => {
          const { sx: px, sy: py } = deckToScreen(pt.x, pt.y)
          const isAttached = pt.placementId !== undefined && pt.cornerX !== undefined && pt.cornerY !== undefined
          const isSelected = selectedLashingId === pt.id
          // Live length readout while actively dragging this anchor — same
          // Math.hypot(dx,dy) distance the balance of forces (securing.ts) computes
          // for its direction unit vectors (packing.ts), just surfaced here
          // as a plain number instead of feeding a force calculation.
          const dragDistance =
            isAttached && lashingAnchorDrag?.id === pt.id
              ? Math.hypot(pt.x - pt.cornerX!, pt.y - pt.cornerY!)
              : null
          const interactive = !!onUpdateLashingPoint
          // The stack's balance of forces, when the point is tied to one on
          // this trip's deck — matched by the actual placement id, not just
          // itemId: two placements can share a cargo type.
          let securing: StackSecuring | undefined
          if (isAttached) {
            const placement = renderedItems.find((p) => {
              if (mode === 'manual') return p.manualId === pt.placementId
              const pin = pinnedPlacements.find(
                (pn) => pn.itemId === p.itemId && Math.abs(pn.x - p.x) < 0.01 && Math.abs(pn.y - p.y) < 0.01
              )
              return pin?.id === pt.placementId
            })
            if (placement) securing = securingOf?.(pt.placementId!)
          }
          // Green and red only for a balance worked out; not worked out for
          // lack of data, the plain colour (no data, no green).
          const check = securing?.status === 'checked' ? { ok: securing.result.ok } : null
          return (
            <g key={`lash-${pt.id}`}>
              {isAttached && (
                <line
                  x1={deckToScreen(pt.cornerX!, pt.cornerY!).sx}
                  y1={deckToScreen(pt.cornerX!, pt.cornerY!).sy}
                  x2={px}
                  y2={py}
                  stroke={check ? lashingPointColor(check) : 'rgba(15,23,42,0.6)'}
                  strokeWidth={isSelected ? 2.5 : 1.5}
                />
              )}
              {dragDistance !== null && (
                <text
                  x={(deckToScreen(pt.cornerX!, pt.cornerY!).sx + px) / 2}
                  y={(deckToScreen(pt.cornerX!, pt.cornerY!).sy + py) / 2 - 6}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={600}
                  fill="#0f172a"
                  className="select-none pointer-events-none"
                  style={{ paintOrder: 'stroke', stroke: '#fff', strokeWidth: 3 }}
                >
                  {fmt(dragDistance)} {UNIT_LABEL[unit]}
                </text>
              )}
              <circle
                data-lashing-check={check ? (check.ok ? 'ok' : 'fail') : isAttached ? 'unchecked' : undefined}
                cx={px}
                cy={py}
                r={6}
                fill={lashingPointColor(check)}
                stroke="#fff"
                strokeWidth={1.5}
                style={{ cursor: interactive ? 'move' : 'default' }}
                onPointerDown={
                  interactive
                    ? (e) => {
                        if (anyToolArmed) return
                        e.stopPropagation()
                        setSelectedLashingId(pt.id)
                        setLashingAnchorDrag({ id: pt.id, startMouse: { x: e.clientX, y: e.clientY }, startPos: { x: pt.x, y: pt.y } })
                        ;(e.target as Element).setPointerCapture?.(e.pointerId)
                      }
                    : undefined
                }
              >
                {securing && securing.status !== 'none' && <title>{securingTitle(securing, deckForwardIsPositiveY)}</title>}
              </circle>
              {!isAttached && (
                <>
                  <line x1={px - 3} y1={py} x2={px + 3} y2={py} stroke="#fff" strokeWidth={1.2} />
                  <line x1={px} y1={py - 3} x2={px} y2={py + 3} stroke="#fff" strokeWidth={1.2} />
                </>
              )}
              {pt.label && (
                <text x={px + 8} y={py + 3} fontSize={9} fill={palette.ink} className="select-none pointer-events-none">
                  {pt.label}
                </text>
              )}
            </g>
          )
        })}

        {annotations?.map((a) => {
          const { sx: px, sy: py } = deckToScreen(a.x, a.y)
          const hasLeader = a.leaderX !== undefined && a.leaderY !== undefined
          const leaderScreen = hasLeader ? deckToScreen(a.leaderX!, a.leaderY!) : null
          const isSelected = selectedAnnotationId === a.id
          const interactive = !!onUpdateAnnotation
          const text = a.text || '…'
          // No real text-measurement (getBBox would need a post-render
          // effect pass) — a rough per-character estimate is enough for a
          // readable background pill, same "good enough" spirit as every
          // other pure-SVG label in this file.
          const textWidth = Math.max(16, text.length * 6.2)
          return (
            <g key={`ann-${a.id}`}>
              {leaderScreen && (
                <>
                  <line
                    x1={leaderScreen.sx}
                    y1={leaderScreen.sy}
                    x2={px}
                    y2={py}
                    stroke="rgba(71,85,105,0.85)"
                    strokeWidth={isSelected ? 1.8 : 1.2}
                    strokeDasharray="3 2"
                  />
                  <circle cx={leaderScreen.sx} cy={leaderScreen.sy} r={3} fill="rgba(71,85,105,0.85)" />
                </>
              )}
              {isSelected && (
                <rect
                  x={px - textWidth / 2 - 5}
                  y={py - 13}
                  width={textWidth + 10}
                  height={20}
                  rx={4}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={1.2}
                  strokeDasharray="2 2"
                />
              )}
              <rect
                x={px - textWidth / 2 - 3}
                y={py - 10}
                width={textWidth + 6}
                height={16}
                rx={3}
                fill="rgba(255,255,255,0.88)"
                stroke="rgba(15,23,42,0.15)"
                strokeWidth={0.75}
                style={{ cursor: interactive ? 'move' : 'default' }}
                onPointerDown={
                  interactive
                    ? (e) => {
                        if (anyToolArmed) return
                        e.stopPropagation()
                        setSelectedAnnotationId(a.id)
                        setAnnotationDrag({ id: a.id, startMouse: { x: e.clientX, y: e.clientY }, startPos: { x: a.x, y: a.y } })
                        ;(e.target as Element).setPointerCapture?.(e.pointerId)
                      }
                    : undefined
                }
              />
              <text
                x={px}
                y={py + 3}
                textAnchor="middle"
                fontSize={10}
                fontWeight={600}
                fill="#0f172a"
                className="select-none pointer-events-none"
              >
                {text}
              </text>
            </g>
          )
        })}

        {powerSockets?.map((s, i) => {
          const { sx, sy } = deckToScreen(s.x, s.y)
          const interactive = !!onUpdatePowerSocket
          // The number/icon label must sit OUTSIDE the deck, never overlap
          // it — nudge a hair further out along the perimeter's own outward
          // normal (deck-space), then convert that offset to screen space
          // (handles any axis flip/scale, AND the deck transpose, correctly)
          // and place the label a fixed pixel distance out along that same
          // screen direction.
          const outward = nearestPointOnPolygon(s, deckPerimeter)
          const nudged = { x: s.x + outward.normalX * 0.5, y: s.y + outward.normalY * 0.5 }
          const nudgedScreen = deckToScreen(nudged.x, nudged.y)
          const dirX = nudgedScreen.sx - sx
          const dirY = nudgedScreen.sy - sy
          const dirLen = Math.hypot(dirX, dirY) || 1
          const labelX = sx + (dirX / dirLen) * 16
          const labelY = sy + (dirY / dirLen) * 16
          return (
            <g key={`socket-${s.id}`}>
              {selectedSocketId === s.id && (
                <circle cx={sx} cy={sy} r={10} fill="none" stroke="#f59e0b" strokeWidth={1.2} strokeDasharray="2 2" />
              )}
              <PowerSocketGlyph
                x={sx}
                y={sy}
                interactive={interactive}
                onPointerDown={
                  interactive
                    ? (e) => {
                        if (anyToolArmed) return
                        e.stopPropagation()
                        setSelectedSocketId(s.id)
                        setSocketDrag({ id: s.id, startMouse: { x: e.clientX, y: e.clientY }, startPos: { x: s.x, y: s.y } })
                        ;(e.target as Element).setPointerCapture?.(e.pointerId)
                      }
                    : undefined
                }
              />
              {/* Pure-SVG label (icon + number), not a foreignObject:
                  lucide-react icons are plain <svg>/<path> markup, valid
                  inside this SVG like everything else here. */}
              <g className="pointer-events-none">
                <rect
                  x={labelX - 13}
                  y={labelY - 8}
                  width={26}
                  height={16}
                  rx={4}
                  fill="#fff"
                  stroke="#f59e0b"
                  strokeWidth={1}
                />
                <Plug x={labelX - 10} y={labelY - 4.5} width={9} height={9} stroke="#92400e" strokeWidth={2.5} />
                <text x={labelX + 3} y={labelY + 3} fontSize={9} fontWeight={700} fill="#92400e" textAnchor="start">
                  {i + 1}
                </text>
              </g>
            </g>
          )
        })}

        {/* Stacks closer than a separation rule allows (spec 6.3): a dashed
            line across the gap and how far apart they are of how far they
            must be. */}
        {separationPairs?.map((v) => {
          const a = result.placed[v.a]
          const b = result.placed[v.b]
          if (!a || !b) return null
          const [pa, pb] = edgeClosestPoints(a, b)
          const sa = deckToScreen(pa.x, pa.y)
          const sb = deckToScreen(pb.x, pb.y)
          const text = `${shortNumber(v.distance)} ${UNIT_LABEL[unit]} из ${shortNumber(v.minDistance)} ${UNIT_LABEL[unit]}`
          const fontSize = 11 * labelPx
          const pillH = fontSize + 8 * labelPx
          const pillW = text.length * fontSize * 0.56 + 12 * labelPx
          const clear = 4 * labelPx
          // In the middle of the gap when it fits there; otherwise beside the
          // two stacks, so the label covers neither them nor the dashes.
          const rectOf = (p: PlacedItem) => {
            const o = deckToScreen(p.x, p.y)
            return { left: o.sx, top: o.sy, right: o.sx + screenSpanW(p.width, p.length), bottom: o.sy + screenSpanH(p.width, p.length) }
          }
          const ra = rectOf(a)
          const rb = rectOf(b)
          const horizontal = Math.abs(sa.sy - sb.sy) < 0.5 && Math.abs(sa.sx - sb.sx) >= 0.5
          const vertical = Math.abs(sa.sx - sb.sx) < 0.5 && Math.abs(sa.sy - sb.sy) >= 0.5
          let mx = (sa.sx + sb.sx) / 2
          let my = (sa.sy + sb.sy) / 2
          if (horizontal && Math.abs(sb.sx - sa.sx) < pillW + 2 * clear) my = Math.min(ra.top, rb.top) - pillH / 2 - clear
          if (vertical && Math.abs(sb.sy - sa.sy) < pillH + 2 * clear) mx = Math.max(ra.right, rb.right) + pillW / 2 + clear
          return (
            <g key={`sep-${v.a}-${v.b}`} data-separation={`${v.a}-${v.b}`} className="pointer-events-none">
              <line x1={sa.sx} y1={sa.sy} x2={sb.sx} y2={sb.sy} stroke={palette.danger} strokeWidth={2 * labelPx} strokeDasharray={`${5 * labelPx} ${4 * labelPx}`} />
              <rect x={mx - pillW / 2} y={my - pillH / 2} width={pillW} height={pillH} rx={4 * labelPx} fill={palette.surface} stroke={palette.danger} strokeWidth={1.25 * labelPx} />
              <text x={mx} y={my + fontSize * 0.35} textAnchor="middle" fontSize={fontSize} fontWeight={600} fill={palette.danger} className="select-none">
                {text}
              </text>
            </g>
          )
        })}

        {/* What dropping the dragged stack here would do (spec 6.7): above
            the target, or under it when the deck's top edge is too close. */}
        {mergeTargetId && mergePreview?.targetId === mergeTargetId && (() => {
          const placements: { id: string; x: number; y: number; width: number; length: number }[] =
            mode === 'manual' ? manualPlacements : pinnedPlacements
          const target = placements.find((p) => p.id === mergeTargetId)
          if (!target) return null
          const { sx, sy } = rectOrigin(target.x, target.y, target.width)
          const tw = screenSpanW(target.width, target.length)
          const th = screenSpanH(target.width, target.length)
          const fontSize = 12 * labelPx
          const pillH = fontSize + 10 * labelPx
          const pillW = mergePreview.text.length * fontSize * 0.56 + 16 * labelPx
          const gapPx = 8 * labelPx
          const top = sy - pillH - gapPx >= offY ? sy - pillH - gapPx : sy + th + gapPx
          const color = mergePreview.ok ? palette.ok : palette.danger
          return (
            <g data-merge-preview={mergePreview.ok ? 'ok' : 'blocked'} className="pointer-events-none">
              <rect x={sx + tw / 2 - pillW / 2} y={top} width={pillW} height={pillH} rx={4 * labelPx} fill={palette.surface} stroke={color} strokeWidth={1.5 * labelPx} />
              <text x={sx + tw / 2} y={top + pillH / 2 + fontSize * 0.35} textAnchor="middle" fontSize={fontSize} fontWeight={600} fill={color} className="select-none">
                {mergePreview.text}
              </text>
            </g>
          )
        })()}

        {/* The shadow of the armed cargo under the cursor (spec 7.1): red,
            with the reason over it, where a click would be refused. */}
        {activeStamp && stampDims && hoverPos && !dragState && (() => {
          const clamped = stampCornerAt(hoverPos, stampDims)
          const { sx: stampSx, sy: stampSy } = rectOrigin(clamped.x, clamped.y, stampDims.w)
          const tw = screenSpanW(stampDims.w, stampDims.l)
          const th = screenSpanH(stampDims.w, stampDims.l)
          const geometric = placementProblem(stampTarget(clamped), stampSurroundings())
          const problem = stampBlocked ?? (geometric && capitalised(geometric))
          // The reason in a pill above the shadow, or under it near the
          // deck's top edge, kept within the drawing sideways.
          const fontSize = 12 * labelPx
          const pillH = fontSize + 10 * labelPx
          const pillW = (problem?.length ?? 0) * fontSize * 0.56 + 16 * labelPx
          const gapPx = 8 * labelPx
          const top = stampSy - pillH - gapPx >= offY ? stampSy - pillH - gapPx : stampSy + th + gapPx
          const left = Math.min(Math.max(stampSx + tw / 2 - pillW / 2, offX), Math.max(offX, offX + w - pillW))
          return (
          <g pointerEvents="none" data-stamp-shadow={problem ? 'blocked' : 'ok'}>
            <FootprintShape
              shape={activeStamp.shape}
              x={stampSx}
              y={stampSy}
              w={tw}
              h={th}
              fill={problem ? palette.danger : toneFor(activeStamp.id, activeStamp.color)}
              fillOpacity={problem ? 0.25 : 0.5}
              stroke={problem ? palette.danger : CARGO_INK}
              strokeWidth={1.5}
              strokeDasharray="4 2"
              outline={activeStamp.outline}
              rotated={stampTurned}
              scale={scale}
              deckView={{ transposed: rotated, mirrored }}
            />
            {problem && (
              <g data-stamp-problem={problem}>
                <rect x={left} y={top} width={pillW} height={pillH} rx={4 * labelPx} fill={palette.surface} stroke={palette.danger} strokeWidth={1.5 * labelPx} />
                <text x={left + pillW / 2} y={top + pillH / 2 + fontSize * 0.35} textAnchor="middle" fontSize={fontSize} fontWeight={600} fill={palette.danger} className="select-none">
                  {problem}
                </text>
              </g>
            )}
          </g>
          )
        })()}

      </svg>
      {/* The selected stack's mini-panel (spec 6.6), above the stack or
          under it when there's no room above; hidden while it is dragged. */}
      {selectionTools && selectionRect && !dragState?.moved && !pinDrag?.moved && (() => {
        const PANEL_H = 44
        const above = selectionRect.top - PANEL_H - 6 >= 0
        // Kept within what is in sight — the box after the shift, short of
        // the inspector — about a panel's half-width from either side.
        const HALF = 100
        const visibleLeft = coveredLeft + viewShift + HALF
        const visibleRight = box.width - coveredRight + viewShift - HALF
        const centre = Math.min(Math.max(selectionRect.left + selectionRect.width / 2, visibleLeft), Math.max(visibleLeft, visibleRight))
        return (
          <div
            data-mini-panel="true"
            className="absolute z-10"
            style={{
              left: centre,
              top: above ? selectionRect.top - 6 : selectionRect.top + selectionRect.height + 6,
              transform: `translate(-50%, ${above ? '-100%' : '0'})`,
            }}
          >
            {selectionTools}
          </div>
        )
      })()}
      </div>
      {contentsTooltip && (
        <div
          className="pointer-events-none fixed z-50 max-w-64 rounded-lg border bg-card px-2.5 py-1.5 text-xs text-card-foreground shadow-md"
          style={{
            left: Math.min(contentsTooltip.x + 14, window.innerWidth - 260),
            top: Math.min(contentsTooltip.y + 14, window.innerHeight - 60),
          }}
        >
          <div className="mb-0.5 font-medium text-muted-foreground">Содержимое груза</div>
          <div className="whitespace-pre-wrap break-words">{contentsTooltip.text}</div>
        </div>
      )}
      {contextMenu && (
        <div
          role="menu"
          aria-label="Палуба"
          className="fixed z-50 w-48 rounded-lg border bg-card p-1 shadow-md"
          style={{
            left: Math.min(contextMenu.x, window.innerWidth - 200),
            top: Math.min(contextMenu.y, window.innerHeight - 100),
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
            onClick={() => {
              onSetEditingDeckOutline?.(true)
              setContextMenu(null)
            }}
          >
            Редактировать
          </button>
          <button
            type="button"
            className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
            onClick={() => {
              backgroundFileInputRef.current?.click()
              setContextMenu(null)
            }}
          >
            Загрузить фото
          </button>
        </div>
      )}
      {itemContextMenu && selectionMenu && (
        <div
          role="menu"
          aria-label="Действия со штабелем"
          className="fixed z-50 w-56 rounded-lg border bg-surface p-1 shadow-md"
          style={{
            left: Math.min(itemContextMenu.x, window.innerWidth - 232),
            top: Math.min(itemContextMenu.y, window.innerHeight - 140),
          }}
          onPointerDown={(e) => e.stopPropagation()}
          // An item does its action, then the menu closes.
          onClick={() => setItemContextMenu(null)}
        >
          {selectionMenu}
        </div>
      )}
      {editingBackgroundImage && (
        <div
          className="absolute left-2 bottom-2 z-10 flex flex-col gap-1.5 rounded-lg border bg-card/95 p-2 shadow-sm backdrop-blur-sm w-64"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="text-xs text-muted-foreground">
            Перетащите фото, чтобы переместить · тяните за угол, чтобы масштабировать
          </div>
          {!bgCalibrateMode ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => { onSetPhotoTool?.('calibrate'); setBgCalibratePoints([]); setBgCalibrateText('') }}
            >
              <Ratio className="h-3.5 w-3.5 mr-1.5" />
              Калибровать по известному расстоянию
            </Button>
          ) : (
            <>
              <div className="text-xs text-muted-foreground">
                {bgCalibratePoints.length < 2
                  ? `Отметьте на фото две точки известного расстояния (${bgCalibratePoints.length}/2)`
                  : 'Введите реальное расстояние между точками'}
              </div>
              {bgCalibratePoints.length === 2 && (
                <div className="space-y-0.5">
                  <label className="text-xs text-muted-foreground leading-none block">
                    Реальное расстояние ({UNIT_LABEL[unit]})
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    autoFocus
                    value={bgCalibrateText}
                    onChange={(e) => setBgCalibrateText(e.target.value)}
                    className="h-7 w-full rounded-md border bg-background px-2 text-xs"
                  />
                </div>
              )}
              <div className="flex gap-1.5 justify-end">
                <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => { onSetPhotoTool?.('move'); setBgCalibratePoints([]); setBgCalibrateText('') }}>
                  Отмена
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={bgCalibratePoints.length < 2 || isNaN(Number(bgCalibrateText.replace(',', '.'))) || Number(bgCalibrateText.replace(',', '.')) <= 0}
                  onClick={applyBgCalibration}
                >
                  Применить
                </Button>
              </div>
            </>
          )}
          <Button type="button" size="sm" className="h-7 text-xs" onClick={() => { onSetPhotoTool?.(null); setBgCalibratePoints([]) }}>
            Готово
          </Button>
        </div>
      )}
      {pendingZoneDraft && (
        <div
          className="absolute left-2 bottom-2 z-10 flex flex-col gap-1.5 rounded-lg border bg-card/95 p-2 shadow-sm backdrop-blur-sm"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="flex flex-wrap gap-1">
            {['Кран', 'Фальшборт', 'Надстройка', 'Трап', 'Другое'].map((preset) => {
              // "Другое" reads as active whenever the name isn't one of the
              // other 4 quick picks (including empty, or freely typed text)
              // — clicking it also focuses the input, since clearing an
              // already-empty field gave no visible feedback before this.
              const isOther = preset === 'Другое'
              const active = isOther
                ? !['Кран', 'Фальшборт', 'Надстройка', 'Трап'].includes(zoneDraftName)
                : zoneDraftName === preset
              return (
                <button
                  key={preset}
                  type="button"
                  className={cn(
                    'rounded-md border px-1.5 py-0.5 text-xs',
                    active ? 'border-red-400 bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-400' : 'hover:bg-accent'
                  )}
                  onClick={() => {
                    setZoneDraftName(isOther ? '' : preset)
                    if (isOther) zoneDraftNameInputRef.current?.focus()
                  }}
                >
                  {preset}
                </button>
              )
            })}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              ref={zoneDraftNameInputRef}
              type="text"
              value={zoneDraftName}
              onChange={(e) => setZoneDraftName(e.target.value)}
              placeholder="Название зоны"
              className="h-7 w-40 rounded-md border bg-background px-2 text-xs"
              autoFocus
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => setPendingZoneDraft(null)}
            >
              Отмена
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-7 text-xs"
              onClick={() => {
                onAddRestrictionZone?.({
                  shapeType: pendingZoneDraft.shapeType,
                  name: zoneDraftName.trim() || 'Зона ограничения',
                  x: pendingZoneDraft.x,
                  y: pendingZoneDraft.y,
                  width: pendingZoneDraft.width,
                  length: pendingZoneDraft.length,
                  outline: pendingZoneDraft.outline,
                })
                setPendingZoneDraft(null)
              }}
            >
              Добавить
            </Button>
          </div>
        </div>
      )}
      {editingDeckOutline && (
        <div className="absolute left-2 bottom-2 z-10 flex gap-1.5 rounded-lg border bg-card/95 p-1.5 shadow-sm backdrop-blur-sm">
          <span className="self-center px-1.5 text-xs text-muted-foreground">
            Тяните точки, кликните на край — добавить точку
          </span>
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={handleOutlineCancel}>
            Отмена
          </Button>
          <Button type="button" size="sm" className="h-7 text-xs" onClick={handleOutlineConfirm}>
            Сохранить
          </Button>
        </div>
      )}
    </div>
  )
})

// Draws a footprint as its actual shape instead of always a rectangle — a
// box/cylinder/undefined shape still gets the plain rounded rect (a real
// cylinder's roundness only shows in 3D; the 2D plan view can't show a
// side-on pipe's cross-section anyway, see the stacked-layers circle glyph
// below instead), but 'circle'/'oval'/'triangle'/'diamond' cargo (added for
// odd-shaped real cargo, not just cylinders) draws its true outline so it
// reads as its own shape from the top too, not just a labelled square.
function FootprintShape({
  shape,
  x,
  y,
  w,
  h,
  fill,
  fillOpacity,
  stroke,
  strokeWidth,
  strokeDasharray,
  outline,
  rotated,
  scale,
  pipeRowCount,
  pipeDivideAxis,
  px,
  detail = true,
  deckView = { transposed: false, mirrored: false },
}: {
  shape?: PlacedItem['shape']
  x: number
  y: number
  w: number
  h: number
  fill: string
  fillOpacity: number
  stroke: string
  strokeWidth: number
  strokeDasharray?: string
  // Custom hand-drawn shapes: `outline` is the local, UNROTATED silhouette
  // in deck units (spans [0,origWidth]x[0,origLength]); `w`/`h` here are the
  // drawn box in screen px. footprintOutlineOnDrawing turns it as the
  // packer's worldPolygon does and lays it on the box as the deck is drawn.
  outline?: { x: number; y: number }[]
  rotated?: boolean
  scale?: number
  // When set (a stacked pipe pyramid, see PlacedRect's pipeSpread), the
  // widened `w`/`h` footprint is divided into this many round-ended
  // segments along `pipeDivideAxis`, so it reads as several pipes side by
  // side instead of one solid box the width of a container.
  pipeRowCount?: number
  pipeDivideAxis?: 'w' | 'h'
  // ViewBox units per screen pixel: a pipe's hairlines and axis are sized,
  // and shown, in screen pixels. Without it only the outline is drawn.
  px?: number
  // The outline alone (the selection's halo draws the shape a second time).
  detail?: boolean
  // How the deck is drawn: a shape not symmetric both ways (a drawn
  // outline, a triangle) goes through the same transpose and mirror as the
  // deck (footprintOutlineOnDrawing, decided 2026-11-07).
  deckView?: { transposed: boolean; mirrored: boolean }
}) {
  const common = { fill, fillOpacity, stroke, strokeWidth, strokeDasharray }
  // A drum standing on its end is round from above.
  if (shape === 'cylinder' && !footprintIsPipe(shape, w, h, pipeRowCount)) {
    return <rect x={x} y={y} width={w} height={h} rx={Math.min(w, h) / 2} ry={Math.min(w, h) / 2} {...common} />
  }
  if (shape === 'cylinder' || shape === 'pipe-nest') {
    // The drafting look (src/lib/pipeDrawing.ts): square ends, one outline
    // round pipes side by side, a hairline between them — faint when each
    // is under 6 px across — and a dash-dot axis on each from 8 px.
    const envelope = <rect x={x} y={y} width={w} height={h} {...common} />
    if (!detail || !px) return envelope
    const { strips, along } = pipeStrips({ x, y, w, h }, pipeRowCount ?? 1, pipeDivideAxis)
    const { between, axes } = pipeLines(strips, along, 8 * px)
    const thin = stripAcross(strips[0], along) < 6 * px
    return (
      <>
        {envelope}
        <g className="pointer-events-none" stroke={stroke} fill="none">
          {between.map(([x1, y1, x2, y2], i) => (
            <line key={`b${i}`} x1={x1} y1={y1} x2={x2} y2={y2} strokeOpacity={thin ? 0.22 : 0.45} strokeWidth={0.6 * px} data-pipe-line="between" />
          ))}
          {axes.map(([x1, y1, x2, y2], i) => (
            <line
              key={`a${i}`}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              strokeOpacity={0.55}
              strokeWidth={0.7 * px}
              strokeDasharray={`${12 * px} ${3 * px} ${2 * px} ${3 * px}`}
              data-pipe-line="axis"
            />
          ))}
        </g>
      </>
    )
  }
  if (shape === 'custom' && outline && outline.length >= 3 && scale) {
    const points = footprintOutlineOnDrawing(outline, { x, y, w, h }, scale, deckView, !!rotated)
      .map((p) => `${p.x},${p.y}`)
      .join(' ')
    return <polygon points={points} strokeLinejoin="round" {...common} />
  }
  if (shape === 'circle' || shape === 'oval') {
    return <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} {...common} />
  }
  if (shape === 'triangle') {
    // Unlike the box/diamond/ellipse cases, an apex-up triangle is NOT
    // symmetric under a 90° turn — redrawing the same "apex at top-center,
    // base at bottom" formula with w/h merely swapped would draw a different
    // shape. It is defined once in its own unturned frame on the deck — its
    // apex toward the deck's y = 0, as the packer's polygon has it — turned
    // as the cargo stands, and laid on the drawing as the deck is.
    const k = scale ?? 1
    const across = (deckView.transposed ? h : w) / k
    const along = (deckView.transposed ? w : h) / k
    const origW = rotated ? along : across
    const origL = rotated ? across : along
    const local: { x: number; y: number }[] = [
      { x: origW / 2, y: 0 },
      { x: 0, y: origL },
      { x: origW, y: origL },
    ]
    const points = footprintOutlineOnDrawing(local, { x, y, w, h }, k, deckView, !!rotated)
      .map((p) => `${p.x},${p.y}`)
      .join(' ')
    return <polygon points={points} strokeLinejoin="round" {...common} />
  }
  if (shape === 'diamond') {
    const points = `${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`
    return <polygon points={points} strokeLinejoin="round" {...common} />
  }
  return <rect x={x} y={y} width={w} height={h} rx={2} {...common} />
}

function PlacedRect({
  stackKey,
  label,
  labelPx,
  item,
  tone,
  cargoNumber,
  x,
  y,
  w,
  h,
  hovered,
  showLabels,
  onHover,
  manualMode,
  onPointerDown,
  onItemContextMenu,
  locked,
  selected,
  selectionColor,
  mixedLoad,
  overLoad,
  overLoadTitle,
  lashingShort,
  unknownMakeup,
  conflict,
  contentsTitle,
  onContentsHover,
  mergeTarget,
  mergeBlocked,
  dimmed,
  scale,
  deckTransposed,
  deckMirrored,
}: {
  stackKey: string
  // Where its label goes (labelLayout.ts): written here when it fits.
  label?: StackLabelPlan
  // ViewBox units per screen pixel: label sizes are in screen pixels.
  labelPx: number
  item: PlacedItem
  // Fill of this cargo (cargoToneForNumber) and its number in the list.
  tone: string
  cargoNumber?: number
  x: number
  y: number
  w: number
  h: number
  scale: number
  // Whether the deck's own 2D view is currently transposed (elongated deck
  // rendered landscape — see the `rotated` flag in the outer component).
  // `item.width` maps to the screen `w` prop normally, but to `h` when the
  // deck itself is transposed — anything dividing the widened pipe axis
  // into segments needs this to pick the correct screen axis, or a pipe
  // stack on a transposed (real-ship-shaped) deck divides along the wrong
  // side.
  deckTransposed?: boolean
  // The deck's x runs against the screen (deckDrawnMirrored).
  deckMirrored?: boolean
  hovered: boolean
  // «Вид» → «Названия грузов»: the name under the number, where it fits.
  showLabels: boolean
  onHover: (id: string | null) => void
  manualMode: boolean
  onPointerDown?: (e: React.PointerEvent) => void
  onItemContextMenu?: (e: React.MouseEvent) => void
  // Explicit user lock (via the right-click "Закрепить" menu) — drives the
  // dashed outline + small lock badge below, and disables drag (see
  // handlePinPointerDown). Deliberately does NOT drive stroke color/width
  // (see `selected`) — a locked-but-not-selected item shouldn't read as
  // permanently highlighted just because it's locked.
  locked?: boolean
  // Unified selection — true for a manually-selected placement or a
  // selected pinned placement. Same bold stroke in either mode, consistent
  // between them (this is the actual fix for "auto and manual show
  // selection completely differently").
  selected?: boolean
  // The accent of the theme: the selection's outer band (SelectionHalo).
  selectionColor?: string
  // Round 22: true when this placement's `composition` has more than one
  // constituent segment (see segmentsOf) — drives a small "mixed load"
  // marker (below) distinct from the existing ×N stacked-count badge,
  // which only ever communicated total unit count, never that those units
  // physically belong to more than one CargoItem. Never true for an
  // ordinary (uncomposed) placement.
  mixedLoad?: boolean
  overLoad?: boolean
  overLoadTitle?: string
  // Its lashing falls short (planFacts' lashingVerdict): the amber chain.
  lashingShort?: boolean
  // An old file merged it without keeping its make-up: «?».
  unknownMakeup?: boolean
  // Manual mode: why this stack stands where it may not (PlacedItem.conflict)
  // — red hatching over it, the reason on hover.
  conflict?: string
  contentsTitle?: string
  onContentsHover?: (text: string | null, clientX: number, clientY: number) => void
  // Drag-to-stack: this placement is the potential landing spot for the item
  // currently being dragged (mergeTarget), or is itself being dragged toward
  // one (dimmed) — see findMergeTarget/handlePointerMove.
  mergeTarget?: boolean
  // The merge onto this target can't be done (its reason is shown by it).
  mergeBlocked?: boolean
  dimmed?: boolean
}) {
  const outline = stackOutline({ mergeTarget, mergeBlocked, problem: overLoad || !!conflict, selected, hovered, locked })
  // The corner marks, in screen px like the label, and only where they
  // leave the number clear.
  const labelSize = ownLabelSize(label, showLabels, measureTextWidth)
  const marksFit = cornerMarksFit(w / labelPx, h / labelPx, labelSize.w, labelSize.h)
  const cursor = manualMode
    ? onPointerDown ? 'move' : 'default'
    : onPointerDown
      ? 'grab'
      : 'pointer'
  // A stacked pipe pyramid's widened footprint (w/h already inflated to
  // the true base-row width — see the render loop above) should visually
  // read as several round pipes side by side, not one solid box that
  // happens to be wider — otherwise it's indistinguishable from a
  // container at a glance. pipeSpread tells FootprintShape how many
  // segments to divide the widened axis into, and which axis (w or h)
  // that widening was applied to.
  const pipeSpread =
    item.shape === 'cylinder' && item.stackedCount > 1
      ? (() => {
          const margin = pipePyramidSpreadMargin(item, item.stackedCount)
          const rowCount = Math.max(1, decomposePipePyramid(item.stackedCount)[0]?.offsets.length ?? 1)
          if (margin.onWidth === 0 && margin.onLength === 0) return null
          // onWidth > 0 means the spread is along item.width — that maps to
          // the screen `h` prop, not `w`, exactly when the deck is
          // transposed (see deckTransposed's own doc comment above).
          const widthIsScreenW = !deckTransposed
          return { rowCount, axis: margin.onWidth > 0 ? (widthIsScreenW ? ('w' as const) : ('h' as const)) : widthIsScreenW ? ('h' as const) : ('w' as const) }
        })()
      : null
  // A real pipe штабель (shape 'pipe-nest') — item.width/length already
  // describe the WHOLE stack (see CargoItem.nest's own doc comment), so
  // unlike pipeSpread above there is no separate widening to account for;
  // this only tells FootprintShape how many pipes to draw across the
  // stack's own width and how many tiers to badge.
  const nestSpread = item.shape === 'pipe-nest' && item.nest ? { pipesPerRow: item.nest.pipesPerRow, axis: deckTransposed ? ('h' as const) : ('w' as const) } : null
  return (
    <g
      // A stacked pipe pyramid can render as several <rect> segments (see
      // pipeSpread above) that all share the same fill color — a plain
      // `svg rect[fill="..."]` selector (used by several e2e specs to
      // count placements) would then over-count one placement as many.
      // This marks exactly one element per placement, regardless of how
      // many segments its shape draws inside.
      data-cargo-placement="true"
      data-stack-key={stackKey}
      data-stack-text={label?.full}
      data-selected={selected ? 'true' : undefined}
      data-cargo-number={cargoNumber}
      data-cargo-name={item.name}
      onMouseEnter={(e) => {
        onHover(item.itemId)
        if (contentsTitle) onContentsHover?.(contentsTitle, e.clientX, e.clientY)
      }}
      onMouseMove={(e) => {
        if (contentsTitle) onContentsHover?.(contentsTitle, e.clientX, e.clientY)
      }}
      onMouseLeave={() => {
        onHover(null)
        if (contentsTitle) onContentsHover?.(null, 0, 0)
      }}
      onPointerDown={onPointerDown}
      onContextMenu={onItemContextMenu}
      style={{ cursor, opacity: dimmed ? 0.4 : 1, transition: 'opacity 0.15s' }}
      data-dimmed={dimmed || undefined}
    >
      {/* Stacked-layers cue: faint offset "ghost" outlines behind the main
          box, so a multi-layer footprint visually reads as a physical pile
          rather than just the small "×N" badge. Round cargo (pipes/barrels)
          gets its own schematic "bundle of circles" glyph instead — see
          below — since a rectangular ghost-outline reads wrong for round
          stock, and a thin pipe's real w/h is often sub-pixel anyway. */}
      {item.stackedCount > 1 && item.shape !== 'cylinder' && w >= 16 && h >= 16 && (
        <LayerGhosts x={x} y={y} w={w} h={h} count={item.stackedCount} tone={tone} />
      )}
      {selected && selectionColor && (
        <g className="pointer-events-none" data-selection-halo="true">
          <FootprintShape
            shape={item.shape}
            x={x}
            y={y}
            w={w}
            h={h}
            fill="none"
            fillOpacity={0}
            stroke={selectionColor}
            strokeWidth={SELECTION_HALO_WIDTH}
            outline={item.outline}
            rotated={item.rotated}
            scale={scale}
            deckView={{ transposed: !!deckTransposed, mirrored: !!deckMirrored }}
            detail={false}
          />
        </g>
      )}
      <FootprintShape
        shape={item.shape}
        x={x}
        y={y}
        w={w}
        h={h}
        fill={tone}
        fillOpacity={1}
        stroke={outline.stroke}
        strokeWidth={outline.strokeWidth}
        strokeDasharray={outline.strokeDasharray}
        outline={item.outline}
        rotated={item.rotated}
        scale={scale}
        deckView={{ transposed: !!deckTransposed, mirrored: !!deckMirrored }}
        pipeRowCount={pipeSpread?.rowCount ?? nestSpread?.pipesPerRow}
        pipeDivideAxis={pipeSpread?.axis ?? nestSpread?.axis}
        px={labelPx}
      />
      {(overLoadTitle || conflict) && <title>{[conflict, overLoadTitle].filter(Boolean).join(' · ')}</title>}
      {conflict && <ConflictHatch x={x} y={y} w={w} h={h} patternId="conflict-hatch" />}
      {overLoad && marksFit.overload && <OverloadBadge x={x} y={y} px={labelPx} />}
      {mergeTarget && !mergeBlocked && <MergeTargetBadge x={x} y={y} w={w} h={h} />}
      {locked && marksFit.badge && <LockBadge x={x} y={y} w={w} h={h} px={labelPx} />}
      {lashingShort && marksFit.badge && <LashingShortBadge x={x} y={y} h={h} px={labelPx} />}
      {unknownMakeup && (lashingShort ? marksFit.secondBadge : marksFit.badge) && (
        <UnknownMakeupBadge x={x} y={y} h={h} offset={lashingShort ? 16 : 0} px={labelPx} />
      )}
      {label?.kind === 'own' && label.text && (() => {
        // The number, and the name under it when it fits whole (spec 6.2).
        const fontSize = label.fontSize * labelPx
        const nameSize = NAME_FONT_SIZE * labelPx
        const name = showLabels ? label.name : undefined
        const cx = x + w / 2
        const cy = y + h / 2
        // On pipes the label stands on a white plaque, clear of their
        // hairlines and axes.
        const plaque = drawsAsPipe(item) && (
          <rect
            x={cx - (labelSize.w / 2 + 3) * labelPx}
            y={cy - (labelSize.h / 2 + 1) * labelPx}
            width={(labelSize.w + 6) * labelPx}
            height={(labelSize.h + 2) * labelPx}
            rx={4 * labelPx}
            fill="#ffffff"
            fillOpacity={0.92}
            stroke="#94a3b8"
            strokeWidth={0.6 * labelPx}
            className="pointer-events-none"
            data-pipe-plaque="true"
          />
        )
        // A halo of the cargo's tone keeps it legible over the outlines of a
        // pipe pile.
        if (!name)
          return (
            <>
              {plaque}
              <StackNumber cx={cx} cy={cy} text={label.text} fontSize={fontSize} halo={plaque ? '#ffffff' : tone} data-stack-label="own" />
            </>
          )
        const gapPx = 2 * labelPx
        const top = cy - (fontSize + gapPx + nameSize) / 2
        return (
          <>
            {plaque}
            <StackNumber cx={cx} cy={top + fontSize / 2} text={label.text} fontSize={fontSize} halo={plaque ? '#ffffff' : tone} data-stack-label="own" />
            <text
              x={cx}
              y={top + fontSize + gapPx + nameSize * 0.85}
              textAnchor="middle"
              fontSize={nameSize}
              fill={CARGO_INK}
              className="select-none pointer-events-none"
            >
              {name}
            </text>
          </>
        )
      })()}
      {/* Mixed-load marker (Round 22): a stack of more than one cargo. */}
      {mixedLoad && marksFit.mixed && <MixedLoadMarker x={x} y={y} w={w} px={labelPx} />}
      {item.rotated && marksFit.rotated && <RotatedMark x={x} y={y} w={w} px={labelPx} />}
    </g>
  )
}
