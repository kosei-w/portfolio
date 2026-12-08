// 名刺の裏に置く顔のイラスト。
// 参照写真（1024×768）を物差しにして、主要な輪郭だけを手で拾った座標（単位は写真のピクセル）。
// 明るい円の上に地の色1色で描く。線画は白黒反転しない（髪・スーツ・ネクタイは暗く、肌・シャツは明るいまま）

/** Catmull-Rom を3次ベジェに変換して、拾った点をなめらかにつなぐ */
function smooth(pts, closed = false) {
  const n = pts.length
  const at = (i) => (closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))])
  const f = (v) => v.toFixed(1)
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`
  const last = closed ? n : n - 1
  for (let i = 0; i < last; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`
  }
  return closed ? `${d}Z` : d
}
/**
 * 房の連なり。点と点の間を同じ向きにふくらませた2次曲線でつなぎ、点の位置では角を立てる（毛先がとがる）。
 * bend: ふくらみの量（区間の長さに対する比）。符号で向きが決まる
 */
function locks(pts, bend) {
  const f = (v) => v.toFixed(1)
  let d = ''
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]]
    const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
    d += `Q${f(mx - dy * bend)} ${f(my + dx * bend)} ${f(b[0])} ${f(b[1])}`
  }
  return d
}
const poly = (pts) => `M${pts.map(([x, y]) => `${x} ${y}`).join('L')}Z`

// ── 写真から拾った輪郭 ──
// 髪の外周（左の毛先から時計回りに、頭頂を通って右の毛先まで）
const HAIR_OUTER = [
  [427, 172], [423, 142], [430, 115], [445, 88], [468, 64], [500, 45], [533, 37], [570, 38], [605, 50],
  [634, 72], [655, 100], [665, 128], [663, 156], [654, 183],
]
// 前髪の下端（右から左へ）。毛先（下）と房の付け根（上）を交互に。左の額を覆い、右は額が少しのぞく
const FRINGE = [
  [654, 183], [646, 163], [636, 178], [626, 150], [604, 158], [590, 146], [560, 166], [548, 152],
  [512, 184], [500, 170], [468, 196], [458, 184], [440, 180], [427, 172],
]
// 髪の流れ（地の色で抜く細い線）。つむじから左前へ1本だけ（2本にすると実寸で髪が割れて見える）
const STRANDS = [
  [[585, 55], [560, 80], [540, 115], [528, 148]],
]
const FACE = [ // 左耳の下からあごを通って右耳の下まで（写真より下あごをわずかに細く）
  [468, 262], [474, 286], [485, 310], [500, 330], [520, 346], [545, 356], [560, 358], [578, 355],
  [598, 345], [614, 328], [626, 308], [634, 285], [640, 262], [643, 240],
]
const EAR_L = [[446, 184], [438, 192], [435, 205], [436, 222], [441, 242], [449, 257], [459, 264], [468, 262]]
const EAR_R = [[643, 240], [649, 232], [652, 215], [650, 198], [645, 188]]
const EARRING = [452, 254, 5]
const LID_L = [[491, 196], [500, 189], [511, 187], [522, 189], [529, 194]]
const LID_R = [[579, 191], [587, 185], [598, 182], [608, 184], [616, 189]]
const IRIS = [[511, 194], [597, 189]]
const IRIS_R = 8.5
const NOSE = [[547, 251], [556, 257], [567, 254]]
// 口：少し開いた笑顔。上はほぼ水平、下は丸く（中は歯の明るさのまま）
const MOUTH = [[537, 292], [563, 291], [589, 288], [578, 301], [562, 305], [546, 300]]
// 襟（シャツの白はそのまま地の明るさで、輪郭だけ描く）
const COLLAR_L = [[498, 346], [552, 408], [548, 432], [537, 468], [492, 418], [487, 343]]
const COLLAR_R = [[626, 322], [578, 406], [584, 432], [623, 457], [642, 401], [631, 315]]
const TIE = [[546, 407], [592, 405], [586, 434], [594, 490], [598, 560], [550, 560], [553, 490], [556, 436]]
const SUIT_L = [[487, 343], [492, 418], [548, 500], [548, 600], [260, 600], [300, 470], [400, 402], [459, 362]]
const SUIT_R = [[631, 315], [642, 401], [628, 470], [620, 600], [820, 600], [760, 384], [681, 346]]

