import { test, expect, type Page } from '@playwright/test'
import { armCargo, chooseFromCatalog, clearCalculation, openSection, setCargoTotal } from './helpers'

// Spec 2026-12-02 §5: a crane given its load chart — the load at each
// radius — and its rigging. Cargo goes only where a crane lifts it; one no
// crane lifts says so, with the figures; «Проверки» judges every stack.

const commit = async (page: Page, label: string, value: string) => {
  const field = page.getByLabel(label, { exact: true })
  await field.fill(value)
  await field.press('Enter')
}

test('a crane\'s chart pasted in: its reach drawn, a container stood within it, one too heavy for it left off with the figures', async ({ page }) => {
  await page.goto('/')
  await clearCalculation(page)
  await openSection(page, 'Судно')

  // A crane typed in by figures: 2 × 2 m, 9 m from the stern, 3 m from port
  // on the 8 × 20 m deck — its axis 10 m from the stern, 4 m from port.
  await page.getByRole('group', { name: 'Нарисовать препятствие' }).getByRole('button', { name: 'Цифрами' }).click()
  await page.getByLabel('Тип «Препятствие 1»').selectOption('crane')
  await commit(page, 'Вдоль «Препятствие 1», м', '2')
  await commit(page, 'Поперёк «Препятствие 1», м', '2')
  await commit(page, 'От кормы «Препятствие 1», м', '9')
  await commit(page, 'От левого борта «Препятствие 1», м', '3')

  // Its chart pasted from the crane's table, its rigging typed in.
  const chart = page.locator('[data-crane-chart]')
  await chart.getByRole('button', { name: 'Вставить текстом' }).click()
  await chart.getByLabel('Грузоподъёмность «Препятствие 1»: текст для вставки').fill('3\t2\n6\t2\n12\t0,5')
  await chart.getByRole('button', { name: 'Вставить', exact: true }).click()
  await expect(chart.getByRole('table', { name: 'Грузоподъёмность «Препятствие 1»' }).locator('tbody tr')).toHaveCount(3)
  await commit(page, 'Вес такелажа «Препятствие 1», т', '0,5')

  // Its reach on the plan, with what it lifts there.
  await expect(page.locator('svg [data-crane-reach]')).toContainText('Препятствие 1 · 2 т на 3 м … 0.5 т на 12 м')

  // A 2.2 t container with 0.5 t of rigging is 2.7 t on the hook: more than
  // the crane's 2 t anywhere — it stands nowhere, and says why.
  await chooseFromCatalog(page, 'Контейнер 20ft')
  const stacks = page.locator('svg g[data-cargo-placement]')
  await expect(stacks).toHaveCount(0)
  await openSection(page, 'Проверки')
  const capacity = page.locator('[data-check="capacity"]')
  await capacity.getByRole('button').first().click()
  await expect(capacity).toContainText('«Контейнер 20ft»: кран не поднимет: подъём 2.7 т, наибольшая грузоподъёмность 2 т (1 ед.)')

  // Armed to be placed by hand, the plan says so before any click on the
  // deck; armed again, it is put down.
  await armCargo(page, 'Контейнер 20ft')
  await expect(page.locator('svg [data-crane-lift-ring]')).toHaveText('подъём 2.7 т — не поднимет')
  await page.getByRole('button', { name: 'Поставить «Контейнер 20ft»', exact: true }).click()
  await expect(page.getByTestId('stamp-hint')).toHaveCount(0)
  await expect(page.locator('svg [data-crane-lift-ring]')).toHaveCount(0)

  // 4 t from 3 m out to 6 m: it stands — that far from the crane's axis,
  // though every free corner of the deck is further off and the deck by
  // the crane nearer.
  await openSection(page, 'Судно')
  await commit(page, 'Грузоподъёмность, строка 1', '4')
  await commit(page, 'Грузоподъёмность, строка 2', '4')
  await expect(stacks).toHaveCount(1)
  const crane = await page.locator('svg [data-crane-reach] circle').first().boundingBox()
  const box = await stacks.first().locator('rect').first().boundingBox()
  expect(crane && box).toBeTruthy()
  const pxPerM = crane!.width / 2 / 12
  const dx = box!.x + box!.width / 2 - (crane!.x + crane!.width / 2)
  const dy = box!.y + box!.height / 2 - (crane!.y + crane!.height / 2)
  const radius = Math.hypot(dx, dy) / pxPerM
  expect(radius).toBeGreaterThanOrEqual(2.95)
  expect(radius).toBeLessThanOrEqual(6.05)

  await openSection(page, 'Проверки')
  const cranes = page.locator('[data-check="cranes"]')
  await expect(cranes).toHaveAttribute('data-check-status', 'ok')
  await expect(cranes).toContainText('Все штабели в грузоподъёмности кранов')

  // One more placed by hand — in «Ручной», where every unit is the user's:
  // the round where the crane lifts it, with the rigging, drawn on the deck.
  await page.getByRole('radio', { name: 'Ручной' }).click()
  await expect(page.getByRole('radio', { name: 'Ручной' })).toHaveAttribute('aria-checked', 'true')
  await setCargoTotal(page, 'Контейнер 20ft', '2')
  await armCargo(page, 'Контейнер 20ft')
  await expect(page.locator('svg [data-crane-lift-ring]')).toContainText('подъём 2.7 т — 3–6 м')
})
