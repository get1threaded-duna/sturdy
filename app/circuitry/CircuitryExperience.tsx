'use client'

import { useEffect, useRef } from 'react'

/**
 * CIRCUITRY — an 8-second extreme-macro camera journey, driven by scroll.
 *
 * Concept #2: the camera opens on the micro-textured landscape of a single
 * keycap (plastic dunes), dives into the gap between keys and plunges down
 * the switch stem, travels inside the switch as the spring compresses and the
 * gold contact leaves snap shut in a lightning arc, then pulls back out along
 * glowing PCB traces to reveal the whole keyboard.
 *
 * Rendered procedurally on one <canvas>; scroll scrubs the journey (p: 0 → 1).
 * Brand: AXON — "Every keypress is an event."  No video, no libraries.
 */

// ——— maths ———
const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (t: number) => t * t * (3 - 2 * t)
function windowRamp(p: number, a: number, b: number, c: number, d: number): number {
  if (p < a || p > d) return 0
  if (p < b) return smooth((p - a) / (b - a))
  if (p > c) return smooth(1 - (p - c) / (d - c))
  return 1
}
function hash(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return n - Math.floor(n)
}
function fbm(x: number): number {
  return Math.sin(x) * 0.5 + Math.sin(x * 2.13 + 1.7) * 0.25 + Math.sin(x * 4.7 + 0.3) * 0.12
}

// ——— palette (warm gold / electric arc) ———
const GOLD = '245,185,95'
const AMBER = '255,150,60'
const ARC = '196,226,255'
const PLASTIC = '176,168,158'

