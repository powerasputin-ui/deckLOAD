import { test, expect, type Page } from '@playwright/test'
import { chooseFromCatalog, clearCalculation, openSection } from './helpers'

// Spec 2026-12-02: an obstacle typed in by its kind keeps cargo at its
// distance; the deck is checked against reality by someone named, and the
// check holds until the deck changes.

const commit = async (page: Page, label: string, value: string) => {
  const field = page.getByLabel(label, { exact: true })
  await field.fill(value)
  await field.press('Enter')
}

test('an obstacle typed in by kind, its keep-clear distance on the deck, the deck checked until it changes', async ({ page }) => {
  await page.goto('/')
  await clearCalculation(page)
  await openSection(page, 'Судно')

  // Typed in by figures and made a crane: it takes a crane's 0.5 m.
  await page.getByRole('group', { name: 'Нарисовать препятствие' }).getByRole('button', { name: 'Цифрами' }).click()
  await page.getByLabel('Тип «Препятствие 1»').selectOption('crane')
  await expect(page.getByLabel('Запас вокруг «Препятствие 1», м')).toHaveValue('0.5')
  await commit(page, 'От кормы «Препятствие 1», м', '5')
  await commit(page, 'От левого борта «Препятствие 1», м', '3')
  await commit(page, 'Вдоль «Препятствие 1», м', '2')
  await commit(page, 'Поперёк «Препятствие 1», м', '2')
  await commit(page, 'Высота «Препятствие 1», м', '4')
  // The drawing shows the distance round it.
  await expect(page.locator('svg [data-keep-clear]')).toHaveCount(1)

  // Laid out, cargo keeps the crane's distance: no stack's footprint
  // reaches into the light area round it.
  await chooseFromCatalog(page, 'Паллета EUR', 40)
  const stacks = page.locator('svg g[data-cargo-placement]')
  await expect(stacks).not.toHaveCount(0)
  const keepClear = (await page.locator('svg [data-keep-clear] polygon').first().boundingBox())!
  // Each stack's footprint: the largest of its rects (its number's plaque is a rect too).
  const footprints = await stacks.evaluateAll((gs) =>
    gs.map((g) => {
      const rects = Array.from(g.querySelectorAll('rect')).map((r) => r.getBoundingClientRect())
      const r = rects.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a))
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    })
  )
  expect(footprints.length).toBeGreaterThan(10)
  for (const f of footprints) {
    const overlaps =
      f.x + f.width > keepClear.x + 1 && f.x < keepClear.x + keepClear.width - 1 && f.y + f.height > keepClear.y + 1 && f.y < keepClear.y + keepClear.height - 1
    expect(overlaps).toBe(false)
  }

  // Not checked: «—», and why.
  await openSection(page, 'Проверки')
  const check = page.locator('[data-check="deck-survey"]')
  await expect(check).toHaveAttribute('data-check-status', 'none')
  await expect(check).toContainText('Не сверены с палубой')

  // Checked by the drawing, by someone named: ✓.
  await openSection(page, 'Судно')
  const survey = page.getByTestId('deck-survey')
  await survey.getByLabel('Откуда препятствия').selectOption('drawing')
  await survey.getByLabel('Кто сверил').fill('Иванов, ст. пом.')
  await survey.getByRole('button', { name: 'Сверено' }).click()
  await expect(survey.getByRole('status')).toHaveText(/^Сверены по чертежу, Иванов, ст\. пом\., \d{2}\.\d{2}\.\d{4}$/)
  await openSection(page, 'Проверки')
  await expect(check).toHaveAttribute('data-check-status', 'ok')
  // The PDF gets a sheet of the obstacles for the crew to check on board.
  await openSection(page, 'Отчёт')
  await expect(page.getByRole('list', { name: 'Листы PDF' })).toContainText('Ограничения палубы — для сверки на борту')

  // The crane is a metre higher than checked: the check no longer holds.
  await openSection(page, 'Судно')
  await commit(page, 'Высота «Препятствие 1», м', '5')
  await expect(survey.getByRole('status')).toHaveAttribute('data-survey-state', 'changed')
  await openSection(page, 'Проверки')
  await expect(check).toHaveAttribute('data-check-status', 'none')
  await expect(check).toContainText('изменена после сверки (Иванов, ст. пом.,')
})
