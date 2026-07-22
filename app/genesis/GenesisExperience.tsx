'use client'

import { useEffect, useRef } from 'react'

/**
 * GENESIS — an 8-second extreme-macro camera journey, driven by scroll.
 *
 * Concept #10: the camera opens on what looks like an alien cityscape at
 * night, pulls back to reveal it's the surface of a silicon wafer, dives
 * through canyons of transistors as data pulses stream like traffic,
 * accelerates until the whole chip collapses to a single point of light,
 * then pulls back to reveal the chip resting on a fingertip.
 *
 * Everything is rendered procedurally on a single <canvas>; scroll position
 * scrubs the journey (p: 0 → 1). No video asset, no external libraries.
 */

// ————————————————————————————————————————————————————————————————
// Small maths helpers
// ————————————————————————————————————————————————————————————————
const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (t: number) => t * t * (3 - 2 * t) // smoothstep

/** Interpolate a keyframed channel (stops in ascending order) at position p. */
function sample(stops: number[], vals: number[], p: number): number {
  if (p <= stops[0]) return vals[0]
  const n = stops.length
  if (p >= stops[n - 1]) return vals[n - 1]
  for (let i = 0; i < n - 1; i++) {
    if (p >= stops[i] && p <= stops[i + 1]) {
      const t = (p - stops[i]) / (stops[i + 1] - stops[i])
      return lerp(vals[i], vals[i + 1], smooth(t))
    }
  }
  return vals[n - 1]
}

/** Trapezoidal window: 0 → ramp up (a→b) → 1 → ramp down (c→d) → 0. */
function windowRamp(p: number, a: number, b: number, c: number, d: number): number {
  if (p < a || p > d) return 0
  if (p < b) return smooth((p - a) / (b - a))
  if (p > c) return smooth(1 - (p - c) / (d - c))
  return 1
}

/** Deterministic hash → [0,1). Keeps the city stable while scrubbing. */
function hash(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return n - Math.floor(n)
}

// ————————————————————————————————————————————————————————————————
// Camera keyframes across the journey (p = 0 → 1)
// ————————————————————————————————————————————————————————————————
const KP = [0.00, 0.14, 0.30, 0.48, 0.62, 0.74, 0.83, 0.92, 1.00]
const K_CZ = [2, 10, 22, 40, 66, 96, 122, 132, 138] // forward position (accelerating)
const K_CY = [48, 34, 18, 9, 6, 5, 9, 22, 34] //     camera height above the die
const K_HOR = [0.30, 0.34, 0.40, 0.46, 0.5, 0.52, 0.5, 0.5, 0.5] // horizon screen-frac
const K_FOV = [0.9, 0.96, 1.02, 1.08, 1.2, 1.5, 2.2, 1.0, 1.0] //  focal length (zoom/speed feel)
const K_FOG = [0.55, 0.5, 0.44, 0.4, 0.44, 0.55, 0.85, 1.0, 1.0]
const K_WHITE = [0, 0, 0, 0, 0.05, 0.4, 0.96, 0.42, 0.0] //         bloom / point of light
const K_REVEAL = [0, 0, 0, 0, 0, 0, 0.18, 0.72, 1.0] //            fingertip + chip reveal
const K_WAFER = [1, 0.82, 0.42, 0.06, 0, 0, 0, 0, 0] //            wafer rim cue (phase A)

// World layout
const GS = 5 //        grid spacing (world units)
const LANES = 7 //     lateral lanes (gx from -LANES..LANES)
const DEPTH = 72 //    render distance ahead of camera

// Palette (deep-space silicon at night)
const BG = '5,7,13'
const TEAL = '120,238,214'
const WARM = '255,178,92'
const MAG = '206,128,255'

type Cam = {
  cz: number; cy: number; hor: number; fov: number
  fog: number; white: number; reveal: number; wafer: number
}