export default function CircuitryExperience() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const capRefs = useRef<(HTMLDivElement | null)[]>([])
  const hintRef = useRef<HTMLDivElement | null>(null)
  const target = useRef(0)
  const disp = useRef(0)

  useEffect(() => {
    const canvas = canvasRef.current
    const scroller = scrollerRef.current
    if (!canvas || !scroller) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let W = 0, H = 0, dpr = 1, raf = 0

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      W = canvas.clientWidth; H = canvas.clientHeight
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    const onScroll = () => {
      const rect = scroller.getBoundingClientRect()
      const total = scroller.offsetHeight - window.innerHeight
      target.current = clamp(total > 0 ? -rect.top / total : 0)
    }

    const draw = (p: number, clock: number) => {
      // warm near-black base
      ctx.fillStyle = '#0a0908'
      ctx.fillRect(0, 0, W, H)

      // crossfade weights per phase (one continuous journey)
      const wTerrain = windowRamp(p, -1, 0, 0.2, 0.32)
      const wDive = windowRamp(p, 0.18, 0.3, 0.44, 0.52)
      const wSwitch = windowRamp(p, 0.44, 0.53, 0.72, 0.8)
      const wBoard = windowRamp(p, 0.72, 0.82, 1.1, 2)

      if (wTerrain > 0.01) withAlpha(ctx, wTerrain, () => drawTerrain(ctx, W, H, clamp(p / 0.3), clock, reduce))
      if (wDive > 0.01) withAlpha(ctx, wDive, () => drawDive(ctx, W, H, clamp((p - 0.2) / 0.3), clock, reduce))
      if (wSwitch > 0.01) withAlpha(ctx, wSwitch, () => drawSwitch(ctx, W, H, clamp((p - 0.44) / 0.36), clock, reduce))
      if (wBoard > 0.01) withAlpha(ctx, wBoard, () => drawBoard(ctx, W, H, clamp((p - 0.72) / 0.28), clock, reduce))

      // vignette
      const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.25, W / 2, H / 2, H * 0.9)
      vg.addColorStop(0, 'rgba(0,0,0,0)')
      vg.addColorStop(1, 'rgba(0,0,0,0.5)')
      ctx.fillStyle = vg
      ctx.fillRect(0, 0, W, H)

      // caption + hint opacity
      const caps = [
        windowRamp(p, 0.02, 0.06, 0.15, 0.22),
        windowRamp(p, 0.3, 0.35, 0.42, 0.5),
        windowRamp(p, 0.56, 0.61, 0.68, 0.74),
        windowRamp(p, 0.88, 0.93, 1.0, 1.01),
      ]
      capRefs.current.forEach((el, i) => { if (el) el.style.opacity = String(caps[i] ?? 0) })
      if (hintRef.current) hintRef.current.style.opacity = String(windowRamp(p, 0, 0.001, 0.02, 0.06))
    }

    const frame = () => {
      if (reduce) disp.current = target.current
      else disp.current += (target.current - disp.current) * 0.1
      draw(disp.current, performance.now())
      raf = requestAnimationFrame(frame)
    }

    resize(); onScroll(); disp.current = target.current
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
    <div style={{ background: '#0a0908', color: '#f3ece2' }}>
      <header style={S.header}>
        <span style={S.brand}>AXON</span>
        <span style={S.navRight}>THE ARC KEYBOARD</span>
      </header>

      <section ref={scrollerRef} style={{ height: '640vh', position: 'relative' }}>
        <div style={S.sticky}>
          <canvas ref={canvasRef} style={S.canvas} />
          <div style={S.capWrap}>
            <div ref={(el) => { capRefs.current[0] = el }} style={S.cap}>
              <div style={S.eyebrow}>AXON</div>
              <h2 style={S.capH}>A landscape you type on.</h2>
            </div>
            <div ref={(el) => { capRefs.current[1] = el }} style={S.cap}>
              <div style={S.eyebrow}>1.9&nbsp;MM&nbsp;OF&nbsp;TRAVEL</div>
              <h2 style={S.capH}>Down into the switch.</h2>
            </div>
            <div ref={(el) => { capRefs.current[2] = el }} style={S.cap}>
              <div style={S.eyebrow}>GOLD&nbsp;CROSSPOINT</div>
              <h2 style={S.capH}>Contact.</h2>
            </div>
            <div ref={(el) => { capRefs.current[3] = el }} style={{ ...S.cap, ...S.capFinal }}>
              <div style={S.eyebrowBig}>AXON</div>
              <h2 style={S.capFinalH}>Every keypress is an event.</h2>
              <div style={S.ctaRow}>
                <a href="#reserve" style={S.ctaPrimary}>Reserve yours</a>
                <a href="#spec" style={S.ctaGhost}>The switch</a>
              </div>
            </div>
          </div>
          <div ref={hintRef} style={S.hint}>
            <span>SCROLL TO TYPE</span>
            <span style={S.hintBar} />
          </div>
        </div>
      </section>

      <main style={S.main}>
        <section id="spec" style={S.specSection}>
          <div style={S.specGrid}>
            {[
              ['45gf', 'Arc tactile switch'],
              ['75%', 'Layout'],
              ['2ms', 'Wireless latency'],
              ['6063', 'Aluminium case'],
            ].map(([n, l]) => (
              <div key={l} style={S.specCell}>
                <div style={S.specNum}>{n}</div>
                <div style={S.specLabel}>{l}</div>
              </div>
            ))}
          </div>
        </section>

        <section style={S.features}>
          {[
            ['The Arc switch', 'A gold-crosspoint contact that closes at 1.9 mm. You don’t press it — you trigger it.'],
            ['Sound-tuned chassis', 'Gasket-mounted 6063 aluminium, silicone-dampened. One deep, single-note thock.'],
            ['Nothing in the way', '2 ms wireless, hot-swap sockets, PBT dye-sub keycaps. It ships tuned, out of the box.'],
          ].map(([h, b]) => (
            <div key={h} style={S.feature}>
              <h3 style={S.featureH}>{h}</h3>
              <p style={S.featureP}>{b}</p>
            </div>
          ))}
        </section>

        <section id="reserve" style={S.finalCta}>
          <h2 style={S.finalH}>Feel the event.</h2>
          <p style={S.finalP}>Axon ships this fall. Reserve an early unit.</p>
          <a href="mailto:reserve@axon.example" style={S.ctaPrimary}>Reserve yours</a>
          <footer style={S.footer}>AXON — The Arc Keyboard · a concept landing page · not a real product</footer>
        </section>
      </main>
    </div>
  )
}

