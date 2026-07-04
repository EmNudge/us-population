import puppeteer from 'puppeteer-core'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const URL = process.argv[2] || 'http://localhost:4173/'

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--window-size=1400,900'],
})
const page = await browser.newPage()
await page.setViewport({ width: 1400, height: 900 })
const errors = []
page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()) })
page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message))

await page.goto(URL, { waitUntil: 'networkidle0', timeout: 30000 })
await new Promise(r => setTimeout(r, 2500)) // let data load + rAF spin up

// Interact: start playback, wait, scrub to 1852 era conceptually by clicking play
const info = await page.evaluate(() => {
  const canvas = document.querySelector('canvas')
  const h1 = document.querySelector('.header h1')?.textContent
  const leftCard = document.querySelector('.side.left .event-card .title')?.textContent
  const immigRows = document.querySelectorAll('.side.right .immig-row').length
  const year = document.querySelector('.year-display .big')?.textContent
  return {
    hasCanvas: !!canvas,
    canvasSize: canvas ? `${canvas.width}x${canvas.height}` : null,
    h1, leftCard, immigRows, year,
  }
})

// click play, wait 3s, capture again
await page.click('.play-btn')
await new Promise(r => setTimeout(r, 3500))
const after = await page.evaluate(() => ({
  year: document.querySelector('.year-display .big')?.textContent,
  leftCard: document.querySelector('.side.left .event-card .title')?.textContent,
}))

await page.screenshot({ path: 'scripts/smoke-shot.png' })
await browser.close()

console.log('DOM info:', JSON.stringify(info, null, 2))
console.log('after ~3.5s play:', JSON.stringify(after))
console.log('errors:', errors.length ? errors.join('\n') : 'NONE')
process.exit(errors.length ? 1 : 0)
