// 名刺（91×55mm、塗り足し3mm）を HTML で組み、Chrome で PNG（確認用）と PDF（入稿用）に書き出す
//   node build.mjs
//
// 世界観はポートフォリオと同じ：霧のグラファイト地に白、強い色は「夜明けのオレンジ」1か所だけ。
// 数値は全部 5mm の余白モジュール（半分は2.5mm）から取る。文字サイズは名刺の定石表（氏名10〜18pt・連絡先6〜7pt）から。
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bustFrame, portraitSvg } from './portrait.mjs'

const DIR = dirname(fileURLToPath(import.meta.url))
const OUT = join(DIR, 'out')
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

// ── 内容（電話番号は仮。決まったらここだけ差し替える） ──
const CONTENT = {
  nameJa: '出塚 航世', // 姓と名の間は半角スペース
  nameEn: 'Kosei Idezuka',
  statement: ['Pioneering,', 'in progress.'],
  activities: ['飲食店のMEO・GEO支援', 'ギフトショップ 共同経営', 'スタートアップメディア運営'],
  email: 'Kosei.idezuka@navislab.jp',
  phone: '000-0000-0000',
}

// ── 寸法（mm） ──
const BLEED = 3
const M = 5 // 余白モジュール。外周の安全域もこれ
const QR = 14 // 29セル → 1セル0.48mm（印刷の下限0.4mm以上）

// QRは暗い地に白で刷る（反転）。読み取りは書き出し後に600dpiで検証する
const qrSvg = readFileSync(join(DIR, 'qr.svg'), 'utf8')
  .replace(/<\?xml[^>]*>|<!DOCTYPE[^>]*>/g, '')
  .replace('<path fill="#ffffff" d="M0 0h29v29H0z"/>', '')
  .replace('stroke="#000000"', 'stroke="rgba(255,255,255,0.92)"')

const pt = (n) => `${(n * 0.3528).toFixed(3)}mm` // 1pt = 0.3528mm

const fonts = `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500&family=Geist+Mono:wght@400;500&family=Zen+Kaku+Gothic+New:wght@400;500&display=block" rel="stylesheet">`

const base = (w, h) => `
  @page { size: ${w + BLEED * 2}mm ${h + BLEED * 2}mm; margin: 0 }
  * { margin: 0; padding: 0; box-sizing: border-box }
  html, body { width: ${w + BLEED * 2}mm; height: ${h + BLEED * 2}mm; background: #0c0d0f; -webkit-print-color-adjust: exact; print-color-adjust: exact }
  /* 仕上がり線の内側（塗り足しの分だけずらした座標系）。中の数値は全部「仕上がり線から」 */
  .trim { position: absolute; left: ${BLEED}mm; top: ${BLEED}mm; width: ${w}mm; height: ${h}mm }
  .card { position: relative; width: 100%; height: 100%; overflow: hidden; background: #0c0d0f; color: rgba(255,255,255,0.88) }
  .ja { font-family: 'Zen Kaku Gothic New', sans-serif }
  .en { font-family: 'Geist', sans-serif }
  .mono { font-family: 'Geist Mono', ui-monospace, monospace }
  .ink2 { color: rgba(255,255,255,0.72) }
  .ink3 { color: rgba(255,255,255,0.5) }
  /* 夜明けの地平線。名刺で唯一の色。線なので紙端まで断ち落とす */
  .horizon { position: absolute; left: -${BLEED}mm; right: -${BLEED}mm; height: 0.3mm; background: #ff7a3d }
  .qr { position: absolute; width: ${QR}mm; height: ${QR}mm }
  .qr svg { width: 100%; height: 100%; display: block }
`

// under: 塗り足しを含むページ全面に敷く層（星空・地平線）。仕上がり線で切れても紙端まで続くように、.card の外に置く
const page = (w, h, css, body, under = '') => `<!doctype html><html lang="ja"><head><meta charset="utf-8">${fonts}
<style>${base(w, h)}${css}${under ? '.card { background: transparent }' : ''}</style></head><body>${under}<div class="trim"><div class="card">${body}</div></div></body></html>`

/** mulberry32。毎回同じ星空になるよう、乱数はシード固定 */
function createRandom(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 正規分布（Box-Muller）。天の川の帯の太さに使う */
const gauss = (rand) => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand())

const DOT_MIN = 0.12 // 星の直径の下限（印刷の線幅下限0.1mmより上）

/**
 * 地平線から上の夜空（ページ座標・塗り足し込み）。
 * horizon: 地平線の高さ（ページ上端からmm）
 * avoid: 文字の下は星を間引く矩形 [x1, y1, x2, y2]
 * milkyWay: 天の川の帯 { from: [x, y], to: [x, y] } または null
 */
