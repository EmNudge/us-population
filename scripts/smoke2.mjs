import puppeteer from 'puppeteer-core'
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--window-size=1400,900'],
})
const page = await browser.newPage()
await page.setViewport({ width: 1400, height: 900 })
const failed = []
page.on('requestfailed', r => failed.push(r.url()))
page.on('response', r => { if (r.status() >= 400) failed.push(r.status() + ' ' + r.url()) })
await page.goto('http://localhost:4173/', { waitUntil: 'networkidle0' })
await new Promise(r => setTimeout(r, 1500))

async function scrubTo(year) {
  await page.evaluate((y) => {
    const el = document.querySelector('.scrub input[type=range]')
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(el, String(y))
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }, year)
  await new Promise(r => setTimeout(r, 1200))
}

await scrubTo(1855)
const s1855 = await page.evaluate(() => ({
  year: document.querySelector('.year-display .big')?.textContent,
  events: [...document.querySelectorAll('.side.left .event-card .title')].map(e => e.textContent),
  immig: [...document.querySelectorAll('.side.right .immig-row .lbl')].map(e => e.textContent),
}))
await page.screenshot({ path: 'scripts/shot-1855.png' })

// switch to counties + go to 2020
await page.click('.controls .seg button:nth-child(2)')
await scrubTo(2020)
await new Promise(r => setTimeout(r, 1500))
const s2020 = await page.evaluate(() => ({
  year: document.querySelector('.year-display .big')?.textContent,
  events: [...document.querySelectorAll('.side.left .event-card .title')].map(e => e.textContent),
  immig: [...document.querySelectorAll('.side.right .immig-row .lbl')].map(e => e.textContent),
}))
await page.screenshot({ path: 'scripts/shot-2020-counties.png' })

await browser.close()
console.log('1855:', JSON.stringify(s1855, null, 1))
console.log('2020 counties:', JSON.stringify(s2020, null, 1))
console.log('failed/4xx requests:', failed.length ? [...new Set(failed)].join('\n') : 'NONE')
