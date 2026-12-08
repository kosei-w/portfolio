// 案を「表｜裏」の行で縦に並べた比較シート（塗り足しは落とす）。node sheet.mjs <出力名> <案名...>
import sharp from '../../node_modules/sharp/lib/index.js'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'out')
const [outName, ...names] = process.argv.slice(2)
const CW = 910 // 91mm を 10px/mm で
const CH = 550
const GAP = 40
const LABEL = 44

async function trimmed(file) {
  const m = await sharp(file).metadata()
  const b = Math.round((m.width * 3) / 97)
  return sharp(file).extract({ left: b, top: b, width: m.width - 2 * b, height: m.height - 2 * b }).resize({ width: CW, height: CH }).toBuffer()
}

const W = GAP * 3 + CW * 2
const H = GAP + names.length * (LABEL + CH + GAP)
const layers = []
for (const [i, n] of names.entries()) {
  const top = GAP + i * (LABEL + CH + GAP)
  layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${LABEL}"><text x="${GAP}" y="28" font-family="Helvetica" font-size="22" fill="#333">${n}</text></svg>`), left: 0, top })
  layers.push({ input: await trimmed(join(OUT, `${n}-front.png`)), left: GAP, top: top + LABEL })
  layers.push({ input: await trimmed(join(OUT, `${n}-back.png`)), left: GAP * 2 + CW, top: top + LABEL })
}
await sharp({ create: { width: W, height: H, channels: 3, background: '#d8d8d6' } }).composite(layers).jpeg({ quality: 90 }).toFile(join(OUT, `${outName}.jpg`))
console.log('done', outName)
