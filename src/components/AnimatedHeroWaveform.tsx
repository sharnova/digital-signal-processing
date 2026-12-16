import React, { useEffect, useRef } from 'react';

export const AnimatedHeroWaveform: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = 640;
    let height = 280;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(280, Math.floor(rect.width));
      height = Math.max(220, Math.floor(rect.height));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const startTime = performance.now();

    const draw = (now: number) => {
      const t = (now - startTime) * 0.001;

      // Deep dark navy backdrop with subtle cyan radial glow
      const bgGrad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        12,
        width * 0.5,
        height * 0.5,
        width * 0.65
      );
      bgGrad.addColorStop(0, '#0C1B33');
      bgGrad.addColorStop(0.55, '#081021');
      bgGrad.addColorStop(1, '#050A15');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      // Subtle precision scientific grid lines
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.07)';
      ctx.lineWidth = 1;
      const cols = 8;
      for (let i = 1; i < cols; i++) {
        const x = (width / cols) * i;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      const rows = 4;
      for (let j = 1; j < rows; j++) {
        const y = (height / rows) * j;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      const midY = height * 0.5;

      // Center equilibrium axis
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.18)';
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(width, midY);
      ctx.stroke();

      // Subtle breathing spectrum bars along the center axis
      const barCount = 44;
      const barSpan = width / barCount;
      for (let i = 0; i < barCount; i++) {
        const nx = i / (barCount - 1);
        const env = Math.sin(nx * Math.PI);
        const pulse =
          0.5 +
          0.5 *
            Math.sin(nx * 10 - t * 2.4) *
            Math.cos(nx * 5 + t * 1.4);
        const barH = env * (12 + pulse * height * 0.22);
        const bx = i * barSpan + barSpan * 0.3;
        ctx.fillStyle = `rgba(6, 182, 212, ${0.08 + env * 0.14})`;
        ctx.fillRect(bx, midY - barH * 0.5, Math.max(2, barSpan * 0.36), barH);
      }

      // 3 smooth harmonic Fourier strands
      const layers: Array<{
        color: string;
        glow: string;
        width: number;
        amp: number;
        freq: number;
        speed: number;
        phase: number;
      }> = [
        {
          color: 'rgba(56, 189, 248, 0.35)',
          glow: 'rgba(56, 189, 248, 0.25)',
          width: 1.5,
          amp: height * 0.18,
          freq: 3.2,
          speed: -1.35,
          phase: 1.2,
        },
        {
          color: 'rgba(20, 184, 166, 0.58)',
          glow: 'rgba(20, 184, 166, 0.35)',
          width: 2,
          amp: height * 0.24,
          freq: 2.3,
          speed: 1.8,
          phase: 0.4,
        },
        {
          color: '#22D3EE',
          glow: 'rgba(34, 211, 238, 0.65)',
          width: 2.8,
          amp: height * 0.31,
          freq: 2.0,
          speed: 2.2,
          phase: 0,
        },
      ];

      layers.forEach((layer, idx) => {
        ctx.save();
        ctx.strokeStyle = layer.color;
        ctx.lineWidth = layer.width;
        ctx.shadowColor = layer.glow;
        ctx.shadowBlur = idx === 2 ? 14 : 8;
        ctx.beginPath();

        const steps = 160;
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const x = u * width;
          // Smooth Hann taper so wave fades gracefully at edges
          const taper = Math.sin(u * Math.PI);
          const carrier = Math.sin(u * Math.PI * 2 * layer.freq - t * layer.speed + layer.phase);
          const harmonic =
            0.35 *
            Math.sin(u * Math.PI * 2 * (layer.freq * 2.15) + t * (layer.speed * 1.35));
          const y = midY - (carrier + harmonic) * layer.amp * taper;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      });

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  return (
    <div className="relative h-full min-h-[260px] sm:min-h-[320px] rounded-2xl overflow-hidden border border-cyan-500/25 bg-[#060B17]">
      <canvas ref={canvasRef} className="w-full h-full block" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#050A15]/90 to-transparent" />
      <div className="absolute bottom-3.5 left-4 right-4 flex items-center justify-between text-[11px] font-mono text-slate-300">
        <span>y(t) = A · sin(2πft + φ)</span>
        <span className="text-cyan-300">Live Harmonic Motion</span>
      </div>
    </div>
  );
};