function sky({ w, h, horizon, avoid, milkyWay, seed = 20261013 }) {
  const PW = w + BLEED * 2
  const PH = h + BLEED * 2
  const rand = createRandom(seed)
  const dots = []
  const inAvoid = (x, y) => x > avoid[0] && x < avoid[2] && y > avoid[1] && y < avoid[3]
  // 地平線に近いほど空が明るむので、星を薄くする（地平線の8mm上から）
  const fade = (y) => Math.min(1, Math.max(0.15, (horizon - y) / 8))
  const push = (x, y, r, o) => {
    if (y > horizon - 0.6 || x < -1 || x > PW + 1) return
    if (inAvoid(x, y) && rand() < 0.92) return
    dots.push(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${r.toFixed(3)}" fill="#fff" fill-opacity="${(o * fade(y)).toFixed(2)}"/>`)
  }
  // 全体にまばらな星
  for (let i = 0; i < 240; i++) {
    const big = rand()
    push(rand() * PW, rand() * horizon, DOT_MIN / 2 + big ** 3 * 0.17, 0.25 + big * 0.6)
  }
  let glow = ''
  if (milkyWay) {
    const [[x1, y1], [x2, y2]] = [milkyWay.from, milkyWay.to]
    const len = Math.hypot(x2 - x1, y2 - y1)
    const nx = -(y2 - y1) / len
    const ny = (x2 - x1) / len
    // 帯の中に細かい星を密に（帯の中心ほど濃い）
    for (let i = 0; i < 620; i++) {
      const t = rand()
      const d = gauss(rand) * 3.2
      push(x1 + (x2 - x1) * t + nx * d, y1 + (y2 - y1) * t + ny * d, DOT_MIN / 2 + rand() ** 4 * 0.08, 0.18 + rand() * 0.45)
    }
    // 帯そのもののうっすらした光（ぼかした楕円を帯に沿って並べる）
    const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI
    for (let i = 0; i <= 6; i++) {
      const t = i / 6
      glow += `<ellipse cx="${(x1 + (x2 - x1) * t).toFixed(1)}" cy="${(y1 + (y2 - y1) * t).toFixed(1)}" rx="9" ry="3.6" transform="rotate(${angle.toFixed(1)} ${(x1 + (x2 - x1) * t).toFixed(1)} ${(y1 + (y2 - y1) * t).toFixed(1)})" fill="#fff" fill-opacity="0.05" filter="url(#soft)"/>`
    }
  }
  return `<svg class="sky" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PW} ${PH}" width="${PW}mm" height="${PH}mm" style="position:absolute;left:0;top:0">
    <defs>
      <filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.2"/></filter>
      <linearGradient id="dawn" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stop-color="#ff7a3d" stop-opacity="0"/>
        <stop offset="0.7" stop-color="#ff7a3d" stop-opacity="0.12"/>
        <stop offset="1" stop-color="#ff9a66" stop-opacity="0.5"/>
      </linearGradient>
    </defs>
    ${glow}${dots.join('')}
    <!-- 夜明け：地平線のすぐ上だけ、ほんのり明るむ。色はこの1か所だけ -->
    <rect x="0" y="${horizon - 3}" width="${PW}" height="3" fill="url(#dawn)"/>
    <rect x="0" y="${horizon}" width="${PW}" height="0.3" fill="#ff7a3d"/>
  </svg>`
}

const statementLines = CONTENT.statement.map((l) => `<span>${l}</span>`).join('<br>')
const activityList = CONTENT.activities.map((a) => `<li>${a}</li>`).join('')

// ═══ 案1：横・表はステートメント＋地平線、裏は左に情報・右下にQR ═══
const W = 91
const H = 55
const v1 = {
  front: page(W, H, `
    /* 地平線は上から35mm（5mmモジュール×7）。空と地面を 7:4 に分ける */
    .horizon { top: 35mm }
    /* ステートメントは地平線の上5mm（1モジュール）に下端をそろえる。名刺で一番大きい要素 */
    .st { position: absolute; left: ${M}mm; bottom: ${H - 35 + M}mm; font-size: ${pt(24)}; line-height: 0.98; letter-spacing: -0.045em; font-weight: 500 }
    /* 地面の左下に、名前の欧文だけ小さく（裏の主役と重ねないよう和名は出さない） */
    .sig { position: absolute; left: ${M}mm; bottom: ${M}mm; font-size: ${pt(6.5)}; letter-spacing: 0.24em }
  `, `<p class="st en">${statementLines}</p><div class="horizon"></div><p class="sig mono ink3">KOSEI IDEZUKA</p>`),
  back: page(W, H, `
    .name { position: absolute; left: ${M}mm; top: ${M}mm }
    .name .j { font-size: ${pt(13)}; font-weight: 500; letter-spacing: 0.08em; line-height: 1.2 }
    .name .e { margin-top: 1.2mm; font-size: ${pt(7.5)}; letter-spacing: 0.02em }
    /* 活動は名前の下2モジュール（10mm）から。行間1.5 */
    .act { position: absolute; left: ${M}mm; top: ${M * 4}mm; list-style: none; font-size: ${pt(7)}; line-height: 1.55; letter-spacing: 0.04em }
    /* 連絡先は下端の安全域にそろえる。英数字は和文より+1ptの考え方で7pt */
    .contact { position: absolute; left: ${M}mm; bottom: ${M}mm; font-size: ${pt(7)}; line-height: 1.5; letter-spacing: 0.02em }
    .qr { right: ${M}mm; bottom: ${M}mm }
    .qr-label { position: absolute; right: ${M}mm; bottom: ${M + QR + 1.5}mm; width: ${QR}mm; text-align: center; font-size: ${pt(6)}; letter-spacing: 0.2em }
  `, `<div class="name"><p class="j ja">${CONTENT.nameJa}</p><p class="e en ink2">${CONTENT.nameEn}</p></div>
      <ul class="act ja ink2">${activityList}</ul>
      <p class="contact mono ink2">${CONTENT.email}<br>${CONTENT.phone}</p>
      <p class="qr-label mono ink3">PORTFOLIO</p><div class="qr">${qrSvg}</div>`),
}

// ═══ 案2：縦（55×91）・空を高く取り、ステートメントは地平線の上。裏は上から積む ═══
const VW = 55
const VH = 91
const v2 = {
  front: page(VW, VH, `
    /* 地平線は上から60mm（モジュール×12）。縦長なので空を大きく、地面を31mmに */
    .horizon { top: 60mm }
    .st { position: absolute; left: ${M}mm; bottom: ${VH - 60 + M}mm; font-size: ${pt(21)}; line-height: 0.98; letter-spacing: -0.045em; font-weight: 500 }
    .sig { position: absolute; left: ${M}mm; bottom: ${M}mm; font-size: ${pt(6.5)}; letter-spacing: 0.24em }
  `, `<p class="st en">${statementLines}</p><div class="horizon"></div><p class="sig mono ink3">KOSEI IDEZUKA</p>`),
  back: page(VW, VH, `
    .name { position: absolute; left: ${M}mm; top: ${M * 2}mm }
    .name .j { font-size: ${pt(14)}; font-weight: 500; letter-spacing: 0.08em; line-height: 1.2 }
    .name .e { margin-top: 1.2mm; font-size: ${pt(7.5)}; letter-spacing: 0.02em }
    .act { position: absolute; left: ${M}mm; top: ${M * 6}mm; list-style: none; font-size: ${pt(7)}; line-height: 1.6; letter-spacing: 0.04em }
    .contact { position: absolute; left: ${M}mm; top: ${M * 11}mm; font-size: ${pt(7)}; line-height: 1.5; letter-spacing: 0.02em }
    .qr { left: ${M}mm; bottom: ${M}mm }
    .qr-label { position: absolute; left: ${M + QR + 2.5}mm; bottom: ${M}mm; font-size: ${pt(6)}; letter-spacing: 0.2em }
  `, `<div class="name"><p class="j ja">${CONTENT.nameJa}</p><p class="e en ink2">${CONTENT.nameEn}</p></div>
      <ul class="act ja ink2">${activityList}</ul>
      <p class="contact mono ink2">${CONTENT.email}<br>${CONTENT.phone}</p>
      <div class="qr">${qrSvg}</div><p class="qr-label mono ink3">PORTFOLIO</p>`),
}

// ═══ 案3：横・表は名前が主役（ステートメントは地平線の下に小さく）、裏はQRを大きく ═══
const v3 = {
  front: page(W, H, `
    .horizon { top: 30mm }
    /* 名前の塊を地平線の上5mmに下端をそろえる */
    .name { position: absolute; left: ${M}mm; bottom: ${H - 30 + M}mm }
    .name .j { font-size: ${pt(18)}; font-weight: 500; letter-spacing: 0.1em; line-height: 1.15 }
    .name .e { margin-top: 1.5mm; font-size: ${pt(8)}; letter-spacing: 0.02em }
    .st { position: absolute; left: ${M}mm; top: ${30 + M}mm; font-size: ${pt(9)}; letter-spacing: -0.01em; font-weight: 500 }
    .act { position: absolute; left: ${M}mm; bottom: ${M}mm; list-style: none; font-size: ${pt(6.5)}; line-height: 1.5; letter-spacing: 0.04em }
  `, `<div class="name"><p class="j ja">${CONTENT.nameJa}</p><p class="e en ink2">${CONTENT.nameEn}</p></div>
      <div class="horizon"></div><p class="st en">${CONTENT.statement.join(' ')}</p>
      <ul class="act ja ink2">${activityList}</ul>`),
  back: page(W, H, `
    /* QRを縦中央・左寄せで大きく（20mm＝4モジュール）。光学中心に合わせ上に0.5mm */
    .qr { width: 20mm; height: 20mm; left: ${M}mm; top: ${(H - 20) / 2 - 0.5}mm }
    .side { position: absolute; left: ${M + 20 + M}mm; top: ${(H - 20) / 2 - 0.5}mm }
    .side .l { font-size: ${pt(6)}; letter-spacing: 0.2em }
    .side .u { margin-top: 1.5mm; font-size: ${pt(7)}; letter-spacing: 0.02em; line-height: 1.5 }
    .contact { position: absolute; left: ${M + 20 + M}mm; bottom: ${(H - 20) / 2 + 0.5}mm; font-size: ${pt(7)}; line-height: 1.5; letter-spacing: 0.02em }
  `, `<div class="qr">${qrSvg}</div>
      <div class="side"><p class="l mono ink3">PORTFOLIO</p><p class="u mono ink2">portfolio-kosei-ws-projects<br>.vercel.app</p></div>
      <p class="contact mono ink2">${CONTENT.email}<br>${CONTENT.phone}</p>`),
}

// ═══ 案1＋：案1に、サイトのVisionと同じ夜空を足す ═══
// ステートメントは24pt→30ptに上げて空を受け止める。下端は地平線の上5mmのまま
const HORIZON_PAGE = BLEED + 35 // 地平線（ページ座標）
const stFront = (under) =>
  page(W, H, `
    .st { position: absolute; left: ${M}mm; bottom: ${H - 35 + M}mm; font-size: ${pt(30)}; line-height: 0.98; letter-spacing: -0.045em; font-weight: 500 }
    .sig { position: absolute; left: ${M}mm; bottom: ${M}mm; font-size: ${pt(6.5)}; letter-spacing: 0.24em }
  `, `<p class="st en">${statementLines}</p><p class="sig mono ink3">KOSEI IDEZUKA</p>`, under)
// 文字の下は星を間引く（ステートメントのおおよその外接矩形、ページ座標）
const ST_AVOID = [0, BLEED + 8, BLEED + M + 57, HORIZON_PAGE - M + 1.5]
const v1s = {
  front: stFront(sky({ w: W, h: H, horizon: HORIZON_PAGE, avoid: ST_AVOID, milkyWay: null })),
  back: v1.back,
}
const v1m = {
  // 天の川は右上から地平線の右奥へ斜めに落ちる（Visionの写真と同じ向き）。ステートメントの上は避ける
  front: stFront(sky({ w: W, h: H, horizon: HORIZON_PAGE, avoid: ST_AVOID, milkyWay: { from: [40, -4], to: [100, 34] } })),
  back: v1.back,
}

// ═══ 案1G：夜空をやめて、地平線に乗る幾何学のマーク1つにする。裏の右上にも同じマークを小さく置く ═══
// マークの外接箱は 幅:高さ＝2:1。表は幅30mm（6モジュール）で右端を安全域にそろえ、底辺を地平線に乗せる。
// 裏はQRと同じ幅14mmにして、右の列を「上にマーク・下にQR」でそろえる
const INK = 'rgba(255,255,255,0.88)'
const DAWN = '#ff7a3d'
const HORIZON = 35 // 地平線（仕上がり線の上から。5mm×7）
const LINE_W = 0.3 // 地平線の太さ
const MARK_W = M * 6
const MARK_X = W - M - MARK_W / 2 // 表のマークの中心

/**
 * マークの形。原点＝底辺の中心（地平線の上端）、R＝幅の半分、高さもR。
 * 線幅 sw は実寸で渡す（裏で小さくしても印刷の下限0.1mmを割らないように）
 */
const MARKS = {
  // 日の出：地平線から昇る円
  sunrise: (R, sw) => `<path d="M${-R} 0A${R} ${R} 0 0 1 ${R} 0" fill="none" stroke="${INK}" stroke-width="${sw}"/>`,
  // 軌道：塗りの核（R/3）と2本の軌道（2R/3・R）。外側の軌道の途中に、進んでいる点を1つ
  orbit: (R, sw) => {
    const a = (50 * Math.PI) / 180
    const arc = (r) => `<path d="M${-r} 0A${r} ${r} 0 0 1 ${r} 0" fill="none" stroke="${INK}" stroke-width="${sw}"/>`
    return `<path d="M${-R / 3} 0A${R / 3} ${R / 3} 0 0 1 ${R / 3} 0Z" fill="${INK}"/>${arc((R * 2) / 3)}${arc(R)}
      <circle cx="${(R * Math.cos(a)).toFixed(3)}" cy="${(-R * Math.sin(a)).toFixed(3)}" r="${Math.max(0.4, R * 0.06).toFixed(3)}" fill="${INK}"/>`
  },
  // 頂：主峰（高さ0.7R）と右の小さな峰、主峰に立てた旗（竿0.3R）。Visionの「頂に立つ仲間たち」の場面。
  // 左右対称の三角＋竿はハンガーに見えるので、峰を2つにして対称を崩す
  summit: (R, sw) => {
    const x = -R * 0.15
    const h = R * 0.7
    const p = R * 0.3
    const f = R * 0.22
    return `<path d="M${-R} 0L${x} ${-h}L${R * 0.28} ${-R * 0.3}L${R * 0.5} ${-R * 0.42}L${R} 0" fill="none" stroke="${INK}" stroke-width="${sw}" stroke-linejoin="miter"/>
      <path d="M${x} ${-h}V${-h - p}" stroke="${INK}" stroke-width="${sw * 1.4}"/>
      <path d="M${x} ${-h - p}L${x + f} ${-h - p + f * 0.36}L${x} ${-h - p + f * 0.72}Z" fill="${INK}"/>`
  },
  // 帆船：水平線を進む1隻
  sail: (R) => boat(R, INK),
  // 日の出と帆船：昇る半円の中を進む帆船（線の太陽）
  sunSail: (R, sw) => `<path d="M${-R} 0A${R} ${R} 0 0 1 ${R} 0" fill="none" stroke="${INK}" stroke-width="${sw}"/>${boat(R * 0.62, INK)}`,
  // 日の出と帆船：塗りの半円に、帆船を地の色で抜く（シルエット）
  sunSailSolid: (R) => `<path d="M${-R} 0A${R} ${R} 0 0 1 ${R} 0Z" fill="${INK}"/>${boat(R * 0.7, BG)}`,
}

/**
 * 帆船のピクトグラム。原点＝船底の中心（水平線の上端）、s＝帆の頂までの高さ。
 * 帆2枚と船体を細い隙間（0.06s）で切り分けて、線を使わずに形だけで描く。進む向き（船首）は右
 */
const BG = '#0c0d0f'
const boat = (s, fill) => {
  const g = s * 0.06 // 帆と帆・帆と船体の隙間。裏の最小サイズ（s≒4.3mm）でも0.26mmあり、印刷の下限0.1mmを超える
  const hh = s * 0.16 // 船体の高さ
  const boom = -hh - g // 帆の下端
  const dx = -s * 0.04 // 船首が長いぶん、見た目の中心を原点にそろえる
  const P = (pts) => `<path d="M${pts.map(([x, y]) => `${(x + dx).toFixed(3)} ${y.toFixed(3)}`).join('L')}Z" fill="${fill}"/>`
  return [
    P([[-s * 0.42, -hh], [s * 0.5, -hh], [s * 0.36, 0], [-s * 0.32, 0]]), // 船体：船首（右）を長く
    P([[0, -s], [0, boom], [-s * 0.4, boom]]), // 主帆：マストの後ろ、高い三角
    P([[g, -s * 0.84], [g, boom], [g + s * 0.36, boom]]), // 前帆：マストの前、少し低い三角
  ].join('')
}

/** 裏の右上に置く単体のマーク（幅14mm）。地平線の線もマークの一部として一緒に持つ */
const markBadge = (kind) => {
  const R = QR / 2
  return `<svg class="mark" xmlns="http://www.w3.org/2000/svg" viewBox="${-R} ${-R} ${QR} ${R + LINE_W}" width="${QR}mm" height="${R + LINE_W}mm" overflow="visible">
    ${MARKS[kind](R, 0.2)}<rect x="${-R}" y="0" width="${QR}" height="${LINE_W}" fill="${DAWN}"/></svg>`
}

/** 表の下敷き（ページ座標・塗り足し込み）：紙端まで断ち落とす地平線と、その上に乗るマーク */
const markGround = (kind) => {
  const PW = W + BLEED * 2
  const PH = H + BLEED * 2
  const y = BLEED + HORIZON
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PW} ${PH}" width="${PW}mm" height="${PH}mm" style="position:absolute;left:0;top:0">
    <g transform="translate(${BLEED + MARK_X} ${y})">${MARKS[kind](MARK_W / 2, 0.25)}</g>
    <rect x="0" y="${y}" width="${PW}" height="${LINE_W}" fill="${DAWN}"/></svg>`
}

// 活動のピクトグラム（24グリッドで描いて2.5mm＝半モジュールに縮める）。線画は印刷で軽すぎるので塗りで
const ICONS = [
  // 地図のピン（MEO＝地図での見つかりやすさ）
  `<path fill-rule="evenodd" d="M12 2a7.5 7.5 0 0 0-7.5 7.5C4.5 15 12 22 12 22s7.5-7 7.5-12.5A7.5 7.5 0 0 0 12 2zm0 4.5a3 3 0 1 1 0 6 3 3 0 0 1 0-6z"/>`,
  // ギフトボックス：ふたと箱を中央のリボン幅で割り、上に結び目
  `<path d="M3 8h8v4H3zM13 8h8v4h-8zM4 13.5h7V22H4zM13 13.5h7V22h-7z"/><path d="M11 7.5C9 3 5 3 5.6 5.8 6 7.3 8.5 7.5 11 7.5zM13 7.5c2-4.5 6-4.5 5.4-1.7-.4 1.5-2.9 1.7-5.4 1.7z"/>`,
  // 発信（メディア）：中心の点と左右に広がる電波
  `<circle cx="12" cy="12" r="2.4"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
]
const activityIconList = CONTENT.activities
  .map((a, i) => `<li><svg viewBox="0 0 24 24" fill="currentColor">${ICONS[i]}</svg>${a}</li>`)
  .join('')