export default function GenesisExperience() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const capRefs = useRef<(HTMLDivElement | null)[]>([])
  const hintRef = useRef<HTMLDivElement | null>(null)

  // target = raw scroll progress; disp = eased value the frame actually draws
  const target = useRef(0)
  const disp = useRef(0)

  useEffect(() => {
    const canvas = canvasRef.current
    const scroller = scrollerRef.current
    if (!canvas || !scroller) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let W = 0, H = 0, dpr = 1
    let raf = 0

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      W = canvas.clientWidth
      H = canvas.clientHeight
      canvas.width = Math.round(W * dpr)
      canvas.height = Math.round(H * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const onScroll = () => {
      const rect = scroller.getBoundingClientRect()
      const total = scroller.offsetHeight - window.innerHeight
      target.current = clamp(total > 0 ? -rect.top / total : 0)
    }

    // ——— projection ———
    const project = (cam: Cam, wx: number, wy: number, wz: number) => {
      const dz = wz - cam.cz
      const scale = (H * cam.fov) / dz
      return {
        x: W / 2 + wx * scale,
        y: H * cam.hor + (cam.cy - wy) * scale,
        s: scale,
        dz,
      }
    }

    const draw = (p: number, clock: number) => {
      const cam: Cam = {
        cz: sample(KP, K_CZ, p),
        cy: sample(KP, K_CY, p),
        hor: sample(KP, K_HOR, p),
        fov: sample(KP, K_FOV, p),
        fog: sample(KP, K_FOG, p),
        white: sample(KP, K_WHITE, p),
        reveal: sample(KP, K_REVEAL, p),
        wafer: sample(KP, K_WAFER, p),
      }

      // backdrop
      const bg = ctx.createLinearGradient(0, 0, 0, H)
      bg.addColorStop(0, `rgb(${BG})`)
      bg.addColorStop(0.55, '#070b16')
      bg.addColorStop(1, '#03040a')
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, W, H)

      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'

      const near = cam.cz + 0.6
      const far = cam.cz + DEPTH
      const fogFade = (wz: number) => {
        const f = clamp((wz - cam.cz) / DEPTH)
        return Math.pow(1 - f, 1.35) * (1 - cam.fog * 0.45)
      }

      // ——— ground circuit grid ———
      // lateral lines (constant z)
      const gzStart = Math.floor(near / GS) * GS
      for (let z = gzStart; z <= far; z += GS) {
        if (z <= near) continue
        const a = project(cam, -LANES * GS, 0, z)
        const b = project(cam, LANES * GS, 0, z)
        const br = clamp(fogFade(z)) * 0.5
        if (br <= 0.01) continue
        ctx.strokeStyle = `rgba(${TEAL},${br})`
        ctx.lineWidth = 1
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke()
      }
      // longitudinal lines (constant x)
      for (let gx = -LANES; gx <= LANES; gx++) {
        const a = project(cam, gx * GS, 0, near)
        const b = project(cam, gx * GS, 0, far)
        const br = (Math.abs(gx) <= 1 ? 0.5 : 0.32) * (1 - cam.fog * 0.35)
        ctx.strokeStyle = `rgba(${TEAL},${br})`
        ctx.lineWidth = Math.abs(gx) <= 1 ? 1.4 : 1
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke()
      }

      // ——— transistor blocks (the city / canyon walls) ———
      // drawn far → near for correct overlap
      for (let z = Math.floor(far / GS) * GS; z >= gzStart; z -= GS) {
        if (z <= near) continue
        const gzi = Math.round(z / GS)
        for (let gx = -LANES; gx <= LANES; gx++) {
          if (Math.abs(gx) <= 1) continue // central street stays open (the flight path)
          const h = hash(gx, gzi)
          if (h < 0.28) continue // gaps → cross-streets
          const wall = Math.abs(gx) >= 2 && Math.abs(gx) <= 4
          const height = (wall ? 6 : 2.5) + h * (wall ? 12 : 5)
          const bw = GS * 0.36
          const cxw = gx * GS

          const bl = project(cam, cxw - bw, 0, z)
          const bR = project(cam, cxw + bw, 0, z)
          const tr = project(cam, cxw + bw, height, z)
          const tl = project(cam, cxw - bw, height, z)
          if (bl.dz <= 0.4 || bR.dz <= 0.4) continue
          if (Math.max(bl.x, bR.x) < -80 || Math.min(bl.x, bR.x) > W + 80) continue

          const fade = clamp(fogFade(z))
          if (fade <= 0.02) continue

          // block body
          ctx.fillStyle = `rgba(9,14,26,${0.55 + fade * 0.4})`
          ctx.beginPath()
          ctx.moveTo(bl.x, bl.y); ctx.lineTo(bR.x, bR.y)
          ctx.lineTo(tr.x, tr.y); ctx.lineTo(tl.x, tl.y); ctx.closePath(); ctx.fill()

          // emissive top edge — the lit rim of the transistor
          const seed = hash(gzi, gx)
          const col = seed > 0.86 ? WARM : seed < 0.12 ? MAG : TEAL
          ctx.strokeStyle = `rgba(${col},${clamp(fade * 0.9)})`
          ctx.lineWidth = 1.4
          ctx.beginPath(); ctx.moveTo(tl.x, tl.y); ctx.lineTo(tr.x, tr.y); ctx.stroke()

          // a couple of lit "circuit" bands on the face
          const bands = 2
          for (let bnd = 1; bnd <= bands; bnd++) {
            const fy = (height * bnd) / (bands + 1)
            const la = project(cam, cxw - bw, fy, z)
            const lb = project(cam, cxw + bw, fy, z)
            ctx.strokeStyle = `rgba(${col},${clamp(fade * 0.22)})`
            ctx.lineWidth = 1
            ctx.beginPath(); ctx.moveTo(la.x, la.y); ctx.lineTo(lb.x, lb.y); ctx.stroke()
          }
        }
      }

      // ——— data pulses (traffic streaming down the lanes) ———
      const pulseSpeed = reduce ? 0 : 1
      const laneSet = [-1, 0, 1, -3, 3, -5, 5]
      for (const gx of laneSet) {
        const perLane = 4
        for (let k = 0; k < perLane; k++) {
          const seed = hash(gx * 3.3, k * 7.7)
          const t = ((clock * 0.00016 * pulseSpeed + seed + k / perLane) % 1)
          const wz = cam.cz + DEPTH * (1 - t) // far → near
          if (wz <= near) continue
          const wy = 0.35
          const pr = project(cam, gx * GS, wy, wz)
          if (pr.dz <= 0.4) continue
          const fade = clamp(fogFade(wz))
          const col = gx === 0 ? WARM : Math.abs(gx) >= 5 ? MAG : TEAL
          const r = clamp(pr.s * 0.05, 0.6, 7)
          const glow = ctx.createRadialGradient(pr.x, pr.y, 0, pr.x, pr.y, r * 3)
          glow.addColorStop(0, `rgba(${col},${clamp(fade)})`)
          glow.addColorStop(1, `rgba(${col},0)`)
          ctx.fillStyle = glow
          ctx.beginPath(); ctx.arc(pr.x, pr.y, r * 3, 0, Math.PI * 2); ctx.fill()
          ctx.fillStyle = `rgba(255,255,255,${clamp(fade * 0.9)})`
          ctx.beginPath(); ctx.arc(pr.x, pr.y, r * 0.7, 0, Math.PI * 2); ctx.fill()
        }
      }

      // ——— wafer rim cue (phase A): a curved edge that says "this is a disc" ———
      if (cam.wafer > 0.01) {
        const a = cam.wafer
        ctx.save()
        const rimR = W * (1.9 - a * 0.5)
        const cxr = W / 2
        const cyr = H * (cam.hor) - rimR + H * 0.16 * a
        const grad = ctx.createRadialGradient(cxr, cyr, rimR * 0.985, cxr, cyr, rimR)
        grad.addColorStop(0, `rgba(${TEAL},0)`)
        grad.addColorStop(0.6, `rgba(${TEAL},${0.5 * a})`)
        grad.addColorStop(1, `rgba(${TEAL},0)`)
        ctx.strokeStyle = grad
        ctx.lineWidth = 2
        ctx.beginPath(); ctx.arc(cxr, cyr, rimR, 0, Math.PI * 2); ctx.stroke()
        // faint outer darkness beyond the wafer edge
        ctx.globalCompositeOperation = 'multiply'
        const dk = ctx.createRadialGradient(cxr, cyr, rimR * 0.9, cxr, cyr, rimR * 1.25)
        dk.addColorStop(0, 'rgba(255,255,255,1)')
        dk.addColorStop(1, `rgba(0,0,0,${0.55 * a})`)
        ctx.fillStyle = dk
        ctx.fillRect(0, 0, W, H)
        ctx.restore()
      }

      // ambient vignette
      const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.2, W / 2, H / 2, H * 0.85)
      vg.addColorStop(0, 'rgba(0,0,0,0)')
      vg.addColorStop(1, 'rgba(0,0,0,0.55)')
      ctx.fillStyle = vg
      ctx.fillRect(0, 0, W, H)

      // ——— acceleration streaks + whiteout (collapse to a point of light) ———
      if (cam.white > 0.01) {
        const w = cam.white
        const wpk = reduce ? Math.min(w, 0.6) : w
        ctx.save()
        ctx.globalCompositeOperation = 'lighter'
        const streaks = reduce ? 0 : 90
        for (let i = 0; i < streaks; i++) {
          const ang = hash(i, 1) * Math.PI * 2
          const len = (0.12 + hash(i, 2) * 0.6) * Math.max(W, H) * w
          const r0 = (0.02 + hash(i, 3) * 0.1) * Math.max(W, H)
          const x0 = W / 2 + Math.cos(ang) * r0
          const y0 = H / 2 + Math.sin(ang) * r0
          const x1 = W / 2 + Math.cos(ang) * (r0 + len)
          const y1 = H / 2 + Math.sin(ang) * (r0 + len)
          ctx.strokeStyle = `rgba(220,240,255,${0.06 * w})`
          ctx.lineWidth = 1.2
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke()
        }
        // central bloom
        const bloomR = Math.max(W, H) * (0.05 + wpk * 0.9)
        const bl = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, bloomR)
        bl.addColorStop(0, `rgba(255,255,255,${wpk})`)
        bl.addColorStop(0.25, `rgba(210,240,255,${wpk * 0.8})`)
        bl.addColorStop(1, 'rgba(120,200,255,0)')
        ctx.fillStyle = bl
        ctx.fillRect(0, 0, W, H)
        ctx.restore()
      }

      // ——— reveal: the chip resting on a fingertip ———
      if (cam.reveal > 0.01) {
        const rv = smooth(clamp(cam.reveal))
        // dim the tunnel behind
        ctx.fillStyle = `rgba(3,4,10,${rv})`
        ctx.fillRect(0, 0, W, H)
        drawReveal(ctx, W, H, rv, clock, reduce)
      }

      // ——— caption + hint opacity (driven imperatively, no re-render) ———
      const caps = [
        windowRamp(p, 0.02, 0.06, 0.16, 0.24),
        windowRamp(p, 0.26, 0.31, 0.42, 0.5),
        windowRamp(p, 0.52, 0.57, 0.68, 0.76),
        windowRamp(p, 0.9, 0.95, 1.0, 1.01),
      ]
      capRefs.current.forEach((el, i) => {
        if (el) el.style.opacity = String(caps[i] ?? 0)
      })
      if (hintRef.current) hintRef.current.style.opacity = String(windowRamp(p, 0, 0.001, 0.02, 0.06))
    }

    const frame = () => {
      // ease the drawn value toward the scroll target for a buttery scrub
      if (reduce) disp.current = target.current
      else disp.current += (target.current - disp.current) * 0.1
      draw(disp.current, performance.now())
      raf = requestAnimationFrame(frame)
    }

    resize()
    onScroll()
    disp.current = target.current
    window.addEventListener('resize', resize)
    window.addEventListener('scroll', onScroll, { passive: true })
    raf = requestAnimationFrame(frame)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      window.removeEventListener('scroll', onScroll)
    }
  }, [])

  return (
    <div style={{ background: '#03040a', color: '#e8eef7' }}>
      {/* fixed brand mark */}
      <header style={styles.header}>
        <span style={styles.brand}>FORGE</span>
        <span style={styles.navRight}>GENESIS · AI INFERENCE SILICON</span>
      </header>

      {/* the scroll-scrubbed journey */}
      <section ref={scrollerRef} style={{ height: '640vh', position: 'relative' }}>
        <div style={styles.sticky}>
          <canvas ref={canvasRef} style={styles.canvas} />

          {/* caption overlays (crisp DOM text, opacity driven per frame) */}
          <div style={styles.capWrap}>
            <div ref={(el) => { capRefs.current[0] = el }} style={styles.cap}>
              <div style={styles.eyebrow}>GENESIS</div>
              <h2 style={styles.capH}>This is not a city.</h2>
            </div>
            <div ref={(el) => { capRefs.current[1] = el }} style={styles.cap}>
              <div style={styles.eyebrow}>4&nbsp;NANOMETERS</div>
              <h2 style={styles.capH}>It&rsquo;s a single wafer of silicon.</h2>
              <p style={styles.capP}>Every light is a decision, made a billion times a second.</p>
            </div>
            <div ref={(el) => { capRefs.current[2] = el }} style={styles.cap}>
              <div style={styles.eyebrow}>10.2&nbsp;BILLION&nbsp;TRANSISTORS</div>
              <h2 style={styles.capH}>One clock. No traffic jams.</h2>
            </div>
            <div ref={(el) => { capRefs.current[3] = el }} style={{ ...styles.cap, ...styles.capFinal }}>
              <div style={styles.eyebrowBig}>FORGE&nbsp;·&nbsp;GENESIS</div>
              <h2 style={styles.capFinalH}>The universe is the size of your thumbnail.</h2>
              <div style={styles.ctaRow}>
                <a href="#access" style={styles.ctaPrimary}>Request access</a>
                <a href="#spec" style={styles.ctaGhost}>Read the spec</a>
              </div>
            </div>
          </div>

          <div ref={hintRef} style={styles.hint}>
            <span>SCROLL TO ENTER</span>
            <span style={styles.hintBar} />
          </div>
        </div>
      </section>

      {/* ——— real landing content below the journey ——— */}
      <main style={styles.main}>
        <section id="spec" style={styles.specSection}>
          <div style={styles.specGrid}>
            {[
              ['4nm', 'Process node'],
              ['10.2B', 'Transistors'],
              ['912', 'TOPS (INT8)'],
              ['8W', 'Typical power'],
            ].map(([n, l]) => (
              <div key={l} style={styles.specCell}>
                <div style={styles.specNum}>{n}</div>
                <div style={styles.specLabel}>{l}</div>
              </div>
            ))}
          </div>
        </section>

        <section style={styles.features}>
          {[
            ['Macro-parallel fabric', 'Ten billion transistors on one synchronous clock — every unit reachable in a single hop.'],
            ['On-die memory lake', 'Weights live beside the compute. No off-chip round trips, no stalls, no waiting.'],
            ['Cold by design', 'Full inference at eight watts. It runs in a fanless sleeve, at the edge, in your hand.'],
          ].map(([h, b]) => (
            <div key={h} style={styles.feature}>
              <h3 style={styles.featureH}>{h}</h3>
              <p style={styles.featureP}>{b}</p>
            </div>
          ))}
        </section>

        <section id="access" style={styles.finalCta}>
          <h2 style={styles.finalH}>Hold the whole model in your hand.</h2>
          <p style={styles.finalP}>Genesis developer kits ship this winter. Request an allocation.</p>
          <a href="mailto:access@forge.example" style={styles.ctaPrimary}>Request access</a>
          <footer style={styles.footer}>FORGE — Genesis · a concept landing page · not a real product</footer>
        </section>
      </main>
    </div>
  )
}

