import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Infinity as InfinityIcon,
  Layers,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { SelectedAudioPayload } from './VoiceRecordingSection';
import { SectionVisualHeader } from './SectionVisualHeader';
import {
  classifyPeriodicityScore,
  computeRealRamanujanAnalysis,
  decomposeAudioWindowAtTime,
  ramanujanHeatmapColor,
  type PeriodicityStrengthClass,
  type RamanujanAnalysisData,
  type RamanujanWindowDecomposition,
} from '../utils/ramanujanSums';

interface RamanujanSumsSectionProps {
  audio: SelectedAudioPayload | null;
  onGoToSection1?: () => void;
}

interface HeatmapHoverInfo {
  timeSec: number;
  periodQ: number;
  periodMs: number;
  frequencyHz: number;
  scorePercent: number;
  strengthClass: PeriodicityStrengthClass;
}

interface FormulaToken {
  id: string;
  symbol: string;
  title: string;
  explanation: string;
}

const FORMULA_TOKENS: FormulaToken[] = [
  {
    id: 'cq',
    symbol: 'c_q(n)',
    title: 'Ramanujan Sum Sequence',
    explanation:
      'Produces exact integer periodic basis values with exact integer period q.',
  },
  {
    id: 'sum',
    symbol: '∑',
    title: 'Harmonic Summation',
    explanation:
      'Combines orthogonal cosine waves across all valid integer harmonics up to q.',
  },
  {
    id: 'gcd',
    symbol: 'gcd(k, q) = 1',
    title: 'Coprime Selection',
    explanation:
      'Keeps only harmonics k coprime to q, isolating pure non-redundant periodicity.',
  },
  {
    id: 'cos',
    symbol: 'cos(2πkn / q)',
    title: 'Periodic Cosine Kernel',
    explanation:
      'Projects your real audio signal onto repeating period-q waveforms.',
  },
];

const COMPONENT_COLORS = ['#55E6FF', '#C084FC', '#3B82F6', '#38BDF8', '#A78BFA'];

const HEATMAP_PAD_LEFT = 74;
const HEATMAP_PAD_RIGHT = 72;
const HEATMAP_PAD_TOP = 24;
const HEATMAP_PAD_BOTTOM = 46;

function formatTimeSec(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  return `${safe.toFixed(2)}s`;
}