const gFront = (kind) =>
  page(W, H, `
    /* ステートメントは左、マークは右。下端は地平線の上5mm（1モジュール）。右端はマークの左端から5mm空ける */
    .st { position: absolute; left: ${M}mm; bottom: ${H - HORIZON + M}mm; font-size: ${pt(24)}; line-height: 0.98; letter-spacing: -0.045em; font-weight: 500 }
    .sig { position: absolute; left: ${M}mm; bottom: ${M}mm; font-size: ${pt(6.5)}; letter-spacing: 0.24em }
  `, `<p class="st en">${statementLines}</p><p class="sig mono ink3">KOSEI IDEZUKA</p>`, markGround(kind))

// topRight: 右上に置く要素（マーク、または顔のイラスト）。幅はQRと同じ14mm
const gBack = (topRight, extraCss = '') =>
  page(W, H, `
    .name { position: absolute; left: ${M}mm; top: ${M}mm }
    .name .j { font-size: ${pt(13)}; font-weight: 500; letter-spacing: 0.08em; line-height: 1.2 }
    .name .e { margin-top: 1.2mm; font-size: ${pt(7.5)}; letter-spacing: 0.02em }
    .act { position: absolute; left: ${M}mm; top: ${M * 4}mm; list-style: none; font-size: ${pt(7)}; line-height: 1.55; letter-spacing: 0.04em }
    /* アイコンは半モジュール（2.5mm）、文字との間は1/4モジュール */
    .act li { display: flex; align-items: center; gap: ${M / 4}mm }
    .act svg { width: ${M / 2}mm; height: ${M / 2}mm; flex: none }
    .contact { position: absolute; left: ${M}mm; bottom: ${M}mm; font-size: ${pt(7)}; line-height: 1.5; letter-spacing: 0.02em }
    /* 右の列：上にマークか顔（名前と上端をそろえる）、下にQR。どちらも幅14mm */
    .mark { position: absolute; right: ${M}mm; top: ${M}mm; display: block }
    .qr { right: ${M}mm; bottom: ${M}mm }
    /* 9文字×(送り0.6em＋字間0.12em)×6pt ≒ 13.7mm。QRの幅14mmに収める（0.2emだと15.2mmではみ出す） */
    .qr-label { position: absolute; right: ${M}mm; bottom: ${M + QR + 1.5}mm; width: ${QR}mm; text-align: center; font-size: ${pt(6)}; letter-spacing: 0.12em; text-indent: 0.12em }
    ${extraCss}
  `, `<div class="name"><p class="j ja">${CONTENT.nameJa}</p><p class="e en ink2">${CONTENT.nameEn}</p></div>
      ${topRight}
      <ul class="act ja ink2">${activityIconList}</ul>
      <p class="contact mono ink2">${CONTENT.email}<br>${CONTENT.phone}</p>
      <p class="qr-label mono ink3">PORTFOLIO</p><div class="qr">${qrSvg}</div>`)

