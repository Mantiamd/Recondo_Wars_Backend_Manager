// Makes the intelligence photos (src/shared/photos.ts) from RW_2's test-runner portraits (docs/RW2_PORTRAITS_REQUEST.md):
// each rw_portrait_<face>.png in the folder given becomes resources/portraits/<face>.jpg, cropped to head and
// shoulders and printed as a black and white period file photo: grey, a little contrast, grain, a soft vignette,
// a few faint scratches and a worn white border. Each face's grain and wear are seeded by its name, so a run again
// gives the same photo. A Vietnamese face's uniform shot, rw_portrait_<face>_uniform.png, becomes <face>_uniform.jpg
// (an HVT's photo, faces.json photoLooks). The _alt shots (taken a moment later, in case of a blink) are left alone
// unless the main one is missing. Uses Electron's Chromium to draw, so it needs no image library. Run from the project folder:
//
//   npm run portraits -- "<folder with the rw_portrait_*.png files>"
//
// Framing, as shares of the screenshot (defaults fit the probe_portraits_ded2 shots, where the head sits right of
// centre: from 6% down, 94% of the height, centred at 58% across, 4:5 wide):
//   CROP_TOP=0.06 CROP_HEIGHT=0.94 CROP_CENTRE_X=0.58 npm run portraits -- <folder>
// PORTRAITS_OUT sets another output folder (default resources/portraits).
const path = require('path')

// Started with plain Node (npm run): start again in Electron. Terminals inside VS Code set ELECTRON_RUN_AS_NODE,
// which would run it as plain Node again; it is cleared.
if (!process.versions.electron || process.env.ELECTRON_RUN_AS_NODE) {
  const { spawn } = require('child_process')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(require('electron'), [__filename, ...process.argv.slice(2)], { stdio: 'inherit', env })
  child.on('close', (code) => process.exit(code ?? 1))
  return
}

const { app, BrowserWindow } = require('electron')
const fs = require('fs')

const root = path.join(__dirname, '..')
const args = process.argv.slice(process.argv.indexOf(__filename) + 1).filter((a) => !a.startsWith('--'))
const inDir = args[0] && path.resolve(args[0])
const outDir = path.resolve(process.env.PORTRAITS_OUT || path.join(root, 'resources', 'portraits'))
const facesData = JSON.parse(fs.readFileSync(path.join(root, 'src', 'shared', 'faces.json'), 'utf8'))
const faces = facesData.faces.map((f) => f.face)
// The uniform shot is wanted of every face whose people have a look in photoLooks (the Vietnamese).
const sets = new Map(Object.entries(facesData.sets).map(([id, s]) => [id, s.people]))
const lookPeople = new Set(Object.keys(facesData.photoLooks ?? {}).map((k) => k.split('.')[0]))
const looks = [...new Set(Object.values(facesData.photoLooks ?? {}))]
const portraits = facesData.faces.flatMap((f) => [f.face, ...(lookPeople.has(sets.get(f.set)) ? looks.map((l) => `${f.face}_${l}`) : [])])
const crop = { top: Number(process.env.CROP_TOP ?? 0.06), height: Number(process.env.CROP_HEIGHT ?? 0.94), centreX: Number(process.env.CROP_CENTRE_X ?? 0.58) }
const SIZE = { w: 384, h: 480 }

