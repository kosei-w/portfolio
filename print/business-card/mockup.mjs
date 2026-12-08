// 名刺の表裏を机の上に置いた見え方（確認用のモックアップ）。node mockup.mjs <案名>  例: v1m
import sharp from '../../node_modules/sharp/lib/index.js'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = dirname(fileURLToPath(import.meta.url))
const OUT = join(DIR, 'out')
const name = process.argv[2] ?? 'v1m'

const W = 2000
const H = 1300
const CARD_W = 820 // 91mm 相当

/** 塗り足しを落とした仕上がりの画像 */
async function trimmed(file) {
  const m = await sharp(file).metadata()
  const b = Math.round((m.width * 3) / 97)
  return sharp(file).extract({ left: b, top: b, width: m.width - 2 * b, height: m.height - 2 * b }).resize({ width: CARD_W }).toBuffer()
}

/** 回転させたカードと、その下に落ちる柔らかい影 */
async function placed(buf, angle) {
  const card = await sharp(buf).rotate(angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()
  const meta = await sharp(card).metadata()
  const shadow = await sharp({ create: { width: meta.width, height: meta.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: await sharp(card).ensureAlpha().modulate({ brightness: 0 }).toBuffer(), blend: 'over' }])
    .png()
    .toBuffer()
  const blurred = await sharp(shadow).extend({ top: 40, bottom: 40, left: 40, right: 40, background: { r: 0, g: 0, b: 0, alpha: 0 } }).blur(18).linear(0.55, 0).png().toBuffer()
  return { card, shadow: blurred, w: meta.width, h: meta.height }
}

// 机：明るめのグレーに細かい粒子（黒い名刺が沈まないように地は明るく）
const noise = Buffer.alloc(W * H)
for (let i = 0; i < noise.length; i++) noise[i] = 168 + Math.floor(Math.random() * 14)
const desk = await sharp(noise, { raw: { width: W, height: H, channels: 1 } }).blur(0.6).toColourspace('srgb').png().toBuffer()

const back = await placed(await trimmed(join(OUT, `${name}-back.png`)), 6)
const front = await placed(await trimmed(join(OUT, `${name}-front.png`)), -5)

await sharp(desk)
  .composite([
    // 裏は右上（QRが見えるように）、表は左下で手前に重ねる
    { input: back.shadow, left: 1020 - 40 + 14, top: 170 - 40 + 26 },
    { input: back.card, left: 1020, top: 170 },
    { input: front.shadow, left: 150 - 40 + 14, top: 470 - 40 + 26 },
    { input: front.card, left: 150, top: 470 },
  ])
  .jpeg({ quality: 90 })
  .toFile(join(OUT, `${name}-mockup.jpg`))
console.log('done', name)