const gSun = { front: gFront('sunrise'), back: gBack(markBadge('sunrise')) }
const gOrbit = { front: gFront('orbit'), back: gBack(markBadge('orbit')) }
const gSummit = { front: gFront('summit'), back: gBack(markBadge('summit')) }
const gSail = { front: gFront('sail'), back: gBack(markBadge('sail')) }
const gSunSail = { front: gFront('sunSail'), back: gBack(markBadge('sunSail')) }
const gSunSailSolid = { front: gFront('sunSailSolid'), back: gBack(markBadge('sunSailSolid')) }

// ═══ 決定案：表は塗りの太陽＋帆船、裏の右上は顔のイラスト（表の太陽と同じ明るい円に、地の色1色で描く） ═══
// 円の色は不透明で（半透明の白を重ねると、襟の上だけ白が濃くなる）。#e2e2e2 ＝ 白88%を地の色に重ねた値で、表の太陽と同じ
const faceSvg = (d) => portraitSvg({ frame: bustFrame(), size: d, lineMm: 0.2, ink: BG, paper: '#e2e2e2', id: 'face' })
// ═══ 決定案の裏 ═══
// 左の列（氏名／事業／連絡先）と右の列（顔／QR）の2列。どちらも外側の余白5mmに置く。
// ・左の列：3つの塊の間はどれも5mm。塊の中は詰める（近接）。塊全体は右の列の縦の中心にそろえる
// ・右の列：顔20mmとQR。QRは顔の中心線にそろえ、顔は上の余白とQRのラベルの間の真ん中に置く
// ・左が寂しく見えるのは文字が小さいせい。余白を詰めるのでなく、文字を上げて埋める
// 位置は行ボックスではなく、600dpiで実測したインクの端で合わせる（目で見た余白が数値どおりになる）
const FACE_D = 20
const LEAD = 1.5 // 小さい文字の行送り（推奨1.4〜1.6倍）
const NAME_GAP = M / 2 // 塊の中：和名と欧文名の間（2.5mm）
const GROUP_GAP = M // 塊と塊の間（5mm）
// 行ボックスの上端・左端から実際のインクまでのずれと、塊の高さ（BASE の文字サイズで実測。mm）。
// 行送りは文字サイズに比例させているので、サイズを変えたらこの値も同じ比率で伸び縮みする
const BASE = { nameJa: 15, nameEn: 7.5, act: 7.5, contact: 7 }
const INK_OFFSET = {
  nameJa: { top: 0.39, left: 0.46, h: 4.96 }, // 出塚航世
  nameEn: { top: 0.33, left: 0.19, h: 1.98 }, // Kosei Idezuka
  act: { top: 0.85, left: 0, h: 10.38 }, // 活動3行（1行目の上端〜3行目の下端）
  contact: { top: 0.87, left: 0.1, h: 5.56 }, // 連絡先2行
  labelTop: 32.28, // QRのラベル「PORTFOLIO」のインク上端（QRの下端が5mmのとき）
}
const ink = (key, size) => {
  const k = size[key] / BASE[key]
  const o = INK_OFFSET[key]
  return { top: o.top * k, left: o.left * k, h: o.h * k }
}
// 右の列：右の余白は7.5mm（5・7.5・10mmで比べて決めた）。
// 顔は、上の余白（5mm）とQRのラベルの上端のちょうど真ん中に置く（上の余白を右と同じ7.5mmにした版と比べ、こちらに戻した）
const RIGHT_MARGIN = M * 1.5
const FACE_TOP = (M + INK_OFFSET.labelTop) / 2 - FACE_D / 2
// 右の列の縦の範囲：顔の上端〜QRの下端
const RIGHT_TOP = FACE_TOP
const RIGHT_BOTTOM = H - M

