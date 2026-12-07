'use client'
import { useRef, useState } from 'react'
import Image from 'next/image'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { useGSAP } from '@gsap/react'
import { HeroScene, type HeroState, type SceneCam } from './HeroScene'
import './hero.css'

gsap.registerPlugin(ScrollTrigger, useGSAP)

const SCENES = ['/images/hero/scene-1.webp', '/images/hero/scene-2.webp', '/images/hero/scene-3.webp']
const DEPTHS = ['/images/hero/depth-1.webp', '/images/hero/depth-2.webp', '/images/hero/depth-3.webp']

const cam = (c: Partial<SceneCam>): SceneCam => ({ cx: 0.5, cy: 0.5, zoom: 1, a: 0, ox: 0, oy: 0, ...c })

/**
 * 1本のカメラが同じ空間を動き続ける。座標は画像座標（y上向き）。
 * ① 脚元 → 胸 → ヘルメット（寄り・チルトアップ・回り込み）
 * ② 霧の中へ突っ込んだ先の遠景から、月を見上げつつ地平線の光へ
 * ③ 光の方向へ進み続け、雲海の上でクルーへ
 */
function buildTimeline(state: HeroState, copy: HTMLElement | null, shade: HTMLElement | null) {
  const tl = gsap.timeline({ defaults: { ease: 'power2.inOut' } })
  const io = 'power2.inOut'
  // ① 参考動画：寄りは後半加速（power2.in 寄り）、同時に上へ、向きが変わる
  tl.to(state.s1, { cx: 0.53, cy: 0.77, ease: 'power1.inOut', duration: 0.34 }, 0)
  tl.to(state.s1, { zoom: 2.7, ease: 'power2.in', duration: 0.34 }, 0)
  tl.to(state.s1, { ox: -0.045, oy: 0.012, ease: 'none', duration: 0.42 }, 0)
  // ①→② 霧が満ちる間に寄りの慣性のまま②の遠景が現れる
  tl.to(state, { fog: 0.7, ease: 'power1.in', duration: 0.07 }, 0.26)
  tl.to(state.s2, { a: 1, ease: 'power1.inOut', duration: 0.11 }, 0.3)
  tl.to(state, { fog: 0.06, ease: 'power1.out', duration: 0.1 }, 0.34)
  // ② 遠景（人物が小さい）から引いて、歩く背中を見送る → 月を見上げる → 地平線の光へ降りる
  tl.fromTo(state.s2, { cx: 0.5, cy: 0.33, zoom: 2.3, ox: 0.03, oy: 0 },
    { cx: 0.46, cy: 0.42, zoom: 1.25, ox: -0.02, oy: 0.008, ease: io, duration: 0.2 }, 0.32)
  tl.to(state.s2, { cx: 0.4, cy: 0.62, zoom: 1.05, ox: -0.035, oy: 0.012, ease: io, duration: 0.08 }, 0.52)
  tl.to(state.s2, { cx: 0.6, cy: 0.36, zoom: 2.1, ease: 'power2.in', duration: 0.12 }, 0.6)
  tl.to(state, { fog: 0.7, ease: 'power1.in', duration: 0.07 }, 0.64)
  tl.to(state.s3, { a: 1, ease: 'power1.inOut', duration: 0.11 }, 0.68)
  tl.to(state, { fog: 0.05, ease: 'power1.out', duration: 0.1 }, 0.72)
  // ③ 光に向かって前進して来た位置から、雲海の縁を下ってクルーへ
  tl.fromTo(state.s3, { cx: 0.76, cy: 0.5, zoom: 2.0, ox: 0.02, oy: 0 },
    { cx: 0.5, cy: 0.3, zoom: 1.12, ox: -0.03, oy: 0.012, ease: io, duration: 0.22 }, 0.7)
  // 末尾：地色へ落として次のセクションへ
  tl.to(state, { fade: 1, ease: 'power1.in', duration: 0.07 }, 0.93)
  // 霧の流れは全期間で進める
  tl.to(state, { flow: 1, ease: 'none', duration: 1 }, 0)
  // コピーは最初の寄り始めで消える
  if (copy) tl.to(copy, { autoAlpha: 0, y: -24, ease: 'power1.out', duration: 0.07 }, 0.01)
  if (shade) tl.to(shade, { autoAlpha: 0, ease: 'none', duration: 0.12 }, 0)
  return tl
}

export default function Hero({ children }: { children: React.ReactNode }) {
  const wrap = useRef<HTMLElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const copy = useRef<HTMLDivElement>(null)
  const shade = useRef<HTMLDivElement>(null)
  const [mode, setMode] = useState<'init' | 'gl' | 'static'>('init')

  useGSAP(
    () => {
      const el = canvas.current
      if (!el || !wrap.current || !stage.current) return
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        setMode('static')
        return
      }
      let scene: HeroScene
      try {
        scene = new HeroScene(el, { scene: SCENES, depth: DEPTHS }, () => setMode('gl'))
      } catch {
        setMode('static')
        return
      }
      const state: HeroState = {
        // ① 頭〜腰から始める（横長ステージでは画像の一部帯が見える）
        s1: cam({ cx: 0.5, cy: 0.58, zoom: 1, a: 1 }),
        s2: cam({ cx: 0.5, cy: 0.33, zoom: 2.3 }),
        s3: cam({ cx: 0.76, cy: 0.5, zoom: 2 }),
        fog: 0.1,
        fade: 0,
        flow: 0,
      }
      const size = () => {
        const r = stage.current!.getBoundingClientRect()
        scene.resize(r.width, r.height)
      }
      size()
      const ro = new ResizeObserver(() => {
        size()
        ScrollTrigger.refresh()
      })
      ro.observe(stage.current)
      const tl = buildTimeline(state, copy.current, shade.current)
      tl.pause()
      const t0 = performance.now()
      const draw = () => scene.render(state, (performance.now() - t0) / 1000)
      // 画面外では描かない。ただしスクロール追従（scrub）の残りが動いている間は描く
      let visible = true
      let last = -1
      const tick = () => {
        const p = tl.progress()
        if (visible || p !== last) {
          draw()
          last = p
        }
      }
      gsap.ticker.add(tick)
      const st = ScrollTrigger.create({
        trigger: wrap.current,
        start: 'top top',
        end: 'bottom bottom',
        scrub: 1,
        animation: tl,
        onToggle: (self) => {
          visible = self.isActive || self.progress === 0
        },
      })
      return () => {
        gsap.ticker.remove(tick)
        ro.disconnect()
        st.kill()
        tl.kill()
        scene.dispose()
      }
    },
    { scope: wrap },
  )

  return (
    <section
      ref={wrap}
      className={`hero${mode === 'gl' ? ' is-gl' : ''}${mode === 'static' ? ' is-static' : ''}`}
      aria-label="Kosei Idezuka"
    >
      <div ref={stage} className="hero-stage">
        <div className="hero-fallback-wrap">
          <Image
            src="/images/hero/scene-1.webp"
            alt=""
            fill
            sizes="100vw"
            preload
            fetchPriority="high"
            className="hero-fallback"
          />
        </div>
        <canvas ref={canvas} className="hero-canvas" aria-hidden="true" />
        <div ref={shade} className="hero-shade" />
        <div ref={copy} className="hero-copy">
          {children}
        </div>
      </div>
    </section>
  )
}
