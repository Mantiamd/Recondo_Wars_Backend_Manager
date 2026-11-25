// Makes the app icon (resources/icon.ico, resources/icon.png) and the players' board page icon (src/web/favicon.png)
// from the Recondo Wars emblem, using Electron's Chromium to decode the WebP and draw each size. The lettering under
// the figure is left out (KEEP: the share of the image's height kept from the top), since it cannot be read at icon
// sizes. Run from the project folder:
//
//   set KEEP=0.80 && npx electron scripts/make-icons.cjs art/logos/recondo-wars-original.webp .
//
// (In Git Bash: KEEP=0.80 npx electron scripts/make-icons.cjs art/logos/recondo-wars-original.webp .)
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

const [src, outDir] = process.argv.slice(-2).map((p) => path.resolve(p))
const SIZES = [16, 24, 32, 48, 64, 128, 256, 512]

function ico(pngs) {
  // PNG entries inside an ICO container (Windows Vista and later), smallest first.
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(pngs.length, 4)
  const entries = []
  let offset = 6 + 16 * pngs.length
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16)
    e.writeUInt8(size >= 256 ? 0 : size, 0)
    e.writeUInt8(size >= 256 ? 0 : size, 1)
    e.writeUInt8(0, 2)
    e.writeUInt8(0, 3)
    e.writeUInt16LE(1, 4)
    e.writeUInt16LE(32, 6)
    e.writeUInt32LE(data.length, 8)
    e.writeUInt32LE(offset, 12)
    offset += data.length
    entries.push(e)
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)])
}

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({ show: false })
    await win.loadURL('data:text/html,<html><body></body></html>')
    const b64 = fs.readFileSync(src).toString('base64')
    const result = await win.webContents.executeJavaScript(`(async () => {
      const img = new Image()
      img.src = 'data:image/webp;base64,${b64}'
      await img.decode()
      // Trim the transparent margin.
      const c = document.createElement('canvas')
      c.width = img.naturalWidth; c.height = img.naturalHeight
      const g = c.getContext('2d'); g.drawImage(img, 0, 0)
      // Leave out the lettering under the figure: keep only the top part of the image.
      const keep = Math.round(c.height * ${Number(process.env.KEEP || 1)})
      g.clearRect(0, keep, c.width, c.height - keep)
      const d = g.getImageData(0, 0, c.width, c.height).data
      let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y }
      const w = x1 - x0 + 1, h = y1 - y0 + 1
      // Square, centred, a small margin so it does not touch the edges.
      const side = Math.ceil(Math.max(w, h) * 1.04)
      const sq = document.createElement('canvas'); sq.width = sq.height = side
      sq.getContext('2d').drawImage(c, x0, y0, w, h, Math.round((side - w) / 2), Math.round((side - h) / 2), w, h)
      const out = {}
      for (const size of ${JSON.stringify(SIZES)}) {
        // Halve step by step for clean small sizes.
        let cur = sq
        while (cur.width / 2 >= size) {
          const n = document.createElement('canvas'); n.width = n.height = Math.round(cur.width / 2)
          const ng = n.getContext('2d'); ng.imageSmoothingQuality = 'high'; ng.drawImage(cur, 0, 0, n.width, n.height)
          cur = n
        }
        const f = document.createElement('canvas'); f.width = f.height = size
        const fg = f.getContext('2d'); fg.imageSmoothingQuality = 'high'; fg.drawImage(cur, 0, 0, size, size)
        out[size] = f.toDataURL('image/png').split(',')[1]
      }
      return { natural: [img.naturalWidth, img.naturalHeight], trimmed: [w, h], side, out }
    })()`)
    console.log('source', result.natural, 'trimmed', result.trimmed, 'square', result.side)
    const png = (size) => Buffer.from(result.out[size], 'base64')
    fs.writeFileSync(path.join(outDir, 'resources', 'icon.ico'), ico([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, data: png(size) }))))
    fs.writeFileSync(path.join(outDir, 'resources', 'icon.png'), png(512))
    fs.writeFileSync(path.join(outDir, 'src', 'web', 'favicon.png'), png(64))
    console.log('written to', outDir)
  } catch (e) {
    console.error(e)
    process.exitCode = 1
  }
  app.quit()
})
