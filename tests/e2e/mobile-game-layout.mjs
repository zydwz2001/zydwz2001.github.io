import { chromium } from '@playwright/test'

const baseUrl = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/'
const executablePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const browser = await chromium.launch({ headless: true, executablePath })
const contexts = await Promise.all([0, 1, 2].map(() => browser.newContext({ viewport: { width: 390, height: 844 } })))
const pages = await Promise.all(contexts.map((context) => context.newPage()))

try {
  const [host, playerTwo, playerThree] = pages
  await host.goto(baseUrl)
  await host.getByRole('button', { name: '创建房间' }).click()
  await host.getByText('1 / 6 人').waitFor({ timeout: 15_000 })
  const roomCode = new URL(host.url()).hash.match(/room=(\d{4})/)?.[1]
  if (!roomCode) throw new Error('创建房间后没有生成房间号')

  await playerTwo.goto(`${baseUrl}#room=${roomCode}`)
  await playerTwo.locator('#nickname').selectOption({ label: '小刘' })
  await playerTwo.getByRole('button', { name: '加入房间' }).click()
  await playerThree.goto(`${baseUrl}#room=${roomCode}`)
  await playerThree.locator('#nickname').selectOption({ label: '小李' })
  await playerThree.getByRole('button', { name: '加入房间' }).click()

  await host.getByText('3 / 6 人').waitFor({ timeout: 20_000 })
  if (process.env.MOBILE_SCREENSHOTS === '1') await host.screenshot({ path: 'mobile-waiting-3-players.png' })
  for (const page of pages) await page.getByRole('button', { name: '准备', exact: true }).click()
  await host.getByText('全员准备完成').waitFor({ timeout: 10_000 })
  await host.getByRole('button', { name: '开始游戏' }).click()
  await Promise.all(pages.map((page) => page.locator('.game-page').waitFor({ timeout: 15_000 })))

  let proposer
  for (const page of pages) {
    if (await page.getByRole('button', { name: /抓一张牌|结束行动/ }).isEnabled()) {
      proposer = page
      break
    }
  }
  if (!proposer) throw new Error('没有找到当前行动玩家')
  const playableTiles = proposer.locator('.hand-tiles .tile--button:not(:disabled)')
  for (let index = 0; index < 3; index += 1) await playableTiles.nth(index).click()
  await proposer.getByRole('button', { name: '确认出牌' }).click()
  for (const page of pages.filter((page) => page !== proposer)) {
    const approve = page.getByRole('button', { name: /语义通顺/ })
    await approve.waitFor({ timeout: 10_000 })
    await approve.click()
  }
  await host.locator('.toast.is-visible').getByText('出牌成功！').waitFor({ timeout: 10_000 })
  await host.waitForTimeout(300)

  const measurement = await host.evaluate(() => {
    const rect = (selector) => {
      const value = document.querySelector(selector)?.getBoundingClientRect()
      return value ? { top: value.top, bottom: value.bottom, height: value.height } : null
    }
    return {
      viewportHeight: window.innerHeight,
      pageHeight: document.documentElement.scrollHeight,
      status: rect('.game-status'),
      table: rect('.game-table'),
      tableCenter: rect('.table-center'),
      handDock: rect('.hand-dock'),
      toast: rect('.toast'),
    }
  })

  const gapBelowTable = measurement.handDock.top - measurement.tableCenter.bottom
  const toastCenter = (measurement.toast.top + measurement.toast.bottom) / 2
  if (gapBelowTable > 12) throw new Error(`绿色牌桌下方留白过大：${gapBelowTable}px`)
  if (Math.abs(toastCenter - measurement.viewportHeight / 2) > 1) {
    throw new Error(`Toast 没有在屏幕中间：${toastCenter}px`)
  }
  if (process.env.MOBILE_SCREENSHOTS === '1') await host.screenshot({ path: 'mobile-game-layout.png' })

  for (let action = 0; action < 3; action += 1) {
    let actionPage
    for (let attempt = 0; attempt < 30 && !actionPage; attempt += 1) {
      for (const page of pages) {
        if (await page.getByRole('button', { name: '抓一张牌' }).isEnabled()) {
          actionPage = page
          break
        }
      }
      if (!actionPage) await host.waitForTimeout(100)
    }
    if (!actionPage) throw new Error('没有找到下一位行动玩家')
    await actionPage.getByRole('button', { name: '抓一张牌' }).click()
    await actionPage.waitForFunction(() => document.querySelector('.dock-actions button')?.disabled)
  }

  await host.waitForFunction(() => !document.querySelector('.toast')?.classList.contains('is-visible'), undefined, { timeout: 4_000 })
  await host.getByRole('button', { name: '回合记录' }).click()
  await host.locator('.history-round').first().waitFor()
  await host.waitForTimeout(250)
  const roundTitles = await host.locator('.history-round h3').allTextContents()
  const actionCounts = await host.locator('.history-round').evaluateAll((rounds) => rounds.map((round) => round.querySelectorAll('.history-row').length))
  if (roundTitles[0] !== '第 2 回合' || roundTitles[1] !== '第 1 回合') {
    throw new Error(`回合分组顺序错误：${JSON.stringify(roundTitles)}`)
  }
  if (actionCounts[0] !== 1 || actionCounts[1] !== 3) {
    throw new Error(`回合内行动记录数量错误：${JSON.stringify(actionCounts)}`)
  }
  if (process.env.MOBILE_SCREENSHOTS === '1') await host.screenshot({ path: 'mobile-history-layout.png' })

  console.log(JSON.stringify({ ok: true, roomCode, gapBelowTable, toastCenter, roundTitles, actionCounts, measurement }, null, 2))
} finally {
  await browser.close()
}