// ————————————————————————————————————————————————————————————————
// Rendering helpers
// ————————————————————————————————————————————————————————————————
function withAlpha(ctx: CanvasRenderingContext2D, a: number, fn: () => void) {
  ctx.save(); ctx.globalAlpha = a; fn(); ctx.restore()
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

// Phase A — the keycap surface as macro plastic dunes
function drawTerrain(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, clock: number, reduce: boolean) {
  const hy = H * 0.4
  const sky = ctx.createLinearGradient(0, 0, 0, hy)
  sky.addColorStop(0, '#0a0908'); sky.addColorStop(1, '#1b1410')
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, hy)
  // warm horizon glow
  const hg = ctx.createLinearGradient(0, hy - 90, 0, hy + 30)
  hg.addColorStop(0, 'rgba(255,150,60,0)')
  hg.addColorStop(1, 'rgba(255,150,60,0.14)')
  ctx.fillStyle = hg; ctx.fillRect(0, hy - 90, W, 120)

  const layers = 5
  const drift = reduce ? 0 : clock * 0.00002
  for (let L = 0; L < layers; L++) {
    const f = L / (layers - 1) // 0 far → 1 near
    const yBase = hy + f * f * (H - hy) * 1.08
    const amp = 8 + f * 80 + t * 55 * f
    const freq = 0.005 + L * 0.0016
    const off = (t * (0.5 + L * 1.3) + drift * (1 + L)) * 260 + L * 40
    const light = Math.round(70 + f * 130)
    ctx.beginPath()
    ctx.moveTo(0, H)
    ctx.lineTo(0, yBase + amp * fbm(off * freq))
    for (let x = 0; x <= W; x += 8) {
      ctx.lineTo(x, yBase + amp * fbm((x + off) * freq))
    }
    ctx.lineTo(W, H); ctx.closePath()
    const g = ctx.createLinearGradient(0, yBase - amp, 0, yBase + amp + 40)
    g.addColorStop(0, `rgb(${light},${Math.round(light * 0.86)},${Math.round(light * 0.68)})`)
    g.addColorStop(1, `rgb(${Math.round(light * 0.32)},${Math.round(light * 0.27)},${Math.round(light * 0.22)})`)
    ctx.fillStyle = g; ctx.fill()
  }

  // PBT grain over the near ground
  for (let i = 0; i < 260; i++) {
    const gx = hash(i, 3) * W
    const gy = hy + hash(i, 7) * (H - hy)
    const b = hash(i, 11)
    ctx.fillStyle = `rgba(${PLASTIC},${b * 0.14})`
    ctx.fillRect(gx, gy, b > 0.7 ? 2 : 1, b > 0.7 ? 2 : 1)
  }

  // the gap between keys starts to open at the foot of the frame
  if (t > 0.55) {
    const a = smooth((t - 0.55) / 0.45)
    const gap = ctx.createRadialGradient(W / 2, H * 1.02, 0, W / 2, H * 1.02, H * 0.7 * a)
    gap.addColorStop(0, `rgba(0,0,0,${0.9 * a})`)
    gap.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = gap; ctx.fillRect(0, 0, W, H)
  }
}

