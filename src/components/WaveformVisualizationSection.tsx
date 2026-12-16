import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  AudioLines,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { SelectedAudioPayload } from './VoiceRecordingSection';
import { SectionVisualHeader } from './SectionVisualHeader';

interface DecodedAudioSamples {
  /** Mono/downmixed real PCM audio samples (-1..+1) extracted from AudioBuffer */
  rawSamples: Float32Array;
  /** Maximum absolute sample magnitude in the track for accurate live reactive normalization */
  trackPeak: number;
  duration: number;
  sampleRate: number | null;
  numberOfChannels: number;
  totalSamples: number;
}

interface WaveformEnvelope {
  /** Signed minimum amplitude per horizontal bin (-1..+1) from real PCM samples */
  minPeaks: Float32Array;
  /** Signed maximum amplitude per horizontal bin (-1..+1) from real PCM samples */
  maxPeaks: Float32Array;
  /** Real root-mean-square (RMS) energy per bin (0..1) from actual PCM samples */
  rmsPeaks: Float32Array;
}

interface SignalParticle {
  u: number;
  sign: number;
  offset: number;
  speed: number;
  radius: number;
  phase: number;
  gold: boolean;
}

interface WaveformVisualizationSectionProps {
  audio: SelectedAudioPayload | null;
  onGoToSection1?: () => void;
}

const PLOT_BINS = 880;
const MIN_ZOOM = 1;
const MAX_ZOOM = 32;
const PAD_LEFT = 64;
const PAD_RIGHT = 24;
const PAD_TOP = 30;
const PAD_BOTTOM = 48;

function formatTimeSec(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  return `${safe.toFixed(2)}s`;
}

