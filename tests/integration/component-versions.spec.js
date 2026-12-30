const { test, expect } = require('@playwright/test')
const snapshot = require('../../modules/component-versions/client/history.json')

test.describe('Upstream releases @component-versions', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date(snapshot.updatedAt))
    await page.goto(process.env.TRACKER_PREVIEW || '/#/component-versions/tracker')
    await expect(page.locator('.tracker h1')).toHaveText('Upstream releases')
  })

  test('shows upstream history and separates preview builds from stable versions', async ({ page }) => {
    const table = page.locator('.tracker tbody')
    await expect(table.locator('tr')).toHaveCount(snapshot.components.length)
    await expect(page.locator('.tracker')).not.toContainText(/pickup|RHAI|Red Hat|milestone/i)
    await page.getByRole('button', { name: 'Stable', exact: true }).click()
    await expect(table.locator('.preview')).toHaveCount(0)
    await page.getByRole('button', { name: 'Pre-release', exact: true }).click()
    await expect(table.locator('.stable')).toHaveCount(0)
    const python = table.locator('tr').filter({ hasText: 'Python' })
    await python.locator('.name').click()
    const history = page.getByRole('dialog')
    for (const kind of ['Stable', 'Alpha', 'Beta', 'RC']) await expect(history).toContainText(kind)
    await expect(history.locator('.event a').first()).toHaveAttribute('href', /^https:\/\/www.python.org\/downloads\/release\//)
    await page.keyboard.press('Escape')
    await expect(history).toBeHidden()
  })

  test('filters by accelerator and category, searches history and exports only selected rows', async ({ page }) => {
    await page.getByLabel('Category', { exact: true }).selectOption('Accelerators')
    await page.getByLabel('Accelerator', { exact: true }).selectOption('AMD')
    const rows = page.locator('.tracker tbody tr')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('ROCm')
    const download = page.waitForEvent('download')
    await page.getByText('Export CSV').click()
    const stream = await (await download).createReadStream()
    let csv = ''
    for await (const chunk of stream) csv += chunk
    expect(csv.split('\r\n')).toHaveLength(2)
    expect(csv).toContain('ROCm')
    expect(csv).toContain('Estimated release UTC')
    await page.getByPlaceholder('Search component or version…').fill('unknown')
    await page.getByText('Clear filters').click()
    const old = snapshot.components.find(c => c.name === 'vLLM').releases[3]
    await page.getByPlaceholder('Search component or version…').fill('vLLM ' + old.version)
    await expect(rows).toHaveCount(1)
    await rows.click()
    await expect(page.getByRole('dialog')).toContainText(old.version)
  })

  test('displays recent releases on mobile without horizontal scrolling', async ({ page }) => {
    // The app shell reserves 260px until the user collapses the sidebar.
    if (!process.env.TRACKER_PREVIEW) await page.getByTitle('Collapse sidebar').click()
    await page.setViewportSize({ width: 375, height: 812 })
    await page.getByText('New in 7 days').click()
    const expected = snapshot.components.filter(c =>
      c.releases.some(r => Math.floor(Date.parse(snapshot.updatedAt)/86400000) - Math.floor(Date.parse(r.date)/86400000) < 7))
    await expect(page.locator('.tracker tbody tr')).toHaveCount(expected.length)
    await expect.poll(() => page.locator('.tracker .scroll').evaluate(el => el.clientWidth >= 220 && el.scrollWidth <= el.clientWidth)).toBe(true)
  })

  test('estimates by channel and preserves passed estimates', async ({ page }) => {
    const releases = [
      ['2.0.0rc1', 20], ['1.4.1', 18], ['1.4.0', 18], ['1.3.0', 14],
      ['1.2.0', 10], ['1.1.0', 8], ['1.0.0', 5],
    ].map(([version, day]) => ({
      tag_name: 'v' + version, published_at: new Date(Date.UTC(2025, 0, day)).toISOString(),
    }))
    await page.clock.setFixedTime(new Date('2025-01-21T12:00:00Z'))
    await page.route('https://api.github.com/**', route => route.fulfill({ json: releases }))
    await page.route('https://pypi.org/**', route => route.abort())
    await page.getByText('Refresh sources').click()
    await page.getByPlaceholder('Search component or version…').fill('PyTorch')
    const estimate = page.locator('.tracker tbody .estimate')
    await expect(estimate).toContainText('Jan 23, 2025')
    await expect(estimate).toContainText('In 2 days')
    await page.clock.setFixedTime(new Date(snapshot.updatedAt))
    await page.getByText('Refresh sources').click()
    await expect(estimate).toContainText('Estimate passed')
    await page.getByRole('button', { name: 'Stable', exact: true }).click()
    await expect(estimate).toContainText('Jan 22, 2025')
    await estimate.click()
    await expect(page.locator('.forecast')).toContainText('Jan 18, 2025 + 4 days')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Pre-release', exact: true }).click()
    await expect(estimate).toContainText('Insufficient history')
  })

  test('refreshes GitHub and retains the snapshot on individual failures', async ({ page }) => {
    await page.route('https://api.github.com/**', route => route.request().url().includes('/vllm-project/vllm/')
      ? route.fulfill({ json: [{ tag_name: 'v99.0.0', published_at: snapshot.updatedAt }] })
      : route.abort())
    await page.route('https://pypi.org/**', route => route.abort())
    await page.getByText('Refresh sources').click()
    await expect(page.locator('.tracker [role=status]')).toContainText('Could not update')
    await expect(page.locator('.tracker tbody')).toContainText('99.0.0')
    await expect(page.locator('.tracker tbody tr')).toHaveCount(snapshot.components.length)
  })
})