// Draws one photo in the page and returns it as JPEG base64.
const draw = (b64, seedText, crop, size) => `(async () => {
  let seed = 0
  for (const ch of ${JSON.stringify(seedText)}) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0
  const rand = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const img = new Image()
  img.src = 'data:image/png;base64,${b64}'
  await img.decode()
  const W = ${size.w}, H = ${size.h}, border = 18
  const pw = W - border * 2, ph = H - border * 2
  // Head and shoulders: the share of the height asked for, as wide as the photo's shape, centred where asked.
  const sh = Math.min(img.naturalHeight, img.naturalHeight * ${crop.height})
  const sw = Math.min(img.naturalWidth, sh * pw / ph)
  const sx = Math.max(0, Math.min(img.naturalWidth - sw, img.naturalWidth * ${crop.centreX} - sw / 2))
  const sy = Math.max(0, Math.min(img.naturalHeight - sh, img.naturalHeight * ${crop.top}))
  const photo = document.createElement('canvas'); photo.width = pw; photo.height = ph
  const g = photo.getContext('2d'); g.imageSmoothingQuality = 'high'
  g.drawImage(img, sx, sy, sw, sh, 0, 0, pw, ph)
  const data = g.getImageData(0, 0, pw, ph); const d = data.data
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
    const i = (y * pw + x) * 4
    let v = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255
    v = v * v * (3 - 2 * v) * 0.6 + v * 0.4                        // a little more contrast
    const dx = x / pw - 0.5, dy = y / ph - 0.5
    v *= 1 - 0.55 * Math.max(0, Math.hypot(dx, dy * 0.9) - 0.32)     // soft vignette
    v = 0.07 + v * 0.86                                              // faded blacks and whites
    v += (rand() + rand() + rand() - 1.5) * 0.07                     // grain
    const out = Math.max(0, Math.min(255, Math.round(v * 255)))
    d[i] = out; d[i + 1] = out; d[i + 2] = out
  }
  g.putImageData(data, 0, 0)
  // A few faint scratches.
  g.lineWidth = 0.7
  for (let n = 0; n < 6; n++) {
    g.strokeStyle = 'rgba(255,255,255,' + (0.08 + rand() * 0.12) + ')'
    const x = rand() * pw, y = rand() * ph, len = 20 + rand() * 90, a = rand() * Math.PI
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke()
  }
  // The print: an off-white border, a little worn at the edges.
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const p = c.getContext('2d')
  p.fillStyle = '#ece8df'; p.fillRect(0, 0, W, H)
  p.drawImage(photo, border, border)
  for (let n = 0; n < 260; n++) {
    const edge = rand() * 4 | 0, t = rand(), r = rand() * 1.6
    const x = edge === 0 ? t * W : edge === 1 ? W - rand() * 5 : edge === 2 ? t * W : rand() * 5
    const y = edge === 0 ? rand() * 5 : edge === 1 ? t * H : edge === 2 ? H - rand() * 5 : t * H
    p.fillStyle = 'rgba(120,112,100,' + (0.15 + rand() * 0.3) + ')'
    p.beginPath(); p.arc(x, y, r, 0, Math.PI * 2); p.fill()
  }
  p.strokeStyle = 'rgba(0,0,0,0.25)'; p.lineWidth = 1; p.strokeRect(border - 0.5, border - 0.5, pw + 1, ph + 1)
  return { size: [img.naturalWidth, img.naturalHeight], jpeg: c.toDataURL('image/jpeg', 0.82).split(',')[1] }
})()`

app.whenReady().then(async () => {
  try {
    if (!inDir || !fs.existsSync(inDir)) throw new Error(`Give the folder that holds the rw_portrait_*.png files${inDir ? ` (not found: ${inDir})` : ''}.`)
    fs.mkdirSync(outDir, { recursive: true })
    const files = fs.readdirSync(inDir).filter((f) => /^rw_portrait_.+\.png$/i.test(f))
    const byName = new Map(files.map((f) => [f.replace(/^rw_portrait_/i, '').replace(/\.png$/i, '').toLowerCase(), f]))
    const win = new BrowserWindow({ show: false })
    await win.loadURL('data:text/html,<html><body></body></html>')
    const made = []
    const sizes = new Set()
    for (const name of portraits) {
      const file = byName.get(name.toLowerCase()) ?? byName.get(`${name.toLowerCase()}_alt`)
      if (!file) continue
      const b64 = fs.readFileSync(path.join(inDir, file)).toString('base64')
      const result = await win.webContents.executeJavaScript(draw(b64, name, crop, SIZE))
      fs.writeFileSync(path.join(outDir, `${name}.jpg`), Buffer.from(result.jpeg, 'base64'))
      sizes.add(result.size.join('x'))
      made.push(name)
    }
    const missing = portraits.filter((f) => !made.includes(f))
    const known = new Set(portraits.flatMap((p) => [p.toLowerCase(), `${p.toLowerCase()}_alt`]))
    const unknown = [...byName.keys()].filter((k) => !known.has(k))
    console.log(`Made ${made.length} of ${portraits.length} photos in ${outDir}. Screenshot size: ${[...sizes].join(', ') || 'none'}.`)
    if (missing.length > 0) console.log(`No screenshot for: ${missing.join(', ')}`)
    if (unknown.length > 0) console.log(`Not a face in faces.json, left alone: ${unknown.join(', ')}`)
    if (made.length === 0) process.exitCode = 1
  } catch (e) {
    console.error(e instanceof Error ? e.message : e)
    process.exitCode = 1
  }
  app.quit()
})