// Phase B — plunging down the square switch stem
function drawDive(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, clock: number, reduce: boolean) {
  const cx = W / 2, cy = H * 0.44
  ctx.fillStyle = '#070605'; ctx.fillRect(0, 0, W, H)
  const speed = reduce ? 0 : clock * 0.00012
  const phase = (t * 6 + speed) % 1
  const maxHalf = Math.hypot(W, H) * 0.62

  // the four corner edges of the shaft (sell the perspective)
  ctx.strokeStyle = `rgba(${GOLD},0.1)`; ctx.lineWidth = 1
  for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + dx * maxHalf * 1.4, cy + dy * maxHalf * 1.4); ctx.stroke()
  }

  // ribbed square walls, far (small) → near (large)
  let prev = 0
  for (let i = 24; i >= 0; i--) {
    const local = i - phase
    const half = 12 * Math.pow(1.32, local)
    if (half < 6 || half > maxHalf * 1.35) continue
    const depth = clamp(half / maxHalf) // 0 far → 1 near
    if (prev > 0) {
      ctx.beginPath()
      ctx.rect(cx - half, cy - half, half * 2, half * 2)
      ctx.rect(cx - prev, cy - prev, prev * 2, prev * 2)
      const base = 22 + depth * 72
      const rib = i % 2 === 0 ? 1 : 0.7
      const sh = Math.round(base * rib)
      ctx.fillStyle = `rgb(${sh},${Math.round(sh * 0.85)},${Math.round(sh * 0.64)})`
      ctx.fill('evenodd')
    }
    ctx.strokeStyle = `rgba(${GOLD},${0.08 + depth * 0.24})`
    ctx.lineWidth = 1
    ctx.strokeRect(cx - half, cy - half, half * 2, half * 2)
    prev = half
  }

  // warm light from the gap receding above; deepening dark below
  const g = ctx.createLinearGradient(0, 0, 0, H)
  g.addColorStop(0, `rgba(${AMBER},0.24)`)
  g.addColorStop(0.45, 'rgba(0,0,0,0)')
  g.addColorStop(1, 'rgba(0,0,0,0.42)')
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)

  // vertical speed streaks
  if (!reduce) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    for (let i = 0; i < 44; i++) {
      const sx = cx + (hash(i, 2) - 0.5) * W
      const len = 50 + hash(i, 5) * 180
      const sy = ((hash(i, 8) + speed * 4.5) % 1) * H
      ctx.strokeStyle = `rgba(${GOLD},0.06)`
      ctx.lineWidth = 1
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx, sy + len); ctx.stroke()
    }
    ctx.restore()
  }
}

// Phase C — inside the switch: spring compresses, gold leaves snap, arc fires
function drawSwitch(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, clock: number, reduce: boolean) {
  const cx = W / 2, cy = H * 0.52
  ctx.fillStyle = '#0b0806'; ctx.fillRect(0, 0, W, H)
  const min = Math.min(W, H)

  // compression: leaves close as t → ~0.5, arc fires, then hold closed
  const closeAmt = smooth(clamp(t / 0.5))
  const arc = windowRamp(t, 0.42, 0.5, 0.54, 0.66) * (reduce ? 0.5 : 1)
  const pulse = reduce ? 1 : 0.85 + Math.sin(clock * 0.004) * 0.15

  // housing interior walls
  const hw = min * 0.34
  const wall = ctx.createLinearGradient(cx - hw, 0, cx + hw, 0)
  wall.addColorStop(0, '#000000'); wall.addColorStop(0.5, '#151009'); wall.addColorStop(1, '#000000')
  ctx.fillStyle = wall
  roundRect(ctx, cx - hw, cy - min * 0.42, hw * 2, min * 0.86, 14); ctx.fill()

  // spring — stacked ellipses, compressing
  const springTop = cy + min * 0.06
  const springBot = cy + min * 0.4
  const coils = 9
  const spacing = lerp(1, 0.55, closeAmt)
  ctx.lineWidth = 3
  for (let i = 0; i < coils; i++) {
    const yy = springBot - (springBot - springTop) * (i / coils) * spacing
    const rw = min * 0.12
    const shade = 120 + i * 6
    ctx.strokeStyle = `rgb(${shade},${Math.round(shade * 0.82)},${Math.round(shade * 0.55)})`
    ctx.beginPath(); ctx.ellipse(cx, yy, rw, rw * 0.26, 0, 0, Math.PI * 2); ctx.stroke()
  }

  // gold contact leaves — two blades reaching in from the sides toward the centre
  const gap = lerp(min * 0.3, min * 0.012, closeAmt)
  const tipY = cy - min * 0.06
  const drawLeaf = (dir: number) => {
    const rootX = cx + dir * min * 0.36
    const tipX = cx + dir * gap
    ctx.beginPath()
    ctx.moveTo(rootX, cy - min * 0.24)
    ctx.quadraticCurveTo(cx + dir * min * 0.2, cy - min * 0.02, tipX, tipY)
    ctx.quadraticCurveTo(cx + dir * min * 0.24, cy - min * 0.14, rootX, cy - min * 0.12)
    ctx.closePath()
    const lg = ctx.createLinearGradient(rootX, 0, tipX, 0)
    lg.addColorStop(0, `rgba(${GOLD},0.5)`)
    lg.addColorStop(1, `rgba(255,214,140,0.95)`)
    ctx.fillStyle = lg; ctx.fill()
    ctx.strokeStyle = `rgba(255,235,190,0.7)`; ctx.lineWidth = 1.5; ctx.stroke()
  }
  drawLeaf(-1); drawLeaf(1)

  // the arc — lightning across the closing gap + bloom
  if (arc > 0.01) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    const bloom = ctx.createRadialGradient(cx, tipY, 0, cx, tipY, min * 0.5 * arc)
    bloom.addColorStop(0, `rgba(${ARC},${0.9 * arc})`)
    bloom.addColorStop(0.3, `rgba(${ARC},${0.35 * arc})`)
    bloom.addColorStop(1, `rgba(${ARC},0)`)
    ctx.fillStyle = bloom; ctx.fillRect(0, 0, W, H)
    const bolts = reduce ? 1 : 3
    for (let b = 0; b < bolts; b++) {
      const seed = Math.floor(clock * 0.05) + b * 31
      bolt(ctx, cx - gap, tipY, cx + gap, tipY, arc, seed, min)
    }
    ctx.restore()
  } else if (closeAmt > 0.9) {
    // settled contact glow after the event
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    const g = ctx.createRadialGradient(cx, tipY, 0, cx, tipY, min * 0.12 * pulse)
    g.addColorStop(0, `rgba(${AMBER},${0.5 * pulse})`)
    g.addColorStop(1, `rgba(${AMBER},0)`)
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, tipY, min * 0.12, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }
}