function formatDurationMMSS(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function chooseNiceTimeStep(visibleDuration: number, plotWidth: number): number {
  const maxTicks = Math.max(3, Math.floor(plotWidth / 92));
  const rawStep = visibleDuration / maxTicks;
  const candidates = [
    0.005, 0.01, 0.02, 0.025, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120,
    300,
  ];
  for (const step of candidates) {
    if (step >= rawStep) return step;
  }
  return Math.ceil(rawStep / 60) * 60;
}

function createSignalParticles(count = 72): SignalParticle[] {
  let seed = 1729;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  return Array.from({ length: count }, () => ({
    u: rand(),
    sign: rand() > 0.5 ? 1 : -1,
    offset: (rand() - 0.3) * 24,
    speed: 0.018 + rand() * 0.036,
    radius: 1.1 + rand() * 2.0,
    phase: rand() * Math.PI * 2,
    gold: rand() > 0.82,
  }));
}

/** Extract true downmixed real PCM Float32Array samples from a decoded Web Audio AudioBuffer */
function decodeSamplesFromBuffer(buffer: AudioBuffer): DecodedAudioSamples {
  const numChannels = Math.max(1, buffer.numberOfChannels);
  const totalSamples = buffer.length;
  const rawSamples = new Float32Array(totalSamples);
  let trackPeak = 0.001;

  if (numChannels === 1) {
    const ch0 = buffer.getChannelData(0);
    for (let i = 0; i < totalSamples; i++) {
      const s = ch0[i];
      rawSamples[i] = s;
      const a = Math.abs(s);
      if (a > trackPeak) trackPeak = a;
    }
  } else {
    const channels: Float32Array[] = [];
    for (let c = 0; c < numChannels; c++) {
      channels.push(buffer.getChannelData(c));
    }
    for (let i = 0; i < totalSamples; i++) {
      let sum = 0;
      for (let c = 0; c < numChannels; c++) {
        sum += channels[c][i];
      }
      const s = sum / numChannels;
      rawSamples[i] = s;
      const a = Math.abs(s);
      if (a > trackPeak) trackPeak = a;
    }
  }

  return {
    rawSamples,
    trackPeak,
    duration:
      Number.isFinite(buffer.duration) && buffer.duration > 0 ? buffer.duration : 0,
    sampleRate:
      Number.isFinite(buffer.sampleRate) && buffer.sampleRate > 0
        ? buffer.sampleRate
        : null,
    numberOfChannels: numChannels,
    totalSamples,
  };
}

/**
 * Compute true signed min/max amplitude + RMS envelopes directly from real PCM samples
 * within the exact zoomed window [viewStart, viewEnd]. Never uses simulated data.
 */
function extractWindowEnvelope(
  rawSamples: Float32Array,
  viewStart: number,
  viewEnd: number,
  bins = PLOT_BINS
): WaveformEnvelope {
  const total = rawSamples.length;
  const sliceStart = Math.max(0, Math.min(total - 1, Math.floor(viewStart * total)));
  const sliceEnd = Math.max(
    sliceStart + 1,
    Math.min(total, Math.ceil(viewEnd * total))
  );
  const sliceLen = sliceEnd - sliceStart;
  const binCount = Math.min(bins, Math.max(2, sliceLen));

  const minPeaks = new Float32Array(binCount);
  const maxPeaks = new Float32Array(binCount);
  const rmsPeaks = new Float32Array(binCount);

  const samplesPerBin = sliceLen / binCount;

  for (let b = 0; b < binCount; b++) {
    const start = sliceStart + Math.floor(b * samplesPerBin);
    const end = Math.min(
      sliceEnd,
      Math.max(start + 1, sliceStart + Math.floor((b + 1) * samplesPerBin))
    );
    const stride = Math.max(1, Math.floor((end - start) / 180));

    let minVal = 1.0;
    let maxVal = -1.0;
    let sumSq = 0;
    let count = 0;

    for (let i = start; i < end; i += stride) {
      const sample = rawSamples[i];
      if (sample < minVal) minVal = sample;
      if (sample > maxVal) maxVal = sample;
      sumSq += sample * sample;
      count++;
    }

    if (minVal > maxVal) {
      minVal = 0;
      maxVal = 0;
    }

    minPeaks[b] = Math.max(-1, Math.min(1, minVal));
    maxPeaks[b] = Math.max(-1, Math.min(1, maxVal));
    rmsPeaks[b] = count > 0 ? Math.min(1, Math.sqrt(sumSq / count)) : 0;
  }

  return { minPeaks, maxPeaks, rmsPeaks };
}

export const WaveformVisualizationSection: React.FC<
  WaveformVisualizationSectionProps
> = ({ audio, onGoToSection1 }) => {
  const [decodedAudio, setDecodedAudio] = useState<DecodedAudioSamples | null>(null);
  const [isDecoding, setIsDecoding] = useState(false);
  const [decodeError, setDecodeError] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 960, height: 420 });
  const [decodeRevision, setDecodeRevision] = useState(0);

  // Zoom viewport window (normalized 0..1 of total audio duration)
  const [viewRange, setViewRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: 1,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const isPointerDownRef = useRef(false);

  // Real-time animation refs (60fps zero-re-render canvas synchronization)
  const isPlayingRef = useRef(false);
  const currentTimeRef = useRef(0);
  const hoverXRef = useRef<number | null>(null);
  const entranceStartRef = useRef<number>(0);
  const particlesRef = useRef<SignalParticle[]>(createSignalParticles(72));
  const reactiveEnergyRef = useRef<number>(0);
  const smoothedCursorTimeRef = useRef<number>(0);
  const prevCursorTimeRef = useRef<number>(0);
  const trailStrengthRef = useRef<number>(0);
  const viewRangeRef = useRef<{ start: number; end: number }>({ start: 0, end: 1 });

  isPlayingRef.current = isPlaying;
  viewRangeRef.current = viewRange;

  const effectiveDuration =
    decodedAudio?.duration && decodedAudio.duration > 0
      ? decodedAudio.duration
      : audio?.duration ?? 0;

  const viewSpan = Math.max(1 / MAX_ZOOM, viewRange.end - viewRange.start);
  const zoomLevel = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, 1 / viewSpan));
  const isZoomed = zoomLevel > 1.01;

  // Re-extract razor-sharp real PCM envelope for the active zoomed window
  const windowEnvelope = useMemo(() => {
    if (!decodedAudio) return null;
    return extractWindowEnvelope(
      decodedAudio.rawSamples,
      viewRange.start,
      viewRange.end,
      PLOT_BINS
    );
  }, [decodedAudio, viewRange.start, viewRange.end]);

  // Decode actual PCM samples whenever Section 1's audio changes
  useEffect(() => {
    let cancelled = false;

    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
    setIsPlaying(false);
    setCurrentTime(0);
    currentTimeRef.current = 0;
    smoothedCursorTimeRef.current = 0;
    prevCursorTimeRef.current = 0;
    reactiveEnergyRef.current = 0;
    setHoverTime(null);
    hoverXRef.current = null;
    setViewRange({ start: 0, end: 1 });

    if (!audio) {
      setDecodedAudio(null);
      setDecodeError(null);
      setIsDecoding(false);
      return;
    }

    const decodeAudio = async () => {
      setIsDecoding(true);
      setDecodeError(null);
      setDecodedAudio(null);

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;

      if (!AudioCtx) {
        if (!cancelled) {
          setDecodeError(
            'Web Audio API is not supported in this browser, so PCM audio samples cannot be decoded.'
          );
          setIsDecoding(false);
        }
        return;
      }

      const ctx = new AudioCtx();
      try {
        const arrayBuf = await audio.blob.arrayBuffer();
        const decodedBuffer = await ctx.decodeAudioData(arrayBuf.slice(0));
        if (cancelled) return;

        if (decodedBuffer.length === 0 || decodedBuffer.duration <= 0) {
          setDecodeError(
            'Decoded audio contains no sample data. Please record or upload a valid MP3, WAV, or WebM file.'
          );
          setIsDecoding(false);
          return;
        }

        const extracted = decodeSamplesFromBuffer(decodedBuffer);
        if (!cancelled) {
          entranceStartRef.current = performance.now();
          setDecodedAudio(extracted);
          setIsDecoding(false);
        }
      } catch {
        if (!cancelled) {
          setDecodeError(
            `Unable to decode "${audio.name}" with the Web Audio API. Please verify it is a valid, uncorrupted MP3, WAV, or WebM audio file.`
          );
          setIsDecoding(false);
        }
      } finally {
        await ctx.close().catch(() => {});
      }
    };

    void decodeAudio();

    return () => {
      cancelled = true;
    };
  }, [audio, decodeRevision]);

  // Responsive ResizeObserver for sharp high-DPI canvas rendering on laptop & mobile
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCanvasSize({
          width: Math.floor(rect.width),
          height: Math.floor(rect.height),
        });
      }
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [audio, decodedAudio]);

  /** Zoom smoothly around a specific normalized position (0..1) on the waveform */
  const applyZoomAtNormalizedAnchor = useCallback(
    (factor: number, anchorNorm: number) => {
      setViewRange((prev) => {
        const currentSpan = prev.end - prev.start;
        const targetSpan = Math.min(
          1,
          Math.max(1 / MAX_ZOOM, currentSpan / factor)
        );
        if (targetSpan >= 0.999) {
          return { start: 0, end: 1 };
        }

        const clampedAnchor = Math.min(1, Math.max(0, anchorNorm));
        // Keep anchor at the same relative position inside the viewport when inside view,
        // or center it cleanly if outside the current view
        const inView = clampedAnchor >= prev.start && clampedAnchor <= prev.end;
        const relPos = inView
          ? (clampedAnchor - prev.start) / currentSpan
          : 0.5;

        let nextStart = clampedAnchor - relPos * targetSpan;
        let nextEnd = nextStart + targetSpan;

        if (nextStart < 0) {
          nextStart = 0;
          nextEnd = targetSpan;
        }
        if (nextEnd > 1) {
          nextEnd = 1;
          nextStart = Math.max(0, 1 - targetSpan);
        }

        return { start: nextStart, end: nextEnd };
      });
    },
    []
  );

  const handleZoomIn = useCallback(() => {
    if (!decodedAudio || effectiveDuration <= 0) return;
    const cursorNorm = currentTimeRef.current / effectiveDuration;
    const anchor =
      cursorNorm > 0.001
        ? cursorNorm
        : (viewRangeRef.current.start + viewRangeRef.current.end) / 2;
    applyZoomAtNormalizedAnchor(2, anchor);
  }, [decodedAudio, effectiveDuration, applyZoomAtNormalizedAnchor]);

  const handleZoomOut = useCallback(() => {
    if (!decodedAudio || effectiveDuration <= 0) return;
    const cursorNorm = currentTimeRef.current / effectiveDuration;
    const anchor =
      cursorNorm >= viewRangeRef.current.start &&
      cursorNorm <= viewRangeRef.current.end
        ? cursorNorm
        : (viewRangeRef.current.start + viewRangeRef.current.end) / 2;
    applyZoomAtNormalizedAnchor(0.5, anchor);
  }, [decodedAudio, effectiveDuration, applyZoomAtNormalizedAnchor]);

  const handlePanChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextStart = Number(e.target.value);
    if (!Number.isFinite(nextStart)) return;
    setViewRange((prev) => {
      const span = prev.end - prev.start;
      const clampedStart = Math.max(0, Math.min(1 - span, nextStart));
      return { start: clampedStart, end: clampedStart + span };
    });
  };

  // Native non-passive wheel listener on canvas so scrolling zooms smoothly at hovered position
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !decodedAudio) return;

    const onWheel = (e: WheelEvent) => {
      // Allow zoom via wheel directly over the waveform
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const padLeft = rect.width < 520 ? 48 : PAD_LEFT;
      const padRight = rect.width < 520 ? 14 : PAD_RIGHT;
      const plotW = Math.max(60, rect.width - padLeft - padRight);
      const localFrac = Math.min(
        1,
        Math.max(0, (e.clientX - rect.left - padLeft) / plotW)
      );
      const { start, end } = viewRangeRef.current;
      const anchorNorm = start + localFrac * (end - start);
      const factor = e.deltaY < 0 ? 1.38 : 1 / 1.38;
      applyZoomAtNormalizedAnchor(factor, anchorNorm);
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [decodedAudio, applyZoomAtNormalizedAnchor]);

  /**
   * 60fps Layered 3D-Style Glowing Waveform Renderer:
   * - True zoomed PCM window rendering + real-time sample-windowed audio reactivity
   * - Bright Electric Blue played region vs. Luminous Violet unplayed region
   * - Audio-reactive waveform glow & playback cursor bloom/trail synced directly to live sound
   */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !decodedAudio || !windowEnvelope) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(280, canvasSize.width);
    const height = Math.max(260, canvasSize.height);

    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }

    const padLeft = width < 520 ? 48 : PAD_LEFT;
    const padRight = width < 520 ? 14 : PAD_RIGHT;
    const padTop = PAD_TOP;
    const padBottom = PAD_BOTTOM;

    const plotW = Math.max(60, width - padLeft - padRight);
    const plotH = Math.max(100, height - padTop - padBottom);
    const midY = padTop + plotH / 2;
    const halfH = plotH / 2 - 12;

    const { minPeaks, maxPeaks, rmsPeaks } = windowEnvelope;
    const binCount = minPeaks.length;
    const duration = decodedAudio.duration > 0 ? decodedAudio.duration : 1;
    const rawSamples = decodedAudio.rawSamples;
    const trackPeak = Math.max(0.08, decodedAudio.trackPeak);
    const sampleRate = decodedAudio.sampleRate || rawSamples.length / duration;

    const viewStartTime = viewRange.start * duration;
    const viewEndTime = viewRange.end * duration;
    const visibleDuration = Math.max(0.01, viewEndTime - viewStartTime);

    let rafId = 0;
    let lastFrameTime = performance.now();
    let lastUiSync = 0;

    /** Helper to trace exact signed real PCM contour with optional 3D depth shift & vertical scale */
    const traceLayeredContour = (
      xOffset: number,
      yOffset: number,
      ampScale: number,
      revealProgress: number
    ) => {
      ctx.beginPath();
      const visibleBins = Math.max(2, Math.floor(binCount * revealProgress));
      for (let i = 0; i < visibleBins; i++) {
        const u = i / Math.max(1, binCount - 1);
        const edgeGrow =
          revealProgress < 1
            ? Math.min(1, Math.max(0, (revealProgress - u) * 7.5))
            : 1;
        const x = padLeft + u * plotW + xOffset;
        const yTop = midY + yOffset - maxPeaks[i] * halfH * ampScale * edgeGrow;
        if (i === 0) ctx.moveTo(x, yTop);
        else ctx.lineTo(x, yTop);
      }
      for (let i = visibleBins - 1; i >= 0; i--) {
        const u = i / Math.max(1, binCount - 1);
        const edgeGrow =
          revealProgress < 1
            ? Math.min(1, Math.max(0, (revealProgress - u) * 7.5))
            : 1;
        const x = padLeft + u * plotW + xOffset;
        const yBot = midY + yOffset - minPeaks[i] * halfH * ampScale * edgeGrow;
        ctx.lineTo(x, yBot);
      }
      ctx.closePath();
    };

    const drawWaveformLayerSet = (
      mode: 'played' | 'unplayed',
      revealProgress: number,
      pulseBoost: number,
      timeSec: number
    ) => {
      const isPlayed = mode === 'played';
      const visibleBins = Math.max(2, Math.floor(binCount * revealProgress));
      const ampScale = isPlayed ? 1 + pulseBoost * 0.08 : 1 + pulseBoost * 0.02;

      // DEPTH LAYER A: Far 3D Perspective Echo Ribbon
      ctx.save();
      traceLayeredContour(isPlayed ? -3 : 3, 12, ampScale * 1.07, revealProgress);
      const backGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
      if (isPlayed) {
        backGrad.addColorStop(0, `rgba(0, 206, 255, ${0.22 + pulseBoost * 0.24})`);
        backGrad.addColorStop(0.5, `rgba(37, 99, 235, ${0.14 + pulseBoost * 0.14})`);
        backGrad.addColorStop(1, `rgba(0, 206, 255, ${0.22 + pulseBoost * 0.24})`);
      } else {
        backGrad.addColorStop(0, 'rgba(139, 92, 246, 0.22)');
        backGrad.addColorStop(0.5, 'rgba(76, 29, 149, 0.14)');
        backGrad.addColorStop(1, 'rgba(139, 92, 246, 0.22)');
      }
      ctx.fillStyle = backGrad;
      ctx.fill();
      ctx.restore();

      // DEPTH LAYER B: Secondary Translucent 3D Extruded Wall
      ctx.save();
      traceLayeredContour(0, 5.5, ampScale * 1.02, revealProgress);
      const midGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
      if (isPlayed) {
        midGrad.addColorStop(0, `rgba(56, 189, 248, ${0.42 + pulseBoost * 0.3})`);
        midGrad.addColorStop(0.5, `rgba(29, 78, 216, ${0.24 + pulseBoost * 0.16})`);
        midGrad.addColorStop(1, `rgba(56, 189, 248, ${0.42 + pulseBoost * 0.3})`);
      } else {
        midGrad.addColorStop(0, 'rgba(167, 139, 250, 0.34)');
        midGrad.addColorStop(0.5, 'rgba(109, 40, 217, 0.2)');
        midGrad.addColorStop(1, 'rgba(167, 139, 250, 0.34)');
      }
      ctx.fillStyle = midGrad;
      ctx.fill();
      ctx.restore();

      // DEPTH LAYER C: High-Precision Real Signed Vertical PCM Columns
      const barCount = Math.min(190, Math.floor(plotW / 5));
      const barStep = plotW / barCount;
      const barW = Math.max(1.5, Math.min(3.2, barStep * 0.52));

      ctx.save();
      for (let b = 0; b < barCount; b++) {
        const u = b / Math.max(1, barCount - 1);
        if (u > revealProgress) break;

        const edgeGrow =
          revealProgress < 1
            ? Math.min(1, Math.max(0, (revealProgress - u) * 7.5))
            : 1;
        const binIdx = Math.min(binCount - 1, Math.floor(u * (binCount - 1)));
        const maxV = maxPeaks[binIdx] * edgeGrow;
        const minV = minPeaks[binIdx] * edgeGrow;
        const x = padLeft + u * plotW - barW / 2;

        const yTop = midY - maxV * halfH * ampScale;
        const yBot = midY - minV * halfH * ampScale;
        const barH = Math.max(2, yBot - yTop);

        const barGrad = ctx.createLinearGradient(x, yTop, x, yBot);
        if (isPlayed) {
          barGrad.addColorStop(0, '#f0f9ff');
          barGrad.addColorStop(0.22, '#38bdf8');
          barGrad.addColorStop(0.5, '#1d4ed8');
          barGrad.addColorStop(0.78, '#38bdf8');
          barGrad.addColorStop(1, '#e0f2fe');
        } else {
          barGrad.addColorStop(0, '#e9d5ff');
          barGrad.addColorStop(0.24, '#a855f7');
          barGrad.addColorStop(0.5, '#5b21b6');
          barGrad.addColorStop(0.76, '#a855f7');
          barGrad.addColorStop(1, '#d8b4fe');
        }
        ctx.fillStyle = barGrad;
        ctx.globalAlpha = isPlayed ? Math.min(1, 0.84 + pulseBoost * 0.16) : 0.72;
        ctx.beginPath();
        ctx.roundRect(x, yTop, barW, barH, 1.5);
        ctx.fill();
      }
      ctx.restore();

      // DEPTH LAYER D: Inner Luminous RMS Energy Core (from real PCM RMS)
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < visibleBins; i++) {
        const u = i / Math.max(1, binCount - 1);
        const edgeGrow =
          revealProgress < 1
            ? Math.min(1, Math.max(0, (revealProgress - u) * 7.5))
            : 1;
        const x = padLeft + u * plotW;
        const y = midY - rmsPeaks[i] * halfH * (0.82 + pulseBoost * 0.14) * edgeGrow;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let i = visibleBins - 1; i >= 0; i--) {
        const u = i / Math.max(1, binCount - 1);
        const edgeGrow =
          revealProgress < 1
            ? Math.min(1, Math.max(0, (revealProgress - u) * 7.5))
            : 1;
        const x = padLeft + u * plotW;
        const y = midY + rmsPeaks[i] * halfH * (0.82 + pulseBoost * 0.14) * edgeGrow;
        ctx.lineTo(x, y);
      }
      ctx.closePath();

      const coreGrad = ctx.createLinearGradient(0, midY - halfH * 0.6, 0, midY + halfH * 0.6);
      if (isPlayed) {
        coreGrad.addColorStop(0, `rgba(224, 242, 254, ${0.42 + pulseBoost * 0.36})`);
        coreGrad.addColorStop(0.5, `rgba(56, 189, 248, ${0.68 + pulseBoost * 0.3})`);
        coreGrad.addColorStop(1, `rgba(224, 242, 254, ${0.42 + pulseBoost * 0.36})`);
      } else {
        coreGrad.addColorStop(0, 'rgba(216, 180, 254, 0.28)');
        coreGrad.addColorStop(0.5, 'rgba(139, 92, 246, 0.48)');
        coreGrad.addColorStop(1, 'rgba(216, 180, 254, 0.28)');
      }
      ctx.fillStyle = coreGrad;
      ctx.fill();
      ctx.restore();

      // DEPTH LAYER E: Crisp Audio-Reactive Glowing Front Rim Contours
      ctx.save();
      const glowStrength = isPlayed
        ? 14 + pulseBoost * 24 + Math.sin(timeSec * 3.5) * 1.5
        : 10 + pulseBoost * 5;
      ctx.shadowColor = isPlayed
        ? 'rgba(0, 220, 255, 0.98)'
        : 'rgba(168, 85, 247, 0.85)';
      ctx.shadowBlur = glowStrength;
      ctx.strokeStyle = isPlayed
        ? pulseBoost > 0.45
          ? '#e0f2fe'
          : '#7dd3fc'
        : '#c084fc';
      ctx.lineWidth = isPlayed ? 1.8 + pulseBoost * 0.9 : 1.5;

      // Positive upper rim
      ctx.beginPath();
      for (let i = 0; i < visibleBins; i++) {
        const u = i / Math.max(1, binCount - 1);
        const edgeGrow =
          revealProgress < 1
            ? Math.min(1, Math.max(0, (revealProgress - u) * 7.5))
            : 1;
        const x = padLeft + u * plotW;
        const yTop = midY - maxPeaks[i] * halfH * ampScale * edgeGrow;
        if (i === 0) ctx.moveTo(x, yTop);
        else ctx.lineTo(x, yTop);
      }
      ctx.stroke();

      // Negative lower rim
      ctx.strokeStyle = isPlayed ? '#38bdf8' : '#a855f7';
      ctx.beginPath();
      for (let i = 0; i < visibleBins; i++) {
        const u = i / Math.max(1, binCount - 1);
        const edgeGrow =
          revealProgress < 1
            ? Math.min(1, Math.max(0, (revealProgress - u) * 7.5))
            : 1;
        const x = padLeft + u * plotW;
        const yBot = midY - minPeaks[i] * halfH * ampScale * edgeGrow;
        if (i === 0) ctx.moveTo(x, yBot);
        else ctx.lineTo(x, yBot);
      }
      ctx.stroke();
      ctx.restore();
    };

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, (now - lastFrameTime) * 0.001);
      lastFrameTime = now;
      const timeSec = now * 0.001;

      // Read exact live audio playback time at 60fps
      const audioEl = audioElRef.current;
      if (isPlayingRef.current && audioEl && !audioEl.paused) {
        currentTimeRef.current = audioEl.currentTime;

        // Auto-follow zoomed viewport if playback cursor passes the right edge
        const normTime = duration > 0 ? audioEl.currentTime / duration : 0;
        const curView = viewRangeRef.current;
        const curSpan = curView.end - curView.start;
        if (curSpan < 0.999 && (normTime > curView.end || normTime < curView.start)) {
          const nextStart = Math.max(0, Math.min(1 - curSpan, normTime - curSpan * 0.15));
          setViewRange({ start: nextStart, end: nextStart + curSpan });
        }

        if (now - lastUiSync > 50) {
          setCurrentTime(audioEl.currentTime);
          lastUiSync = now;
        }
      }

      const rawTime = Math.min(duration, Math.max(0, currentTimeRef.current));
      smoothedCursorTimeRef.current +=
        (rawTime - smoothedCursorTimeRef.current) * Math.min(1, dt * 28);
      const cursorTime =
        Math.abs(rawTime - smoothedCursorTimeRef.current) < 0.002
          ? rawTime
          : smoothedCursorTimeRef.current;

      // Map cursorTime into the zoomed visible viewport [0..1]
      const viewCursorFrac = (cursorTime - viewStartTime) / visibleDuration;
      const clampedCursorFrac = Math.min(1, Math.max(0, viewCursorFrac));
      const cursorInView = viewCursorFrac >= -0.002 && viewCursorFrac <= 1.002;
      const cursorX = padLeft + clampedCursorFrac * plotW;

      // Smooth cursor trail strength driven by playback velocity
      const timeDelta = Math.abs(cursorTime - prevCursorTimeRef.current);
      prevCursorTimeRef.current = cursorTime;
      const targetTrail = isPlayingRef.current
        ? 0.95
        : Math.min(1, (timeDelta / visibleDuration) * 32);
      trailStrengthRef.current +=
        (targetTrail - trailStrengthRef.current) * Math.min(1, dt * 10);

      // Compute TRUE live sample-windowed acoustic energy directly from decoded PCM rawSamples!
      let instantEnergy = 0;
      let liveSignedSample = 0;
      if (isPlayingRef.current) {
        const centerIdx = Math.min(
          rawSamples.length - 1,
          Math.max(0, Math.floor(cursorTime * sampleRate))
        );
        const halfWin = Math.max(128, Math.floor(sampleRate * 0.014)); // ~28ms real audio window
        const winStart = Math.max(0, centerIdx - halfWin);
        const winEnd = Math.min(rawSamples.length, centerIdx + halfWin);
        const stride = Math.max(1, Math.floor((winEnd - winStart) / 96));

        let sumSq = 0;
        let peakAbs = 0;
        let count = 0;
        for (let i = winStart; i < winEnd; i += stride) {
          const s = rawSamples[i];
          const a = Math.abs(s);
          if (a > peakAbs) {
            peakAbs = a;
            liveSignedSample = s;
          }
          sumSq += s * s;
          count++;
        }
        const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
        // Normalize against trackPeak so quiet & loud recordings both react cleanly & clearly
        const normPeak = peakAbs / trackPeak;
        const normRms = (rms / trackPeak) * 1.65;
        instantEnergy = Math.min(1, Math.pow(Math.max(normPeak * 0.72, normRms), 0.78));
      } else {
        const cursorBin = Math.min(
          binCount - 1,
          Math.max(0, Math.floor(clampedCursorFrac * (binCount - 1)))
        );
        liveSignedSample = (maxPeaks[cursorBin] + minPeaks[cursorBin]) * 0.5;
      }

      // Fast attack, smooth natural decay for crisp audio-reactive glow & cursor response
      const responseRate = instantEnergy > reactiveEnergyRef.current ? 26 : 9;
      reactiveEnergyRef.current +=
        (instantEnergy - reactiveEnergyRef.current) * Math.min(1, dt * responseRate);
      const energy = reactiveEnergyRef.current;

      // Smooth cubic-ease-out entrance reveal (1.0s on first load / reset)
      const rawEntrance = Math.min(
        1,
        Math.max(0, (now - entranceStartRef.current) / 1000)
      );
      const revealProgress = 1 - Math.pow(1 - rawEntrance, 3);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // 1. Deep Futuristic Navy Plot Background + Animated Blue & Violet Aurora Gradients
      const baseBg = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
      baseBg.addColorStop(0, 'rgba(5, 13, 38, 0.96)');
      baseBg.addColorStop(0.5, 'rgba(2, 7, 23, 0.98)');
      baseBg.addColorStop(1, 'rgba(6, 12, 36, 0.96)');
      ctx.fillStyle = baseBg;
      ctx.beginPath();
      ctx.roundRect(padLeft, padTop, plotW, plotH, 14);
      ctx.fill();

      // Clip interior gradients, 3D waveform, particles, and cursor cleanly inside plot box
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(padLeft + 1, padTop + 1, plotW - 2, plotH - 2, 13);
      ctx.clip();

      // Animated electric-blue light cloud behind played portion
      const blueCx = padLeft + plotW * (0.28 + 0.12 * Math.sin(timeSec * 0.55));
      const blueCy = midY + plotH * 0.08 * Math.cos(timeSec * 0.45);
      const blueR = plotW * (0.42 + energy * 0.18);
      const blueAura = ctx.createRadialGradient(blueCx, blueCy, 10, blueCx, blueCy, blueR);
      blueAura.addColorStop(0, `rgba(14, 165, 233, ${0.2 + energy * 0.24})`);
      blueAura.addColorStop(0.5, `rgba(37, 99, 235, ${0.11 + energy * 0.12})`);
      blueAura.addColorStop(1, 'rgba(2, 7, 23, 0)');
      ctx.fillStyle = blueAura;
      ctx.fillRect(padLeft, padTop, plotW, plotH);

      // Animated vivid violet light cloud behind unplayed portion
      const vioCx = padLeft + plotW * (0.74 + 0.11 * Math.cos(timeSec * 0.48));
      const vioCy = midY - plotH * 0.08 * Math.sin(timeSec * 0.52);
      const vioR = plotW * (0.42 + energy * 0.08);
      const vioAura = ctx.createRadialGradient(vioCx, vioCy, 10, vioCx, vioCy, vioR);
      vioAura.addColorStop(0, `rgba(139, 92, 246, ${0.22 + energy * 0.1})`);
      vioAura.addColorStop(0.55, 'rgba(91, 33, 182, 0.11)');
      vioAura.addColorStop(1, 'rgba(2, 7, 23, 0)');
      ctx.fillStyle = vioAura;
      ctx.fillRect(padLeft, padTop, plotW, plotH);

      // Strong live audio-reactive bloom centered right behind the playback cursor
      if (cursorInView && (energy > 0.015 || isPlayingRef.current)) {
        const pulseR = 64 + energy * 165;
        const cursorAura = ctx.createRadialGradient(
          cursorX,
          midY,
          4,
          cursorX,
          midY,
          pulseR
        );
        cursorAura.addColorStop(0, `rgba(56, 189, 248, ${0.22 + energy * 0.48})`);
        cursorAura.addColorStop(0.42, `rgba(255, 211, 115, ${0.08 + energy * 0.28})`);
        cursorAura.addColorStop(1, 'rgba(2, 7, 23, 0)');
        ctx.fillStyle = cursorAura;
        ctx.fillRect(padLeft, padTop, plotW, plotH);
      }

      // Subtle amplitude & time gridlines
      const yTicks = [1.0, 0.5, 0.0, -0.5, -1.0];
      for (const val of yTicks) {
        const y = midY - val * halfH;
        ctx.save();
        ctx.beginPath();
        if (val === 0) {
          const axisGrad = ctx.createLinearGradient(padLeft, y, padLeft + plotW, y);
          axisGrad.addColorStop(0, 'rgba(56, 189, 248, 0.65)');
          axisGrad.addColorStop(
            Math.max(0.02, Math.min(0.98, clampedCursorFrac)),
            'rgba(255, 211, 115, 0.78)'
          );
          axisGrad.addColorStop(1, 'rgba(168, 85, 247, 0.55)');
          ctx.strokeStyle = axisGrad;
          ctx.lineWidth = 1.25;
        } else {
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.12)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 6]);
        }
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();
        ctx.restore();
      }

      const step = chooseNiceTimeStep(visibleDuration, plotW);
      const firstTick = Math.ceil(viewStartTime / step) * step;
      for (let t = firstTick; t <= viewEndTime + step * 0.001; t += step) {
        const clampedT = Math.min(viewEndTime, Math.max(viewStartTime, t));
        const x = padLeft + ((clampedT - viewStartTime) / visibleDuration) * plotW;
        ctx.save();
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.09)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 6]);
        ctx.beginPath();
        ctx.moveTo(x, padTop);
        ctx.lineTo(x, padTop + plotH);
        ctx.stroke();
        ctx.restore();
      }

      // Determine played split X inside the current zoomed window
      const splitX =
        viewCursorFrac <= 0
          ? padLeft
          : viewCursorFrac >= 1
            ? padLeft + plotW
            : cursorX;

      // 2. Render UNPLAYED Portion (Right of splitX) in Luminous VIOLET 3D Layers
      if (splitX < padLeft + plotW) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(splitX, padTop, padLeft + plotW - splitX, plotH);
        ctx.clip();
        drawWaveformLayerSet('unplayed', revealProgress, energy * 0.35, timeSec);
        ctx.restore();
      }

      // 3. Render PLAYED Portion (Left of splitX) in Bright ELECTRIC BLUE 3D Layers
      if (splitX > padLeft) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(padLeft, padTop, splitX - padLeft, plotH);
        ctx.clip();
        drawWaveformLayerSet('played', revealProgress, energy, timeSec);
        ctx.restore();
      }

      // 4. Entrance Reveal Scan Beam
      if (revealProgress < 0.999) {
        const scanX = padLeft + revealProgress * plotW;
        const scanGrad = ctx.createLinearGradient(scanX - 46, 0, scanX + 8, 0);
        scanGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
        scanGrad.addColorStop(0.75, 'rgba(56, 189, 248, 0.34)');
        scanGrad.addColorStop(1, 'rgba(255, 236, 179, 0.72)');
        ctx.fillStyle = scanGrad;
        ctx.fillRect(scanX - 46, padTop, 54, plotH);
      }

      // 5. Flowing Signal Particles Following the Real Waveform Energy Contour
      const particles = particlesRef.current;
      const speedMult = isPlayingRef.current ? 1.45 + energy * 1.85 : 0.7;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.u = (p.u + p.speed * dt * speedMult) % 1;
        if (p.u > revealProgress) continue;

        const pBin = Math.min(binCount - 1, Math.floor(p.u * (binCount - 1)));
        const contourAmp =
          p.sign > 0 ? Math.abs(maxPeaks[pBin]) : Math.abs(minPeaks[pBin]);
        const px = padLeft + p.u * plotW;
        const driftWave = Math.sin(timeSec * 2.2 + p.phase) * 7;
        const py =
          midY -
          p.sign * contourAmp * halfH * 1.06 +
          p.offset * 0.55 +
          driftWave;

        const isPlayedParticle = px <= splitX;
        const nearCursor = cursorInView
          ? Math.exp(-Math.pow((p.u - clampedCursorFrac) * 16, 2))
          : 0;
        const twinkle = 0.45 + 0.55 * Math.sin(timeSec * 3.4 + p.phase);
        const alpha = Math.min(
          0.98,
          (0.26 + contourAmp * 0.5 + nearCursor * (0.38 + energy * 0.35)) * twinkle
        );
        const rad =
          p.radius * (0.85 + contourAmp * 0.55 + nearCursor * (0.35 + energy * 0.85));

        const pGrad = ctx.createRadialGradient(px, py, 0, px, py, rad * 3.2);
        if (p.gold || nearCursor > 0.52) {
          pGrad.addColorStop(0, `rgba(255, 245, 204, ${alpha})`);
          pGrad.addColorStop(0.4, `rgba(255, 211, 115, ${alpha * 0.72})`);
          pGrad.addColorStop(1, 'rgba(255, 211, 115, 0)');
        } else if (isPlayedParticle) {
          pGrad.addColorStop(0, `rgba(224, 242, 254, ${alpha})`);
          pGrad.addColorStop(0.4, `rgba(56, 189, 248, ${alpha * 0.78})`);
          pGrad.addColorStop(1, 'rgba(37, 99, 235, 0)');
        } else {
          pGrad.addColorStop(0, `rgba(243, 232, 255, ${alpha * 0.9})`);
          pGrad.addColorStop(0.45, `rgba(168, 85, 247, ${alpha * 0.72})`);
          pGrad.addColorStop(1, 'rgba(109, 40, 217, 0)');
        }

        ctx.fillStyle = pGrad;
        ctx.beginPath();
        ctx.arc(px, py, rad * 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 6. Hover Seek Hairline Guide
      const hX = hoverXRef.current;
      if (hX !== null && hX >= padLeft && hX <= padLeft + plotW) {
        ctx.save();
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.45)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(hX, padTop);
        ctx.lineTo(hX, padTop + plotH);
        ctx.stroke();
        ctx.restore();
      }

      // 7. Audio-Reactive Glowing Playback Cursor + Smooth Animated Trail
      if (cursorInView) {
        if (clampedCursorFrac > 0.001 || isPlayingRef.current) {
          const trailLen = Math.min(
            cursorX - padLeft,
            38 + trailStrengthRef.current * 72 + energy * 76
          );
          if (trailLen > 2) {
            const trailGrad = ctx.createLinearGradient(
              cursorX - trailLen,
              0,
              cursorX,
              0
            );
            trailGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
            trailGrad.addColorStop(
              0.52,
              `rgba(56, 189, 248, ${0.12 + trailStrengthRef.current * 0.16 + energy * 0.14})`
            );
            trailGrad.addColorStop(
              0.85,
              `rgba(125, 211, 252, ${0.22 + energy * 0.28})`
            );
            trailGrad.addColorStop(
              1,
              `rgba(255, 224, 140, ${0.34 + energy * 0.36})`
            );
            ctx.fillStyle = trailGrad;
            ctx.fillRect(cursorX - trailLen, padTop, trailLen, plotH);
          }
        }

        // Responsive Luminous Cursor Beam (widens & brightens with live audio energy)
        ctx.save();
        const beamGrad = ctx.createLinearGradient(
          cursorX,
          padTop,
          cursorX,
          padTop + plotH
        );
        beamGrad.addColorStop(0, '#fff9db');
        beamGrad.addColorStop(0.25, '#ffd373');
        beamGrad.addColorStop(0.5, '#ffffff');
        beamGrad.addColorStop(0.75, '#7dd3fc');
        beamGrad.addColorStop(1, '#38bdf8');
        ctx.strokeStyle = beamGrad;
        ctx.lineWidth = 2.1 + energy * 1.65;
        ctx.shadowColor =
          energy > 0.4
            ? 'rgba(255, 224, 130, 1)'
            : 'rgba(255, 211, 115, 0.92)';
        ctx.shadowBlur = 15 + energy * 24;
        ctx.beginPath();
        ctx.moveTo(cursorX, padTop);
        ctx.lineTo(cursorX, padTop + plotH);
        ctx.stroke();

        // Live Audio-Reactive Energy Orb riding the exact real sample amplitude on the cursor
        const livePeakY = midY - liveSignedSample * halfH;
        const orbR = 5.5 + energy * 14;
        const orbGrad = ctx.createRadialGradient(
          cursorX,
          livePeakY,
          0,
          cursorX,
          livePeakY,
          orbR * 2.4
        );
        orbGrad.addColorStop(0, 'rgba(255, 255, 255, 1)');
        orbGrad.addColorStop(0.32, `rgba(255, 216, 120, ${0.82 + energy * 0.18})`);
        orbGrad.addColorStop(0.68, `rgba(56, 189, 248, ${0.42 + energy * 0.34})`);
        orbGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = orbGrad;
        ctx.beginPath();
        ctx.arc(cursorX, livePeakY, orbR * 2.4, 0, Math.PI * 2);
        ctx.fill();

        // Subtle reactive resonance ring expanding on real vocal bursts
        if (energy > 0.14) {
          ctx.shadowBlur = 8;
          ctx.strokeStyle = `rgba(255, 224, 140, ${Math.min(0.85, energy * 0.9)})`;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.arc(cursorX, livePeakY, 7 + energy * 18, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Top diamond crown marker
        ctx.fillStyle = '#ffd373';
        ctx.beginPath();
        ctx.moveTo(cursorX, padTop + 11);
        ctx.lineTo(cursorX - 6, padTop + 2);
        ctx.lineTo(cursorX + 6, padTop + 2);
        ctx.closePath();
        ctx.fill();

        // Floating Live Timestamp Badge
        const cursorLabel = formatTimeSec(cursorTime);
        ctx.shadowBlur = 0;
        ctx.font = '600 10.5px "JetBrains Mono", ui-monospace, monospace';
        const labelW = ctx.measureText(cursorLabel).width + 14;
        const labelX = Math.min(
          padLeft + plotW - labelW - 5,
          Math.max(padLeft + 5, cursorX - labelW / 2)
        );
        const labelY = padTop + 14;
        ctx.fillStyle = 'rgba(3, 9, 28, 0.9)';
        ctx.strokeStyle =
          energy > 0.35
            ? 'rgba(255, 224, 140, 0.95)'
            : 'rgba(255, 211, 115, 0.72)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(labelX, labelY, labelW, 19, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fff0bf';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(cursorLabel, labelX + labelW / 2, labelY + 9.5);
        ctx.restore();
      }

      ctx.restore(); // End inner plot clip

      // Crisp Glowing Outer Plot Border
      ctx.save();
      const borderGrad = ctx.createLinearGradient(
        padLeft,
        padTop,
        padLeft + plotW,
        padTop
      );
      borderGrad.addColorStop(0, `rgba(56, 189, 248, ${0.42 + energy * 0.25})`);
      borderGrad.addColorStop(0.5, 'rgba(139, 92, 246, 0.36)');
      borderGrad.addColorStop(1, 'rgba(168, 85, 247, 0.42)');
      ctx.strokeStyle = borderGrad;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(padLeft, padTop, plotW, plotH, 14);
      ctx.stroke();
      ctx.restore();

      // 8. Y-Axis Amplitude Labels (+1.0 .. -1.0) & Axis Title
      ctx.font = '11px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const val of yTicks) {
        const y = midY - val * halfH;
        ctx.fillStyle =
          val === 0 ? 'rgba(224, 242, 254, 0.96)' : 'rgba(148, 163, 184, 0.88)';
        const label = val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1);
        ctx.fillText(label, padLeft - 8, y);
      }

      ctx.save();
      ctx.translate(14, midY);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '600 11px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillStyle = 'rgba(147, 197, 253, 0.94)';
      ctx.fillText('Amplitude', 0, 0);
      ctx.restore();

      // 9. Dynamic Zoom-Aware X-Axis Time Markers (seconds) & Axis Title
      const decimals = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
      ctx.font = '11px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (let t = firstTick; t <= viewEndTime + step * 0.001; t += step) {
        const clampedT = Math.min(viewEndTime, Math.max(viewStartTime, t));
        const x = padLeft + ((clampedT - viewStartTime) / visibleDuration) * plotW;

        ctx.strokeStyle = 'rgba(125, 211, 252, 0.48)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, padTop + plotH);
        ctx.lineTo(x, padTop + plotH + 5);
        ctx.stroke();

        ctx.fillStyle = 'rgba(186, 230, 253, 0.9)';
        ctx.fillText(`${clampedT.toFixed(decimals)}s`, x, padTop + plotH + 8);
      }

      ctx.font = '600 11px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillStyle = 'rgba(147, 197, 253, 0.94)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText('Time (seconds)', padLeft + plotW / 2, height - 4);

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [decodedAudio, windowEnvelope, canvasSize, viewRange.start, viewRange.end]);

  // Convert pointer clientX into exact audio timestamp inside the current zoomed window
  const seekFromClientX = useCallback(
    (clientX: number) => {
      const canvas = canvasRef.current;
      const audioEl = audioElRef.current;
      if (!canvas || !decodedAudio || effectiveDuration <= 0) return;

      const rect = canvas.getBoundingClientRect();
      const padLeft = rect.width < 520 ? 48 : PAD_LEFT;
      const padRight = rect.width < 520 ? 14 : PAD_RIGHT;
      const plotW = Math.max(60, rect.width - padLeft - padRight);
      const relFrac = Math.min(
        1,
        Math.max(0, (clientX - rect.left - padLeft) / plotW)
      );
      const { start, end } = viewRangeRef.current;
      const targetTime = (start + relFrac * (end - start)) * effectiveDuration;

      if (audioEl) {
        audioEl.currentTime = targetTime;
      }
      currentTimeRef.current = targetTime;
      setCurrentTime(targetTime);
    },
    [decodedAudio, effectiveDuration]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!decodedAudio) return;
    isPointerDownRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !decodedAudio || effectiveDuration <= 0) return;

    const rect = canvas.getBoundingClientRect();
    const padLeft = rect.width < 520 ? 48 : PAD_LEFT;
    const padRight = rect.width < 520 ? 14 : PAD_RIGHT;
    const plotW = Math.max(60, rect.width - padLeft - padRight);
    const localX = e.clientX - rect.left;

    if (localX >= padLeft && localX <= padLeft + plotW) {
      hoverXRef.current = localX;
      const relFrac = (localX - padLeft) / plotW;
      const { start, end } = viewRangeRef.current;
      setHoverTime((start + relFrac * (end - start)) * effectiveDuration);
    } else {
      hoverXRef.current = null;
      setHoverTime(null);
    }

    if (isPointerDownRef.current) {
      seekFromClientX(e.clientX);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isPointerDownRef.current) {
      isPointerDownRef.current = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const pauseOtherAudioElements = () => {
    document.querySelectorAll('audio').forEach((node) => {
      if (node !== audioElRef.current && !node.paused) {
        node.pause();
      }
    });
  };

  // Playback controls
  const handlePlay = async () => {
    const el = audioElRef.current;
    if (!el || !audio || !decodedAudio) return;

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
      setDecodeError('Unable to start audio playback in this browser.');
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
    if (!el || !audio || !decodedAudio) return;

    try {
      pauseOtherAudioElements();
      el.currentTime = 0;
      currentTimeRef.current = 0;
      smoothedCursorTimeRef.current = 0;
      setCurrentTime(0);
      if (isZoomed) {
        const span = viewRangeRef.current.end - viewRangeRef.current.start;
        setViewRange({ start: 0, end: span });
      }
      await el.play();
      setIsPlaying(true);
    } catch {
      setDecodeError('Unable to replay audio in this browser.');
    }
  };

  const handleResetWaveform = () => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
    setIsPlaying(false);
    currentTimeRef.current = 0;
    smoothedCursorTimeRef.current = 0;
    reactiveEnergyRef.current = 0;
    setCurrentTime(0);
    setHoverTime(null);
    hoverXRef.current = null;
    setViewRange({ start: 0, end: 1 });
    entranceStartRef.current = performance.now();

    if (audio && (decodeError || !decodedAudio)) {
      setDecodeRevision((r) => r + 1);
    }
  };

  const channelLabel =
    decodedAudio?.numberOfChannels === 1
      ? '1 (Mono)'
      : decodedAudio?.numberOfChannels === 2
        ? '2 (Stereo)'
        : decodedAudio?.numberOfChannels
          ? `${decodedAudio.numberOfChannels} Channels`
          : '—';

  const visibleStartSec = viewRange.start * effectiveDuration;
  const visibleEndSec = viewRange.end * effectiveDuration;

  return (
    <section
      id="waveform-visualization-section"
      aria-labelledby="waveform-visualization-heading"
      className="relative z-20 w-full pt-6 pb-28 sm:pt-8 sm:pb-32"
    >
      {/* Ambient Deep Navy, Electric Blue & Violet Backdrop Matching SIGNALVERSE */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="absolute top-10 right-[8%] w-[44vw] h-[46vh] rounded-full bg-[radial-gradient(circle,rgba(56,189,248,0.22)_0%,rgba(37,99,235,0.1)_46%,transparent_72%)]" />
        <div className="absolute bottom-6 left-[6%] w-[42vw] h-[44vh] rounded-full bg-[radial-gradient(circle,rgba(139,92,246,0.22)_0%,rgba(56,189,248,0.08)_48%,transparent_72%)]" />
      </div>

      <div className="relative z-10 max-w-[1260px] mx-auto px-5 sm:px-8">
        {/* Animated Topic-Visual Section Header */}
        <SectionVisualHeader
          badgeLabel="Waveform Lab"
          categoryLabel="Time-Domain Signal Analysis"
          headingId="waveform-visualization-heading"
          title="Waveform Visualization"
          description="Explore your real decoded PCM audio samples as a layered 3D glowing waveform—with live audio-reactive energy, played electric-blue vs. unplayed violet highlights, and zoom-in inspection."
          topic="waveform"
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
          onTimeUpdate={(e) => {
            currentTimeRef.current = e.currentTarget.currentTime;
            if (!isPlayingRef.current) {
              setCurrentTime(e.currentTarget.currentTime);
            }
          }}
          onEnded={() => {
            setIsPlaying(false);
            currentTimeRef.current = effectiveDuration;
            setCurrentTime(effectiveDuration);
          }}
        />

        {/* Main Glassmorphism 3D Waveform Stage */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          className="ref-glass-card rounded-3xl p-5 sm:p-7 lg:p-8 space-y-6"
        >
          {/* Empty State when no audio is selected in Section 1 */}
          {!audio ? (
            <div className="rounded-2xl border border-dashed border-sky-400/30 bg-[#03081a]/75 px-6 py-16 flex flex-col items-center justify-center text-center">
              <div className="h-14 w-14 rounded-2xl border border-sky-400/35 bg-gradient-to-b from-sky-500/20 to-violet-500/20 flex items-center justify-center shadow-[0_0_28px_-4px_rgba(56,189,248,0.5)] mb-4">
                <AudioLines className="w-7 h-7 text-sky-300" />
              </div>

              <h3 className="text-lg sm:text-xl font-semibold text-white">
                Please record or upload audio first.
              </h3>
              <p className="mt-2 text-sm text-slate-400 max-w-md">
                Capture your voice or upload an MP3, WAV, or WebM file in Section 1, then
                click <strong className="text-sky-200 font-medium">Analyze My Voice</strong>{' '}
                to render its real layered 3D PCM waveform here.
              </p>

              {onGoToSection1 && (
                <button
                  type="button"
                  onClick={onGoToSection1}
                  className="mt-6 min-h-[44px] inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-sm font-semibold btn-gold-pill cursor-pointer"
                >
                  <ArrowUp className="w-4 h-4 text-slate-950" />
                  <span>Go to Voice Recording &amp; Upload</span>
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Audio Information Bar: Filename, Duration, Sample Rate, Audio Channels */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="rounded-2xl border border-blue-400/20 bg-[#03081a]/75 px-4 py-3 min-w-0">
                  <span className="block font-mono text-[10px] uppercase tracking-[0.2em] text-slate-400">
                    Audio Filename
                  </span>
                  <strong
                    title={audio.name}
                    className="mt-1 block truncate text-sm font-medium text-white"
                  >
                    {audio.name}
                  </strong>
                </div>

                <div className="rounded-2xl border border-blue-400/20 bg-[#03081a]/75 px-4 py-3">
                  <span className="block font-mono text-[10px] uppercase tracking-[0.2em] text-slate-400">
                    Audio Duration
                  </span>
                  <strong className="mt-1 block font-mono text-sm font-medium text-sky-200 tabular-nums">
                    {formatTimeSec(effectiveDuration)}{' '}
                    <span className="text-xs text-slate-400">
                      ({formatDurationMMSS(effectiveDuration)})
                    </span>
                  </strong>
                </div>

                <div className="rounded-2xl border border-blue-400/20 bg-[#03081a]/75 px-4 py-3">
                  <span className="block font-mono text-[10px] uppercase tracking-[0.2em] text-slate-400">
                    Sample Rate
                  </span>
                  <strong className="mt-1 block font-mono text-sm font-medium text-sky-200 tabular-nums">
                    {decodedAudio?.sampleRate
                      ? `${decodedAudio.sampleRate.toLocaleString()} Hz`
                      : isDecoding
                        ? 'Decoding…'
                        : 'Unavailable'}
                  </strong>
                </div>

                <div className="rounded-2xl border border-blue-400/20 bg-[#03081a]/75 px-4 py-3">
                  <span className="block font-mono text-[10px] uppercase tracking-[0.2em] text-slate-400">
                    Audio Channels
                  </span>
                  <strong className="mt-1 block font-mono text-sm font-medium text-violet-200">
                    {isDecoding ? 'Decoding…' : channelLabel}
                  </strong>
                </div>
              </div>

              {/* Error State if Web Audio API Decoding Fails */}
              {decodeError ? (
                <div
                  role="alert"
                  className="rounded-2xl border border-rose-400/45 bg-rose-950/50 p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-rose-300 shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-sm font-semibold text-rose-100">
                        Audio Decoding Error
                      </h3>
                      <p className="mt-1 text-xs sm:text-sm text-rose-200/90">
                        {decodeError}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleResetWaveform}
                    className="shrink-0 min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium btn-blue-pill cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Decode</span>
                  </button>
                </div>
              ) : (
                <>
                  {/* Large Layered 3D-Style Glowing PCM Waveform Graph */}
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-3 px-1">
                      <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
                        <span className="inline-flex items-center gap-2 text-sky-200">
                          <span className="h-2.5 w-2.5 rounded-full bg-sky-400 shadow-[0_0_10px_rgba(56,189,248,0.95)]" />
                          <span>Played</span>
                        </span>
                        <span className="inline-flex items-center gap-2 text-violet-200">
                          <span className="h-2.5 w-2.5 rounded-full bg-violet-400 shadow-[0_0_10px_rgba(168,85,247,0.95)]" />
                          <span>Unplayed</span>
                        </span>
                        <span className="hidden sm:inline-flex items-center gap-1.5 text-slate-400">
                          <AudioLines className="w-3.5 h-3.5 text-sky-400" />
                          <span>Real Decoded PCM Samples</span>
                        </span>
                      </div>

                      <div className="flex items-center gap-4 font-mono text-xs tabular-nums">
                        {hoverTime !== null && (
                          <span className="text-slate-400">
                            Seek:{' '}
                            <strong className="text-sky-200 font-medium">
                              {formatTimeSec(hoverTime)}
                            </strong>
                          </span>
                        )}
                        <span className="text-slate-300">
                          Cursor:{' '}
                          <strong className="text-[#ffd373] font-medium">
                            {formatTimeSec(currentTime)}
                          </strong>{' '}
                          <span className="text-slate-500">/</span>{' '}
                          <span className="text-slate-400">
                            {formatTimeSec(effectiveDuration)}
                          </span>
                        </span>
                      </div>
                    </div>

                    <div
                      ref={containerRef}
                      className="relative w-full h-[320px] sm:h-[385px] lg:h-[435px] rounded-2xl border border-sky-400/25 bg-[#020616]/95 shadow-[0_24px_60px_-22px_rgba(0,0,0,0.95),0_0_42px_-16px_rgba(56,189,248,0.38)] overflow-hidden"
                    >
                      {isDecoding ? (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-sky-200">
                          <Loader2 className="w-7 h-7 animate-spin text-sky-400" />
                          <p className="font-mono text-xs uppercase tracking-[0.2em]">
                            Decoding Real PCM Audio Samples…
                          </p>
                        </div>
                      ) : (
                        <canvas
                          ref={canvasRef}
                          onPointerDown={handlePointerDown}
                          onPointerMove={handlePointerMove}
                          onPointerUp={handlePointerUp}
                          onPointerLeave={() => {
                            isPointerDownRef.current = false;
                            hoverXRef.current = null;
                            setHoverTime(null);
                          }}
                          className="w-full h-full block cursor-crosshair touch-none"
                          aria-label="Layered 3D interactive time-domain audio waveform graph. Click to seek or scroll to zoom."
                        />
                      )}
                    </div>

                    {/* Clean Horizontal Pan Bar when Zoomed In */}
                    {isZoomed && decodedAudio && (
                      <div className="rounded-xl border border-blue-400/20 bg-[#03081a]/80 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-4">
                        <span className="font-mono text-[11px] text-sky-200 whitespace-nowrap tabular-nums">
                          View: {formatTimeSec(visibleStartSec)} –{' '}
                          {formatTimeSec(visibleEndSec)}
                        </span>
                        <div className="relative flex-1 h-5 flex items-center">
                          <div className="w-full h-1.5 rounded-full bg-blue-950/90 border border-blue-400/20 overflow-hidden">
                            <div
                              style={{
                                marginLeft: `${viewRange.start * 100}%`,
                                width: `${Math.max(4, viewSpan * 100)}%`,
                              }}
                              className="h-full rounded-full bg-gradient-to-r from-sky-400 to-violet-400 shadow-[0_0_10px_rgba(56,189,248,0.75)]"
                            />
                          </div>
                          <input
                            type="range"
                            aria-label="Pan zoomed waveform region"
                            min={0}
                            max={Math.max(0.001, 1 - viewSpan)}
                            step={0.002}
                            value={viewRange.start}
                            onChange={handlePanChange}
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                          />
                        </div>
                        <span className="font-mono text-[11px] text-slate-400 whitespace-nowrap">
                          Drag to pan
                        </span>
                      </div>
                    )}

                    <p className="text-xs text-slate-400 px-1">
                      Click or drag anywhere on the waveform to seek, and use Zoom In /
                      Zoom Out or your mouse wheel to inspect any position closely.
                    </p>
                  </div>

                  {/* Clean Playback + Zoom + Reset Controls */}
                  <div className="pt-2 border-t border-blue-400/15 flex flex-wrap items-center justify-between gap-3">
                    {/* Left: Play, Pause, Replay */}
                    <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                      <button
                        type="button"
                        disabled={isPlaying || isDecoding || !decodedAudio}
                        onClick={() => void handlePlay()}
                        className="min-h-[44px] inline-flex items-center justify-center gap-2 px-6 py-2 rounded-full text-sm font-semibold btn-gold-pill cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Play className="w-3.5 h-3.5 fill-slate-950 text-slate-950" />
                        <span>Play</span>
                      </button>

                      <button
                        type="button"
                        disabled={!isPlaying}
                        onClick={handlePause}
                        className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2 rounded-full text-sm font-medium btn-blue-pill cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <Pause className="w-3.5 h-3.5 text-sky-300" />
                        <span>Pause</span>
                      </button>

                      <button
                        type="button"
                        disabled={isDecoding || !decodedAudio}
                        onClick={() => void handleReplay()}
                        className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2 rounded-full text-sm font-medium btn-gold-outline-pill cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-[#f6d37c]" />
                        <span>Replay</span>
                      </button>
                    </div>

                    {/* Right: Zoom Out / Zoom Level / Zoom In + Reset Waveform */}
                    <div className="flex flex-wrap items-center gap-2.5">
                      <div
                        role="group"
                        aria-label="Waveform zoom controls"
                        className="inline-flex items-center rounded-full border border-blue-400/30 bg-[#050d24]/90 p-1"
                      >
                        <button
                          type="button"
                          disabled={!isZoomed || isDecoding || !decodedAudio}
                          onClick={handleZoomOut}
                          aria-label="Zoom out waveform"
                          className="h-9 inline-flex items-center gap-1.5 px-3 rounded-full text-xs font-medium text-sky-200 hover:bg-blue-900/55 hover:text-white transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <ZoomOut className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Zoom Out</span>
                        </button>

                        <span className="px-2.5 font-mono text-xs text-[#ffd373] tabular-nums select-none">
                          {zoomLevel >= 10
                            ? `${Math.round(zoomLevel)}x`
                            : `${zoomLevel.toFixed(1)}x`}
                        </span>

                        <button
                          type="button"
                          disabled={
                            zoomLevel >= MAX_ZOOM - 0.05 || isDecoding || !decodedAudio
                          }
                          onClick={handleZoomIn}
                          aria-label="Zoom in waveform"
                          className="h-9 inline-flex items-center gap-1.5 px-3 rounded-full text-xs font-medium text-sky-200 hover:bg-blue-900/55 hover:text-white transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <ZoomIn className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Zoom In</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={isDecoding}
                        onClick={handleResetWaveform}
                        className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2 rounded-full border border-blue-400/35 bg-[#07112b]/85 text-xs sm:text-sm font-medium text-sky-200 hover:border-sky-300/75 hover:text-white transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Reset Waveform</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </motion.div>
      </div>
    </section>
  );
};