function chooseTimeStep(duration: number, plotW: number): number {
  const maxTicks = Math.max(3, Math.floor(plotW / 96));
  const raw = duration / Math.max(2, maxTicks);
  const candidates = [0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  for (const c of candidates) {
    if (c >= raw) return c;
  }
  return 300;
}

/** Smooth lightweight rAF count-up hook for real calculated numeric scores */
function useAnimatedNumber(target: number, durationMs = 680): number {
  const [displayVal, setDisplayVal] = useState(target);
  const currentRef = useRef(target);

  useEffect(() => {
    const startVal = currentRef.current;
    const delta = target - startVal;
    if (Math.abs(delta) < 0.001) {
      currentRef.current = target;
      setDisplayVal(target);
      return;
    }

    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = startVal + delta * eased;
      currentRef.current = next;
      setDisplayVal(next);
      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        currentRef.current = target;
        setDisplayVal(target);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [target, durationMs]);

  return displayVal;
}

export const RamanujanSumsSection: React.FC<RamanujanSumsSectionProps> = ({
  audio,
  onGoToSection1,
}) => {
  const [analysis, setAnalysis] = useState<RamanujanAnalysisData | null>(null);
  const [activeDecomp, setActiveDecomp] =
    useState<RamanujanWindowDecomposition | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisRevision, setAnalysisRevision] = useState(0);

  // Formula sequential highlight state
  const [activeTokenIdx, setActiveTokenIdx] = useState(0);
  const [isFormulaHoverLocked, setIsFormulaHoverLocked] = useState(false);

  // Interactive component toggles + step-by-step combination animation
  const [enabledRanks, setEnabledRanks] = useState<number[]>([1, 2, 3, 4]);
  const [isAnimatingCombo, setIsAnimatingCombo] = useState(false);

  // Synchronized audio playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [heatmapHover, setHeatmapHover] = useState<HeatmapHoverInfo | null>(null);

  // Responsive canvas dimensions
  const [signalSize, setSignalSize] = useState({ width: 960, height: 310 });
  const [comboSize, setComboSize] = useState({ width: 960, height: 375 });
  const [heatmapSize, setHeatmapSize] = useState({ width: 960, height: 345 });

  const signalContainerRef = useRef<HTMLDivElement | null>(null);
  const signalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const comboContainerRef = useRef<HTMLDivElement | null>(null);
  const comboCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const heatmapContainerRef = useRef<HTMLDivElement | null>(null);
  const heatmapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const heatmapBitmapRef = useRef<HTMLCanvasElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  // 60fps animation refs
  const isPlayingRef = useRef(false);
  const isAnimatingComboRef = useRef(false);
  const comboAnimStartRef = useRef<number>(0);
  const comboTimersRef = useRef<number[]>([]);
  const currentTimeRef = useRef(0);
  const isDraggingHeatmapRef = useRef(false);
  const hoverHeatmapPosRef = useRef<{ timeSec: number; periodQ: number } | null>(null);
  const entranceStartRef = useRef<number>(0);
  const activeDecompRef = useRef<RamanujanWindowDecomposition | null>(null);
  const enabledRanksRef = useRef<number[]>([1, 2, 3, 4]);

  isPlayingRef.current = isPlaying;
  isAnimatingComboRef.current = isAnimatingCombo;
  activeDecompRef.current = activeDecomp;
  enabledRanksRef.current = enabledRanks;

  const effectiveDuration =
    analysis?.duration && analysis.duration > 0
      ? analysis.duration
      : audio?.duration ?? 0;

  // Cycle mathematical formula symbol highlight gently one by one
  useEffect(() => {
    if (isFormulaHoverLocked) return;
    const id = window.setInterval(() => {
      setActiveTokenIdx((prev) => (prev + 1) % FORMULA_TOKENS.length);
    }, 2400);
    return () => window.clearInterval(id);
  }, [isFormulaHoverLocked]);

  // Decode actual audio & run real Ramanujan Sums + Periodicity Heatmap whenever Section 1's audio changes
  useEffect(() => {
    let cancelled = false;

    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
    setIsPlaying(false);
    setCurrentTime(0);
    currentTimeRef.current = 0;
    setHeatmapHover(null);
    hoverHeatmapPosRef.current = null;
    heatmapBitmapRef.current = null;
    setEnabledRanks([1, 2, 3, 4]);
    setIsAnimatingCombo(false);

    if (!audio) {
      setAnalysis(null);
      setActiveDecomp(null);
      setAnalysisError(null);
      setIsAnalyzing(false);
      return;
    }

    const runAnalysis = async () => {
      setIsAnalyzing(true);
      setAnalysisError(null);
      setAnalysis(null);
      setActiveDecomp(null);

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;

      if (!AudioCtx) {
        if (!cancelled) {
          setAnalysisError(
            'Web Audio API is not supported in this browser, so Ramanujan periodicity calculations cannot run.'
          );
          setIsAnalyzing(false);
        }
        return;
      }

      const ctx = new AudioCtx();
      try {
        const arrayBuf = await audio.blob.arrayBuffer();
        const decodedBuffer = await ctx.decodeAudioData(arrayBuf.slice(0));
        if (cancelled) return;

        if (decodedBuffer.length === 0 || decodedBuffer.duration <= 0) {
          setAnalysisError(
            'The selected audio file contains no decodable samples. Please record or upload a valid MP3, WAV, or WebM recording.'
          );
          setIsAnalyzing(false);
          return;
        }

        const result = computeRealRamanujanAnalysis(decodedBuffer);
        if (!cancelled) {
          entranceStartRef.current = performance.now();
          setAnalysis(result);
          setActiveDecomp(result.primaryDecomposition);
          setCurrentTime(result.primaryDecomposition.centerTimeSec);
          currentTimeRef.current = result.primaryDecomposition.centerTimeSec;
          setIsAnalyzing(false);
        }
      } catch {
        if (!cancelled) {
          setAnalysisError(
            `Unable to decode "${audio.name}" for Ramanujan pattern analysis. Please check that it is a valid MP3, WAV, or WebM audio file.`
          );
          setIsAnalyzing(false);
        }
      } finally {
        await ctx.close().catch(() => {});
      }
    };

    void runAnalysis();
    return () => {
      cancelled = true;
    };
  }, [audio, analysisRevision]);

  // Responsive ResizeObserver for all 3 high-DPI canvases
  useEffect(() => {
    const sigEl = signalContainerRef.current;
    const cmbEl = comboContainerRef.current;
    const hmEl = heatmapContainerRef.current;
    if (!sigEl && !cmbEl && !hmEl) return;

    const updateSizes = () => {
      if (sigEl) {
        const r = sigEl.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          setSignalSize({ width: Math.floor(r.width), height: Math.floor(r.height) });
        }
      }
      if (cmbEl) {
        const r = cmbEl.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          setComboSize({ width: Math.floor(r.width), height: Math.floor(r.height) });
        }
      }
      if (hmEl) {
        const r = hmEl.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          setHeatmapSize({ width: Math.floor(r.width), height: Math.floor(r.height) });
        }
      }
    };

    updateSizes();
    const ro = new ResizeObserver(updateSizes);
    if (sigEl) ro.observe(sigEl);
    if (cmbEl) ro.observe(cmbEl);
    if (hmEl) ro.observe(hmEl);
    return () => ro.disconnect();
  }, [audio, analysis]);

  // Pre-render the real Periodicity Heatmap matrix into an offscreen bitmap whenever analysis updates
  useEffect(() => {
    if (!analysis) {
      heatmapBitmapRef.current = null;
      return;
    }

    const { frameCount, qCount, heatmapScores } = analysis;
    const offscreen = document.createElement('canvas');
    offscreen.width = Math.max(1, frameCount);
    offscreen.height = Math.max(1, qCount);
    const octx = offscreen.getContext('2d');
    if (!octx) return;

    const img = octx.createImageData(frameCount, qCount);
    const data = img.data;

    for (let x = 0; x < frameCount; x++) {
      const rowOff = x * qCount;
      for (let qIdx = 0; qIdx < qCount; qIdx++) {
        // Flip Y so small period (higher pitch frequency) is near top, larger period (lower pitch) at bottom
        const y = qIdx;
        const score = heatmapScores[rowOff + qIdx];
        const visualNorm = Math.pow(Math.max(0, Math.min(1, score)), 0.85);
        const [r, g, b] = ramanujanHeatmapColor(visualNorm);
        const pIdx = (y * frameCount + x) * 4;
        data[pIdx] = r;
        data[pIdx + 1] = g;
        data[pIdx + 2] = b;
        data[pIdx + 3] = 255;
      }
    }

    octx.putImageData(img, 0, 0);
    heatmapBitmapRef.current = offscreen;
  }, [analysis]);

  // Compute exact combined reconstructed wave & true captured energy % for currently enabled real components
  const activeCombination = useMemo(() => {
    if (!activeDecomp) {
      return {
        selectedComponents: [],
        combinedWave: new Float32Array(0),
        capturePercent: 0,
      };
    }

    const selected = activeDecomp.components.filter((c) =>
      enabledRanks.includes(c.rank)
    );
    const len = activeDecomp.signal.length;
    const combinedWave = new Float32Array(len);

    for (let cIdx = 0; cIdx < selected.length; cIdx++) {
      const wave = selected[cIdx].projectedWave;
      for (let i = 0; i < len; i++) {
        combinedWave[i] += wave[i];
      }
    }

    const capturePercent = Math.min(
      100,
      selected.reduce((sum, c) => sum + c.energyPercent, 0)
    );

    return { selectedComponents: selected, combinedWave, capturePercent };
  }, [activeDecomp, enabledRanks]);

  const clearComboTimers = useCallback(() => {
    comboTimersRef.current.forEach((tid) => window.clearTimeout(tid));
    comboTimersRef.current = [];
  }, []);

  useEffect(() => {
    return () => clearComboTimers();
  }, [clearComboTimers]);

  // Step-by-step combination animator button ("Animate Sum") with moving cycle glow
  const handleAnimateCombination = useCallback(() => {
    if (!activeDecomp || activeDecomp.components.length === 0) return;

    // Allow clicking again while active to stop cleanly
    if (isAnimatingComboRef.current) {
      clearComboTimers();
      setIsAnimatingCombo(false);
      isAnimatingComboRef.current = false;
      const allRanks = activeDecomp.components.slice(0, 4).map((c) => c.rank);
      setEnabledRanks(allRanks);
      return;
    }

    clearComboTimers();
    comboAnimStartRef.current = performance.now();
    setIsAnimatingCombo(true);
    isAnimatingComboRef.current = true;

    const available = activeDecomp.components.slice(0, 4).map((c) => c.rank);
    setEnabledRanks([available[0]]);

    const timers: number[] = [];
    const stepDelayMs = 820;
    for (let i = 1; i < available.length; i++) {
      const tid = window.setTimeout(() => {
        setEnabledRanks(available.slice(0, i + 1));
      }, i * stepDelayMs);
      timers.push(tid);
    }

    // Keep smooth moving cycle glow active for one extra beat after final component joins
    const endTid = window.setTimeout(() => {
      setIsAnimatingCombo(false);
      isAnimatingComboRef.current = false;
      comboTimersRef.current = [];
    }, Math.max(1800, available.length * stepDelayMs + 950));
    timers.push(endTid);

    comboTimersRef.current = timers;
  }, [activeDecomp, clearComboTimers]);

  // Unified lightweight 60fps Canvas Renderer for Signal + Ramanujan Sum Visualizer + Periodicity Heatmap
  useEffect(() => {
    if (!analysis) return;

    const sigCanvas = signalCanvasRef.current;
    const cmbCanvas = comboCanvasRef.current;
    const hmCanvas = heatmapCanvasRef.current;
    if (!sigCanvas || !cmbCanvas || !hmCanvas) return;

    const sigCtx = sigCanvas.getContext('2d');
    const cmbCtx = cmbCanvas.getContext('2d');
    const hmCtx = hmCanvas.getContext('2d');
    if (!sigCtx || !cmbCtx || !hmCtx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const sigW = Math.max(280, signalSize.width);
    const sigH = Math.max(220, signalSize.height);
    const cmbW = Math.max(280, comboSize.width);
    const cmbH = Math.max(280, comboSize.height);
    const hmW = Math.max(280, heatmapSize.width);
    const hmH = Math.max(240, heatmapSize.height);

    if (sigCanvas.width !== sigW * dpr || sigCanvas.height !== sigH * dpr) {
      sigCanvas.width = sigW * dpr;
      sigCanvas.height = sigH * dpr;
    }
    if (cmbCanvas.width !== cmbW * dpr || cmbCanvas.height !== cmbH * dpr) {
      cmbCanvas.width = cmbW * dpr;
      cmbCanvas.height = cmbH * dpr;
    }
    if (hmCanvas.width !== hmW * dpr || hmCanvas.height !== hmH * dpr) {
      hmCanvas.width = hmW * dpr;
      hmCanvas.height = hmH * dpr;
    }

    const { duration, effectiveSampleRate, qMin, qMax, qCount, decimatedSamples } =
      analysis;

    let rafId = 0;
    let lastLiveDecompMs = 0;

    const render = (now: number) => {
      const timeSecAnim = now * 0.001;
      const audioEl = audioElRef.current;
      const playing = isPlayingRef.current && !!audioEl && !audioEl.paused;

      if (playing && audioEl) {
        currentTimeRef.current = audioEl.currentTime;
        // Recompute real Ramanujan decomposition for the live playback window (~7fps for silky smooth lightweight performance)
        if (now - lastLiveDecompMs > 140) {
          lastLiveDecompMs = now;
          const liveTime = audioEl.currentTime;
          setCurrentTime(liveTime);
          const nextDecomp = decomposeAudioWindowAtTime(
            decimatedSamples,
            effectiveSampleRate,
            liveTime,
            qMin,
            qMax,
            5
          );
          if (nextDecomp.components.length > 0) {
            activeDecompRef.current = nextDecomp;
            setActiveDecomp(nextDecomp);
          }
        }
      }

      const curTime = Math.min(duration, Math.max(0, currentTimeRef.current));
      const decomp = activeDecompRef.current ?? analysis.primaryDecomposition;
      const enabled = enabledRanksRef.current;

      // Smooth cubic ease-out entrance reveal (0.95s)
      const rawEntrance = Math.min(
        1,
        Math.max(0, (now - entranceStartRef.current) / 950)
      );
      const reveal = 1 - Math.pow(1 - rawEntrance, 3);

      // =====================================================================
      // CANVAS 1: ANIMATED AUDIO-DERIVED SIGNAL + REPEATING STRUCTURE BRACKETS
      // =====================================================================
      {
        const padLeft = 58;
        const padRight = 20;
        const padTop = 32;
        const padBottom = 40;
        const plotW = Math.max(80, sigW - padLeft - padRight);
        const plotH = Math.max(100, sigH - padTop - padBottom);
        const midY = padTop + plotH / 2;
        const halfH = plotH * 0.41;

        sigCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        sigCtx.clearRect(0, 0, sigW, sigH);

        // Deep obsidian dark navy background
        const bg = sigCtx.createLinearGradient(0, padTop, 0, padTop + plotH);
        bg.addColorStop(0, '#020718');
        bg.addColorStop(0.5, '#01040f');
        bg.addColorStop(1, '#020616');
        sigCtx.fillStyle = bg;
        sigCtx.beginPath();
        sigCtx.roundRect(padLeft, padTop, plotW, plotH, 14);
        sigCtx.fill();

        sigCtx.save();
        sigCtx.beginPath();
        sigCtx.roundRect(padLeft + 1, padTop + 1, plotW - 2, plotH - 2, 13);
        sigCtx.clip();

        const sig = decomp.signal;
        const N = Math.max(2, sig.length);
        const dominant = decomp.components[0] ?? null;
        const comboActive = isAnimatingComboRef.current;
        const comboElapsed = Math.max(0, (now - comboAnimStartRef.current) * 0.001);
        const cycleGlowPhase = comboActive ? (comboElapsed * 0.72) % 1 : -1;

        // Highlight detected repeating periodic structures (alternating electric-blue & violet period-q* bands)
        if (dominant && dominant.periodQ >= qMin) {
          const q = dominant.periodQ;
          const numPeriods = Math.ceil(N / q);
          const activeCycleFloat = comboActive ? cycleGlowPhase * numPeriods : -1;

          for (let p = 0; p < numPeriods; p++) {
            const x0 = padLeft + ((p * q) / (N - 1)) * plotW;
            const x1 = padLeft + (Math.min(N - 1, (p + 1) * q) / (N - 1)) * plotW;
            const pulse =
              0.5 + 0.5 * Math.sin(timeSecAnim * 2.2 - p * 0.65);

            // Smooth moving cycle illumination when Animate Sum is active
            let cycleBoost = 0;
            if (comboActive) {
              const dist = Math.min(
                Math.abs(p + 0.5 - activeCycleFloat),
                Math.abs(p + 0.5 - (activeCycleFloat - numPeriods)),
                Math.abs(p + 0.5 - (activeCycleFloat + numPeriods))
              );
              cycleBoost = Math.max(0, 1 - dist / 1.45);
              cycleBoost = cycleBoost * cycleBoost;
            }

            sigCtx.fillStyle =
              p % 2 === 0
                ? `rgba(56, 189, 248, ${0.055 + pulse * 0.025 + cycleBoost * 0.18})`
                : `rgba(139, 92, 246, ${0.055 + pulse * 0.025 + cycleBoost * 0.18})`;
            sigCtx.fillRect(x0, padTop, Math.max(0, x1 - x0), plotH);

            // Period boundary line (luminous violet / cyan)
            if (p > 0 && x0 < padLeft + plotW - 4) {
              sigCtx.save();
              sigCtx.strokeStyle =
                cycleBoost > 0.25
                  ? `rgba(85, 230, 255, ${0.42 + cycleBoost * 0.48})`
                  : 'rgba(167, 139, 250, 0.38)';
              sigCtx.lineWidth = cycleBoost > 0.25 ? 1.4 : 1;
              sigCtx.setLineDash([4, 4]);
              sigCtx.beginPath();
              sigCtx.moveTo(x0, padTop);
              sigCtx.lineTo(x0, padTop + plotH);
              sigCtx.stroke();
              sigCtx.restore();
            }

            // Clean cycle label at top of repeating period bracket
            if (x1 - x0 >= 34) {
              sigCtx.font =
                cycleBoost > 0.35
                  ? '700 10.5px "JetBrains Mono", ui-monospace, monospace'
                  : '500 10px "JetBrains Mono", ui-monospace, monospace';
              sigCtx.fillStyle =
                cycleBoost > 0.35
                  ? '#55E6FF'
                  : p % 2 === 0
                    ? 'rgba(185, 239, 255, 0.8)'
                    : 'rgba(196, 181, 253, 0.8)';
              sigCtx.textAlign = 'center';
              sigCtx.textBaseline = 'top';
              sigCtx.fillText(`T${p + 1}`, (x0 + x1) / 2, padTop + 7);
            }
          }

          // Smooth moving cyan-violet glow sweep across repeating waveform cycles when Animate Sum is enabled
          if (comboActive) {
            const sweepX = padLeft + cycleGlowPhase * plotW;
            const beamW = Math.max(96, plotW * 0.18);
            const sweepGrad = sigCtx.createLinearGradient(
              sweepX - beamW * 0.75,
              0,
              sweepX + beamW * 0.35,
              0
            );
            sweepGrad.addColorStop(0, 'rgba(59, 130, 246, 0)');
            sweepGrad.addColorStop(0.45, 'rgba(139, 92, 246, 0.22)');
            sweepGrad.addColorStop(0.8, 'rgba(85, 230, 255, 0.34)');
            sweepGrad.addColorStop(1, 'rgba(224, 249, 255, 0)');
            sigCtx.fillStyle = sweepGrad;
            sigCtx.fillRect(sweepX - beamW * 0.75, padTop, beamW * 1.1, plotH);
          }
        }

        // Center zero axis
        sigCtx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
        sigCtx.lineWidth = 1;
        sigCtx.beginPath();
        sigCtx.moveTo(padLeft, midY);
        sigCtx.lineTo(padLeft + plotW, midY);
        sigCtx.stroke();

        const visibleSamples = Math.max(2, Math.floor(N * reveal));

        // 1. ORIGINAL AUDIO-DERIVED SIGNAL x[n] — Electric Blue solid waveform with subtle area fill
        sigCtx.save();
        sigCtx.beginPath();
        sigCtx.moveTo(padLeft, midY);
        for (let i = 0; i < visibleSamples; i++) {
          const x = padLeft + (i / (N - 1)) * plotW;
          const y = midY - sig[i] * halfH;
          sigCtx.lineTo(x, y);
        }
        const lastX = padLeft + ((visibleSamples - 1) / (N - 1)) * plotW;
        sigCtx.lineTo(lastX, midY);
        sigCtx.closePath();
        const areaGrad = sigCtx.createLinearGradient(0, midY - halfH, 0, midY + halfH);
        areaGrad.addColorStop(0, 'rgba(59, 130, 246, 0.22)');
        areaGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.06)');
        areaGrad.addColorStop(1, 'rgba(59, 130, 246, 0.22)');
        sigCtx.fillStyle = areaGrad;
        sigCtx.fill();

        const sigGrad = sigCtx.createLinearGradient(padLeft, 0, padLeft + plotW, 0);
        sigGrad.addColorStop(0, '#2563EB');
        sigGrad.addColorStop(0.5, '#38BDF8');
        sigGrad.addColorStop(1, '#3B82F6');
        sigCtx.strokeStyle = sigGrad;
        sigCtx.lineWidth = 2.0;
        sigCtx.shadowColor = 'rgba(56, 189, 248, 0.72)';
        sigCtx.shadowBlur = 9;
        sigCtx.beginPath();
        for (let i = 0; i < visibleSamples; i++) {
          const x = padLeft + (i / (N - 1)) * plotW;
          const y = midY - sig[i] * halfH;
          if (i === 0) sigCtx.moveTo(x, y);
          else sigCtx.lineTo(x, y);
        }
        sigCtx.stroke();
        sigCtx.restore();

        // 2. RAMANUJAN SUM RECONSTRUCTION — Clearly distinct Luminous Violet glowing line with inner highlight
        const activeComps = decomp.components.filter((c) => enabled.includes(c.rank));
        if (activeComps.length > 0) {
          sigCtx.save();
          const fitGrad = sigCtx.createLinearGradient(padLeft, 0, padLeft + plotW, 0);
          fitGrad.addColorStop(0, '#C084FC');
          fitGrad.addColorStop(0.5, '#E879F9');
          fitGrad.addColorStop(1, '#A78BFA');
          sigCtx.strokeStyle = fitGrad;
          sigCtx.lineWidth = comboActive ? 2.5 : 2.15;
          sigCtx.shadowColor = comboActive
            ? 'rgba(192, 132, 252, 0.95)'
            : 'rgba(167, 139, 250, 0.8)';
          sigCtx.shadowBlur = comboActive ? 15 : 10;
          sigCtx.beginPath();
          for (let i = 0; i < visibleSamples; i++) {
            let sumVal = 0;
            for (let c = 0; c < activeComps.length; c++) {
              sumVal += activeComps[c].projectedWave[i] ?? 0;
            }
            const x = padLeft + (i / (N - 1)) * plotW;
            const y = midY - Math.max(-1.15, Math.min(1.15, sumVal)) * halfH;
            if (i === 0) sigCtx.moveTo(x, y);
            else sigCtx.lineTo(x, y);
          }
          sigCtx.stroke();

          // Traveling bright cyan-white luminous wave crest pulse riding the reconstruction during Animate Sum
          if (comboActive && visibleSamples > 6) {
            const centerIdx = Math.floor(cycleGlowPhase * (visibleSamples - 1));
            const span = Math.max(10, Math.floor(visibleSamples * 0.14));
            const iStart = Math.max(0, centerIdx - span);
            const iEnd = Math.min(visibleSamples - 1, centerIdx + span);
            sigCtx.strokeStyle = '#E0F9FF';
            sigCtx.lineWidth = 3.1;
            sigCtx.shadowColor = 'rgba(85, 230, 255, 0.98)';
            sigCtx.shadowBlur = 18;
            sigCtx.beginPath();
            for (let i = iStart; i <= iEnd; i++) {
              let sumVal = 0;
              for (let c = 0; c < activeComps.length; c++) {
                sumVal += activeComps[c].projectedWave[i] ?? 0;
              }
              const x = padLeft + (i / (N - 1)) * plotW;
              const y = midY - Math.max(-1.15, Math.min(1.15, sumVal)) * halfH;
              if (i === iStart) sigCtx.moveTo(x, y);
              else sigCtx.lineTo(x, y);
            }
            sigCtx.stroke();
          }
          sigCtx.restore();
        }

        // Subtle glowing cyan-violet particles aligned strictly to repeating period-q* crests
        if (dominant && dominant.periodQ >= qMin) {
          const q = dominant.periodQ;
          sigCtx.save();
          sigCtx.globalCompositeOperation = 'lighter';
          for (let i = Math.floor(q / 2); i < visibleSamples; i += q) {
            const x = padLeft + (i / (N - 1)) * plotW;
            const y = midY - sig[i] * halfH;
            const fracX = i / (N - 1);
            const nearSweep =
              comboActive && Math.abs(fracX - cycleGlowPhase) < 0.12 ? 1.55 : 1;
            const glowR =
              (4 + 2.2 * Math.sin(timeSecAnim * 3 + i * 0.15)) * nearSweep;
            const pGrad = sigCtx.createRadialGradient(x, y, 0, x, y, glowR * 2.4);
            pGrad.addColorStop(0, 'rgba(224, 249, 255, 0.95)');
            pGrad.addColorStop(0.45, 'rgba(85, 230, 255, 0.58)');
            pGrad.addColorStop(1, 'rgba(139, 92, 246, 0)');
            sigCtx.fillStyle = pGrad;
            sigCtx.beginPath();
            sigCtx.arc(x, y, glowR * 2.4, 0, Math.PI * 2);
            sigCtx.fill();
          }
          sigCtx.restore();
        }

        sigCtx.restore(); // End inner clip

        // Outer border
        sigCtx.strokeStyle = 'rgba(85, 230, 255, 0.34)';
        sigCtx.lineWidth = 1.1;
        sigCtx.beginPath();
        sigCtx.roundRect(padLeft, padTop, plotW, plotH, 14);
        sigCtx.stroke();

        // Axis labels (#C5D0E0)
        sigCtx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
        sigCtx.fillStyle = '#C5D0E0';
        sigCtx.textAlign = 'right';
        sigCtx.textBaseline = 'middle';
        sigCtx.fillText('+1.0', padLeft - 8, midY - halfH);
        sigCtx.fillText('0.0', padLeft - 8, midY);
        sigCtx.fillText('-1.0', padLeft - 8, midY + halfH);

        const windowDurMs = (N / effectiveSampleRate) * 1000;
        sigCtx.textAlign = 'center';
        sigCtx.textBaseline = 'top';
        const msTicks = 5;
        for (let t = 0; t <= msTicks; t++) {
          const frac = t / msTicks;
          const x = padLeft + frac * plotW;
          sigCtx.fillText(`${(frac * windowDurMs).toFixed(0)} ms`, x, padTop + plotH + 7);
        }

        sigCtx.font = '600 11.5px "Plus Jakarta Sans", system-ui, sans-serif';
        sigCtx.textBaseline = 'bottom';
        sigCtx.fillText(
          `Analysis Window Around ${formatTimeSec(decomp.centerTimeSec)} (ms)`,
          padLeft + plotW / 2,
          sigH - 3
        );
      }

      // =====================================================================
      // CANVAS 2: INTERACTIVE RAMANUJAN SUM COMPONENT COMBINATION VISUALIZER
      // =====================================================================
      {
        const padLeft = 74;
        const padRight = 20;
        const padTop = 26;
        const padBottom = 38;
        const plotW = Math.max(80, cmbW - padLeft - padRight);
        const plotH = Math.max(180, cmbH - padTop - padBottom);

        cmbCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        cmbCtx.clearRect(0, 0, cmbW, cmbH);

        const bg = cmbCtx.createLinearGradient(0, padTop, 0, padTop + plotH);
        bg.addColorStop(0, '#020718');
        bg.addColorStop(0.55, '#01040f');
        bg.addColorStop(1, '#020616');
        cmbCtx.fillStyle = bg;
        cmbCtx.beginPath();
        cmbCtx.roundRect(padLeft, padTop, plotW, plotH, 14);
        cmbCtx.fill();

        cmbCtx.save();
        cmbCtx.beginPath();
        cmbCtx.roundRect(padLeft + 1, padTop + 1, plotW - 2, plotH - 2, 13);
        cmbCtx.clip();

        const comps = decomp.components.slice(0, 4);
        const sig = decomp.signal;
        const N = Math.max(2, sig.length);
        const upperH = plotH * 0.56;
        const lowerTop = padTop + upperH;
        const lowerH = plotH - upperH;

        // Subtle separator between Individual Components (top) and Combined Sum (bottom)
        cmbCtx.strokeStyle = 'rgba(139, 92, 246, 0.35)';
        cmbCtx.lineWidth = 1;
        cmbCtx.setLineDash([5, 5]);
        cmbCtx.beginPath();
        cmbCtx.moveTo(padLeft, lowerTop);
        cmbCtx.lineTo(padLeft + plotW, lowerTop);
        cmbCtx.stroke();
        cmbCtx.setLineDash([]);

        const comboActive = isAnimatingComboRef.current;
        const comboElapsed = Math.max(0, (now - comboAnimStartRef.current) * 0.001);
        const comboSweepFrac = comboActive ? (comboElapsed * 0.72) % 1 : -1;

        // Section labels inside visualizer (pure cyan & violet palette)
        cmbCtx.font = '600 10.5px "JetBrains Mono", ui-monospace, monospace';
        cmbCtx.textAlign = 'left';
        cmbCtx.textBaseline = 'top';
        cmbCtx.fillStyle = '#B9EFFF';
        cmbCtx.fillText('PERIODIC RAMANUJAN SUBSPACE COMPONENTS y_q(n)', padLeft + 12, padTop + 8);
        cmbCtx.fillStyle = '#C4B5FD';
        cmbCtx.fillText(
          'COMBINED RAMANUJAN SUM  ∑ y_q(n)  vs.  ORIGINAL AUDIO x[n]',
          padLeft + 12,
          lowerTop + 8
        );

        // Moving cyan-violet energy glow sweep across repeating cycles when Animate Sum is active
        if (comboActive) {
          const sx = padLeft + comboSweepFrac * plotW;
          const beamW = Math.max(92, plotW * 0.16);
          const sweepGrad = cmbCtx.createLinearGradient(sx - beamW * 0.7, 0, sx + beamW * 0.3, 0);
          sweepGrad.addColorStop(0, 'rgba(59, 130, 246, 0)');
          sweepGrad.addColorStop(0.5, 'rgba(139, 92, 246, 0.2)');
          sweepGrad.addColorStop(0.82, 'rgba(85, 230, 255, 0.3)');
          sweepGrad.addColorStop(1, 'rgba(224, 249, 255, 0)');
          cmbCtx.fillStyle = sweepGrad;
          cmbCtx.fillRect(sx - beamW * 0.7, padTop, beamW, plotH);
        }

        const visibleSamples = Math.max(2, Math.floor(N * reveal));
        const flowPhase = comboActive ? comboSweepFrac : (timeSecAnim * 0.35) % 1;

        // Draw each individual real Ramanujan periodic component in its own lane
        const laneCount = Math.max(1, comps.length);
        const laneH = (upperH - 26) / laneCount;

        for (let idx = 0; idx < comps.length; idx++) {
          const comp = comps[idx];
          const isOn = enabled.includes(comp.rank);
          const color = COMPONENT_COLORS[idx % COMPONENT_COLORS.length];
          const laneMidY = padTop + 26 + laneH * (idx + 0.5);
          const ampH = laneH * 0.4;

          let compMax = 0.05;
          for (let i = 0; i < N; i++) {
            const a = Math.abs(comp.projectedWave[i]);
            if (a > compMax) compMax = a;
          }

          // Subtle baseline
          cmbCtx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
          cmbCtx.lineWidth = 1;
          cmbCtx.beginPath();
          cmbCtx.moveTo(padLeft, laneMidY);
          cmbCtx.lineTo(padLeft + plotW, laneMidY);
          cmbCtx.stroke();

          // Component waveform
          cmbCtx.save();
          cmbCtx.strokeStyle = color;
          cmbCtx.globalAlpha = isOn ? 0.94 : 0.16;
          cmbCtx.lineWidth = isOn ? (comboActive ? 2.15 : 1.85) : 1.1;
          if (isOn) {
            cmbCtx.shadowColor = color;
            cmbCtx.shadowBlur = comboActive ? 13 : 8;
          }
          cmbCtx.beginPath();
          for (let i = 0; i < visibleSamples; i++) {
            const x = padLeft + (i / (N - 1)) * plotW;
            const y = laneMidY - (comp.projectedWave[i] / compMax) * ampH;
            if (i === 0) cmbCtx.moveTo(x, y);
            else cmbCtx.lineTo(x, y);
          }
          cmbCtx.stroke();

          // Traveling mathematical phase glow node riding this real component wave
          if (isOn && visibleSamples > 4) {
            const nodeIdx = Math.floor(flowPhase * (visibleSamples - 1));
            const nx = padLeft + (nodeIdx / (N - 1)) * plotW;
            const ny = laneMidY - (comp.projectedWave[nodeIdx] / compMax) * ampH;
            if (comboActive) {
              const halo = cmbCtx.createRadialGradient(nx, ny, 0, nx, ny, 14);
              halo.addColorStop(0, 'rgba(224, 249, 255, 0.95)');
              halo.addColorStop(0.5, 'rgba(85, 230, 255, 0.45)');
              halo.addColorStop(1, 'rgba(139, 92, 246, 0)');
              cmbCtx.fillStyle = halo;
              cmbCtx.beginPath();
              cmbCtx.arc(nx, ny, 14, 0, Math.PI * 2);
              cmbCtx.fill();
            }
            cmbCtx.fillStyle = '#FFFFFF';
            cmbCtx.beginPath();
            cmbCtx.arc(nx, ny, comboActive ? 3.5 : 2.6, 0, Math.PI * 2);
            cmbCtx.fill();
          }
          cmbCtx.restore();
        }

        // Draw Bottom Lane: Clearly Distinguished Original Audio x[n] (dashed electric blue) vs Combined Ramanujan Sum (solid luminous violet-cyan)
        const combMidY = lowerTop + 22 + (lowerH - 28) / 2;
        const combHalfH = (lowerH - 36) * 0.45;

        // Dashed crisp electric-blue Original Audio reference
        cmbCtx.save();
        cmbCtx.strokeStyle = 'rgba(56, 189, 248, 0.68)';
        cmbCtx.lineWidth = 1.6;
        cmbCtx.setLineDash([5, 4]);
        cmbCtx.beginPath();
        for (let i = 0; i < visibleSamples; i++) {
          const x = padLeft + (i / (N - 1)) * plotW;
          const y = combMidY - sig[i] * combHalfH;
          if (i === 0) cmbCtx.moveTo(x, y);
          else cmbCtx.lineTo(x, y);
        }
        cmbCtx.stroke();
        cmbCtx.restore();

        // Combined active Ramanujan components sum (vivid violet -> electric cyan gradient)
        const activeComps = comps.filter((c) => enabled.includes(c.rank));
        if (activeComps.length > 0) {
          cmbCtx.save();
          const sumGrad = cmbCtx.createLinearGradient(padLeft, 0, padLeft + plotW, 0);
          sumGrad.addColorStop(0, '#C084FC');
          sumGrad.addColorStop(0.5, '#A78BFA');
          sumGrad.addColorStop(1, '#55E6FF');
          cmbCtx.strokeStyle = sumGrad;
          cmbCtx.lineWidth = comboActive ? 2.75 : 2.35;
          cmbCtx.shadowColor = comboActive
            ? 'rgba(85, 230, 255, 0.92)'
            : 'rgba(192, 132, 252, 0.85)';
          cmbCtx.shadowBlur = comboActive ? 16 : 11;
          cmbCtx.beginPath();
          for (let i = 0; i < visibleSamples; i++) {
            let sumVal = 0;
            for (let c = 0; c < activeComps.length; c++) {
              sumVal += activeComps[c].projectedWave[i] ?? 0;
            }
            const x = padLeft + (i / (N - 1)) * plotW;
            const y = combMidY - Math.max(-1.2, Math.min(1.2, sumVal)) * combHalfH;
            if (i === 0) cmbCtx.moveTo(x, y);
            else cmbCtx.lineTo(x, y);
          }
          cmbCtx.stroke();

          // Luminous moving energy crest along Combined Sum when Animate Sum is active
          if (comboActive && visibleSamples > 6) {
            const centerIdx = Math.floor(comboSweepFrac * (visibleSamples - 1));
            const span = Math.max(10, Math.floor(visibleSamples * 0.14));
            const iStart = Math.max(0, centerIdx - span);
            const iEnd = Math.min(visibleSamples - 1, centerIdx + span);
            cmbCtx.strokeStyle = '#E0F9FF';
            cmbCtx.lineWidth = 3.2;
            cmbCtx.shadowColor = 'rgba(85, 230, 255, 1)';
            cmbCtx.shadowBlur = 18;
            cmbCtx.beginPath();
            for (let i = iStart; i <= iEnd; i++) {
              let sumVal = 0;
              for (let c = 0; c < activeComps.length; c++) {
                sumVal += activeComps[c].projectedWave[i] ?? 0;
              }
              const x = padLeft + (i / (N - 1)) * plotW;
              const y = combMidY - Math.max(-1.2, Math.min(1.2, sumVal)) * combHalfH;
              if (i === iStart) cmbCtx.moveTo(x, y);
              else cmbCtx.lineTo(x, y);
            }
            cmbCtx.stroke();
          }
          cmbCtx.restore();
        }

        cmbCtx.restore(); // End inner clip

        // Outer border
        cmbCtx.strokeStyle = 'rgba(139, 92, 246, 0.36)';
        cmbCtx.lineWidth = 1.1;
        cmbCtx.beginPath();
        cmbCtx.roundRect(padLeft, padTop, plotW, plotH, 14);
        cmbCtx.stroke();

        // Left lane labels outside plot box
        cmbCtx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
        cmbCtx.textAlign = 'right';
        cmbCtx.textBaseline = 'middle';
        for (let idx = 0; idx < comps.length; idx++) {
          const comp = comps[idx];
          const isOn = enabled.includes(comp.rank);
          const laneMidY = padTop + 26 + laneH * (idx + 0.5);
          cmbCtx.fillStyle = isOn ? COMPONENT_COLORS[idx % COMPONENT_COLORS.length] : '#8999B0';
          cmbCtx.fillText(`q=${comp.periodQ}`, padLeft - 10, laneMidY);
        }
        cmbCtx.fillStyle = '#C084FC';
        cmbCtx.fillText('∑ Sum', padLeft - 10, combMidY);

        cmbCtx.font = '600 11.5px "Plus Jakarta Sans", system-ui, sans-serif';
        cmbCtx.fillStyle = '#C5D0E0';
        cmbCtx.textAlign = 'center';
        cmbCtx.textBaseline = 'bottom';
        cmbCtx.fillText('Time Samples Inside Active Voiced Window', padLeft + plotW / 2, cmbH - 4);
      }

      // =====================================================================
      // CANVAS 3: INTERACTIVE PERIODICITY HEATMAP (Time vs Period q / Pitch Hz)
      // =====================================================================
      {
        const padLeft = hmW < 520 ? 54 : HEATMAP_PAD_LEFT;
        const padRight = hmW < 520 ? 54 : HEATMAP_PAD_RIGHT;
        const padTop = HEATMAP_PAD_TOP;
        const padBottom = HEATMAP_PAD_BOTTOM;
        const plotW = Math.max(80, hmW - padLeft - padRight);
        const plotH = Math.max(100, hmH - padTop - padBottom);

        hmCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        hmCtx.clearRect(0, 0, hmW, hmH);

        hmCtx.fillStyle = '#01040f';
        hmCtx.beginPath();
        hmCtx.roundRect(padLeft, padTop, plotW, plotH, 14);
        hmCtx.fill();

        hmCtx.save();
        hmCtx.beginPath();
        hmCtx.roundRect(padLeft + 1, padTop + 1, plotW - 2, plotH - 2, 13);
        hmCtx.clip();

        // Draw precomputed real Ramanujan Periodicity Heatmap bitmap
        const bmp = heatmapBitmapRef.current;
        if (bmp) {
          hmCtx.imageSmoothingEnabled = true;
          hmCtx.imageSmoothingQuality = 'high';
          const revealW = Math.max(1, plotW * reveal);
          hmCtx.drawImage(
            bmp,
            0,
            0,
            Math.max(1, Math.floor(bmp.width * reveal)),
            bmp.height,
            padLeft,
            padTop,
            revealW,
            plotH
          );
        }

        // Subtle coordinate gridlines
        const qStep = 12;
        for (let q = qMin + qStep; q < qMax; q += qStep) {
          const fracY = (q - qMin) / Math.max(1, qCount - 1);
          const y = padTop + fracY * plotH;
          hmCtx.strokeStyle = 'rgba(197, 208, 224, 0.14)';
          hmCtx.lineWidth = 1;
          hmCtx.setLineDash([3, 6]);
          hmCtx.beginPath();
          hmCtx.moveTo(padLeft, y);
          hmCtx.lineTo(padLeft + plotW, y);
          hmCtx.stroke();
          hmCtx.setLineDash([]);
        }

        const tStep = chooseTimeStep(Math.max(0.1, duration), plotW);
        for (let t = tStep; t < duration; t += tStep) {
          const x = padLeft + (t / Math.max(0.01, duration)) * plotW;
          hmCtx.strokeStyle = 'rgba(197, 208, 224, 0.12)';
          hmCtx.lineWidth = 1;
          hmCtx.setLineDash([3, 6]);
          hmCtx.beginPath();
          hmCtx.moveTo(x, padTop);
          hmCtx.lineTo(x, padTop + plotH);
          hmCtx.stroke();
          hmCtx.setLineDash([]);
        }

        // Hover crosshair
        const hoverPos = hoverHeatmapPosRef.current;
        if (hoverPos && duration > 0) {
          const hx =
            padLeft + Math.max(0, Math.min(1, hoverPos.timeSec / duration)) * plotW;
          const hy =
            padTop +
            ((hoverPos.periodQ - qMin) / Math.max(1, qCount - 1)) * plotH;
          hmCtx.save();
          hmCtx.strokeStyle = 'rgba(185, 239, 255, 0.6)';
          hmCtx.lineWidth = 1;
          hmCtx.setLineDash([4, 4]);
          hmCtx.beginPath();
          hmCtx.moveTo(hx, padTop);
          hmCtx.lineTo(hx, padTop + plotH);
          hmCtx.moveTo(padLeft, hy);
          hmCtx.lineTo(padLeft + plotW, hy);
          hmCtx.stroke();
          hmCtx.restore();
        }

        // Synchronized Playback / Active Window Cursor (electric cyan glow)
        if (duration > 0) {
          const cursorFrac = Math.max(0, Math.min(1, curTime / duration));
          const cx = padLeft + cursorFrac * plotW;
          hmCtx.save();
          hmCtx.strokeStyle = '#55E6FF';
          hmCtx.lineWidth = playing ? 2.3 : 1.85;
          hmCtx.shadowColor = 'rgba(85, 230, 255, 0.95)';
          hmCtx.shadowBlur = playing ? 15 : 9;
          hmCtx.beginPath();
          hmCtx.moveTo(cx, padTop);
          hmCtx.lineTo(cx, padTop + plotH);
          hmCtx.stroke();

          // Live timestamp badge
          const badge = formatTimeSec(curTime);
          hmCtx.shadowBlur = 0;
          hmCtx.font = '600 10.5px "JetBrains Mono", ui-monospace, monospace';
          const bw = hmCtx.measureText(badge).width + 12;
          const bx = Math.min(
            padLeft + plotW - bw - 4,
            Math.max(padLeft + 4, cx - bw / 2)
          );
          const by = padTop + 8;
          hmCtx.fillStyle = 'rgba(2, 6, 20, 0.92)';
          hmCtx.strokeStyle = 'rgba(85, 230, 255, 0.85)';
          hmCtx.lineWidth = 1;
          hmCtx.beginPath();
          hmCtx.roundRect(bx, by, bw, 18, 5);
          hmCtx.fill();
          hmCtx.stroke();
          hmCtx.fillStyle = '#55E6FF';
          hmCtx.textAlign = 'center';
          hmCtx.textBaseline = 'middle';
          hmCtx.fillText(badge, bx + bw / 2, by + 9);
          hmCtx.restore();
        }

        hmCtx.restore(); // End inner clip

        // Outer border
        hmCtx.strokeStyle = 'rgba(85, 230, 255, 0.34)';
        hmCtx.lineWidth = 1.1;
        hmCtx.beginPath();
        hmCtx.roundRect(padLeft, padTop, plotW, plotH, 14);
        hmCtx.stroke();

        // Right-side Color Scale Legend (Strong / Weak / Low — pure navy, violet, electric blue & cyan)
        const barX = padLeft + plotW + 12;
        const barW = 10;
        const barGrad = hmCtx.createLinearGradient(0, padTop + plotH, 0, padTop);
        barGrad.addColorStop(0.0, 'rgb(2, 7, 22)');
        barGrad.addColorStop(0.32, 'rgb(109, 62, 224)');
        barGrad.addColorStop(0.56, 'rgb(37, 132, 246)');
        barGrad.addColorStop(0.8, 'rgb(56, 214, 255)');
        barGrad.addColorStop(1.0, 'rgb(214, 248, 255)');
        hmCtx.fillStyle = barGrad;
        hmCtx.beginPath();
        hmCtx.roundRect(barX, padTop, barW, plotH, 5);
        hmCtx.fill();
        hmCtx.strokeStyle = 'rgba(197, 208, 224, 0.32)';
        hmCtx.lineWidth = 1;
        hmCtx.stroke();

        hmCtx.font = '500 10px "JetBrains Mono", ui-monospace, monospace';
        hmCtx.textAlign = 'left';
        hmCtx.fillStyle = '#55E6FF';
        hmCtx.textBaseline = 'top';
        hmCtx.fillText('Strong', barX + barW + 5, padTop);
        hmCtx.fillStyle = '#C4B5FD';
        hmCtx.textBaseline = 'middle';
        hmCtx.fillText('Weak', barX + barW + 5, padTop + plotH * 0.52);
        hmCtx.fillStyle = '#8999B0';
        hmCtx.textBaseline = 'bottom';
        hmCtx.fillText('Low', barX + barW + 5, padTop + plotH);

        // Y-axis Period q labels (#C5D0E0)
        hmCtx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
        hmCtx.fillStyle = '#C5D0E0';
        hmCtx.textAlign = 'right';
        hmCtx.textBaseline = 'middle';
        for (let q = qMin; q <= qMax; q += qStep) {
          const fracY = (q - qMin) / Math.max(1, qCount - 1);
          const y = padTop + fracY * plotH;
          const hz = Math.round(effectiveSampleRate / q);
          hmCtx.fillText(`q=${q} (${hz}Hz)`, padLeft - 8, y);
        }

        // X-axis Time (seconds) ticks & title (#C5D0E0)
        const decimals = tStep < 0.25 ? 2 : tStep < 1 ? 1 : 0;
        hmCtx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
        hmCtx.textAlign = 'center';
        hmCtx.textBaseline = 'top';
        for (let t = 0; t <= duration + tStep * 0.001; t += tStep) {
          const clampedT = Math.min(duration, t);
          const x = padLeft + (clampedT / Math.max(0.01, duration)) * plotW;
          hmCtx.strokeStyle = 'rgba(197, 208, 224, 0.4)';
          hmCtx.lineWidth = 1;
          hmCtx.beginPath();
          hmCtx.moveTo(x, padTop + plotH);
          hmCtx.lineTo(x, padTop + plotH + 5);
          hmCtx.stroke();

          hmCtx.fillStyle = '#C5D0E0';
          hmCtx.fillText(`${clampedT.toFixed(decimals)}s`, x, padTop + plotH + 8);
        }

        hmCtx.font = '600 12px "Plus Jakarta Sans", system-ui, sans-serif';
        hmCtx.fillStyle = '#C5D0E0';
        hmCtx.textAlign = 'center';
        hmCtx.textBaseline = 'bottom';
        hmCtx.fillText('Time (seconds)', padLeft + plotW / 2, hmH - 4);
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [analysis, signalSize, comboSize, heatmapSize]);

  // --- Interactive Heatmap Pointer Handlers (Hover Info + Click/Drag Time Inspection & Seek) ---
  const getHeatmapCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = heatmapCanvasRef.current;
    if (!canvas || !analysis || effectiveDuration <= 0) return null;
    const rect = canvas.getBoundingClientRect();
    const padLeft = rect.width < 520 ? 54 : HEATMAP_PAD_LEFT;
    const padRight = rect.width < 520 ? 54 : HEATMAP_PAD_RIGHT;
    const padTop = HEATMAP_PAD_TOP;
    const padBottom = HEATMAP_PAD_BOTTOM;
    const plotW = Math.max(80, rect.width - padLeft - padRight);
    const plotH = Math.max(100, rect.height - padTop - padBottom);

    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    if (
      localX < padLeft ||
      localX > padLeft + plotW ||
      localY < padTop ||
      localY > padTop + plotH
    ) {
      return null;
    }

    const fracX = (localX - padLeft) / plotW;
    const fracY = (localY - padTop) / plotH;
    const timeSec = fracX * effectiveDuration;
    const qIdx = Math.min(
      analysis.qCount - 1,
      Math.max(0, Math.round(fracY * (analysis.qCount - 1)))
    );
    const periodQ = analysis.qMin + qIdx;
    const frameIdx = Math.min(
      analysis.frameCount - 1,
      Math.max(0, Math.round(fracX * (analysis.frameCount - 1)))
    );
    const score01 = analysis.heatmapScores[frameIdx * analysis.qCount + qIdx];

    return {
      timeSec,
      periodQ,
      periodMs: (periodQ / analysis.effectiveSampleRate) * 1000,
      frequencyHz: analysis.effectiveSampleRate / periodQ,
      scorePercent: score01 * 100,
      strengthClass: classifyPeriodicityScore(score01),
    };
  };

  const inspectTimeSlice = (timeSec: number) => {
    const clamped = Math.max(0, Math.min(effectiveDuration, timeSec));
    if (audioElRef.current) {
      audioElRef.current.currentTime = clamped;
    }
    currentTimeRef.current = clamped;
    setCurrentTime(clamped);

    if (analysis) {
      const next = decomposeAudioWindowAtTime(
        analysis.decimatedSamples,
        analysis.effectiveSampleRate,
        clamped,
        analysis.qMin,
        analysis.qMax,
        5
      );
      activeDecompRef.current = next;
      setActiveDecomp(next);
    }
  };

  const handleHeatmapPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const info = getHeatmapCoords(e);
    if (!info) return;
    isDraggingHeatmapRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    inspectTimeSlice(info.timeSec);
  };

  const handleHeatmapPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const info = getHeatmapCoords(e);
    if (info) {
      hoverHeatmapPosRef.current = { timeSec: info.timeSec, periodQ: info.periodQ };
      setHeatmapHover(info);
      if (isDraggingHeatmapRef.current) {
        inspectTimeSlice(info.timeSec);
      }
      return;
    }

    if (isDraggingHeatmapRef.current && heatmapCanvasRef.current && effectiveDuration > 0) {
      const rect = heatmapCanvasRef.current.getBoundingClientRect();
      const padLeft = rect.width < 520 ? 54 : HEATMAP_PAD_LEFT;
      const padRight = rect.width < 520 ? 54 : HEATMAP_PAD_RIGHT;
      const plotW = Math.max(80, rect.width - padLeft - padRight);
      const fracX = Math.max(0, Math.min(1, (e.clientX - rect.left - padLeft) / plotW));
      inspectTimeSlice(fracX * effectiveDuration);
      return;
    }

    hoverHeatmapPosRef.current = null;
    setHeatmapHover(null);
  };

  const handleHeatmapPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isDraggingHeatmapRef.current) {
      isDraggingHeatmapRef.current = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  // --- Synchronized Audio Controls ---
  const pauseOtherAudioElements = () => {
    document.querySelectorAll('audio').forEach((node) => {
      if (node !== audioElRef.current && !node.paused) {
        node.pause();
      }
    });
  };

  const handlePlay = async () => {
    const el = audioElRef.current;
    if (!el || !audio || !analysis) return;
    try {
      pauseOtherAudioElements();
      if (effectiveDuration > 0 && el.currentTime >= effectiveDuration - 0.05) {
        el.currentTime = 0;
        currentTimeRef.current = 0;
        setCurrentTime(0);
      }
      await el.play();
      setIsPlaying(true);
    } catch {
      setAnalysisError('Unable to start audio playback in this browser.');
    }
  };

  const handlePause = () => {
    const el = audioElRef.current;
    if (!el) return;
    el.pause();
    setIsPlaying(false);
  };

  const handleReplay = async () => {
    const el = audioElRef.current;
    if (!el || !audio || !analysis) return;
    try {
      pauseOtherAudioElements();
      el.currentTime = 0;
      currentTimeRef.current = 0;
      setCurrentTime(0);
      inspectTimeSlice(0);
      await el.play();
      setIsPlaying(true);
    } catch {
      setAnalysisError('Unable to replay audio in this browser.');
    }
  };

  const handleResetAnalysis = () => {
    clearComboTimers();
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
    setIsPlaying(false);
    setHeatmapHover(null);
    hoverHeatmapPosRef.current = null;
    setEnabledRanks([1, 2, 3, 4]);
    setIsAnimatingCombo(false);
    isAnimatingComboRef.current = false;
    entranceStartRef.current = performance.now();

    if (analysis) {
      activeDecompRef.current = analysis.primaryDecomposition;
      setActiveDecomp(analysis.primaryDecomposition);
      currentTimeRef.current = analysis.primaryDecomposition.centerTimeSec;
      setCurrentTime(analysis.primaryDecomposition.centerTimeSec);
    }

    if (audio && (analysisError || !analysis)) {
      setAnalysisRevision((r) => r + 1);
    }
  };

  const toggleComponentRank = (rank: number) => {
    setEnabledRanks((prev) => {
      if (prev.includes(rank)) {
        return prev.length > 1 ? prev.filter((r) => r !== rank) : prev;
      }
      return [...prev, rank].sort((a, b) => a - b);
    });
  };

  const strongest = activeDecomp?.components[0] ?? analysis?.strongestPeriod ?? null;
  const activeToken = FORMULA_TOKENS[activeTokenIdx];

  // Smooth count-up animated values driven strictly from real computed metrics
  const animPeriodicityScore = useAnimatedNumber(
    activeCombination.capturePercent,
    650
  );
  const animDominantHz = useAnimatedNumber(strongest?.frequencyHz ?? 0, 620);
  const animCycles = useAnimatedNumber(analysis?.estimatedCycles ?? 0, 720);
  const animCoverage = useAnimatedNumber(
    analysis?.strongFrameCoveragePercent ?? 0,
    680
  );

  // Sample first 10 exact integer values of c_{q*}(n) for the live formula panel
  const basisPreview = useMemo(() => {
    if (!strongest) return null;
    const seq = strongest.ramanujanBasis;
    const count = Math.min(10, seq.length);
    const items: number[] = [];
    for (let i = 0; i < count; i++) items.push(seq[i]);
    return { q: strongest.periodQ, values: items };
  }, [strongest]);

  return (
    <section
      id="ramanujan-sums-section"
      aria-labelledby="ramanujan-sums-heading"
      className="relative z-20 w-full pt-6 pb-28 sm:pt-8 sm:pb-32"
    >
      {/* Ambient Deep Navy, Electric Blue & Violet Aura */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="absolute top-12 right-[5%] w-[44vw] h-[48vh] rounded-full bg-[radial-gradient(circle,rgba(56,189,248,0.18)_0%,rgba(124,58,237,0.14)_48%,transparent_74%)]" />
        <div className="absolute bottom-14 left-[5%] w-[44vw] h-[46vh] rounded-full bg-[radial-gradient(circle,rgba(139,92,246,0.15)_0%,rgba(37,99,235,0.12)_46%,transparent_72%)]" />
      </div>

      <div className="relative z-10 max-w-[1260px] mx-auto px-5 sm:px-8">
        {/* Animated Topic-Visual Section Header */}
        <SectionVisualHeader
          badgeLabel="Ramanujan Sums"
          categoryLabel="Number-Theoretic Periodicity Analysis"
          headingId="ramanujan-sums-heading"
          title="Ramanujan Sums & Pattern Detection"
          description="Project your real voice signal onto orthogonal Ramanujan Subspaces to uncover hidden repeating periods, visualize how periodic components combine, and map periodicity strength across time."
          topic="ramanujan"
          rightSlot={
            onGoToSection1 && (
              <button
                type="button"
                onClick={onGoToSection1}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs sm:text-sm font-medium btn-blue-pill cursor-pointer whitespace-nowrap"
              >
                <ArrowUp className="w-3.5 h-3.5 text-[#55E6FF]" />
                <span>Voice Recording &amp; Upload</span>
              </button>
            )
          }
        />

        {/* Hidden Synchronized Audio Element Reusing Section 1 Audio */}
        <audio
          ref={audioElRef}
          src={audio?.url}
          preload="metadata"
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => {
            setIsPlaying(false);
            if (analysis) {
              activeDecompRef.current = analysis.primaryDecomposition;
              setActiveDecomp(analysis.primaryDecomposition);
              currentTimeRef.current = analysis.primaryDecomposition.centerTimeSec;
              setCurrentTime(analysis.primaryDecomposition.centerTimeSec);
            }
          }}
        />

        {/* Main Single-Elevation Glassmorphism Stage */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          className="ref-glass-card rounded-3xl p-5 sm:p-7 lg:p-8 space-y-9"
        >
          {/* =================================================================
              1. ANIMATED MATHEMATICAL FORMULA (Larger, High-Visibility Showcase)
             ================================================================= */}
          <div className="rounded-2xl border border-cyan-400/35 bg-[#02081c]/95 px-5 sm:px-8 lg:px-10 py-7 sm:py-8 relative overflow-hidden shadow-[0_0_46px_-18px_rgba(85,230,255,0.45)]">
            {/* Subtle luminous electric-blue & violet aura behind equation */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-14 left-1/2 -translate-x-1/2 w-[640px] h-[200px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(85,230,255,0.22)_0%,rgba(139,92,246,0.16)_48%,transparent_74%)]"
            />

            <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-7">
              {/* Large High-Contrast Animated Ramanujan Sum Equation */}
              <div className="space-y-3.5">
                <span className="block font-mono text-xs sm:text-[13px] font-semibold uppercase tracking-[0.22em] text-[#B9EFFF]">
                  Ramanujan Sum Mathematical Kernel
                </span>

                <div
                  className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5 font-editorial text-3xl sm:text-4xl lg:text-[46px] leading-snug select-none"
                  onMouseLeave={() => setIsFormulaHoverLocked(false)}
                >
                  {/* Token 0: c_q(n) */}
                  <motion.button
                    type="button"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.45, delay: 0.05 }}
                    onMouseEnter={() => {
                      setIsFormulaHoverLocked(true);
                      setActiveTokenIdx(0);
                    }}
                    onClick={() => {
                      setIsFormulaHoverLocked(true);
                      setActiveTokenIdx(0);
                    }}
                    className={`px-2.5 py-1 rounded-xl transition-all duration-300 cursor-pointer ${
                      activeTokenIdx === 0
                        ? 'text-[#55E6FF] bg-[#55E6FF]/15 ring-1 ring-[#55E6FF]/45 drop-shadow-[0_0_20px_rgba(85,230,255,0.85)]'
                        : 'text-[#FFFFFF] hover:text-[#55E6FF]'
                    }`}
                  >
                    <span className="italic font-medium">c</span>
                    <sub className="text-[0.65em] italic">q</sub>(
                    <span className="italic">n</span>)
                  </motion.button>

                  <span className="text-[#B9EFFF] font-light">=</span>

                  {/* Token 1 + 2: Summation over coprime k */}
                  <div className="inline-flex flex-col items-center leading-none">
                    <span className="font-mono text-xs sm:text-sm font-medium text-[#B9EFFF] mb-0.5">
                      q
                    </span>
                    <motion.button
                      type="button"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.45, delay: 0.16 }}
                      onMouseEnter={() => {
                        setIsFormulaHoverLocked(true);
                        setActiveTokenIdx(1);
                      }}
                      onClick={() => {
                        setIsFormulaHoverLocked(true);
                        setActiveTokenIdx(1);
                      }}
                      className={`px-2.5 rounded-xl text-4xl sm:text-5xl lg:text-[54px] leading-none transition-all duration-300 cursor-pointer ${
                        activeTokenIdx === 1
                          ? 'text-[#55E6FF] bg-[#55E6FF]/15 ring-1 ring-[#55E6FF]/45 drop-shadow-[0_0_22px_rgba(85,230,255,0.9)]'
                          : 'text-[#E0F2FE] hover:text-[#55E6FF]'
                      }`}
                    >
                      ∑
                    </motion.button>
                    <motion.button
                      type="button"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.45, delay: 0.28 }}
                      onMouseEnter={() => {
                        setIsFormulaHoverLocked(true);
                        setActiveTokenIdx(2);
                      }}
                      onClick={() => {
                        setIsFormulaHoverLocked(true);
                        setActiveTokenIdx(2);
                      }}
                      className={`mt-1.5 px-2 py-0.5 rounded-md font-mono text-xs sm:text-[13.5px] font-medium transition-all duration-300 cursor-pointer ${
                        activeTokenIdx === 2
                          ? 'text-[#C4B5FD] bg-[#A78BFA]/20 ring-1 ring-[#A78BFA]/50 drop-shadow-[0_0_14px_rgba(167,139,250,0.8)]'
                          : 'text-[#C5D0E0] hover:text-[#C4B5FD]'
                      }`}
                    >
                      1≤k≤q, gcd(k,q)=1
                    </motion.button>
                  </div>

                  {/* Token 3: cos(2πkn/q) */}
                  <motion.button
                    type="button"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.45, delay: 0.4 }}
                    onMouseEnter={() => {
                      setIsFormulaHoverLocked(true);
                      setActiveTokenIdx(3);
                    }}
                    onClick={() => {
                      setIsFormulaHoverLocked(true);
                      setActiveTokenIdx(3);
                    }}
                    className={`px-3 py-1 rounded-xl transition-all duration-300 cursor-pointer ${
                      activeTokenIdx === 3
                        ? 'text-[#55E6FF] bg-[#55E6FF]/15 ring-1 ring-[#55E6FF]/45 drop-shadow-[0_0_20px_rgba(85,230,255,0.88)]'
                        : 'text-[#FFFFFF] hover:text-[#55E6FF]'
                    }`}
                  >
                    cos
                    <span className="text-[#B9EFFF]">(</span>
                    <span className="italic">2πkn</span>
                    <span className="text-[#8999B0]"> / </span>
                    <span className="italic">q</span>
                    <span className="text-[#B9EFFF]">)</span>
                  </motion.button>
                </div>
              </div>

              {/* Active Highlighted Symbol Explanation + Live Integer Sequence Preview */}
              <div className="lg:max-w-[400px] space-y-2.5 lg:border-l lg:border-cyan-400/25 lg:pl-7">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm sm:text-[15px] font-semibold text-[#FFFFFF]">
                    {activeToken.title}
                  </span>
                  <span className="font-mono text-xs sm:text-sm font-semibold text-[#55E6FF]">
                    {activeToken.symbol}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-[#B8C4D6] leading-relaxed">
                  {activeToken.explanation}
                </p>

                {basisPreview && (
                  <p className="pt-1 font-mono text-xs text-[#C5D0E0] tabular-nums truncate">
                    Real integer basis c<sub>{basisPreview.q}</sub>(n):{' '}
                    <span className="text-[#55E6FF] font-semibold">
                      [{basisPreview.values.join(', ')}, …]
                    </span>
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Empty State when no audio is selected in Section 1 */}
          {!audio ? (
            <div className="rounded-2xl border border-dashed border-cyan-400/30 bg-[#010514]/80 px-6 py-16 flex flex-col items-center justify-center text-center">
              <div className="h-14 w-14 rounded-2xl border border-cyan-400/40 bg-gradient-to-b from-cyan-500/20 to-violet-500/25 flex items-center justify-center shadow-[0_0_28px_-4px_rgba(85,230,255,0.45)] mb-4">
                <InfinityIcon className="w-7 h-7 text-[#55E6FF]" />
              </div>

              <h3 className="text-lg sm:text-xl font-semibold text-[#FFFFFF]">
                Please record or upload audio first.
              </h3>
              <p className="mt-2 text-sm sm:text-[15px] text-[#B8C4D6] max-w-md leading-relaxed">
                Record your voice or upload an MP3, WAV, or WebM file in Section 1
                to compute its real Ramanujan Subspace decomposition and periodicity
                heatmap.
              </p>

              {onGoToSection1 && (
                <button
                  type="button"
                  onClick={onGoToSection1}
                  className="mt-6 min-h-[44px] inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-sm font-semibold btn-blue-pill cursor-pointer"
                >
                  <ArrowUp className="w-4 h-4 text-[#55E6FF]" />
                  <span>Go to Voice Recording &amp; Upload</span>
                </button>
              )}
            </div>
          ) : analysisError ? (
            <div
              role="alert"
              className="rounded-2xl border border-rose-400/45 bg-rose-950/50 p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-rose-300 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-base font-semibold text-rose-100">
                    Ramanujan Analysis Error
                  </h3>
                  <p className="mt-1 text-sm text-rose-200/90">{analysisError}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleResetAnalysis}
                className="shrink-0 min-h-[42px] inline-flex items-center gap-2 px-5 py-2 rounded-full text-sm font-medium btn-blue-pill cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Retry Analysis</span>
              </button>
            </div>
          ) : (
            <>
              {/* ===============================================================
                  5. ANIMATED RESULTS SUMMARY STRIP (Prominent Hero Metrics)
                 =============================================================== */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pb-7 border-b border-blue-400/20">
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.4, delay: 0.05 }}
                  className="rounded-2xl border border-cyan-400/35 bg-[#020a22]/90 px-4 py-4 shadow-[0_0_28px_-14px_rgba(85,230,255,0.5)]"
                >
                  <span className="block text-xs sm:text-[13px] font-semibold uppercase tracking-[0.12em] text-[#B9EFFF]">
                    Strongest Detected Period
                  </span>
                  <div className="mt-2 flex items-baseline gap-2.5">
                    <span className="font-mono text-3xl sm:text-4xl font-bold text-[#55E6FF] tabular-nums drop-shadow-[0_0_16px_rgba(85,230,255,0.55)]">
                      {strongest ? `q = ${strongest.periodQ}` : '—'}
                    </span>
                    <span className="font-mono text-xs sm:text-sm font-medium text-[#C5D0E0] tabular-nums">
                      {strongest ? `${strongest.periodMs.toFixed(2)} ms` : ''}
                    </span>
                  </div>
                </motion.div>

                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.4, delay: 0.1 }}
                  className="rounded-2xl border border-violet-400/35 bg-[#040a24]/90 px-4 py-4 shadow-[0_0_28px_-14px_rgba(167,139,250,0.48)]"
                >
                  <span className="block text-xs sm:text-[13px] font-semibold uppercase tracking-[0.12em] text-[#B9EFFF]">
                    Fundamental Pitch
                  </span>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="font-mono text-3xl sm:text-4xl font-bold text-[#C4B5FD] tabular-nums drop-shadow-[0_0_16px_rgba(192,132,252,0.55)]">
                      {strongest ? Math.round(animDominantHz).toLocaleString() : '—'}
                    </span>
                    <span className="font-mono text-sm font-semibold text-[#C5D0E0]">
                      Hz
                    </span>
                  </div>
                </motion.div>

                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.4, delay: 0.15 }}
                  className="rounded-2xl border border-cyan-400/35 bg-[#020a22]/90 px-4 py-4 shadow-[0_0_28px_-14px_rgba(85,230,255,0.5)]"
                >
                  <span className="block text-xs sm:text-[13px] font-semibold uppercase tracking-[0.12em] text-[#B9EFFF]">
                    Periodicity Score
                  </span>
                  <div className="mt-2 flex items-baseline gap-2.5">
                    <span className="font-mono text-3xl sm:text-4xl font-bold text-[#55E6FF] tabular-nums drop-shadow-[0_0_16px_rgba(85,230,255,0.55)]">
                      {analysis ? `${animPeriodicityScore.toFixed(1)}%` : '—'}
                    </span>
                    <span className="font-mono text-xs sm:text-sm font-semibold text-[#C4B5FD]">
                      {strongest?.strengthClass ?? analysis?.overallClass ?? ''}
                    </span>
                  </div>
                </motion.div>

                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.4, delay: 0.2 }}
                  className="rounded-2xl border border-blue-400/30 bg-[#020920]/90 px-4 py-4 shadow-[0_0_28px_-14px_rgba(59,130,246,0.45)]"
                >
                  <span className="block text-xs sm:text-[13px] font-semibold uppercase tracking-[0.12em] text-[#B9EFFF]">
                    Repeating Cycles
                  </span>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-mono text-3xl sm:text-4xl font-bold text-[#7DD3FC] tabular-nums drop-shadow-[0_0_14px_rgba(56,189,248,0.45)]">
                      {analysis ? Math.round(animCycles).toLocaleString() : '—'}
                    </span>
                    <span className="font-mono text-xs sm:text-sm text-[#C5D0E0] tabular-nums">
                      {analysis ? `· ${animCoverage.toFixed(0)}% strong` : ''}
                    </span>
                  </div>
                </motion.div>
              </div>

              {/* ===============================================================
                  2. ANIMATED SIGNAL VISUALIZATION (Actual Audio + Repeating Cycles)
                 =============================================================== */}
              <div className="space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 px-0.5">
                  <div>
                    <h3 className="text-lg sm:text-xl font-semibold text-[#B9EFFF] tracking-[0.01em]">
                      Animated Audio Signal &amp; Repeating Structures
                    </h3>
                    <p className="mt-0.5 text-xs sm:text-sm text-[#B8C4D6]">
                      Real decoded voice segment with detected repeating period-q
                      brackets (T1, T2, …) and Ramanujan periodic reconstruction.
                    </p>
                  </div>

                  {/* Clear Colour Legend for Signal vs Ramanujan Reconstruction */}
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-blue-400/20 bg-[#02081b]/85 px-3.5 py-2 font-mono text-xs tabular-nums">
                    <span className="inline-flex items-center gap-2 text-[#E0F2FE]">
                      <span className="inline-block w-5 h-[2.5px] rounded-full bg-[#38BDF8] shadow-[0_0_8px_rgba(56,189,248,0.9)]" />
                      Original Audio Signal x[n]
                    </span>
                    <span className="inline-flex items-center gap-2 text-[#F3E8FF]">
                      <span className="inline-block w-5 h-[2.5px] rounded-full bg-gradient-to-r from-[#C084FC] to-[#E879F9] shadow-[0_0_8px_rgba(192,132,252,0.9)]" />
                      Ramanujan Sum Reconstruction
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[#C5D0E0]">
                      <span className="inline-block w-3 h-3 rounded-sm border border-dashed border-[#A78BFA] bg-[#38BDF8]/20" />
                      Repeating Cycles (T1, T2…)
                    </span>
                    <span className="text-[#8999B0]">
                      Window:{' '}
                      <strong className="text-[#55E6FF]">
                        {formatTimeSec(activeDecomp?.centerTimeSec ?? 0)}
                      </strong>
                    </span>
                  </div>
                </div>

                <div
                  ref={signalContainerRef}
                  className="relative w-full h-[270px] sm:h-[310px] lg:h-[330px] rounded-2xl border border-cyan-400/25 bg-[#01040f] shadow-[0_24px_60px_-24px_rgba(0,0,0,0.96)] overflow-hidden"
                >
                  {isAnalyzing ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-[#B9EFFF]">
                      <Loader2 className="w-7 h-7 animate-spin text-[#55E6FF]" />
                      <p className="font-mono text-xs uppercase tracking-[0.2em]">
                        Extracting Voiced Periodic Structures…
                      </p>
                    </div>
                  ) : (
                    <canvas
                      ref={signalCanvasRef}
                      className="w-full h-full block"
                      aria-label="Animated actual audio signal highlighting detected repeating periodic cycles"
                    />
                  )}
                </div>
              </div>

              {/* ===============================================================
                  3. INTERACTIVE RAMANUJAN SUM VISUALIZER (Dynamic Component Combination)
                 =============================================================== */}
              <div className="space-y-3.5 pt-1">
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 px-0.5">
                  <div>
                    <h3 className="text-lg sm:text-xl font-semibold text-[#B9EFFF] tracking-[0.01em]">
                      Interactive Ramanujan Sum Visualizer
                    </h3>
                    <p className="mt-0.5 text-xs sm:text-sm text-[#B8C4D6]">
                      Toggle detected Ramanujan subspace periods to see how each real
                      periodic component combines into the voice waveform.
                    </p>
                  </div>

                  {/* Interactive Period Toggles + Animate Sum Button */}
                  <div className="flex flex-wrap items-center gap-2">
                    {(activeDecomp?.components.slice(0, 4) ?? []).map((comp, idx) => {
                      const isOn = enabledRanks.includes(comp.rank);
                      const dotColor = COMPONENT_COLORS[idx % COMPONENT_COLORS.length];
                      return (
                        <button
                          key={comp.rank}
                          type="button"
                          onClick={() => toggleComponentRank(comp.rank)}
                          className={`h-9 px-3 rounded-full font-mono text-xs font-medium border transition-all cursor-pointer whitespace-nowrap ${
                            isOn
                              ? 'bg-[#071532] text-[#FFFFFF] border-cyan-400/55 shadow-[0_0_14px_-4px_rgba(85,230,255,0.55)]'
                              : 'bg-[#03081a]/70 text-[#8999B0] border-blue-400/20 hover:text-[#C5D0E0]'
                          }`}
                        >
                          <span
                            style={{ color: isOn ? dotColor : '#8999B0' }}
                            className="mr-1.5"
                          >
                            ●
                          </span>
                          q={comp.periodQ} ({Math.round(comp.frequencyHz)}Hz)
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      disabled={!activeDecomp?.components.length}
                      onClick={handleAnimateCombination}
                      className={`h-9 inline-flex items-center gap-1.5 px-4 rounded-full text-xs font-semibold transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                        isAnimatingCombo
                          ? 'bg-cyan-500/20 border border-[#55E6FF] text-[#FFFFFF] shadow-[0_0_18px_-3px_rgba(85,230,255,0.8)]'
                          : 'btn-blue-pill'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5 text-[#55E6FF]" />
                      <span>
                        {isAnimatingCombo ? 'Animating Glow…' : 'Animate Sum'}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Clear Colour Legend Explaining Each Mathematical Waveform in Canvas 2 */}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-violet-400/20 bg-[#02081b]/85 px-3.5 py-2 font-mono text-xs">
                  <span className="inline-flex items-center gap-2 text-[#B9EFFF]">
                    <span className="inline-block w-5 h-0 border-t-2 border-dashed border-[#38BDF8]" />
                    Original Audio Signal x[n]
                  </span>
                  <span className="inline-flex items-center gap-2 text-[#F3E8FF]">
                    <span className="inline-block w-5 h-[2.5px] rounded-full bg-gradient-to-r from-[#C084FC] via-[#A78BFA] to-[#55E6FF] shadow-[0_0_8px_rgba(85,230,255,0.85)]" />
                    Combined Ramanujan Sum ∑ y_q(n)
                  </span>
                  {(activeDecomp?.components.slice(0, 4) ?? []).map((comp, idx) => (
                    <span
                      key={`legend-${comp.rank}`}
                      className="inline-flex items-center gap-1.5 text-[#C5D0E0]"
                    >
                      <span
                        className="inline-block w-3 h-[3px] rounded-full"
                        style={{
                          backgroundColor:
                            COMPONENT_COLORS[idx % COMPONENT_COLORS.length],
                        }}
                      />
                      y<sub>{comp.periodQ}</sub>(n) · {Math.round(comp.frequencyHz)}Hz
                    </span>
                  ))}
                </div>

                <div
                  ref={comboContainerRef}
                  className="relative w-full h-[340px] sm:h-[385px] lg:h-[410px] rounded-2xl border border-violet-400/25 bg-[#01040f] shadow-[0_24px_60px_-24px_rgba(0,0,0,0.96)] overflow-hidden"
                >
                  {isAnalyzing ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-[#B9EFFF]">
                      <Loader2 className="w-7 h-7 animate-spin text-[#55E6FF]" />
                      <p className="font-mono text-xs uppercase tracking-[0.2em]">
                        Projecting Onto Ramanujan Subspaces…
                      </p>
                    </div>
                  ) : (
                    <canvas
                      ref={comboCanvasRef}
                      className="w-full h-full block"
                      aria-label="Interactive Ramanujan Sum periodic components combining into the audio waveform"
                    />
                  )}
                </div>
              </div>

              {/* ===============================================================
                  4. INTERACTIVE PERIODICITY HEATMAP (Time vs Period q / Hz)
                 =============================================================== */}
              <div className="space-y-3 pt-1">
                <div className="flex flex-wrap items-baseline justify-between gap-3 px-0.5">
                  <div>
                    <h3 className="text-lg sm:text-xl font-semibold text-[#B9EFFF] tracking-[0.01em]">
                      Periodicity Heatmap
                    </h3>
                    <p className="mt-0.5 text-xs sm:text-sm text-[#B8C4D6]">
                      Strong, weak, and uncertain periodicity regions over time.
                      Hover for exact metrics or click and drag to inspect any moment.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 font-mono text-xs sm:text-sm tabular-nums">
                    {heatmapHover ? (
                      <span className="text-[#8999B0]">
                        <span className="text-[#C5D0E0]">
                          {formatTimeSec(heatmapHover.timeSec)}
                        </span>{' '}
                        ·{' '}
                        <strong className="text-[#55E6FF] font-semibold">
                          q={heatmapHover.periodQ} ({Math.round(heatmapHover.frequencyHz)} Hz)
                        </strong>{' '}
                        ·{' '}
                        <strong className="text-[#C4B5FD] font-semibold">
                          {heatmapHover.scorePercent.toFixed(1)}% ({heatmapHover.strengthClass})
                        </strong>
                      </span>
                    ) : (
                      <span className="text-[#8999B0]">
                        Time:{' '}
                        <strong className="text-[#55E6FF] font-semibold">
                          {formatTimeSec(currentTime)}
                        </strong>{' '}
                        <span className="text-[#8999B0]/70">/</span>{' '}
                        <span className="text-[#C5D0E0]">
                          {formatTimeSec(effectiveDuration)}
                        </span>
                      </span>
                    )}
                  </div>
                </div>

                <div
                  ref={heatmapContainerRef}
                  className="relative w-full h-[300px] sm:h-[345px] lg:h-[375px] rounded-2xl border border-cyan-400/25 bg-[#01040f] shadow-[0_24px_60px_-24px_rgba(0,0,0,0.96)] overflow-hidden"
                >
                  {isAnalyzing ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-[#B9EFFF]">
                      <Loader2 className="w-7 h-7 animate-spin text-[#55E6FF]" />
                      <p className="font-mono text-xs uppercase tracking-[0.2em]">
                        Computing Time-Periodicity Heatmap…
                      </p>
                    </div>
                  ) : (
                    <canvas
                      ref={heatmapCanvasRef}
                      onPointerDown={handleHeatmapPointerDown}
                      onPointerMove={handleHeatmapPointerMove}
                      onPointerUp={handleHeatmapPointerUp}
                      onPointerLeave={() => {
                        isDraggingHeatmapRef.current = false;
                        hoverHeatmapPosRef.current = null;
                        setHeatmapHover(null);
                      }}
                      className="w-full h-full block cursor-crosshair touch-none"
                      aria-label="Interactive Ramanujan periodicity heatmap showing strong, weak, and uncertain periodic regions over time"
                    />
                  )}
                </div>
              </div>

              {/* ===============================================================
                  DETECTED PERIODICITIES BREAKDOWN (Animated Progress Indicators)
                 =============================================================== */}
              <div className="pt-6 border-t border-blue-400/15 space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-lg sm:text-xl font-semibold text-[#B9EFFF] tracking-[0.01em]">
                    Detected Ramanujan Periodic Components
                  </h3>
                  <span className="font-mono text-xs text-[#8999B0]">
                    Exact subspace dimension φ(q) &amp; energy capture
                  </span>
                </div>

                <div className="space-y-2.5">
                  <div className="grid grid-cols-12 text-xs font-mono font-medium text-[#8999B0] pb-1 px-3">
                    <span className="col-span-2 sm:col-span-1">Rank</span>
                    <span className="col-span-3 sm:col-span-2">Period q</span>
                    <span className="col-span-3 sm:col-span-2">Frequency</span>
                    <span className="hidden sm:block sm:col-span-2">Subspace φ(q)</span>
                    <span className="col-span-4 sm:col-span-5 text-right">
                      Energy Capture &amp; Strength
                    </span>
                  </div>

                  {(activeDecomp?.components ?? []).length === 0 ? (
                    <p className="text-sm text-[#B8C4D6] py-3 px-3">
                      {isAnalyzing
                        ? 'Calculating Ramanujan subspace projections…'
                        : 'Current frame is quiet or aperiodic—click a bright region on the Periodicity Heatmap above.'}
                    </p>
                  ) : (
                    (activeDecomp?.components ?? []).map((comp, idx) => (
                      <motion.div
                        key={`${comp.rank}-${comp.periodQ}`}
                        initial={{ opacity: 0, x: -8 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ duration: 0.35, delay: idx * 0.05 }}
                        className={`grid grid-cols-12 items-center py-3 px-3 rounded-xl border transition-colors ${
                          comp.rank === 1
                            ? 'bg-[#071636]/90 border-cyan-400/45 shadow-[0_0_20px_-10px_rgba(85,230,255,0.45)]'
                            : 'bg-[#03091d]/70 border-blue-400/15'
                        }`}
                      >
                        <span
                          className={`col-span-2 sm:col-span-1 font-mono text-sm font-semibold tabular-nums ${
                            comp.rank === 1 ? 'text-[#55E6FF]' : 'text-[#8999B0]'
                          }`}
                        >
                          #{comp.rank}
                        </span>

                        <span
                          className={`col-span-3 sm:col-span-2 font-mono text-sm font-semibold tabular-nums ${
                            comp.rank === 1 ? 'text-[#55E6FF]' : 'text-[#FFFFFF]'
                          }`}
                        >
                          q={comp.periodQ}
                          <span className="hidden md:inline ml-1.5 text-xs font-normal text-[#8999B0]">
                            ({comp.periodMs.toFixed(1)}ms)
                          </span>
                        </span>

                        <span className="col-span-3 sm:col-span-2 font-mono text-sm font-semibold text-[#C4B5FD] tabular-nums">
                          {Math.round(comp.frequencyHz)} Hz
                        </span>

                        <span className="hidden sm:block sm:col-span-2 font-mono text-xs text-[#C5D0E0] tabular-nums">
                          φ({comp.periodQ}) = {comp.subspaceDim}
                        </span>

                        <div className="col-span-4 sm:col-span-5 flex items-center justify-end gap-3">
                          <div className="hidden sm:block flex-1 max-w-[160px] h-2.5 rounded-full bg-[#010514] border border-blue-400/20 overflow-hidden">
                            <motion.div
                              initial={{ width: 0 }}
                              animate={{
                                width: `${Math.max(4, Math.min(100, comp.normalizedStrength * 100))}%`,
                              }}
                              transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
                              className={`h-full rounded-full ${
                                comp.rank === 1
                                  ? 'bg-gradient-to-r from-[#3B82F6] via-[#55E6FF] to-[#C084FC] shadow-[0_0_12px_rgba(85,230,255,0.65)]'
                                  : 'bg-gradient-to-r from-[#2563EB] via-[#38BDF8] to-[#A78BFA]'
                              }`}
                            />
                          </div>

                          <span className="font-mono text-sm font-semibold text-[#55E6FF] tabular-nums min-w-[54px] text-right">
                            {comp.energyPercent.toFixed(1)}%
                          </span>

                          <span
                            className={`hidden md:inline font-mono text-xs font-medium min-w-[66px] text-right ${
                              comp.strengthClass === 'Strong'
                                ? 'text-[#55E6FF]'
                                : comp.strengthClass === 'Weak'
                                  ? 'text-[#C4B5FD]'
                                  : 'text-[#8999B0]'
                            }`}
                          >
                            {comp.strengthClass}
                          </span>
                        </div>
                      </motion.div>
                    ))
                  )}
                </div>
              </div>

              {/* ===============================================================
                  SYNCHRONIZED PLAYBACK & RESET CONTROLS BAR
                 =============================================================== */}
              <div className="pt-5 border-t border-blue-400/15 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                  <button
                    type="button"
                    disabled={isPlaying || isAnalyzing || !analysis}
                    onClick={() => void handlePlay()}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 px-6 py-2 rounded-full text-sm font-semibold btn-gold-pill cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5 fill-slate-950 text-slate-950" />
                    <span>Play</span>
                  </button>

                  <button
                    type="button"
                    disabled={!isPlaying}
                    onClick={handlePause}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2 rounded-full text-sm font-medium btn-blue-pill cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    <Pause className="w-3.5 h-3.5 text-sky-300" />
                    <span>Pause</span>
                  </button>

                  <button
                    type="button"
                    disabled={isAnalyzing || !analysis}
                    onClick={() => void handleReplay()}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2 rounded-full text-sm font-medium btn-gold-outline-pill cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-[#FFD76A]" />
                    <span>Replay</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={handleResetAnalysis}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2 rounded-full border border-blue-400/35 bg-[#07112b]/85 text-xs sm:text-sm font-medium text-[#B9EFFF] hover:border-sky-300/75 hover:text-[#FFFFFF] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reset Analysis</span>
                </button>
              </div>
            </>
          )}
        </motion.div>
      </div>
    </section>
  );
};
