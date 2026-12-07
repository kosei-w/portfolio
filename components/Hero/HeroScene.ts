import { Renderer, Program, Mesh, Triangle, Texture } from 'ogl'

/** 1シーン分のカメラ。cx,cy は画像座標（y上向き 0..1）でステージ中心に来る点。 */
export type SceneCam = {
  cx: number
  cy: number
  zoom: number
  /** 0..1 重なりの不透明度 */
  a: number
  /** 回り込み量（視差の強さ・向き） */
  ox: number
  oy: number
}

export type HeroState = {
  s1: SceneCam
  s2: SceneCam
  s3: SceneCam
  fog: number
  /** 0..1 最後に地色へ落とす */
  fade: number
  /** 霧の流れ用の進行度 */
  flow: number
}

const BG = [10 / 255, 10 / 255, 10 / 255]

const vertex = /* glsl */ `#version 300 es
in vec2 position;
in vec2 uv;
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position, 0.0, 1.0);
}
`

const fragment = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex1, uTex2, uTex3;
uniform sampler2D uDepth1, uDepth2, uDepth3;
uniform vec4 uCam1, uCam2, uCam3;     // cx, cy, zoom, opacity
uniform vec2 uOrb1, uOrb2, uOrb3;
uniform vec3 uAsp;                    // 各画像の縦横比 w/h
uniform float uStage;                 // ステージの縦横比 w/h
uniform float uFog, uFade, uFlow, uTime;
uniform vec3 uBg;
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
    mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = p * 2.03 + 17.0; a *= 0.5; }
  return v;
}
vec3 sceneColor(sampler2D tex, sampler2D dep, vec4 cam, vec2 orb, float ia) {
  // cover フィット
  vec2 cover = uStage > ia ? vec2(1.0, ia / uStage) : vec2(uStage / ia, 1.0);
  // 画面が画像の外にはみ出さないよう、カメラ中心を画像内に収める
  vec2 hf = cover / (2.0 * cam.z);
  vec2 ctr = clamp(vec2(cam.x, cam.y), hf, 1.0 - hf);
  vec2 uv = ctr + (vUv - 0.5) * cover / cam.z;
  // 深度に応じてずらす（近いほど大きく動く＝視差）
  float d = texture(dep, clamp(uv, 0.0, 1.0)).r;
  uv += orb * (d - 0.5);
  return texture(tex, clamp(uv, 0.001, 0.999)).rgb;
}
void main() {
  vec3 c = sceneColor(uTex1, uDepth1, uCam1, uOrb1, uAsp.x);
  if (uCam2.w > 0.001) c = mix(c, sceneColor(uTex2, uDepth2, uCam2, uOrb2, uAsp.y), uCam2.w);
  if (uCam3.w > 0.001) c = mix(c, sceneColor(uTex3, uDepth3, uCam3, uOrb3, uAsp.z), uCam3.w);
  // 霧：常に流れ続け、場面の境目で濃くなる。フラッシュではなく奥から流れてくる
  vec2 p = (vUv - 0.5) * vec2(uStage, 1.0);
  float n1 = fbm(p * 1.6 + vec2(uTime * 0.012 + uFlow * 1.4, -uFlow * 0.5));
  float n2 = fbm(p * 3.1 + vec2(-uTime * 0.02 - uFlow * 2.4, uFlow * 0.9) + 5.0);
  float n = smoothstep(0.3, 0.85, n1 * 0.65 + n2 * 0.35);
  float dens = clamp(uFog * (0.25 + 0.75 * n), 0.0, 0.94);
  vec3 fogCol = vec3(0.66, 0.67, 0.69);
  c = mix(c, fogCol, dens);
  c = mix(c, uBg, uFade);
  outColor = vec4(c, 1.0);
}
`

function placeholder(gl: WebGL2RenderingContext, v: number) {
  return new Texture(gl as never, {
    image: new Uint8Array([v, v, v, 255]),
    width: 1,
    height: 1,
    generateMipmaps: false,
    minFilter: gl.LINEAR,
    magFilter: gl.LINEAR,
  })
}

function load(src: string, tex: Texture): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      tex.image = img
      tex.needsUpdate = true
      resolve(img)
    }
    img.onerror = reject
    img.src = src
  })
}

export class HeroScene {
  private renderer: Renderer
  private gl: WebGL2RenderingContext
  private mesh: Mesh
  private program: Program
  private asp = [0.8, 0.75, 0.75]
  private disposed = false

  constructor(
    private canvas: HTMLCanvasElement,
    private sources: { scene: string[]; depth: string[] },
    private onFirstReady: () => void,
  ) {
    this.renderer = new Renderer({ canvas, alpha: false, antialias: false, dpr: Math.min(window.devicePixelRatio, 1.75), webgl: 2 })
    this.gl = this.renderer.gl as WebGL2RenderingContext
    if (!(this.gl instanceof WebGL2RenderingContext)) throw new Error('webgl2 unavailable')
    const gl = this.gl
    const scenes = [0, 1, 2].map(() => placeholder(gl, 24))
    const depths = [0, 1, 2].map(() => placeholder(gl, 128))
    const cam = () => ({ value: [0.5, 0.5, 1, 0] })
    this.program = new Program(this.renderer.gl, {
      vertex,
      fragment,
      uniforms: {
        uTex1: { value: scenes[0] }, uTex2: { value: scenes[1] }, uTex3: { value: scenes[2] },
        uDepth1: { value: depths[0] }, uDepth2: { value: depths[1] }, uDepth3: { value: depths[2] },
        uCam1: cam(), uCam2: cam(), uCam3: cam(),
        uOrb1: { value: [0, 0] }, uOrb2: { value: [0, 0] }, uOrb3: { value: [0, 0] },
        uAsp: { value: this.asp },
        uStage: { value: 1 },
        uFog: { value: 0 }, uFade: { value: 0 }, uFlow: { value: 0 }, uTime: { value: 0 },
        uBg: { value: BG },
      },
    })
    this.mesh = new Mesh(this.renderer.gl, { geometry: new Triangle(this.renderer.gl), program: this.program })
    // ①を先に。②③と深度は続けて読む
    Promise.all([load(sources.scene[0], scenes[0]), load(sources.depth[0], depths[0])]).then(([img]) => {
      if (this.disposed) return
      this.asp[0] = img.naturalWidth / img.naturalHeight
      this.onFirstReady()
    })
    ;[1, 2].forEach((i) => {
      Promise.all([load(sources.scene[i], scenes[i]), load(sources.depth[i], depths[i])]).then(([img]) => {
        if (!this.disposed) this.asp[i] = img.naturalWidth / img.naturalHeight
      })
    })
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h)
    this.program.uniforms.uStage.value = w / h
  }

  render(s: HeroState, time: number) {
    if (this.disposed) return
    const u = this.program.uniforms
    const set = (k: 1 | 2 | 3, c: SceneCam) => {
      u[`uCam${k}`].value = [c.cx, c.cy, c.zoom, c.a]
      u[`uOrb${k}`].value = [c.ox, c.oy]
    }
    set(1, s.s1)
    set(2, s.s2)
    set(3, s.s3)
    u.uFog.value = s.fog
    u.uFade.value = s.fade
    u.uFlow.value = s.flow
    u.uTime.value = time
    this.renderer.render({ scene: this.mesh })
  }

  dispose() {
    this.disposed = true
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
