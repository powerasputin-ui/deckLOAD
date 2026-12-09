import { test, expect, type Locator, type Page } from '@playwright/test'
import { chooseFromCatalog, clearCalculation, inspector, openSection, unitsCount } from './helpers'

// Spec 2026-12-09: an obstacle over the deck — a walkway, a boom at rest —
// takes no deck: cargo stands under it no higher than the room under it, and
// with no room given the deck isn't checked green.

const commit = async (page: Page, label: string, value: string) => {
  const field = page.getByLabel(label, { exact: true })
  await field.fill(value)
  await field.press('Enter')
}

test('a walkway over the whole deck: the room asked for, a container higher than it stands nowhere and says why, under more room it stands', async ({ page }) => {
  await page.goto('/')
  await clearCalculation(page)
  await openSection(page, 'Судно')

  // Typed in by figures, made «Над палубой»: it asks for the room under it,
  // and no distance round it.
  await page.getByRole('group', { name: 'Нарисовать препятствие' }).getByRole('button', { name: 'Цифрами' }).click()
  await page.getByLabel('Тип «Препятствие 1»').selectOption('overhead')
  await expect(page.getByLabel('Запас вокруг «Препятствие 1», м', { exact: true })).toHaveCount(0)
  await commit(page, 'Вдоль «Препятствие 1», м', '20')
  await commit(page, 'Поперёк «Препятствие 1», м', '8')

  // Checked against the drawing, but with no room under it given: no ✓.
  const survey = page.getByTestId('deck-survey')
  await survey.getByLabel('Откуда препятствия').selectOption('drawing')
  await survey.getByLabel('Кто сверил').fill('Иванов')
  await survey.getByRole('button', { name: 'Сверено' }).click()
  await chooseFromCatalog(page, 'Контейнер 20ft')
  const stacks = page.locator('svg g[data-cargo-placement]')
  // Nothing holds it yet: it stands under the walkway.
  await expect(stacks).toHaveCount(1)
  await openSection(page, 'Проверки')
  const deckCheck = page.locator('[data-check="deck-survey"]')
  await expect(deckCheck).toHaveAttribute('data-check-status', 'warn')
  await expect(deckCheck).toContainText('Не задан просвет под «Препятствие 1»')

  // 2 m under it: the 2.59 m container stands nowhere, and says why.
  await openSection(page, 'Судно')
  await commit(page, 'Просвет под «Препятствие 1», м', '2')
  await expect(page.locator('svg [data-overhead-zone]')).toContainText('Препятствие 1 · просвет 2 м')
  await expect(stacks).toHaveCount(0)
  await openSection(page, 'Проверки')
  const capacity = page.locator('[data-check="capacity"]')
  await capacity.getByRole('button').first().click()
  await expect(capacity).toContainText('«Контейнер 20ft»: выше просвета под «Препятствие 1» (1 ед.)')

  // 3 m under it: it stands.
  await openSection(page, 'Судно')
  await commit(page, 'Просвет под «Препятствие 1», м', '3')
  await expect(stacks).toHaveCount(1)
})

