import { chromium } from '@playwright/test'

const baseUrl = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/'
const executablePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const browser = await chromium.launch({ headless: true, executablePath })
const results = []

try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 390, height: 700 }]) {
    const context = await browser.newContext({ viewport })
    const page = await context.newPage()
    await page.goto(baseUrl)
    await page.getByRole('button', { name: '创建房间' }).click()
    await page.getByText('1 / 6 人').waitFor({ timeout: 15_000 })

    const measurement = await page.evaluate(() => {
      const footer = document.querySelector('.waiting-footer')?.getBoundingClientRect()
      const slots = [...document.querySelectorAll('.player-slot')].map((slot) => slot.getBoundingClientRect())
      return {
        innerHeight: window.innerHeight,
        pageHeight: document.documentElement.scrollHeight,
        footerTop: footer?.top,
        footerBottom: footer?.bottom,
        slotCount: slots.length,
        visibleSlots: slots.filter((slot) => slot.top >= 0 && slot.bottom <= window.innerHeight).length,
      }
    })

    if (measurement.pageHeight > measurement.innerHeight) {
      throw new Error(`${viewport.width}x${viewport.height} 页面发生纵向滚动：${JSON.stringify(measurement)}`)
    }
    if (!measurement.footerBottom || measurement.footerBottom > measurement.innerHeight) {
      throw new Error(`${viewport.width}x${viewport.height} 底部按钮超出屏幕：${JSON.stringify(measurement)}`)
    }
    if (measurement.slotCount !== 6 || measurement.visibleSlots !== 6) {
      throw new Error(`${viewport.width}x${viewport.height} 未完整显示六个座位：${JSON.stringify(measurement)}`)
    }

    if (process.env.MOBILE_SCREENSHOTS === '1') {
      await page.screenshot({ path: `mobile-waiting-${viewport.height}.png` })
    }
    results.push({ viewport: `${viewport.width}x${viewport.height}`, ...measurement })
    await context.close()
  }

  console.log(JSON.stringify({ ok: true, results }, null, 2))
} finally {
  await browser.close()
}