/** 頭の外接（髪の上端〜あご、髪の左右端）。円に収めるときの基準 */
export const HEAD = { top: 37, chin: 359, left: 423, right: 665 }

/**
 * 胸元まで入れた寄り：頭（髪の上端〜あご）を直径の70%、頭の上の余白を7%。
 * 顔だけ（80%）だと襟元で切れて何の人か分からないので、スーツとネクタイが入る寄りにする
 */
export function bustFrame() {
  const d = (HEAD.chin - HEAD.top) / 0.7
  return { cx: (HEAD.left + HEAD.right) / 2, cy: HEAD.top - d * 0.07 + d / 2, r: d / 2 }
}

/**
 * 円に収めた顔。frame: { cx, cy, r }（写真の座標で、どこを円で切り取るか）
 * size: 仕上がりの直径(mm)。lineMm: 線の太さ(mm)。ink: 描く色、paper: 円の色
 */
export function portraitSvg({ frame, size, lineMm, ink, paper, id = 'p' }) {
  const { cx, cy, r } = frame
  const sw = (lineMm * 2 * r) / size // mm → 写真のピクセル
  const line = (d, w = sw) => `<path d="${d}" fill="none" stroke="${ink}" stroke-width="${w.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>`
  const fill = (d) => `<path d="${d}" fill="${ink}"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${cx - r} ${cy - r} ${2 * r} ${2 * r}" width="${size}mm" height="${size}mm">
    <defs><clipPath id="${id}"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath></defs>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="${paper}"/>
    <g clip-path="url(#${id})">
      ${fill(poly(SUIT_L))}${fill(poly(SUIT_R))}
      <path d="${poly(COLLAR_L)}" fill="${paper}" stroke="${ink}" stroke-width="${sw.toFixed(2)}" stroke-linejoin="round"/>
      <path d="${poly(COLLAR_R)}" fill="${paper}" stroke="${ink}" stroke-width="${sw.toFixed(2)}" stroke-linejoin="round"/>
      ${fill(poly(TIE))}
      ${line(smooth(FACE))}${line(smooth(EAR_L))}${line(smooth(EAR_R))}
      <path d="${smooth(HAIR_OUTER)}${locks(FRINGE, 0.18)}Z" fill="${ink}"/>
      ${STRANDS.map((pts) => `<path d="${smooth(pts)}" fill="none" stroke="${paper}" stroke-width="${(sw * 0.55).toFixed(2)}" stroke-linecap="round"/>`).join('')}
      <circle cx="${EARRING[0]}" cy="${EARRING[1]}" r="${EARRING[2]}" fill="${ink}"/>
      ${line(smooth(LID_L), sw * 1.2)}${line(smooth(LID_R), sw * 1.2)}
      ${IRIS.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${IRIS_R}" fill="${ink}"/>`).join('')}
      ${line(smooth(NOSE))}
      <path d="${smooth(MOUTH, true)}" fill="${paper}" stroke="${ink}" stroke-width="${sw.toFixed(2)}" stroke-linejoin="round"/>
    </g></svg>`
}

/** 位置合わせの確認用：写真の上に輪郭を赤で重ねる */
export function overlaySvg(w, h) {
  const red = (d, f = 'none') => `<path d="${d}" fill="${f}" stroke="#ff2a2a" stroke-width="2"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    ${red(`${smooth(HAIR_OUTER)}${locks(FRINGE, 0.18)}Z`, 'rgba(255,0,0,.15)')}${red(smooth(FACE))}${red(smooth(EAR_L))}${red(smooth(EAR_R))}
    ${red(smooth(LID_L))}${red(smooth(LID_R))}${IRIS.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${IRIS_R}" fill="none" stroke="#ff2a2a" stroke-width="2"/>`).join('')}
    ${red(smooth(NOSE))}${red(smooth(MOUTH, true))}
    ${red(poly(COLLAR_L))}${red(poly(COLLAR_R))}${red(poly(TIE))}${red(poly(SUIT_L))}${red(poly(SUIT_R))}
    <circle cx="${EARRING[0]}" cy="${EARRING[1]}" r="${EARRING[2]}" fill="none" stroke="#ff2a2a" stroke-width="2"/></svg>`
}