// A walkway 2 m along, across the whole deck, 1.5 m of room under it. Under
// it, three pipe stacks fixed 1 m high (4 × 0.25 m); beyond it, a box stack
// fixed 2 m high (2 × 1 m), clear of it — turned where it stands, it would
// reach 0.5 m under it.
const UNDER_WALKWAY = {
  id: 'walkway',
  name: 'Мосток',
  createdAt: 0,
  updatedAt: 0,
  deck: {
    width: 8,
    length: 20,
    unit: 'm',
    gap: 0.1,
    boardOffset: 0.2,
    clearance: 6,
    restrictionZones: [{ id: 'w', name: 'Мосток', shapeType: 'rect', x: 0, y: 10, width: 8, length: 2, kind: 'overhead', height: 1.5 }],
  },
  items: [
    { id: 'a', name: 'Труба А', width: 9.5, length: 0.25, height: 0.25, quantity: 4, color: '#57534e', allowRotation: true, weight: 700, shape: 'cylinder' },
    { id: 'b', name: 'Труба Б', width: 9.5, length: 0.25, height: 0.25, quantity: 8, color: '#334155', allowRotation: true, weight: 700, shape: 'cylinder' },
    { id: 'box', name: 'Ящик', width: 3, length: 1, height: 1, quantity: 2, color: '#0f766e', allowRotation: true, weight: 500 },
  ],
  manualPlacements: [],
  pinnedPlacementsByTrip: {
    0: [
      { id: 'pa', itemId: 'a', name: 'Труба А', x: 0.5, y: 2, width: 0.5, length: 9.5, layers: 4, rotated: true, color: '#57534e', weight: 700, locked: true },
      { id: 'pb', itemId: 'b', name: 'Труба Б', x: 2, y: 2, width: 0.5, length: 9.5, layers: 4, rotated: true, color: '#334155', weight: 700, locked: true },
      { id: 'pb2', itemId: 'b', name: 'Труба Б', x: 3.5, y: 2, width: 0.5, length: 9.5, layers: 4, rotated: true, color: '#334155', weight: 700, locked: true },
      { id: 'pbox', itemId: 'box', name: 'Ящик', x: 4.5, y: 12.5, width: 3, length: 1, layers: 2, rotated: false, color: '#0f766e', weight: 500, locked: true },
    ],
  },
  separationRules: [],
  mode: 'auto',
  sortStrategy: 'area-desc',
  globalRotation: true,
  showFreeSpace: true,
  showGrid: true,
  showLabels: true,
  showCargoContents: true,
}

// The active calculation as saved, once the autosave has settled.
async function saved(page: Page) {
  await page.waitForTimeout(600)
  return page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('deckload-projects') ?? 'null')
    return data?.projects?.find((p: { id: string }) => p.id === data.activeId)
  })
}

// A stack's box once it has stopped moving.
async function settledBox(stack: Locator) {
  const page = stack.page()
  let prev = await stack.boundingBox()
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(50)
    const box = await stack.boundingBox()
    if (box && prev && box.x === prev.x && box.y === prev.y && box.width === prev.width && box.height === prev.height) return box
    prev = box
  }
  throw new Error('the stack kept moving')
}

test('under a walkway, a merge and a turn that would stand higher than the room under it are refused, and say why', async ({ page }) => {
  await page.addInitScript((project) => {
    if (sessionStorage.getItem('seeded')) return
    sessionStorage.setItem('seeded', '1')
    localStorage.setItem('deckload-projects', JSON.stringify({ activeId: project.id, projects: [project] }))
  }, UNDER_WALKWAY)
  await page.goto('/')
  await expect(unitsCount(page)).toHaveText(/14\/14 ед\./)
  const deck = page.locator('svg[data-deck-plan]')
  const stacks = deck.locator('g[data-cargo-placement]')
  await expect(stacks).toHaveCount(4)

  // Pipe Б dragged onto pipe А under the walkway: 2 m together, over 1.5 m.
  const a = await settledBox(deck.locator('g[data-cargo-name="Труба А"]'))
  const b = await settledBox(deck.locator('g[data-cargo-name="Труба Б"]').first())
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2, { steps: 10 })
  await expect(deck.locator('[data-merge-preview]')).toContainText('Выше просвета под «Мосток»')
  await page.mouse.up()
  await expect(stacks).toHaveCount(4)

  // The box turned where it stands would reach under the walkway: refused.
  const box = deck.locator('g[data-cargo-name="Ящик"]')
  await expect(async () => {
    await box.click({ force: true })
    await expect(inspector(page)).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 10000 })
  await inspector(page).getByRole('button', { name: 'Повернуть' }).click()
  await expect(page.getByText(/Невозможно повернуть — выше просвета под «Мосток»/)).toBeVisible()
  const pins = (await saved(page)).pinnedPlacementsByTrip['0']
  expect(pins.find((p: { id: string }) => p.id === 'pbox').rotated).toBe(false)
  expect(pins.find((p: { id: string }) => p.id === 'pa').layers).toBe(4)
})