// ————————————————————————————————————————————————————————————————
// Reveal frame: a glowing chip resting on a fingertip
// ————————————————————————————————————————————————————————————————
function drawReveal(
  ctx: CanvasRenderingContext2D,
  W: number, H: number, rv: number, clock: number, reduce: boolean,
) {
  const cx = W / 2
  const cy = H * 0.46
  const size = Math.min(W, H) * (0.16 + rv * 0.06)
  const pulse = reduce ? 1 : 0.85 + Math.sin(clock * 0.003) * 0.15

  // fingertip silhouette rising from the bottom, cupping the chip
  const tipY = H * (1.18 - rv * 0.32)
  const tipR = Math.min(W, H) * 0.42
  const tipGrad = ctx.createRadialGradient(cx, tipY, tipR * 0.4, cx, tipY, tipR)
  tipGrad.addColorStop(0, `rgba(22,26,38,${rv})`)
  tipGrad.addColorStop(1, `rgba(6,8,14,${rv})`)
  ctx.fillStyle = tipGrad
  ctx.beginPath(); ctx.arc(cx, tipY, tipR, 0, Math.PI * 2); ctx.fill()
  // rim light on the fingertip
  ctx.strokeStyle = `rgba(${TEAL},${0.35 * rv})`
  ctx.lineWidth = 2
  ctx.beginPath(); ctx.arc(cx, tipY, tipR, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke()

  // chip halo
  const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 2.4)
  halo.addColorStop(0, `rgba(${TEAL},${0.5 * rv * pulse})`)
  halo.addColorStop(0.4, `rgba(${TEAL},${0.14 * rv})`)
  halo.addColorStop(1, `rgba(${TEAL},0)`)
  ctx.fillStyle = halo
  ctx.beginPath(); ctx.arc(cx, cy, size * 2.4, 0, Math.PI * 2); ctx.fill()

  // pins
  ctx.strokeStyle = `rgba(${TEAL},${0.7 * rv})`
  ctx.lineWidth = Math.max(1.5, size * 0.03)
  const pins = 7
  for (let i = 0; i < pins; i++) {
    const t = (i + 0.5) / pins
    const px = cx - size + t * size * 2
    // top + bottom pins
    ctx.beginPath(); ctx.moveTo(px, cy - size); ctx.lineTo(px, cy - size - size * 0.18); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(px, cy + size); ctx.lineTo(px, cy + size + size * 0.18); ctx.stroke()
    const py = cy - size + t * size * 2
    ctx.beginPath(); ctx.moveTo(cx - size, py); ctx.lineTo(cx - size - size * 0.18, py); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(cx + size, py); ctx.lineTo(cx + size + size * 0.18, py); ctx.stroke()
  }

  // chip body
  const bodyGrad = ctx.createLinearGradient(cx - size, cy - size, cx + size, cy + size)
  bodyGrad.addColorStop(0, '#0c1120')
  bodyGrad.addColorStop(1, '#05070f')
  roundRect(ctx, cx - size, cy - size, size * 2, size * 2, size * 0.12)
  ctx.fillStyle = bodyGrad
  ctx.fill()
  ctx.strokeStyle = `rgba(${TEAL},${0.55 * rv})`
  ctx.lineWidth = Math.max(1, size * 0.02)
  ctx.stroke()

  // internal circuit tracery
  ctx.save()
  ctx.beginPath()
  roundRect(ctx, cx - size, cy - size, size * 2, size * 2, size * 0.12)
  ctx.clip()
  ctx.strokeStyle = `rgba(${TEAL},${0.25 * rv})`
  ctx.lineWidth = 1
  for (let i = 1; i < 6; i++) {
    const g = cy - size + (i / 6) * size * 2
    ctx.beginPath(); ctx.moveTo(cx - size, g); ctx.lineTo(cx + size, g); ctx.stroke()
    const gx = cx - size + (i / 6) * size * 2
    ctx.beginPath(); ctx.moveTo(gx, cy - size); ctx.lineTo(gx, cy + size); ctx.stroke()
  }
  ctx.restore()

  // the core — the leftover point of light
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.5)
  core.addColorStop(0, `rgba(255,255,255,${rv * pulse})`)
  core.addColorStop(0.4, `rgba(${TEAL},${rv * pulse})`)
  core.addColorStop(1, `rgba(${TEAL},0)`)
  ctx.fillStyle = core
  ctx.beginPath(); ctx.arc(cx, cy, size * 0.5, 0, Math.PI * 2); ctx.fill()

  // engraved label
  ctx.fillStyle = `rgba(${TEAL},${0.8 * rv})`
  ctx.font = `${Math.round(size * 0.14)}px 'DM Mono', monospace`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('GENESIS', cx, cy + size * 0.62)
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

