// Makes the app icons from build/icon.svg (the "Grille" logo) :
//   build/icon.png   1024 px, Windows / Linux window + Linux AppImage
//   build/icon.ico   16..256 px, the Windows exe and installer
//   build/icon.icns  16..1024 px, the macOS app, on Apple's icon grid
// Each size is drawn from the SVG itself (crisp at 16 px), by Electron's own
// renderer, so no other tool is needed. Run : npm run icons

const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

const DIR = __dirname
const SVG = fs.readFileSync(path.join(DIR, 'icon.svg'), 'utf8')

// How much of the square the tile fills. Windows / Linux : nearly all of it,
// as other app icons there. macOS : Apple's grid (an 824 px body on 1024).
const FULL = 0.94
const APPLE = 824 / 1024

async function render(win, size, fill) {
  const url = await win.webContents.executeJavaScript(`(async () => {
    const img = new Image()
    img.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(SVG).toString('base64'))}
    await img.decode()
    const c = document.createElement('canvas')
    c.width = c.height = ${size}
    const g = c.getContext('2d')
    const s = ${size} * ${fill}
    const o = (${size} - s) / 2
    g.drawImage(img, o, o, s, s)
    return c.toDataURL('image/png')
  })()`)
  return Buffer.from(url.split(',')[1], 'base64')
}

// ICO with PNG entries (Windows Vista and later)
function ico(entries) {
  const head = Buffer.alloc(6)
  head.writeUInt16LE(0, 0)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(entries.length, 4)
  const dir = Buffer.alloc(16 * entries.length)
  let offset = 6 + dir.length
  entries.forEach(({ size, png }, i) => {
    const e = i * 16
    dir.writeUInt8(size >= 256 ? 0 : size, e)
    dir.writeUInt8(size >= 256 ? 0 : size, e + 1)
    dir.writeUInt8(0, e + 2)
    dir.writeUInt8(0, e + 3)
    dir.writeUInt16LE(1, e + 4)
    dir.writeUInt16LE(32, e + 6)
    dir.writeUInt32LE(png.length, e + 8)
    dir.writeUInt32LE(offset, e + 12)
    offset += png.length
  })
  return Buffer.concat([head, dir, ...entries.map((x) => x.png)])
}

// ICNS with PNG entries
function icns(entries) {
  const parts = entries.map(({ type, png }) => {
    const h = Buffer.alloc(8)
    h.write(type, 0, 'ascii')
    h.writeUInt32BE(png.length + 8, 4)
    return Buffer.concat([h, png])
  })
  const body = Buffer.concat(parts)
  const h = Buffer.alloc(8)
  h.write('icns', 0, 'ascii')
  h.writeUInt32BE(body.length + 8, 4)
  return Buffer.concat([h, body])
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 200, height: 200 })
  await win.loadURL('data:text/html,<html><body></body></html>')

  fs.writeFileSync(path.join(DIR, 'icon.png'), await render(win, 1024, FULL))

  const icoSizes = [16, 24, 32, 48, 64, 128, 256]
  const icoEntries = []
  for (const size of icoSizes) icoEntries.push({ size, png: await render(win, size, FULL) })
  fs.writeFileSync(path.join(DIR, 'icon.ico'), ico(icoEntries))

  const icnsTypes = [
    ['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024],
    ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512]
  ]
  const icnsEntries = []
  for (const [type, size] of icnsTypes) icnsEntries.push({ type, png: await render(win, size, APPLE) })
  fs.writeFileSync(path.join(DIR, 'icon.icns'), icns(icnsEntries))

  console.log('icons written to', DIR)
  app.quit()
})