/** size: 文字サイズ(pt)。左の列の塊を5mm間隔で積み、右の列の縦の中心にそろえる */
const backLayout = (size) => {
  const [nj, ne, act, ct] = ['nameJa', 'nameEn', 'act', 'contact'].map((key) => ink(key, size))
  const leftH = nj.h + NAME_GAP + ne.h + act.h + ct.h + GROUP_GAP * 2
  const nameInkTop = (RIGHT_TOP + RIGHT_BOTTOM) / 2 - leftH / 2
  const enInkTop = nameInkTop + nj.h + NAME_GAP
  const actInkTop = enInkTop + ne.h + GROUP_GAP
  const ctInkTop = actInkTop + act.h + GROUP_GAP
  return {
    size, leftH,
    njTop: nameInkTop - nj.top, njX: M - nj.left,
    neTop: enInkTop - ne.top, neX: M - ne.left,
    actTop: actInkTop - act.top,
    ctTop: ctInkTop - ct.top, ctX: M - ct.left,
  }
}

const finalBack = (L, rightMargin = RIGHT_MARGIN) => {
  const { size } = L
  const qrRight = rightMargin + (FACE_D - QR) / 2 // QRは顔の中心線にそろえる
  return page(W, H, `
    .nj, .ne, .act, .contact { position: absolute }
    .nj { left: ${L.njX}mm; top: ${L.njTop}mm; font-size: ${pt(size.nameJa)}; font-weight: 500; letter-spacing: 0.08em; line-height: 1 }
    .ne { left: ${L.neX}mm; top: ${L.neTop}mm; font-size: ${pt(size.nameEn)}; letter-spacing: 0.02em; line-height: 1 }
    .act { left: ${M}mm; top: ${L.actTop}mm; list-style: none; font-size: ${pt(size.act)}; line-height: ${LEAD}; letter-spacing: 0.04em }
    /* アイコンは文字に比例させる（7.5ptのとき2.5mm＝半モジュール、文字との間1.25mm＝1/4モジュール） */
    .act li { display: flex; align-items: center; gap: 0.47em }
    .act svg { width: 0.945em; height: 0.945em; flex: none }
    .contact { left: ${L.ctX}mm; top: ${L.ctTop}mm; font-size: ${pt(size.contact)}; line-height: ${LEAD}; letter-spacing: 0.02em }
    .face { position: absolute; right: ${rightMargin}mm; top: ${FACE_TOP}mm; display: block }
    .qr { right: ${qrRight}mm; bottom: ${M}mm }
    .qr-label { position: absolute; right: ${qrRight}mm; bottom: ${M + QR + 1.5}mm; width: ${QR}mm; text-align: center; font-size: ${pt(6)}; letter-spacing: 0.12em; text-indent: 0.12em }
  `, `<p class="nj ja">${CONTENT.nameJa}</p><p class="ne en ink2">${CONTENT.nameEn}</p>
      <ul class="act ja ink2">${activityIconList}</ul>
      <p class="contact mono ink2">${CONTENT.email}<br>${CONTENT.phone}</p>
      <div class="face">${faceSvg(FACE_D)}</div>
      <p class="qr-label mono ink3">PORTFOLIO</p><div class="qr">${qrSvg}</div>`)
}
// 文字サイズ：元（15/7.5/7.5/7pt）と定石の上限（18/9/8.5/7.5pt）を並べて比べ、その中間に決めた
const SIZE = { nameJa: 16.5, nameEn: 8.25, act: 8, contact: 7.25 }
const card = { front: gFront('sunSailSolid'), back: finalBack(backLayout(SIZE)) }