// ————————————————————————————————————————————————————————————————
// Inline styles (kept local so the route is self-contained)
// ————————————————————————————————————————————————————————————————
const styles: Record<string, React.CSSProperties> = {
  header: {
    position: 'fixed', top: 0, left: 0, right: 0, zIndex: 20,
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: '18px 28px', mixBlendMode: 'difference',
  },
  brand: { fontFamily: "'Bebas Neue', sans-serif", fontSize: 26, letterSpacing: 4, color: '#fff' },
  navRight: { fontFamily: "'DM Mono', monospace", fontSize: 11, letterSpacing: 2, color: '#fff', opacity: 0.75 },
  sticky: {
    position: 'sticky', top: 0, height: '100vh', width: '100%', overflow: 'hidden',
  },
  canvas: { position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' },
  capWrap: { position: 'absolute', inset: 0, pointerEvents: 'none' },
  cap: {
    position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%,-50%)',
    width: 'min(760px, 88vw)', textAlign: 'center', opacity: 0,
    transition: 'opacity 60ms linear',
  },
  capFinal: { pointerEvents: 'auto' },
  eyebrow: {
    fontFamily: "'DM Mono', monospace", fontSize: 12, letterSpacing: 5,
    color: '#78eed6', marginBottom: 16, textTransform: 'uppercase',
  },
  eyebrowBig: {
    fontFamily: "'DM Mono', monospace", fontSize: 13, letterSpacing: 7,
    color: '#78eed6', marginBottom: 18,
  },
  capH: {
    fontFamily: "'Bebas Neue', sans-serif", fontSize: 'clamp(38px, 7vw, 84px)',
    lineHeight: 1.0, letterSpacing: 1, margin: 0, color: '#f2f6fc',
  },
  capFinalH: {
    fontFamily: "'Bebas Neue', sans-serif", fontSize: 'clamp(34px, 6vw, 74px)',
    lineHeight: 1.02, margin: 0, color: '#f2f6fc',
  },
  capP: {
    fontFamily: "'Barlow', sans-serif", fontSize: 'clamp(14px,1.6vw,18px)',
    color: '#a9b6c9', marginTop: 16,
  },
  ctaRow: { display: 'flex', gap: 14, justifyContent: 'center', marginTop: 30, flexWrap: 'wrap' },
  ctaPrimary: {
    fontFamily: "'DM Mono', monospace", fontSize: 13, letterSpacing: 1,
    padding: '13px 26px', borderRadius: 999, textDecoration: 'none',
    color: '#03130f', background: '#78eed6', fontWeight: 500,
  },
  ctaGhost: {
    fontFamily: "'DM Mono', monospace", fontSize: 13, letterSpacing: 1,
    padding: '13px 26px', borderRadius: 999, textDecoration: 'none',
    color: '#dbe6f2', border: '1px solid rgba(219,230,242,0.35)',
  },
  hint: {
    position: 'absolute', bottom: 30, left: '50%', transform: 'translateX(-50%)',
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
    fontFamily: "'DM Mono', monospace", fontSize: 11, letterSpacing: 4, color: '#8ba0b8',
  },
  hintBar: { width: 1, height: 42, background: 'linear-gradient(#78eed6, transparent)' },
  main: { position: 'relative', zIndex: 2, background: '#03040a' },
  specSection: { borderTop: '1px solid rgba(120,238,214,0.15)', padding: '90px 24px' },
  specGrid: {
    maxWidth: 1000, margin: '0 auto', display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 24,
  },
  specCell: { textAlign: 'center' },
  specNum: { fontFamily: "'Bebas Neue', sans-serif", fontSize: 'clamp(44px,6vw,72px)', color: '#78eed6', lineHeight: 1 },
  specLabel: { fontFamily: "'DM Mono', monospace", fontSize: 12, letterSpacing: 2, color: '#8ba0b8', marginTop: 8 },
  features: {
    maxWidth: 1080, margin: '0 auto', padding: '40px 24px 100px',
    display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 40,
  },
  feature: { borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 22 },
  featureH: { fontFamily: "'Bebas Neue', sans-serif", fontSize: 28, letterSpacing: 1, margin: '0 0 12px', color: '#eef3fa' },
  featureP: { fontFamily: "'Barlow', sans-serif", fontSize: 16, lineHeight: 1.6, color: '#a9b6c9', margin: 0 },
  finalCta: { textAlign: 'center', padding: '100px 24px 120px', borderTop: '1px solid rgba(120,238,214,0.15)' },
  finalH: { fontFamily: "'Bebas Neue', sans-serif", fontSize: 'clamp(40px,7vw,88px)', margin: '0 0 16px', color: '#f2f6fc' },
  finalP: { fontFamily: "'Barlow', sans-serif", fontSize: 18, color: '#a9b6c9', margin: '0 0 32px' },
  footer: { marginTop: 60, fontFamily: "'DM Mono', monospace", fontSize: 11, letterSpacing: 2, color: '#5a6b80' },
}