function bolt(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, intensity: number, seed: number, min: number) {
  const segs = 7
  const jit = min * 0.06 * intensity
  ctx.beginPath(); ctx.moveTo(x0, y0)
  for (let i = 1; i < segs; i++) {
    const tt = i / segs
    ctx.lineTo(
      x0 + (x1 - x0) * tt + (hash(i, seed) - 0.5) * jit,
      y0 + (y1 - y0) * tt + (hash(i, seed + 9) - 0.5) * jit,
    )
  }
  ctx.lineTo(x1, y1)
  ctx.strokeStyle = `rgba(${ARC},${intensity})`; ctx.lineWidth = 3; ctx.stroke()
  ctx.strokeStyle = `rgba(255,255,255,${intensity})`; ctx.lineWidth = 1.2; ctx.stroke()
}

// Phase D — pull back along PCB traces to the whole keyboard
function drawBoard(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, clock: number, reduce: boolean) {
  const cx = W / 2, cy = H * 0.6
  const pulse = reduce ? 1 : 0.85 + Math.sin(clock * 0.004) * 0.15

  // PCB traces radiating out — strong early, fading as the board arrives
  const traceA = smooth(1 - clamp(t / 0.55))
  if (traceA > 0.01) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    const lanes = 26
    for (let i = 0; i < lanes; i++) {
      const ang = (i / lanes) * Math.PI * 2 + i * 0.3
      const steps = 5
      let px = cx, py = cy, a = ang
      ctx.beginPath(); ctx.moveTo(px, py)
      for (let s = 0; s < steps; s++) {
        a += (hash(i, s) - 0.5) * 1.4
        const seg = (0.12 + hash(i, s + 3) * 0.16) * Math.max(W, H)
        px += Math.cos(a) * seg; py += Math.sin(a) * seg
        ctx.lineTo(px, py)
        ctx.fillStyle = `rgba(${GOLD},${0.5 * traceA})`
        ctx.fillRect(px - 1.5, py - 1.5, 3, 3) // via pads
      }
      ctx.strokeStyle = `rgba(${GOLD},${0.28 * traceA})`
      ctx.lineWidth = 1.2; ctx.stroke()
    }
    ctx.restore()
  }

  // the keyboard, scaling up from the contact point
  const s = smooth(clamp(t / 0.7))
  if (s <= 0.01) return
  const caseW = Math.min(W * 0.82, 1000) * s
  const caseH = caseW * 0.34
  const x0 = cx - caseW / 2, y0 = cy - caseH / 2

  ctx.save()
  ctx.globalAlpha = s
  // underglow
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, caseW * 0.7)
  glow.addColorStop(0, `rgba(${AMBER},${0.28 * pulse})`)
  glow.addColorStop(0.6, `rgba(${AMBER},0.06)`)
  glow.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H)

  // aluminium case
  roundRect(ctx, x0, y0, caseW, caseH, caseH * 0.12)
  const cg = ctx.createLinearGradient(0, y0, 0, y0 + caseH)
  cg.addColorStop(0, '#3a352d'); cg.addColorStop(0.5, '#211d18'); cg.addColorStop(1, '#100d0a')
  ctx.fillStyle = cg; ctx.fill()
  ctx.strokeStyle = `rgba(${GOLD},0.25)`; ctx.lineWidth = 1; ctx.stroke()

  // keys — five rows of a 75%-ish layout
  const pad = caseW * 0.03
  const gx0 = x0 + pad, gy0 = y0 + pad
  const gw = caseW - pad * 2, gh = caseH - pad * 2
  const rows = [15, 15, 14, 13, 9]
  const rowH = gh / rows.length
  const litKey = Math.floor((clock * 0.001) % 40)
  let keyIdx = 0
  for (let r = 0; r < rows.length; r++) {
    const n = rows[r]
    const isSpace = r === rows.length - 1
    const ky = gy0 + r * rowH + rowH * 0.12
    const kh = rowH * 0.76
    if (isSpace) {
      // bottom row with a wide spacebar
      const units = [1.25, 1.25, 1.25, 6.25, 1.25, 1.25, 1.25, 1.25]
      const total = units.reduce((a, b) => a + b, 0)
      let cxk = gx0
      for (let u = 0; u < units.length; u++) {
        const kw = (gw * units[u]) / total - gw * 0.006
        drawKey(ctx, cxk, ky, kw, kh, keyIdx === litKey ? pulse : 0)
        cxk += (gw * units[u]) / total
        keyIdx++
      }
    } else {
      const kw = gw / n - gw * 0.006
      for (let c = 0; c < n; c++) {
        const kx = gx0 + (gw / n) * c
        drawKey(ctx, kx, ky, kw, kh, keyIdx === litKey ? pulse : 0)
        keyIdx++
      }
    }
  }
  ctx.restore()
}

