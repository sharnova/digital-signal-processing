import React, { useEffect, useRef } from 'react';

interface RamanujanSignalPanelProps {
  activeMode: number;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x;
}

function ramanujanSum(q: number, n: number): number {
  let sum = 0;
  for (let k = 1; k <= q; k++) {
    if (gcd(k, q) === 1) {
      sum += Math.cos((2 * Math.PI * k * n) / q);
    }
  }
  return sum;
}

const BAR_COUNT = 34;

/**
 * Right-side open cosmic scientific display matching the reference image:
 * - Floating top equation: c_q(n) = sum_{a=1, (a,q)=1}^{q} e^{2πian/q}
 * - Floating glowing electric-blue vertical frequency bars with soft reflection
 * - Floating lower equation: R(n) = sum_{q=1}^{∞} c_q(n)
 */
export const RamanujanSignalPanel: React.FC<RamanujanSignalPanelProps> = ({
  activeMode,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modeRef = useRef<number>(activeMode);

  useEffect(() => {
    modeRef.current = activeMode;
  }, [activeMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;

    let rafId = 0;
    const startTime = performance.now();

    // Base profile shaped like the reference's two-peaked glowing blue laser bars
    const baseHeights = new Float32Array(BAR_COUNT);
    for (let i = 0; i < BAR_COUNT; i++) {
      const u = i / (BAR_COUNT - 1);
      const q = (i % 10) + 1;
      const ramMag = Math.abs(ramanujanSum(q, i + 1)) / Math.max(1, q * 0.7);
      const leftPeak = Math.exp(-Math.pow((u - 0.36) * 5.2, 2)) * 0.92;
      const rightPeak = Math.exp(-Math.pow((u - 0.72) * 4.5, 2)) * 0.98;
      const tailFade = Math.sin(u * Math.PI);
      baseHeights[i] = Math.min(
        1,
        Math.max(0.08, (leftPeak + rightPeak + ramMag * 0.25) * (0.35 + 0.65 * tailFade))
      );
    }

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(220, Math.floor(rect.width));
      const h = Math.max(120, Math.floor(rect.height));
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const draw = (now: number) => {
      const speedScale = prefersReducedMotion ? 0.45 : 1.0;
      const t = (now - startTime) * 0.001 * speedScale;
      const mode = modeRef.current;
      const rect = canvas.getBoundingClientRect();
      const w = rect.width || 300;
      const h = rect.height || 145;

      ctx.clearRect(0, 0, w, h);

      // Slight upward diagonal baseline matching the reference perspective
      const baselineLeft = h * 0.84;
      const baselineRight = h * 0.68;
      const gap = 3.5;
      const barWidth = Math.max(2.2, (w - gap * (BAR_COUNT - 1)) / BAR_COUNT);

      // Soft ambient blue horizontal glow line along the spectrum base
      ctx.save();
      const baseGlow = ctx.createLinearGradient(0, baselineLeft, w, baselineRight);
      baseGlow.addColorStop(0, 'rgba(37, 99, 235, 0)');
      baseGlow.addColorStop(0.35, 'rgba(56, 189, 248, 0.58)');
      baseGlow.addColorStop(0.75, 'rgba(96, 165, 250, 0.72)');
      baseGlow.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.strokeStyle = baseGlow;
      ctx.lineWidth = 1.5;
      ctx.shadowColor = 'rgba(56, 189, 248, 0.8)';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(0, baselineLeft);
      ctx.lineTo(w, baselineRight);
      ctx.stroke();
      ctx.restore();

      for (let i = 0; i < BAR_COUNT; i++) {
        const u = i / (BAR_COUNT - 1);
        const bx = i * (barWidth + gap);
        const baseY = baselineLeft + (baselineRight - baselineLeft) * u;

        // Traveling harmonic surge + individual Ramanujan resonance oscillation
        const sweep = Math.sin(u * 6.5 - t * 2.6) * 0.16;
        const pulse =
          0.74 +
          0.26 * Math.sin(t * (2.1 + mode * 0.35) + i * 0.48) +
          0.12 * Math.cos(t * 3.1 - i * 0.74) +
          sweep;

        const maxBarH = baseY - 8;
        const bh = Math.max(6, Math.min(maxBarH, baseHeights[i] * maxBarH * pulse));
        const topY = baseY - bh;

        // Luminous electric-blue vertical laser spike
        const grad = ctx.createLinearGradient(bx, baseY, bx, topY);
        grad.addColorStop(0, 'rgba(37, 99, 235, 0.12)');
        grad.addColorStop(0.45, 'rgba(37, 99, 235, 0.88)');
        grad.addColorStop(0.84, 'rgba(56, 189, 248, 0.98)');
        grad.addColorStop(1, 'rgba(224, 242, 254, 1)');

        ctx.save();
        ctx.shadowColor = 'rgba(56, 189, 248, 0.9)';
        ctx.shadowBlur = 11;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(bx, topY, barWidth, bh, [2, 2, 0, 0]);
        ctx.fill();

        // Subtle downward reflection fading into cosmos
        const reflH = bh * 0.25;
        const reflGrad = ctx.createLinearGradient(bx, baseY, bx, baseY + reflH);
        reflGrad.addColorStop(0, 'rgba(56, 189, 248, 0.35)');
        reflGrad.addColorStop(1, 'rgba(37, 99, 235, 0)');
        ctx.shadowBlur = 0;
        ctx.fillStyle = reflGrad;
        ctx.fillRect(bx, baseY + 1, barWidth, reflH);
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  return (
    <div className="relative flex flex-col items-center lg:items-end justify-center space-y-2.5 xl:space-y-3.5 select-none">
      {/* Top Floating Ramanujan Sum Equation: c_q(n) = sum_{a=1, (a,q)=1}^q e^{2πian/q} */}
      <div className="relative z-10 pr-0 lg:pr-2 -rotate-2 sm:-rotate-3">
        {/* Invisible radial dark feather behind equation for crisp readability without any box */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-x-5 -inset-y-3 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(2,6,20,0.68)_0%,rgba(2,6,20,0)_72%)]"
        />
        <div className="relative font-editorial font-medium text-[22px] xl:text-[28px] tracking-wide flex items-center gap-1.5 math-equation-crisp">
          <span className="italic">
            c
            <sub className="text-[13px] xl:text-[15px] not-italic font-semibold text-sky-200 ml-[1px]">
              q
            </sub>
            (n)
          </span>
          <span className="text-sky-100 mx-0.5">=</span>
          <span className="inline-flex flex-col items-center leading-none mx-0.5">
            <span className="text-[12px] xl:text-[13.5px] italic font-semibold text-sky-100 mb-0.5">
              q
            </span>
            <span className="text-[30px] xl:text-[40px] font-normal text-white leading-[0.78]">
              ∑
            </span>
            <span className="text-[11px] xl:text-[12.5px] font-editorial font-semibold text-sky-100 mt-1 leading-[1.12] text-center whitespace-nowrap">
              a = 1
              <br />
              (a, q) = 1
            </span>
          </span>
          <span className="inline-flex items-start ml-1">
            <span className="italic text-[25px] xl:text-[31px] leading-none">
              e
            </span>
            <span className="inline-flex flex-col items-center text-[12.5px] xl:text-[14.5px] italic font-semibold leading-tight -mt-2 ml-0.5 text-sky-50">
              <span className="border-b border-sky-100/90 px-1.5 pb-0.5">
                2πian
              </span>
              <span className="pt-0.5">q</span>
            </span>
          </span>
        </div>
      </div>

      {/* Floating Glowing Electric-Blue Frequency Bars */}
      <div className="relative z-10 w-full max-w-[320px] h-[102px] xl:h-[126px]">
        <canvas
          ref={canvasRef}
          className="w-full h-full block"
          aria-label="Glowing electric-blue Ramanujan frequency spectrum bars"
        />
      </div>

      {/* Lower Floating Equation: R(n) = sum_{q=1}^{∞} c_q(n) */}
      <div className="relative z-10 pr-2 lg:pr-7">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-x-5 -inset-y-2.5 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(2,6,20,0.68)_0%,rgba(2,6,20,0)_72%)]"
        />
        <div className="relative font-editorial font-medium text-[21px] xl:text-[26px] tracking-wide flex items-center gap-1.5 math-equation-crisp">
          <span className="italic">R(n)</span>
          <span className="text-sky-100 mx-0.5">=</span>
          <span className="inline-flex flex-col items-center leading-none mx-0.5">
            <span className="text-[13px] xl:text-[14.5px] font-semibold text-sky-100 mb-0.5">
              ∞
            </span>
            <span className="text-[28px] xl:text-[36px] font-normal text-white leading-[0.8]">
              ∑
            </span>
            <span className="text-[11px] xl:text-[12.5px] font-semibold text-sky-100 mt-1 whitespace-nowrap">
              q = 1
            </span>
          </span>
          <span className="italic ml-0.5">
            c
            <sub className="text-[13px] xl:text-[15px] not-italic font-semibold text-sky-200 ml-[1px]">
              q
            </sub>
            (n)
          </span>
        </div>
      </div>
    </div>
  );
};
