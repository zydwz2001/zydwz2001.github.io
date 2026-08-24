import { chromium } from '@playwright/test'

const baseUrl = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173/'
const clientBaseUrl = process.env.TEST_CLIENT_BASE_URL || baseUrl
const executablePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const browser = await chromium.launch({ headless: true, executablePath })
const contexts = await Promise.all([0, 1, 2].map(() => browser.newContext()))
const pages = await Promise.all(contexts.map((context) => context.newPage()))
const errors = []

for (const [index, page] of pages.entries()) {
  page.on('pageerror', (error) => errors.push(`玩家 ${index + 1}: ${error.message}`))
}

try {
  const [host, playerTwo, playerThree] = pages
  await host.goto(baseUrl)
  await host.getByRole('button', { name: '创建房间' }).click()
  await host.getByText('1 / 6 人').waitFor({ timeout: 15_000 })
  const roomCode = new URL(host.url()).hash.match(/room=(\d{4})/)?.[1]
  if (!roomCode) throw new Error('创建房间后没有生成房间号')

  await playerTwo.goto(`${clientBaseUrl}#room=${roomCode}`)
  await playerTwo.locator('#nickname').selectOption({ label: '小刘' })
  await playerTwo.getByRole('button', { name: '加入房间' }).click()

  await playerThree.goto(`${clientBaseUrl}#room=${roomCode}`)
  await playerThree.locator('#nickname').selectOption({ label: '小李' })
  await playerThree.getByRole('button', { name: '加入房间' }).click()

  await Promise.all(pages.map((page) => page.getByText('3 / 6 人').waitFor({ timeout: 20_000 })))
  for (const page of pages) await page.getByRole('button', { name: '准备', exact: true }).click()
  await host.getByText('全员准备完成').waitFor({ timeout: 10_000 })
  await playerTwo.getByRole('button', { name: '开始游戏' }).click()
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
  await host.getByText(/出牌通过|全员同意/).first().waitFor({ timeout: 10_000 })
  await host.getByText('出牌成功！').waitFor({ timeout: 10_000 })

  let rejectedProposer
  for (const page of pages) {
    if (await page.getByRole('button', { name: /抓一张牌|结束行动/ }).isEnabled()) {
      rejectedProposer = page
      break
    }
  }
  if (!rejectedProposer) throw new Error('成功出牌后没有轮转到下一名玩家')
  const nextTiles = rejectedProposer.locator('.hand-tiles .tile--button:not(:disabled)')
  for (let index = 0; index < 3; index += 1) await nextTiles.nth(index).click()
  await rejectedProposer.getByRole('button', { name: '确认出牌' }).click()
  const rejectVoters = pages.filter((page) => page !== rejectedProposer)
  await rejectVoters[0].getByRole('button', { name: /不合理/ }).click()
  await rejectedProposer.getByText(/待裁决短句/).waitFor()
  await rejectVoters[1].getByRole('button', { name: /语义通顺/ }).click()
  await rejectedProposer.getByText('出牌失败，有玩家认为句子不通顺').waitFor({ timeout: 10_000 })

  const handBefore = Number((await rejectedProposer.locator('.hand-head strong').innerText()).match(/\d+/)?.[0])
  await rejectedProposer.getByRole('button', { name: '抓一张牌' }).click()
  await rejectedProposer.getByText('你摸到了').waitFor()
  await rejectedProposer.locator('.draw-reveal').waitFor({ state: 'hidden', timeout: 4_000 })
  const handAfter = Number((await rejectedProposer.locator('.hand-head strong').innerText()).match(/\d+/)?.[0])
  if (handAfter !== handBefore + 1) throw new Error('摸牌展示结束后，新牌没有进入手牌')

  await playerTwo.reload()
  await playerTwo.locator('.game-page').waitFor({ timeout: 20_000 })
  await playerTwo.getByText(/我的手牌 \d+ 张/).waitFor()

  await host.reload()
  await host.locator('.game-page').waitFor({ timeout: 20_000 })
  await playerThree.locator('.connection-banner').waitFor({ state: 'hidden', timeout: 25_000 })

  if (errors.length) throw new Error(`浏览器脚本错误：\n${errors.join('\n')}`)
  console.log(JSON.stringify({ ok: true, roomCode, players: 3, playApproved: true, rejectionWaitedForAllVotes: true, drawRevealPassed: true, playerRefreshRecovered: true, hostRefreshRecovered: true }))
} finally {
  await browser.close()
}