function drawKey(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, glow: number) {
  if (w <= 1) return
  roundRect(ctx, x, y, w, h, Math.min(5, h * 0.2))
  const g = ctx.createLinearGradient(0, y, 0, y + h)
  g.addColorStop(0, '#2c2820'); g.addColorStop(1, '#151210')
  ctx.fillStyle = g; ctx.fill()
  // top face
  roundRect(ctx, x + w * 0.14, y + h * 0.12, w * 0.72, h * 0.5, Math.min(3, h * 0.14))
  ctx.fillStyle = '#37312a'; ctx.fill()
  if (glow > 0) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    roundRect(ctx, x, y, w, h, Math.min(5, h * 0.2))
    ctx.fillStyle = `rgba(${AMBER},${0.55 * glow})`; ctx.fill()
    ctx.restore()
  }
}

// ————————————————————————————————————————————————————————————————
// Inline styles
// ————————————————————————————————————————————————————————————————
const S: Record<string, React.CSSProperties> = {
  header: {
    position: 'fixed', top: 0, left: 0, right: 0, zIndex: 20,
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: '18px 28px', mixBlendMode: 'difference',
  },
  brand: { fontFamily: "'Bebas Neue', sans-serif", fontSize: 26, letterSpacing: 5, color: '#fff' },
  navRight: { fontFamily: "'DM Mono', monospace", fontSize: 11, letterSpacing: 2, color: '#fff', opacity: 0.75 },
  sticky: { position: 'sticky', top: 0, height: '100vh', width: '100%', overflow: 'hidden' },
  canvas: { position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' },
  capWrap: { position: 'absolute', inset: 0, pointerEvents: 'none' },
  cap: {
    position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%,-50%)',
    width: 'min(760px, 88vw)', textAlign: 'center', opacity: 0, transition: 'opacity 60ms linear',
  },
  capFinal: { pointerEvents: 'auto', top: '23%' },
  eyebrow: { fontFamily: "'DM Mono', monospace", fontSize: 12, letterSpacing: 5, color: '#f5b95f', marginBottom: 16, textTransform: 'uppercase' },
  eyebrowBig: { fontFamily: "'DM Mono', monospace", fontSize: 13, letterSpacing: 8, color: '#f5b95f', marginBottom: 18 },
  capH: { fontFamily: "'Bebas Neue', sans-serif", fontSize: 'clamp(40px, 7.5vw, 92px)', lineHeight: 1, letterSpacing: 1, margin: 0, color: '#f7f0e6' },
  capFinalH: { fontFamily: "'Bebas Neue', sans-serif", fontSize: 'clamp(36px, 6.5vw, 80px)', lineHeight: 1.02, margin: 0, color: '#f7f0e6' },
  ctaRow: { display: 'flex', gap: 14, justifyContent: 'center', marginTop: 30, flexWrap: 'wrap' },
  ctaPrimary: { fontFamily: "'DM Mono', monospace", fontSize: 13, letterSpacing: 1, padding: '13px 26px', borderRadius: 999, textDecoration: 'none', color: '#1c1206', background: '#f5b95f', fontWeight: 500 },
  ctaGhost: { fontFamily: "'DM Mono', monospace", fontSize: 13, letterSpacing: 1, padding: '13px 26px', borderRadius: 999, textDecoration: 'none', color: '#f0e6d8', border: '1px solid rgba(240,230,216,0.35)' },
  hint: { position: 'absolute', bottom: 30, left: '50%', transform: 'translateX(-50%)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, fontFamily: "'DM Mono', monospace", fontSize: 11, letterSpacing: 4, color: '#b39a78' },
  hintBar: { width: 1, height: 42, background: 'linear-gradient(#f5b95f, transparent)' },
  main: { position: 'relative', zIndex: 2, background: '#0a0908' },
  specSection: { borderTop: '1px solid rgba(245,185,95,0.16)', padding: '90px 24px' },
  specGrid: { maxWidth: 1000, margin: '0 auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 24 },
  specCell: { textAlign: 'center' },
  specNum: { fontFamily: "'Bebas Neue', sans-serif", fontSize: 'clamp(44px,6vw,72px)', color: '#f5b95f', lineHeight: 1 },
  specLabel: { fontFamily: "'DM Mono', monospace", fontSize: 12, letterSpacing: 2, color: '#b39a78', marginTop: 8 },
  features: { maxWidth: 1080, margin: '0 auto', padding: '40px 24px 100px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 40 },
  feature: { borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 22 },
  featureH: { fontFamily: "'Bebas Neue', sans-serif", fontSize: 28, letterSpacing: 1, margin: '0 0 12px', color: '#f3ece2' },
  featureP: { fontFamily: "'Barlow', sans-serif", fontSize: 16, lineHeight: 1.6, color: '#b7ab9b', margin: 0 },
  finalCta: { textAlign: 'center', padding: '100px 24px 120px', borderTop: '1px solid rgba(245,185,95,0.16)' },
  finalH: { fontFamily: "'Bebas Neue', sans-serif", fontSize: 'clamp(40px,7vw,88px)', margin: '0 0 16px', color: '#f7f0e6' },
  finalP: { fontFamily: "'Barlow', sans-serif", fontSize: 18, color: '#b7ab9b', margin: '0 0 32px' },
  footer: { marginTop: 60, fontFamily: "'DM Mono', monospace", fontSize: 11, letterSpacing: 2, color: '#6e6152' },
}