// ── 書き出し ──  node build.mjs [案名...]（省略で全部）
mkdirSync(OUT, { recursive: true })
const all = {
  v1: [v1, W, H], v2: [v2, VW, VH], v3: [v3, W, H], v1s: [v1s, W, H], v1m: [v1m, W, H],
  gSun: [gSun, W, H], gOrbit: [gOrbit, W, H], gSummit: [gSummit, W, H],
  gSail: [gSail, W, H], gSunSail: [gSunSail, W, H], gSunSailSolid: [gSunSailSolid, W, H],
  card: [card, W, H],
}
const only = process.argv.slice(2)
const variants = only.length ? Object.fromEntries(only.map((n) => [n, all[n]])) : all
const SCALE = 4 // 確認用PNGの倍率（96dpi×4 ≒ 384dpi）
for (const [name, [v, w, h]] of Object.entries(variants)) {
  for (const side of ['front', 'back']) {
    const html = join(OUT, `${name}-${side}.html`)
    writeFileSync(html, v[side])
    const pxW = Math.round(((w + BLEED * 2) / 25.4) * 96)
    const pxH = Math.round(((h + BLEED * 2) / 25.4) * 96)
    const common = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--virtual-time-budget=8000']
    execFileSync(CHROME, [...common, `--window-size=${pxW},${pxH}`, `--force-device-scale-factor=${SCALE}`, `--screenshot=${join(OUT, `${name}-${side}.png`)}`, `file://${html}`], { stdio: 'ignore' })
    execFileSync(CHROME, [...common, '--no-pdf-header-footer', `--print-to-pdf=${join(OUT, `${name}-${side}.pdf`)}`, `file://${html}`], { stdio: 'ignore' })
  }
}
console.log('done →', OUT)
