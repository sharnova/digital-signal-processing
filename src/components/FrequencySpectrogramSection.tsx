import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowUp,
  Crosshair,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { SelectedAudioPayload } from './VoiceRecordingSection';
import { SectionVisualHeader } from './SectionVisualHeader';
import {
  computeFrequencyBandsFromDb,
  computeRealSpectralAnalysis,
  detectSpectralPeaks,
  formatFrequencyExactHz,
  formatFrequencyHz,
  MAX_DB,
  MIN_DB,
  spectrogramColorLUT,
  type FrequencyBandMetric,
  type SpectralAnalysisData,
  type SpectralPeak,
} from '../utils/fftAnalysis';

interface FrequencySpectrogramSectionProps {
  audio: SelectedAudioPayload | null;
  onGoToSection1?: () => void;
}

type FreqRangeMode = 'voice' | 'full';

interface SpectrumHoverInfo {
  frequencyHz: number;
  magnitudeDb: number;
}

interface SpectrogramHoverInfo {
  timeSec: number;
  frequencyHz: number;
  magnitudeDb: number;
}

const SPEC_PAD_LEFT = 68;
const SPEC_PAD_RIGHT = 24;
const SPEC_PAD_TOP = 28;
const SPEC_PAD_BOTTOM = 46;

const STFT_PAD_LEFT = 68;
const STFT_PAD_RIGHT = 64; // Includes compact dB intensity color scale bar on right
const STFT_PAD_TOP = 24;
const STFT_PAD_BOTTOM = 46;

function formatTimeSec(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  return `${safe.toFixed(2)}s`;
}

function chooseNiceStep(span: number, maxTicks: number, candidates: number[]): number {
  const raw = span / Math.max(2, maxTicks);
  for (const c of candidates) {
    if (c >= raw) return c;
  }
  return candidates[candidates.length - 1];
}

function chooseFreqStep(maxHz: number, plotSpanPx: number): number {
  const maxTicks = Math.max(3, Math.floor(plotSpanPx / 88));
  return chooseNiceStep(maxHz, maxTicks, [
    250, 500, 1000, 2000, 2500, 4000, 5000, 6000, 8000,
  ]);
}

function chooseTimeStep(duration: number, plotW: number): number {
  const maxTicks = Math.max(3, Math.floor(plotW / 92));
  return chooseNiceStep(duration, maxTicks, [
    0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300,
  ]);
}

function formatAxisFreq(hz: number): string {
  if (hz === 0) return '0';
  if (hz >= 1000) {
    const k = hz / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return `${Math.round(hz)}`;
}

export const FrequencySpectrogramSection: React.FC<
  FrequencySpectrogramSectionProps
> = ({ audio, onGoToSection1 }) => {
  const [analysis, setAnalysis] = useState<SpectralAnalysisData | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisRevision, setAnalysisRevision] = useState(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [freqRangeMode, setFreqRangeMode] = useState<FreqRangeMode>('voice');

  // Interactive frequency cursor (locked on click, or previewed on hover)
  const [pinnedFreqHz, setPinnedFreqHz] = useState<number | null>(null);
  const [spectrumHover, setSpectrumHover] = useState<SpectrumHoverInfo | null>(null);
  const [spectrogramHover, setSpectrogramHover] =
    useState<SpectrogramHoverInfo | null>(null);

  // Live playback reactive metrics (peaks & frequency bands synced to actual audio playback)
  const [livePeaks, setLivePeaks] = useState<SpectralPeak[]>([]);
  const [liveBands, setLiveBands] = useState<FrequencyBandMetric[]>([]);

  // Responsive canvas dimensions
  const [spectrumSize, setSpectrumSize] = useState({ width: 960, height: 480 });
  const [stftSize, setStftSize] = useState({ width: 960, height: 340 });

  const spectrumContainerRef = useRef<HTMLDivElement | null>(null);
  const spectrumCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stftContainerRef = useRef<HTMLDivElement | null>(null);
  const stftCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stftBitmapRef = useRef<HTMLCanvasElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  // 60fps animation refs (zero React re-render overhead inside rAF)
  const isPlayingRef = useRef(false);
  const currentTimeRef = useRef(0);
  const isSeekingStftRef = useRef(false);
  const hoverFreqHzRef = useRef<number | null>(null);
  const hoverTimeSecRef = useRef<number | null>(null);
  const pinnedFreqHzRef = useRef<number | null>(null);
  const smoothedSpectrumRef = useRef<Float32Array | null>(null);
  const syncedPeaksRef = useRef<SpectralPeak[]>([]);
  const entranceStartRef = useRef<number>(0);

  isPlayingRef.current = isPlaying;
  pinnedFreqHzRef.current = pinnedFreqHz;

  const effectiveDuration =
    analysis?.duration && analysis.duration > 0
      ? analysis.duration
      : audio?.duration ?? 0;

  // Display frequency ceiling: 0–8 kHz (ideal for vocal formants & harmonics) or full Nyquist
  const maxDisplayHz = useMemo(() => {
    if (!analysis) return 8000;
    return freqRangeMode === 'voice'
      ? Math.min(analysis.nyquistHz, 8000)
      : analysis.nyquistHz;
  }, [analysis, freqRangeMode]);

  // Decode actual audio and compute real FFT + STFT whenever Section 1's audio changes
  useEffect(() => {
    let cancelled = false;

    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
    setIsPlaying(false);
    setCurrentTime(0);
    currentTimeRef.current = 0;
    setPinnedFreqHz(null);
    pinnedFreqHzRef.current = null;
    setSpectrumHover(null);
    setSpectrogramHover(null);
    hoverFreqHzRef.current = null;
    hoverTimeSecRef.current = null;
    smoothedSpectrumRef.current = null;
    syncedPeaksRef.current = [];
    stftBitmapRef.current = null;
    setFreqRangeMode('voice');

    if (!audio) {
      setAnalysis(null);
      setLivePeaks([]);
      setLiveBands([]);
      setAnalysisError(null);
      setIsAnalyzing(false);
      return;
    }

    const runSpectralAnalysis = async () => {
      setIsAnalyzing(true);
      setAnalysisError(null);
      setAnalysis(null);

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;

      if (!AudioCtx) {
        if (!cancelled) {
          setAnalysisError(
            'Web Audio API is not supported in this browser, so FFT and STFT analysis cannot run.'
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
            'The selected audio file contains no decodable samples. Please record or upload a valid MP3, WAV, or WebM file.'
          );
          setIsAnalyzing(false);
          return;
        }

        const spectral = computeRealSpectralAnalysis(decodedBuffer);
        if (!cancelled) {
          smoothedSpectrumRef.current = new Float32Array(spectral.globalSpectrumDb);
          syncedPeaksRef.current = spectral.globalPeaks;
          entranceStartRef.current = performance.now();
          setAnalysis(spectral);
          setLivePeaks(spectral.globalPeaks);
          setLiveBands(spectral.globalBands);
          setIsAnalyzing(false);
        }
      } catch {
        if (!cancelled) {
          setAnalysisError(
            `Unable to decode "${audio.name}" for frequency analysis. Please check that the file is a valid, uncorrupted MP3, WAV, or WebM recording.`
          );
          setIsAnalyzing(false);
        }
      } finally {
        await ctx.close().catch(() => {});
      }
    };

    void runSpectralAnalysis();

    return () => {
      cancelled = true;
    };
  }, [audio, analysisRevision]);

  /** Helper: sample real STFT spectrum in dB at any given playback time (interpolated between adjacent STFT frames) */
  const sampleRealFrameSpectrum = useCallback(
    (timeSec: number, targetOut: Float32Array) => {
      if (!analysis) return;
      const { frameCount, freqBins, stftDb, duration } = analysis;
      if (frameCount <= 1 || duration <= 0) {
        targetOut.set(analysis.globalSpectrumDb);
        return;
      }

      const normT = Math.max(0, Math.min(1, timeSec / duration));
      const exactFrame = normT * (frameCount - 1);
      const f0 = Math.min(frameCount - 1, Math.floor(exactFrame));
      const f1 = Math.min(frameCount - 1, f0 + 1);
      const frac = exactFrame - f0;

      const off0 = f0 * freqBins;
      const off1 = f1 * freqBins;
      for (let k = 0; k < freqBins; k++) {
        targetOut[k] = stftDb[off0 + k] * (1 - frac) + stftDb[off1 + k] * frac;
      }
    },
    [analysis]
  );

  // Keep peaks & Low/Mid/High frequency bands strictly consistent whenever range (0-8kHz vs Full Nyquist) changes or playback pauses
  useEffect(() => {
    if (!analysis || isPlaying) return;
    const isScrubbedMidTrack =
      currentTimeRef.current > 0.01 &&
      currentTimeRef.current < Math.max(0, analysis.duration - 0.04);

    const activeSpec = new Float32Array(analysis.freqBins);
    if (isScrubbedMidTrack) {
      sampleRealFrameSpectrum(currentTimeRef.current, activeSpec);
    } else {
      activeSpec.set(analysis.globalSpectrumDb);
    }
    smoothedSpectrumRef.current = activeSpec;

    const peaksInRange = detectSpectralPeaks(
      activeSpec,
      analysis.sampleRate,
      analysis.fftSize,
      maxDisplayHz,
      5
    );
    const bandsInRange = computeFrequencyBandsFromDb(
      activeSpec,
      analysis.sampleRate,
      analysis.fftSize,
      maxDisplayHz
    );

    syncedPeaksRef.current = peaksInRange;
    setLivePeaks(peaksInRange);
    setLiveBands(bandsInRange);
  }, [analysis, maxDisplayHz, isPlaying, sampleRealFrameSpectrum]);

  // ResizeObserver for crisp high-DPI canvas rendering on laptop and mobile
  useEffect(() => {
    const specEl = spectrumContainerRef.current;
    const stftEl = stftContainerRef.current;
    if (!specEl && !stftEl) return;

    const updateSizes = () => {
      if (specEl) {
        const r = specEl.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          setSpectrumSize({ width: Math.floor(r.width), height: Math.floor(r.height) });
        }
      }
      if (stftEl) {
        const r = stftEl.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          setStftSize({ width: Math.floor(r.width), height: Math.floor(r.height) });
        }
      }
    };

    updateSizes();
    const ro = new ResizeObserver(updateSizes);
    if (specEl) ro.observe(specEl);
    if (stftEl) ro.observe(stftEl);
    return () => ro.disconnect();
  }, [audio, analysis]);

  // Pre-render the real STFT Spectrogram matrix into an offscreen bitmap whenever analysis or frequency ceiling changes
  useEffect(() => {
    if (!analysis) {
      stftBitmapRef.current = null;
      return;
    }

    const { frameCount, freqBins, stftDb, sampleRate, fftSize } = analysis;
    const binHz = sampleRate / fftSize;
    const maxBin = Math.max(
      2,
      Math.min(freqBins - 1, Math.ceil(maxDisplayHz / binHz))
    );

    const bmpW = Math.max(1, frameCount);
    const bmpH = Math.max(1, maxBin + 1);

    const offscreen = document.createElement('canvas');
    offscreen.width = bmpW;
    offscreen.height = bmpH;
    const octx = offscreen.getContext('2d');
    if (!octx) return;

    const img = octx.createImageData(bmpW, bmpH);
    const data = img.data;

    // Calibrate spectrogram color contrast around the recording's real peak dBFS
    // so quiet and loud recordings both display vivid structure with true dBFS scale readouts
    const specCeilDb = Math.min(MAX_DB, Math.max(-40, Math.ceil(analysis.peakDb / 5) * 5));
    const specFloorDb = Math.max(MIN_DB, specCeilDb - 65);
    const specSpanDb = Math.max(20, specCeilDb - specFloorDb);

    for (let x = 0; x < bmpW; x++) {
      const rowOffset = x * freqBins;
      for (let bin = 0; bin < bmpH; bin++) {
        // Flip Y so 0 Hz is at the bottom and maxDisplayHz is at the top
        const y = bmpH - 1 - bin;
        const db = stftDb[rowOffset + bin];
        const linearNorm = Math.max(0, Math.min(1, (db - specFloorDb) / specSpanDb));
        const visualNorm = Math.pow(linearNorm, 1.25);
        const [r, g, b] = spectrogramColorLUT(visualNorm);

        const pIdx = (y * bmpW + x) * 4;
        data[pIdx] = r;
        data[pIdx + 1] = g;
        data[pIdx + 2] = b;
        data[pIdx + 3] = 255;
      }
    }

    octx.putImageData(img, 0, 0);
    stftBitmapRef.current = offscreen;
  }, [analysis, maxDisplayHz]);

  // Unified 60fps Canvas Loop rendering BOTH the Live FFT Frequency Spectrum and the Synchronized STFT Spectrogram
  useEffect(() => {
    if (!analysis) return;

    const specCanvas = spectrumCanvasRef.current;
    const stftCanvas = stftCanvasRef.current;
    if (!specCanvas || !stftCanvas) return;

    const specCtx = specCanvas.getContext('2d');
    const stftCtx = stftCanvas.getContext('2d');
    if (!specCtx || !stftCtx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const specW = Math.max(280, spectrumSize.width);
    const specH = Math.max(240, spectrumSize.height);
    const stftW = Math.max(280, stftSize.width);
    const stftH = Math.max(220, stftSize.height);

    if (specCanvas.width !== specW * dpr || specCanvas.height !== specH * dpr) {
      specCanvas.width = specW * dpr;
      specCanvas.height = specH * dpr;
    }
    if (stftCanvas.width !== stftW * dpr || stftCanvas.height !== stftH * dpr) {
      stftCanvas.width = stftW * dpr;
      stftCanvas.height = stftH * dpr;
    }

    const { sampleRate, fftSize, freqBins, duration, globalSpectrumDb } = analysis;
    const binHz = sampleRate / fftSize;
    const maxBin = Math.max(2, Math.min(freqBins - 1, Math.floor(maxDisplayHz / binHz)));
    const dbRange = MAX_DB - MIN_DB;

    const targetFrameBuf = new Float32Array(freqBins);
    if (!smoothedSpectrumRef.current || smoothedSpectrumRef.current.length !== freqBins) {
      smoothedSpectrumRef.current = new Float32Array(globalSpectrumDb);
    }

    let rafId = 0;
    let lastNow = performance.now();
    let lastMetricSync = 0;

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - lastNow) * 0.001);
      lastNow = now;

      const audioEl = audioElRef.current;
      const playing = isPlayingRef.current && !!audioEl && !audioEl.paused;
      if (playing && audioEl) {
        currentTimeRef.current = audioEl.currentTime;
      }

      const curTime = Math.min(duration, Math.max(0, currentTimeRef.current));
      const smoothed = smoothedSpectrumRef.current!;

      // Single consistent mode check: live STFT frame while playing or actively scrubbed mid-track;
      // full-signal RMS spectrum when idle at t=0 or after playback ends.
      const useFrameSpectrum =
        playing || (curTime > 0.01 && curTime < Math.max(0, duration - 0.04));

      if (useFrameSpectrum) {
        sampleRealFrameSpectrum(curTime, targetFrameBuf);
      } else {
        targetFrameBuf.set(globalSpectrumDb);
      }

      // Smooth fast-attack / natural-decay ballistics so live audio playback feels responsive & fluid
      const attackRate = Math.min(1, dt * 24);
      const decayRate = Math.min(1, dt * 11);
      for (let k = 0; k < freqBins; k++) {
        const diff = targetFrameBuf[k] - smoothed[k];
        smoothed[k] += diff * (diff > 0 ? attackRate : decayRate);
      }

      // Single source of truth for Peaks & Low/Mid/High Bands:
      // Update syncedPeaksRef + React panel state together so FFT graph peak label and Dominant Frequency NEVER mismatch.
      if (playing && now - lastMetricSync > 95) {
        lastMetricSync = now;
        setCurrentTime(curTime);
        const framePeaks = detectSpectralPeaks(
          smoothed,
          sampleRate,
          fftSize,
          maxDisplayHz,
          5
        );
        syncedPeaksRef.current = framePeaks;
        setLivePeaks(framePeaks);
        setLiveBands(
          computeFrequencyBandsFromDb(smoothed, sampleRate, fftSize, maxDisplayHz)
        );
      }

      // Smooth entrance reveal sweep (0.9s)
      const rawEntrance = Math.min(
        1,
        Math.max(0, (now - entranceStartRef.current) / 900)
      );
      const reveal = 1 - Math.pow(1 - rawEntrance, 3);

      // Draw peak markers directly from the exact same synced peaks displayed in the Peak Detection panel
      const framePeaksOnCanvas = syncedPeaksRef.current.slice(0, 4);

      const activeCursorHz = hoverFreqHzRef.current ?? pinnedFreqHzRef.current;

      // =====================================================================
      // CANVAS 1: INTERACTIVE FFT FREQUENCY SPECTRUM (Frequency Hz vs. dB)
      // =====================================================================
      {
        const padLeft = specW < 520 ? 52 : SPEC_PAD_LEFT;
        const padRight = specW < 520 ? 16 : SPEC_PAD_RIGHT;
        const padTop = SPEC_PAD_TOP;
        const padBottom = SPEC_PAD_BOTTOM;
        const plotW = Math.max(80, specW - padLeft - padRight);
        const plotH = Math.max(100, specH - padTop - padBottom);

        specCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        specCtx.clearRect(0, 0, specW, specH);

        // Deep obsidian dark navy FFT plot backdrop for crisp spectral contrast
        const bgGrad = specCtx.createLinearGradient(0, padTop, 0, padTop + plotH);
        bgGrad.addColorStop(0, '#020718');
        bgGrad.addColorStop(0.55, '#01040f');
        bgGrad.addColorStop(1, '#020616');
        specCtx.fillStyle = bgGrad;
        specCtx.beginPath();
        specCtx.roundRect(padLeft, padTop, plotW, plotH, 14);
        specCtx.fill();

        specCtx.save();
        specCtx.beginPath();
        specCtx.roundRect(padLeft + 1, padTop + 1, plotW - 2, plotH - 2, 13);
        specCtx.clip();

        // Subtle dark-tinted frequency-band backdrop shading matching Low / Mid / High bands:
        // Low: 20–300 Hz | Mid: 300 Hz–2.5 kHz | High: 2.5 kHz–maxDisplayHz
        const lowX = padLeft + Math.min(1, 300 / maxDisplayHz) * plotW;
        const midX = padLeft + Math.min(1, 2500 / maxDisplayHz) * plotW;

        specCtx.fillStyle = 'rgba(37, 99, 235, 0.05)';
        specCtx.fillRect(padLeft, padTop, Math.max(0, lowX - padLeft), plotH);
        specCtx.fillStyle = 'rgba(34, 211, 238, 0.03)';
        specCtx.fillRect(lowX, padTop, Math.max(0, midX - lowX), plotH);
        specCtx.fillStyle = 'rgba(139, 92, 246, 0.035)';
        specCtx.fillRect(midX, padTop, Math.max(0, padLeft + plotW - midX), plotH);

        // Subtle vertical divider hairlines at exact band boundaries (300 Hz and 2.5 kHz)
        specCtx.save();
        specCtx.strokeStyle = 'rgba(125, 211, 252, 0.24)';
        specCtx.lineWidth = 1;
        specCtx.setLineDash([2, 4]);
        for (const bx of [lowX, midX]) {
          if (bx > padLeft + 8 && bx < padLeft + plotW - 8) {
            specCtx.beginPath();
            specCtx.moveTo(bx, padTop);
            specCtx.lineTo(bx, padTop + plotH);
            specCtx.stroke();
          }
        }
        specCtx.restore();

        // Quiet consistent band region labels along top edge of FFT graph
        specCtx.save();
        specCtx.font = '500 10.5px "JetBrains Mono", ui-monospace, monospace';
        specCtx.textBaseline = 'top';
        const bandLabelY = padTop + 7;
        specCtx.fillStyle = '#8999B0';
        if (lowX - padLeft >= 24) {
          specCtx.textAlign = 'left';
          specCtx.fillText('LOW', padLeft + 6, bandLabelY);
        }
        if (midX - lowX >= 64) {
          specCtx.textAlign = 'center';
          specCtx.fillText(
            midX - lowX >= 145 ? 'MID (300Hz–2.5kHz)' : 'MID',
            (lowX + midX) / 2,
            bandLabelY
          );
        }
        if (padLeft + plotW - midX >= 72) {
          const maxK = Number.isInteger(maxDisplayHz / 1000)
            ? `${maxDisplayHz / 1000}kHz`
            : `${(maxDisplayHz / 1000).toFixed(1)}kHz`;
          specCtx.textAlign = 'center';
          specCtx.fillText(
            padLeft + plotW - midX >= 160 ? `HIGH (2.5–${maxK})` : 'HIGH',
            (midX + padLeft + plotW) / 2,
            bandLabelY
          );
        }
        specCtx.restore();

        // Horizontal dB gridlines (0, -20, -40, -60, -80, -100 dBFS)
        const dbTicks = [0, -20, -40, -60, -80, -100];
        for (const db of dbTicks) {
          const normY = (db - MIN_DB) / dbRange;
          const y = padTop + (1 - normY) * plotH;
          specCtx.save();
          specCtx.strokeStyle =
            db === 0 ? 'rgba(125, 211, 252, 0.25)' : 'rgba(125, 211, 252, 0.11)';
          specCtx.lineWidth = 1;
          specCtx.setLineDash([4, 6]);
          specCtx.beginPath();
          specCtx.moveTo(padLeft, y);
          specCtx.lineTo(padLeft + plotW, y);
          specCtx.stroke();
          specCtx.restore();
        }

        // Crisp Vertical Frequency Reference Lines (Hz / kHz grid)
        const fStep = chooseFreqStep(maxDisplayHz, plotW);
        for (let hz = fStep; hz < maxDisplayHz; hz += fStep) {
          const x = padLeft + (hz / maxDisplayHz) * plotW;
          specCtx.save();
          specCtx.strokeStyle = 'rgba(148, 197, 255, 0.16)';
          specCtx.lineWidth = 1;
          specCtx.setLineDash([4, 5]);
          specCtx.beginPath();
          specCtx.moveTo(x, padTop);
          specCtx.lineTo(x, padTop + plotH);
          specCtx.stroke();
          specCtx.restore();
        }

        // Ghost average spectrum silhouette when playing live or scrubbed (provides instant visual context)
        if (useFrameSpectrum) {
          specCtx.save();
          specCtx.beginPath();
          const stride = Math.max(1, Math.floor(maxBin / 420));
          let started = false;
          for (let k = 1; k <= maxBin; k += stride) {
            const hz = k * binHz;
            const x = padLeft + (hz / maxDisplayHz) * plotW;
            const norm = Math.max(0, Math.min(1, (globalSpectrumDb[k] - MIN_DB) / dbRange));
            const y = padTop + (1 - norm * reveal) * plotH;
            if (!started) {
              specCtx.moveTo(x, y);
              started = true;
            } else {
              specCtx.lineTo(x, y);
            }
          }
          specCtx.strokeStyle = 'rgba(167, 139, 250, 0.3)';
          specCtx.lineWidth = 1.25;
          specCtx.stroke();
          specCtx.restore();
        }

        // Primary Real FFT Spectrum Area Fill (Electric Blue -> Cyan -> Violet)
        const stride = Math.max(1, Math.floor(maxBin / 460));
        specCtx.save();
        specCtx.beginPath();
        specCtx.moveTo(padLeft, padTop + plotH);
        for (let k = 1; k <= maxBin; k += stride) {
          const hz = k * binHz;
          const x = padLeft + (hz / maxDisplayHz) * plotW;
          const norm = Math.max(0, Math.min(1, (smoothed[k] - MIN_DB) / dbRange));
          const y = padTop + (1 - norm * reveal) * plotH;
          specCtx.lineTo(x, y);
        }
        const lastX = padLeft + Math.min(1, (maxBin * binHz) / maxDisplayHz) * plotW;
        specCtx.lineTo(lastX, padTop + plotH);
        specCtx.closePath();

        const areaGrad = specCtx.createLinearGradient(0, padTop, 0, padTop + plotH);
        areaGrad.addColorStop(0, 'rgba(34, 211, 238, 0.44)');
        areaGrad.addColorStop(0.45, 'rgba(56, 189, 248, 0.24)');
        areaGrad.addColorStop(0.8, 'rgba(139, 92, 246, 0.14)');
        areaGrad.addColorStop(1, 'rgba(15, 23, 42, 0.02)');
        specCtx.fillStyle = areaGrad;
        specCtx.fill();
        specCtx.restore();

        // Crisp Glowing FFT Spectrum Rim Curve
        specCtx.save();
        const lineGrad = specCtx.createLinearGradient(padLeft, 0, padLeft + plotW, 0);
        lineGrad.addColorStop(0, '#38bdf8');
        lineGrad.addColorStop(0.42, '#22d3ee');
        lineGrad.addColorStop(0.75, '#a78bfa');
        lineGrad.addColorStop(1, '#c084fc');

        specCtx.strokeStyle = lineGrad;
        specCtx.lineWidth = 2.15;
        specCtx.shadowColor = 'rgba(34, 211, 238, 0.82)';
        specCtx.shadowBlur = 12;
        specCtx.beginPath();
        let moved = false;
        for (let k = 1; k <= maxBin; k += stride) {
          const hz = k * binHz;
          const x = padLeft + (hz / maxDisplayHz) * plotW;
          const norm = Math.max(0, Math.min(1, (smoothed[k] - MIN_DB) / dbRange));
          const y = padTop + (1 - norm * reveal) * plotH;
          if (!moved) {
            specCtx.moveTo(x, y);
            moved = true;
          } else {
            specCtx.lineTo(x, y);
          }
        }
        specCtx.stroke();
        specCtx.restore();

        // Highlight Detected Dominant Frequency Peaks on the Spectrum
        for (let pIdx = 0; pIdx < framePeaksOnCanvas.length; pIdx++) {
          const pk = framePeaksOnCanvas[pIdx];
          if (pk.frequencyHz > maxDisplayHz) continue;
          const px = padLeft + (pk.frequencyHz / maxDisplayHz) * plotW;
          const normY = Math.max(0, Math.min(1, (pk.magnitudeDb - MIN_DB) / dbRange));
          const py = padTop + (1 - normY * reveal) * plotH;
          const isDom = pIdx === 0;

          specCtx.save();
          // Vertical peak guide stem
          specCtx.strokeStyle = isDom
            ? 'rgba(253, 224, 115, 0.55)'
            : 'rgba(103, 232, 249, 0.34)';
          specCtx.lineWidth = isDom ? 1.4 : 1;
          specCtx.setLineDash([3, 3]);
          specCtx.beginPath();
          specCtx.moveTo(px, py + 4);
          specCtx.lineTo(px, padTop + plotH);
          specCtx.stroke();
          specCtx.setLineDash([]);

          // Glowing peak marker node
          specCtx.shadowColor = isDom
            ? 'rgba(253, 224, 115, 0.95)'
            : 'rgba(34, 211, 238, 0.9)';
          specCtx.shadowBlur = isDom ? 14 : 9;
          specCtx.fillStyle = isDom ? '#fde073' : '#67e8f9';
          specCtx.beginPath();
          specCtx.arc(px, py, isDom ? 4.8 : 3.4, 0, Math.PI * 2);
          specCtx.fill();

          // Clean floating label for Dominant Peak (#1) — synced with Dominant Frequency, Peak Magnitude & Table #1
          if (isDom) {
            const label = `Peak ${formatFrequencyExactHz(pk.frequencyHz)} · ${pk.magnitudeDb.toFixed(1)} dB`;
            specCtx.shadowBlur = 0;
            specCtx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
            const lw = specCtx.measureText(label).width + 16;
            const lx = Math.min(
              padLeft + plotW - lw - 6,
              Math.max(padLeft + 6, px - lw / 2)
            );
            const ly = Math.max(padTop + 24, py - 30);
            specCtx.fillStyle = 'rgba(2, 6, 20, 0.94)';
            specCtx.strokeStyle = 'rgba(255, 215, 106, 0.85)';
            specCtx.lineWidth = 1;
            specCtx.beginPath();
            specCtx.roundRect(lx, ly, lw, 22, 6);
            specCtx.fill();
            specCtx.stroke();
            specCtx.fillStyle = '#FFD76A';
            specCtx.textAlign = 'center';
            specCtx.textBaseline = 'middle';
            specCtx.fillText(label, lx + lw / 2, ly + 11);
          }
          specCtx.restore();
        }

        // Interactive Frequency Cursor (Hovered or Pinned)
        if (activeCursorHz !== null && activeCursorHz >= 0 && activeCursorHz <= maxDisplayHz) {
          const cx = padLeft + (activeCursorHz / maxDisplayHz) * plotW;
          const kBin = Math.min(
            freqBins - 1,
            Math.max(0, Math.round(activeCursorHz / binHz))
          );
          const magDb = smoothed[kBin];
          const normY = Math.max(0, Math.min(1, (magDb - MIN_DB) / dbRange));
          const cy = padTop + (1 - normY * reveal) * plotH;
          const isPinnedOnly =
            hoverFreqHzRef.current === null && pinnedFreqHzRef.current !== null;

          specCtx.save();
          specCtx.strokeStyle = isPinnedOnly
            ? 'rgba(253, 224, 115, 0.85)'
            : 'rgba(186, 230, 253, 0.72)';
          specCtx.lineWidth = isPinnedOnly ? 1.5 : 1.15;
          specCtx.setLineDash(isPinnedOnly ? [] : [4, 4]);
          specCtx.beginPath();
          specCtx.moveTo(cx, padTop);
          specCtx.lineTo(cx, padTop + plotH);
          specCtx.stroke();

          // Horizontal magnitude crosshair
          specCtx.strokeStyle = 'rgba(186, 230, 253, 0.3)';
          specCtx.setLineDash([4, 4]);
          specCtx.beginPath();
          specCtx.moveTo(padLeft, cy);
          specCtx.lineTo(padLeft + plotW, cy);
          specCtx.stroke();
          specCtx.setLineDash([]);

          // Intersection dot
          specCtx.fillStyle = isPinnedOnly ? '#fde073' : '#e0f2fe';
          specCtx.shadowColor = isPinnedOnly
            ? 'rgba(253, 224, 115, 0.9)'
            : 'rgba(56, 189, 248, 0.95)';
          specCtx.shadowBlur = 10;
          specCtx.beginPath();
          specCtx.arc(cx, cy, 4.2, 0, Math.PI * 2);
          specCtx.fill();

          // Compact live cursor HUD badge
          const hudText = `${formatFrequencyExactHz(activeCursorHz)} · ${magDb.toFixed(1)} dB`;
          specCtx.shadowBlur = 0;
          specCtx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
          const hw = specCtx.measureText(hudText).width + 16;
          const hx =
            cx + 12 + hw < padLeft + plotW
              ? cx + 12
              : Math.max(padLeft + 6, cx - hw - 12);
          const hy = Math.min(padTop + plotH - 28, Math.max(padTop + 8, cy - 12));

          specCtx.fillStyle = 'rgba(2, 8, 24, 0.94)';
          specCtx.strokeStyle = isPinnedOnly
            ? 'rgba(253, 224, 115, 0.85)'
            : 'rgba(56, 189, 248, 0.78)';
          specCtx.lineWidth = 1;
          specCtx.beginPath();
          specCtx.roundRect(hx, hy, hw, 22, 6);
          specCtx.fill();
          specCtx.stroke();
          specCtx.fillStyle = isPinnedOnly ? '#FFD76A' : '#55E6FF';
          specCtx.textAlign = 'center';
          specCtx.textBaseline = 'middle';
          specCtx.fillText(hudText, hx + hw / 2, hy + 11);
          specCtx.restore();
        }

        specCtx.restore(); // End inner clip

        // Crisp outer plot border
        specCtx.save();
        const bGrad = specCtx.createLinearGradient(padLeft, padTop, padLeft + plotW, padTop);
        bGrad.addColorStop(0, 'rgba(56, 189, 248, 0.42)');
        bGrad.addColorStop(0.5, 'rgba(34, 211, 238, 0.35)');
        bGrad.addColorStop(1, 'rgba(139, 92, 246, 0.42)');
        specCtx.strokeStyle = bGrad;
        specCtx.lineWidth = 1.1;
        specCtx.beginPath();
        specCtx.roundRect(padLeft, padTop, plotW, plotH, 14);
        specCtx.stroke();
        specCtx.restore();

        // Y-axis Magnitude (dB) ticks & title (#C5D0E0)
        specCtx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
        specCtx.textAlign = 'right';
        specCtx.textBaseline = 'middle';
        specCtx.fillStyle = '#C5D0E0';
        for (const db of dbTicks) {
          const normY = (db - MIN_DB) / dbRange;
          const y = padTop + (1 - normY) * plotH;
          specCtx.fillText(`${db}`, padLeft - 10, y);
        }

        specCtx.save();
        specCtx.translate(16, padTop + plotH / 2);
        specCtx.rotate(-Math.PI / 2);
        specCtx.textAlign = 'center';
        specCtx.textBaseline = 'middle';
        specCtx.font = '600 12px "Plus Jakarta Sans", system-ui, sans-serif';
        specCtx.fillStyle = '#C5D0E0';
        specCtx.fillText('Magnitude (dB)', 0, 0);
        specCtx.restore();

        // X-axis Frequency (Hz) ticks & title (#C5D0E0)
        specCtx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
        specCtx.textAlign = 'center';
        specCtx.textBaseline = 'top';
        for (let hz = 0; hz <= maxDisplayHz + 1; hz += fStep) {
          const clampedHz = Math.min(maxDisplayHz, hz);
          const x = padLeft + (clampedHz / maxDisplayHz) * plotW;
          specCtx.strokeStyle = 'rgba(197, 208, 224, 0.42)';
          specCtx.lineWidth = 1;
          specCtx.beginPath();
          specCtx.moveTo(x, padTop + plotH);
          specCtx.lineTo(x, padTop + plotH + 5);
          specCtx.stroke();

          specCtx.fillStyle = '#C5D0E0';
          specCtx.fillText(formatAxisFreq(clampedHz), x, padTop + plotH + 8);
        }

        specCtx.font = '600 12px "Plus Jakarta Sans", system-ui, sans-serif';
        specCtx.fillStyle = '#C5D0E0';
        specCtx.textAlign = 'center';
        specCtx.textBaseline = 'bottom';
        specCtx.fillText('Frequency (Hz)', padLeft + plotW / 2, specH - 4);
      }

      // =====================================================================
      // CANVAS 2: REAL STFT SPECTROGRAM (Time sec vs. Frequency Hz + Intensity)
      // =====================================================================
      {
        const padLeft = stftW < 520 ? 52 : STFT_PAD_LEFT;
        const padRight = stftW < 520 ? 48 : STFT_PAD_RIGHT;
        const padTop = STFT_PAD_TOP;
        const padBottom = STFT_PAD_BOTTOM;
        const plotW = Math.max(80, stftW - padLeft - padRight);
        const plotH = Math.max(100, stftH - padTop - padBottom);

        stftCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        stftCtx.clearRect(0, 0, stftW, stftH);

        // Dark navy base
        stftCtx.fillStyle = '#03081a';
        stftCtx.beginPath();
        stftCtx.roundRect(padLeft, padTop, plotW, plotH, 14);
        stftCtx.fill();

        stftCtx.save();
        stftCtx.beginPath();
        stftCtx.roundRect(padLeft + 1, padTop + 1, plotW - 2, plotH - 2, 13);
        stftCtx.clip();

        // Draw pre-computed real STFT spectrogram bitmap smoothly scaled into plot area
        const bmp = stftBitmapRef.current;
        if (bmp) {
          stftCtx.imageSmoothingEnabled = true;
          stftCtx.imageSmoothingQuality = 'high';
          const revealW = Math.max(1, plotW * reveal);
          stftCtx.drawImage(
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

        // Subtle coordinate overlay gridlines
        const fStepY = chooseFreqStep(maxDisplayHz, plotH * 1.45);
        for (let hz = fStepY; hz < maxDisplayHz; hz += fStepY) {
          const y = padTop + (1 - hz / maxDisplayHz) * plotH;
          stftCtx.save();
          stftCtx.strokeStyle = 'rgba(224, 242, 254, 0.14)';
          stftCtx.lineWidth = 1;
          stftCtx.setLineDash([3, 6]);
          stftCtx.beginPath();
          stftCtx.moveTo(padLeft, y);
          stftCtx.lineTo(padLeft + plotW, y);
          stftCtx.stroke();
          stftCtx.restore();
        }

        const tStep = chooseTimeStep(Math.max(0.1, duration), plotW);
        for (let t = tStep; t < duration; t += tStep) {
          const x = padLeft + (t / Math.max(0.01, duration)) * plotW;
          stftCtx.save();
          stftCtx.strokeStyle = 'rgba(224, 242, 254, 0.12)';
          stftCtx.lineWidth = 1;
          stftCtx.setLineDash([3, 6]);
          stftCtx.beginPath();
          stftCtx.moveTo(x, padTop);
          stftCtx.lineTo(x, padTop + plotH);
          stftCtx.stroke();
          stftCtx.restore();
        }

        // Shared horizontal frequency cursor guide line across spectrogram
        if (activeCursorHz !== null && activeCursorHz >= 0 && activeCursorHz <= maxDisplayHz) {
          const fy = padTop + (1 - activeCursorHz / maxDisplayHz) * plotH;
          stftCtx.save();
          stftCtx.strokeStyle =
            hoverFreqHzRef.current === null && pinnedFreqHzRef.current !== null
              ? 'rgba(253, 224, 115, 0.82)'
              : 'rgba(186, 230, 253, 0.65)';
          stftCtx.lineWidth = 1.25;
          stftCtx.setLineDash([5, 4]);
          stftCtx.beginPath();
          stftCtx.moveTo(padLeft, fy);
          stftCtx.lineTo(padLeft + plotW, fy);
          stftCtx.stroke();
          stftCtx.restore();
        }

        // Hover vertical time crosshair on spectrogram
        if (hoverTimeSecRef.current !== null && duration > 0) {
          const hx =
            padLeft +
            Math.max(0, Math.min(1, hoverTimeSecRef.current / duration)) * plotW;
          stftCtx.save();
          stftCtx.strokeStyle = 'rgba(186, 230, 253, 0.52)';
          stftCtx.lineWidth = 1;
          stftCtx.setLineDash([4, 4]);
          stftCtx.beginPath();
          stftCtx.moveTo(hx, padTop);
          stftCtx.lineTo(hx, padTop + plotH);
          stftCtx.stroke();
          stftCtx.restore();
        }

        // Synchronized Playback Time Cursor on Spectrogram
        if (duration > 0) {
          const playFrac = Math.max(0, Math.min(1, curTime / duration));
          const px = padLeft + playFrac * plotW;

          if (playing || playFrac > 0.002) {
            const trailW = Math.min(px - padLeft, 36);
            if (trailW > 2) {
              const tGrad = stftCtx.createLinearGradient(px - trailW, 0, px, 0);
              tGrad.addColorStop(0, 'rgba(34, 211, 238, 0)');
              tGrad.addColorStop(1, 'rgba(253, 224, 115, 0.28)');
              stftCtx.fillStyle = tGrad;
              stftCtx.fillRect(px - trailW, padTop, trailW, plotH);
            }
          }

          stftCtx.save();
          stftCtx.strokeStyle = '#fde073';
          stftCtx.lineWidth = playing ? 2.2 : 1.75;
          stftCtx.shadowColor = 'rgba(253, 224, 115, 0.95)';
          stftCtx.shadowBlur = playing ? 14 : 8;
          stftCtx.beginPath();
          stftCtx.moveTo(px, padTop);
          stftCtx.lineTo(px, padTop + plotH);
          stftCtx.stroke();

          // Top marker triangle
          stftCtx.fillStyle = '#FFD76A';
          stftCtx.beginPath();
          stftCtx.moveTo(px, padTop + 9);
          stftCtx.lineTo(px - 5, padTop + 1);
          stftCtx.lineTo(px + 5, padTop + 1);
          stftCtx.closePath();
          stftCtx.fill();

          // Live synchronized playback time badge on the spectrogram cursor
          const timeBadge = formatTimeSec(curTime);
          stftCtx.shadowBlur = 0;
          stftCtx.font = '600 10.5px "JetBrains Mono", ui-monospace, monospace';
          const tw = stftCtx.measureText(timeBadge).width + 12;
          const tx = Math.min(
            padLeft + plotW - tw - 4,
            Math.max(padLeft + 4, px - tw / 2)
          );
          const ty = padTop + 12;
          stftCtx.fillStyle = 'rgba(2, 6, 20, 0.92)';
          stftCtx.strokeStyle = 'rgba(255, 215, 106, 0.78)';
          stftCtx.lineWidth = 1;
          stftCtx.beginPath();
          stftCtx.roundRect(tx, ty, tw, 18, 5);
          stftCtx.fill();
          stftCtx.stroke();
          stftCtx.fillStyle = '#FFD76A';
          stftCtx.textAlign = 'center';
          stftCtx.textBaseline = 'middle';
          stftCtx.fillText(timeBadge, tx + tw / 2, ty + 9);
          stftCtx.restore();
        }

        stftCtx.restore(); // End inner clip

        // Outer border
        stftCtx.save();
        const sbGrad = stftCtx.createLinearGradient(padLeft, padTop, padLeft + plotW, padTop);
        sbGrad.addColorStop(0, 'rgba(34, 211, 238, 0.42)');
        sbGrad.addColorStop(0.55, 'rgba(139, 92, 246, 0.38)');
        sbGrad.addColorStop(1, 'rgba(253, 224, 115, 0.35)');
        stftCtx.strokeStyle = sbGrad;
        stftCtx.lineWidth = 1.1;
        stftCtx.beginPath();
        stftCtx.roundRect(padLeft, padTop, plotW, plotH, 14);
        stftCtx.stroke();
        stftCtx.restore();

        // Right-side Signal Intensity Color Scale Legend matching exact real dBFS calibration
        const specCeilDb = Math.min(MAX_DB, Math.max(-40, Math.ceil(analysis.peakDb / 5) * 5));
        const specFloorDb = Math.max(MIN_DB, specCeilDb - 65);
        const specMidDb = Math.round((specCeilDb + specFloorDb) / 2);

        const barX = padLeft + plotW + 14;
        const barW = 10;
        const barGrad = stftCtx.createLinearGradient(0, padTop + plotH, 0, padTop);
        barGrad.addColorStop(0.0, 'rgb(3, 8, 26)');
        barGrad.addColorStop(0.2, 'rgb(16, 42, 118)');
        barGrad.addColorStop(0.42, 'rgb(37, 99, 235)');
        barGrad.addColorStop(0.64, 'rgb(34, 211, 238)');
        barGrad.addColorStop(0.84, 'rgb(155, 92, 246)');
        barGrad.addColorStop(1.0, 'rgb(253, 224, 115)');
        stftCtx.fillStyle = barGrad;
        stftCtx.beginPath();
        stftCtx.roundRect(barX, padTop, barW, plotH, 5);
        stftCtx.fill();
        stftCtx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
        stftCtx.lineWidth = 1;
        stftCtx.stroke();

        stftCtx.font = '500 10.5px "JetBrains Mono", ui-monospace, monospace';
        stftCtx.fillStyle = '#C5D0E0';
        stftCtx.textAlign = 'left';
        stftCtx.textBaseline = 'top';
        stftCtx.fillText(`${specCeilDb} dB`, barX + barW + 5, padTop);
        stftCtx.textBaseline = 'middle';
        stftCtx.fillStyle = '#8999B0';
        stftCtx.fillText(`${specMidDb}`, barX + barW + 5, padTop + plotH / 2);
        stftCtx.textBaseline = 'bottom';
        stftCtx.fillText(`${specFloorDb}`, barX + barW + 5, padTop + plotH);

        // Y-axis Frequency (Hz) labels & title (#C5D0E0)
        stftCtx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
        stftCtx.textAlign = 'right';
        stftCtx.textBaseline = 'middle';
        stftCtx.fillStyle = '#C5D0E0';
        for (let hz = 0; hz <= maxDisplayHz + 1; hz += fStepY) {
          const clampedHz = Math.min(maxDisplayHz, hz);
          const y = padTop + (1 - clampedHz / maxDisplayHz) * plotH;
          stftCtx.fillText(formatAxisFreq(clampedHz), padLeft - 10, y);
        }

        stftCtx.save();
        stftCtx.translate(16, padTop + plotH / 2);
        stftCtx.rotate(-Math.PI / 2);
        stftCtx.textAlign = 'center';
        stftCtx.textBaseline = 'middle';
        stftCtx.font = '600 12px "Plus Jakarta Sans", system-ui, sans-serif';
        stftCtx.fillStyle = '#C5D0E0';
        stftCtx.fillText('Frequency (Hz)', 0, 0);
        stftCtx.restore();

        // X-axis Time (seconds) ticks & title (#C5D0E0)
        const decimals = tStep < 0.25 ? 2 : tStep < 1 ? 1 : 0;
        stftCtx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
        stftCtx.textAlign = 'center';
        stftCtx.textBaseline = 'top';
        for (let t = 0; t <= duration + tStep * 0.001; t += tStep) {
          const clampedT = Math.min(duration, t);
          const x = padLeft + (clampedT / Math.max(0.01, duration)) * plotW;
          stftCtx.strokeStyle = 'rgba(197, 208, 224, 0.42)';
          stftCtx.lineWidth = 1;
          stftCtx.beginPath();
          stftCtx.moveTo(x, padTop + plotH);
          stftCtx.lineTo(x, padTop + plotH + 5);
          stftCtx.stroke();

          stftCtx.fillStyle = '#C5D0E0';
          stftCtx.fillText(`${clampedT.toFixed(decimals)}s`, x, padTop + plotH + 8);
        }

        stftCtx.font = '600 12px "Plus Jakarta Sans", system-ui, sans-serif';
        stftCtx.fillStyle = '#C5D0E0';
        stftCtx.textAlign = 'center';
        stftCtx.textBaseline = 'bottom';
        stftCtx.fillText('Time (seconds)', padLeft + plotW / 2, stftH - 4);
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [analysis, maxDisplayHz, spectrumSize, stftSize, sampleRealFrameSpectrum]);

  // --- Interactive Pointer Handlers for FFT Frequency Spectrum ---
  const getSpectrumCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = spectrumCanvasRef.current;
    if (!canvas || !analysis) return null;
    const rect = canvas.getBoundingClientRect();
    const padLeft = rect.width < 520 ? 52 : SPEC_PAD_LEFT;
    const padRight = rect.width < 520 ? 16 : SPEC_PAD_RIGHT;
    const plotW = Math.max(80, rect.width - padLeft - padRight);
    const localX = e.clientX - rect.left;
    if (localX < padLeft || localX > padLeft + plotW) return null;

    const fracX = (localX - padLeft) / plotW;
    const freqHz = fracX * maxDisplayHz;
    const binHz = analysis.sampleRate / analysis.fftSize;
    const binIdx = Math.min(
      analysis.freqBins - 1,
      Math.max(0, Math.round(freqHz / binHz))
    );
    const currentSpec = smoothedSpectrumRef.current ?? analysis.globalSpectrumDb;
    return {
      frequencyHz: freqHz,
      magnitudeDb: currentSpec[binIdx],
    };
  };

  const handleSpectrumPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const info = getSpectrumCoords(e);
    if (info) {
      hoverFreqHzRef.current = info.frequencyHz;
      setSpectrumHover(info);
    } else {
      hoverFreqHzRef.current = null;
      setSpectrumHover(null);
    }
  };

  const handleSpectrumPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const info = getSpectrumCoords(e);
    if (!info) return;
    setPinnedFreqHz(info.frequencyHz);
    pinnedFreqHzRef.current = info.frequencyHz;
  };

  // --- Interactive Pointer Handlers for STFT Spectrogram (Hover Inspect + Click/Drag Seek) ---
  const getSpectrogramCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = stftCanvasRef.current;
    if (!canvas || !analysis || effectiveDuration <= 0) return null;
    const rect = canvas.getBoundingClientRect();
    const padLeft = rect.width < 520 ? 52 : STFT_PAD_LEFT;
    const padRight = rect.width < 520 ? 48 : STFT_PAD_RIGHT;
    const padTop = STFT_PAD_TOP;
    const padBottom = STFT_PAD_BOTTOM;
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
    const fracY = 1 - (localY - padTop) / plotH;
    const timeSec = fracX * effectiveDuration;
    const freqHz = fracY * maxDisplayHz;

    const frameIdx = Math.min(
      analysis.frameCount - 1,
      Math.max(0, Math.round(fracX * (analysis.frameCount - 1)))
    );
    const binHz = analysis.sampleRate / analysis.fftSize;
    const binIdx = Math.min(
      analysis.freqBins - 1,
      Math.max(0, Math.round(freqHz / binHz))
    );
    const magDb = analysis.stftDb[frameIdx * analysis.freqBins + binIdx];

    return { timeSec, frequencyHz: freqHz, magnitudeDb: magDb };
  };

  const seekAudioTime = (timeSec: number) => {
    const clamped = Math.max(0, Math.min(effectiveDuration, timeSec));
    if (audioElRef.current) {
      audioElRef.current.currentTime = clamped;
    }
    currentTimeRef.current = clamped;
    setCurrentTime(clamped);

    if (analysis) {
      const snap = new Float32Array(analysis.freqBins);
      if (
        isPlayingRef.current ||
        (clamped > 0.01 && clamped < Math.max(0, effectiveDuration - 0.04))
      ) {
        sampleRealFrameSpectrum(clamped, snap);
      } else {
        snap.set(analysis.globalSpectrumDb);
      }
      smoothedSpectrumRef.current = snap;
      const peaks = detectSpectralPeaks(
        snap,
        analysis.sampleRate,
        analysis.fftSize,
        maxDisplayHz,
        5
      );
      syncedPeaksRef.current = peaks;
      setLivePeaks(peaks);
      setLiveBands(
        computeFrequencyBandsFromDb(
          snap,
          analysis.sampleRate,
          analysis.fftSize,
          maxDisplayHz
        )
      );
    }
  };

  const handleStftPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const info = getSpectrogramCoords(e);
    if (!info) return;
    isSeekingStftRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekAudioTime(info.timeSec);
  };

  const handleStftPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const info = getSpectrogramCoords(e);
    if (info) {
      hoverTimeSecRef.current = info.timeSec;
      hoverFreqHzRef.current = info.frequencyHz;
      setSpectrogramHover(info);
      if (isSeekingStftRef.current) {
        seekAudioTime(info.timeSec);
      }
      return;
    }

    // While actively dragging, clamp horizontal position to plot edges so seeking to 0s or end stays smooth
    if (isSeekingStftRef.current && stftCanvasRef.current && effectiveDuration > 0) {
      const rect = stftCanvasRef.current.getBoundingClientRect();
      const padLeft = rect.width < 520 ? 52 : STFT_PAD_LEFT;
      const padRight = rect.width < 520 ? 48 : STFT_PAD_RIGHT;
      const plotW = Math.max(80, rect.width - padLeft - padRight);
      const fracX = Math.max(0, Math.min(1, (e.clientX - rect.left - padLeft) / plotW));
      seekAudioTime(fracX * effectiveDuration);
      return;
    }

    hoverTimeSecRef.current = null;
    hoverFreqHzRef.current = null;
    setSpectrogramHover(null);
  };

  const handleStftPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isSeekingStftRef.current) {
      isSeekingStftRef.current = false;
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
      const startSnap = new Float32Array(analysis.freqBins);
      sampleRealFrameSpectrum(0, startSnap);
      smoothedSpectrumRef.current = startSnap;
      const startPeaks = detectSpectralPeaks(
        startSnap,
        analysis.sampleRate,
        analysis.fftSize,
        maxDisplayHz,
        5
      );
      syncedPeaksRef.current = startPeaks;
      setLivePeaks(startPeaks);
      setLiveBands(
        computeFrequencyBandsFromDb(
          startSnap,
          analysis.sampleRate,
          analysis.fftSize,
          maxDisplayHz
        )
      );
      await el.play();
      setIsPlaying(true);
    } catch {
      setAnalysisError('Unable to replay audio in this browser.');
    }
  };

  const handleResetAnalysis = () => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
    setIsPlaying(false);
    currentTimeRef.current = 0;
    setCurrentTime(0);
    setPinnedFreqHz(null);
    pinnedFreqHzRef.current = null;
    setSpectrumHover(null);
    setSpectrogramHover(null);
    hoverFreqHzRef.current = null;
    hoverTimeSecRef.current = null;
    setFreqRangeMode('voice');
    entranceStartRef.current = performance.now();

    if (analysis) {
      const resetMaxHz = Math.min(analysis.nyquistHz, 8000);
      smoothedSpectrumRef.current = new Float32Array(analysis.globalSpectrumDb);
      const resetPeaks = detectSpectralPeaks(
        analysis.globalSpectrumDb,
        analysis.sampleRate,
        analysis.fftSize,
        resetMaxHz,
        5
      );
      const resetBands = computeFrequencyBandsFromDb(
        analysis.globalSpectrumDb,
        analysis.sampleRate,
        analysis.fftSize,
        resetMaxHz
      );
      syncedPeaksRef.current = resetPeaks;
      setLivePeaks(resetPeaks);
      setLiveBands(resetBands);
    }

    if (audio && (analysisError || !analysis)) {
      setAnalysisRevision((r) => r + 1);
    }
  };

  const dominantPeak = livePeaks[0] ?? null;
  const displayedBands = liveBands.length === 3 ? liveBands : analysis?.globalBands ?? [];

  // Compute pinned frequency cursor magnitude for clean readout
  const pinnedCursorDb = useMemo(() => {
    if (pinnedFreqHz === null || !analysis) return null;
    const binHz = analysis.sampleRate / analysis.fftSize;
    const k = Math.min(
      analysis.freqBins - 1,
      Math.max(0, Math.round(pinnedFreqHz / binHz))
    );
    const src = smoothedSpectrumRef.current ?? analysis.globalSpectrumDb;
    return src[k];
  }, [pinnedFreqHz, analysis, currentTime]);

  return (
    <section
      id="frequency-spectrogram-section"
      aria-labelledby="frequency-spectrogram-heading"
      className="relative z-20 w-full pt-6 pb-28 sm:pt-8 sm:pb-32"
    >
      {/* Ambient Deep Navy, Cyan & Violet Atmospheric Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="absolute top-12 left-[6%] w-[44vw] h-[48vh] rounded-full bg-[radial-gradient(circle,rgba(34,211,238,0.18)_0%,rgba(37,99,235,0.1)_45%,transparent_72%)]" />
        <div className="absolute bottom-12 right-[6%] w-[44vw] h-[48vh] rounded-full bg-[radial-gradient(circle,rgba(139,92,246,0.22)_0%,rgba(56,189,248,0.08)_46%,transparent_72%)]" />
      </div>

      <div className="relative z-10 max-w-[1260px] mx-auto px-5 sm:px-8">
        {/* Animated Topic-Visual Section Header */}
        <SectionVisualHeader
          badgeLabel="Frequency Lab"
          categoryLabel="Frequency-Domain Signal Analysis"
          headingId="frequency-spectrogram-heading"
          title="Frequency & Spectrogram Analysis"
          description="Inspect the real FFT frequency spectrum and time-varying STFT spectrogram of your voice—highlighting dominant harmonic peaks and measured Low, Mid, and High band energy."
          topic="frequency"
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
            currentTimeRef.current = effectiveDuration;
            setCurrentTime(effectiveDuration);
            if (analysis) {
              smoothedSpectrumRef.current = new Float32Array(analysis.globalSpectrumDb);
              const endPeaks = detectSpectralPeaks(
                analysis.globalSpectrumDb,
                analysis.sampleRate,
                analysis.fftSize,
                maxDisplayHz,
                5
              );
              const endBands = computeFrequencyBandsFromDb(
                analysis.globalSpectrumDb,
                analysis.sampleRate,
                analysis.fftSize,
                maxDisplayHz
              );
              syncedPeaksRef.current = endPeaks;
              setLivePeaks(endPeaks);
              setLiveBands(endBands);
            }
          }}
        />

        {/* Main Single-Elevation Glassmorphism Analysis Stage */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          className="ref-glass-card rounded-3xl p-5 sm:p-7 lg:p-8 space-y-8"
        >
          {/* Empty State when no audio is selected in Section 1 */}
          {!audio ? (
            <div className="rounded-2xl border border-dashed border-cyan-400/30 bg-[#03081a]/75 px-6 py-16 flex flex-col items-center justify-center text-center">
              <div className="h-14 w-14 rounded-2xl border border-cyan-400/35 bg-gradient-to-b from-cyan-500/20 to-violet-500/20 flex items-center justify-center shadow-[0_0_28px_-4px_rgba(34,211,238,0.45)] mb-4">
                <Activity className="w-7 h-7 text-cyan-300" />
              </div>

              <h3 className="text-lg sm:text-xl font-semibold text-[#FFFFFF]">
                Please record or upload audio first.
              </h3>
              <p className="mt-2 text-sm sm:text-[15px] text-[#B8C4D6] max-w-md leading-relaxed">
                Record your voice or upload an MP3, WAV, or WebM file in Section 1
                to run real FFT spectrum analysis and generate its STFT spectrogram.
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
              {/* Clean Unboxed Audio & FFT Telemetry Header Bar */}
              <div className="pb-5 border-b border-blue-400/15 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-[#8999B0] min-w-0">
                  <span
                    title={audio.name}
                    className="font-semibold text-[#FFFFFF] truncate max-w-[280px] sm:max-w-[360px]"
                  >
                    {audio.name}
                  </span>
                  <span aria-hidden="true" className="text-[#8999B0]/60">
                    ·
                  </span>
                  <span className="font-mono text-xs sm:text-sm font-medium text-[#55E6FF] tabular-nums">
                    {analysis
                      ? `${analysis.sampleRate.toLocaleString()} Hz`
                      : isAnalyzing
                        ? 'Analyzing…'
                        : '—'}
                  </span>
                  <span aria-hidden="true" className="text-[#8999B0]/60">
                    ·
                  </span>
                  <span className="font-mono text-xs sm:text-sm text-[#8999B0] tabular-nums">
                    FFT {analysis ? `${analysis.fftSize} pts` : '2048 pts'}
                  </span>
                  <span aria-hidden="true" className="text-[#8999B0]/60">
                    ·
                  </span>
                  <span className="font-mono text-xs sm:text-sm text-[#8999B0] tabular-nums">
                    {formatTimeSec(effectiveDuration)}
                  </span>
                </div>

                {/* Frequency Axis Span Selector (Functional Segmented Control) */}
                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <div
                    role="group"
                    aria-label="Frequency display range"
                    className="inline-flex items-center rounded-full border border-blue-400/30 bg-[#050d24]/90 p-1"
                  >
                    <button
                      type="button"
                      onClick={() => setFreqRangeMode('voice')}
                      className={`h-8 px-3.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        freqRangeMode === 'voice'
                          ? 'bg-sky-500/25 text-cyan-100 border border-cyan-400/45'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      0 – 8 kHz Voice
                    </button>
                    <button
                      type="button"
                      onClick={() => setFreqRangeMode('full')}
                      className={`h-8 px-3.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        freqRangeMode === 'full'
                          ? 'bg-violet-500/25 text-violet-100 border border-violet-400/45'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Full Nyquist
                    </button>
                  </div>
                </div>
              </div>

              {/* Error State if Audio Decoding Fails */}
              {analysisError ? (
                <div
                  role="alert"
                  className="rounded-2xl border border-rose-400/45 bg-rose-950/50 p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-rose-300 shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-base font-semibold text-rose-100">
                        Frequency Analysis Error
                      </h3>
                      <p className="mt-1 text-sm text-rose-200/90">
                        {analysisError}
                      </p>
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
                  {/* ===========================================================
                      1. FFT FREQUENCY SPECTRUM GRAPH (Frequency Hz vs Magnitude dB)
                     =========================================================== */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-3 px-0.5">
                      <div>
                        <h3 className="text-lg sm:text-xl font-semibold text-[#B9EFFF] tracking-[0.01em]">
                          FFT Frequency Spectrum
                        </h3>
                        <p className="mt-0.5 text-xs sm:text-sm text-[#B8C4D6]">
                          Hover to inspect exact frequency and magnitude; click to pin
                          the frequency cursor across both graphs.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 font-mono text-xs sm:text-sm tabular-nums">
                        {spectrumHover ? (
                          <span className="text-[#8999B0]">
                            Hover:{' '}
                            <strong className="text-[#55E6FF] font-semibold">
                              {formatFrequencyExactHz(spectrumHover.frequencyHz)}
                            </strong>{' '}
                            <span className="text-[#8999B0]/70">·</span>{' '}
                            <strong className="text-[#55E6FF] font-semibold">
                              {spectrumHover.magnitudeDb.toFixed(1)} dB
                            </strong>
                          </span>
                        ) : pinnedFreqHz !== null && pinnedCursorDb !== null ? (
                          <span className="inline-flex items-center gap-2 text-[#FFD76A] font-medium">
                            <Crosshair className="w-3.5 h-3.5" />
                            <span>
                              Cursor: {formatFrequencyExactHz(pinnedFreqHz)} ·{' '}
                              {pinnedCursorDb.toFixed(1)} dB
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setPinnedFreqHz(null);
                                pinnedFreqHzRef.current = null;
                              }}
                              aria-label="Clear pinned frequency cursor"
                              className="p-0.5 text-[#C5D0E0] hover:text-[#FFFFFF] cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </span>
                        ) : (
                          <span className="text-[#8999B0]">
                            Mode:{' '}
                            <strong className="text-[#B9EFFF] font-medium">
                              {isPlaying ? 'Live Playback FFT' : 'Full-Signal FFT'}
                            </strong>
                          </span>
                        )}
                      </div>
                    </div>

                    <div
                      ref={spectrumContainerRef}
                      className="relative w-full h-[380px] sm:h-[440px] lg:h-[500px] rounded-2xl border border-cyan-400/25 bg-[#01040f] shadow-[0_28px_70px_-24px_rgba(0,0,0,0.98),0_0_40px_-18px_rgba(34,211,238,0.35)] overflow-hidden"
                    >
                      {isAnalyzing ? (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-[#B9EFFF]">
                          <Loader2 className="w-7 h-7 animate-spin text-[#55E6FF]" />
                          <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#B9EFFF]">
                            Computing Real FFT &amp; STFT Matrices…
                          </p>
                        </div>
                      ) : (
                        <canvas
                          ref={spectrumCanvasRef}
                          onPointerMove={handleSpectrumPointerMove}
                          onPointerDown={handleSpectrumPointerDown}
                          onPointerLeave={() => {
                            hoverFreqHzRef.current = null;
                            setSpectrumHover(null);
                          }}
                          className="w-full h-full block cursor-crosshair touch-none"
                          aria-label="Interactive FFT frequency spectrum graph showing magnitude in decibels versus frequency in hertz"
                        />
                      )}
                    </div>
                  </div>

                  {/* ===========================================================
                      2. REAL STFT SPECTROGRAM VISUALIZATION (Time vs Frequency)
                     =========================================================== */}
                  <div className="space-y-3 pt-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-3 px-0.5">
                      <div>
                        <h3 className="text-lg sm:text-xl font-semibold text-[#B9EFFF] tracking-[0.01em]">
                          STFT Spectrogram
                        </h3>
                        <p className="mt-0.5 text-xs sm:text-sm text-[#B8C4D6]">
                          Time-frequency evolution from real Short-Time Fourier
                          Transform frames. Click or drag to seek playback.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 font-mono text-xs sm:text-sm tabular-nums">
                        {spectrogramHover ? (
                          <span className="text-[#8999B0]">
                            <span className="text-[#C5D0E0]">
                              {formatTimeSec(spectrogramHover.timeSec)}
                            </span>{' '}
                            <span className="text-[#8999B0]/70">·</span>{' '}
                            <strong className="text-[#55E6FF] font-semibold">
                              {formatFrequencyExactHz(spectrogramHover.frequencyHz)}
                            </strong>{' '}
                            <span className="text-[#8999B0]/70">·</span>{' '}
                            <strong className="text-[#FFD76A] font-semibold">
                              {spectrogramHover.magnitudeDb.toFixed(1)} dB
                            </strong>
                          </span>
                        ) : (
                          <span className="text-[#8999B0]">
                            Time:{' '}
                            <strong className="text-[#FFD76A] font-semibold">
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
                      ref={stftContainerRef}
                      className="relative w-full h-[285px] sm:h-[330px] lg:h-[365px] rounded-2xl border border-violet-400/25 bg-[#020616]/95 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.95),0_0_36px_-18px_rgba(139,92,246,0.32)] overflow-hidden"
                    >
                      {isAnalyzing ? (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-[#B9EFFF]">
                          <Loader2 className="w-7 h-7 animate-spin text-[#55E6FF]" />
                          <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#B9EFFF]">
                            Generating Time-Frequency Spectrogram…
                          </p>
                        </div>
                      ) : (
                        <canvas
                          ref={stftCanvasRef}
                          onPointerDown={handleStftPointerDown}
                          onPointerMove={handleStftPointerMove}
                          onPointerUp={handleStftPointerUp}
                          onPointerLeave={() => {
                            isSeekingStftRef.current = false;
                            hoverTimeSecRef.current = null;
                            hoverFreqHzRef.current = null;
                            setSpectrogramHover(null);
                          }}
                          className="w-full h-full block cursor-crosshair touch-none"
                          aria-label="Real STFT spectrogram displaying frequency evolution over time with signal intensity colors"
                        />
                      )}
                    </div>
                  </div>

                  {/* ===========================================================
                      3. FREQUENCY PEAK DETECTION & 4. FREQUENCY BAND ANALYSIS
                         Clean Two-Column Responsive Layout (No Card Clutter)
                     =========================================================== */}
                  <div className="pt-6 border-t border-blue-400/15 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10">
                    {/* Left Column (7 cols): Frequency Peak Detection */}
                    <div className="lg:col-span-7 space-y-5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="text-lg sm:text-xl font-semibold text-[#B9EFFF] tracking-[0.01em]">
                          Frequency Peak Detection
                        </h3>
                        <span className="font-mono text-xs text-[#8999B0]">
                          Click a peak to move frequency cursor
                        </span>
                      </div>

                      {/* Dominant Frequency Highlight */}
                      <div className="pb-5 border-b border-blue-400/15 flex flex-wrap items-end justify-between gap-4">
                        <div>
                          <span className="block text-xs sm:text-sm font-medium text-[#8999B0]">
                            Dominant Frequency
                          </span>
                          <div className="mt-1 flex items-baseline gap-2.5">
                            <span className="font-mono text-3xl sm:text-4xl font-semibold text-[#FFD76A] tabular-nums">
                              {dominantPeak
                                ? Math.round(dominantPeak.frequencyHz).toLocaleString()
                                : '—'}
                            </span>
                            <span className="font-mono text-sm sm:text-base font-medium text-[#C5D0E0]">
                              Hz
                            </span>
                            {dominantPeak && dominantPeak.frequencyHz >= 1000 && (
                              <span className="font-mono text-xs text-[#8999B0] tabular-nums">
                                ({formatFrequencyHz(dominantPeak.frequencyHz)})
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="text-left sm:text-right">
                          <span className="block text-xs sm:text-sm font-medium text-[#8999B0]">
                            Peak Magnitude
                          </span>
                          <span className="mt-1 block font-mono text-2xl sm:text-3xl font-semibold text-[#55E6FF] tabular-nums">
                            {dominantPeak
                              ? `${dominantPeak.magnitudeDb.toFixed(1)} dB`
                              : '—'}
                          </span>
                        </div>
                      </div>

                      {/* Strongest Frequency Peaks List */}
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-12 text-xs font-mono font-medium text-[#8999B0] pb-1">
                          <span className="col-span-2">Rank</span>
                          <span className="col-span-4">Frequency (Hz)</span>
                          <span className="col-span-3">Magnitude</span>
                          <span className="col-span-3 text-right">Strength</span>
                        </div>

                        {livePeaks.length === 0 ? (
                          <p className="text-sm text-[#B8C4D6] py-3">
                            {isAnalyzing
                              ? 'Detecting spectral peaks…'
                              : 'No prominent peaks detected above the noise floor.'}
                          </p>
                        ) : (
                          livePeaks.map((peak) => {
                            const isSelected =
                              pinnedFreqHz !== null &&
                              Math.abs(pinnedFreqHz - peak.frequencyHz) < 35;
                            return (
                              <button
                                key={`${peak.rank}-${Math.round(peak.frequencyHz)}`}
                                type="button"
                                onClick={() => {
                                  if (
                                    peak.frequencyHz > maxDisplayHz &&
                                    freqRangeMode === 'voice'
                                  ) {
                                    setFreqRangeMode('full');
                                  }
                                  setPinnedFreqHz(peak.frequencyHz);
                                  pinnedFreqHzRef.current = peak.frequencyHz;
                                }}
                                className={`w-full grid grid-cols-12 items-center py-2.5 px-3 rounded-xl text-left transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'bg-sky-500/15 border border-cyan-400/45'
                                    : 'bg-[#040a20]/60 border border-blue-400/10 hover:border-cyan-400/35 hover:bg-blue-950/45'
                                }`}
                              >
                                <span
                                  className={`col-span-2 font-mono text-sm font-semibold tabular-nums ${
                                    peak.rank === 1
                                      ? 'text-[#FFD76A]'
                                      : 'text-[#8999B0]'
                                  }`}
                                >
                                  #{peak.rank}
                                </span>
                                <span
                                  className={`col-span-4 font-mono text-sm sm:text-base font-semibold tabular-nums ${
                                    peak.rank === 1
                                      ? 'text-[#FFD76A]'
                                      : 'text-[#55E6FF]'
                                  }`}
                                >
                                  {formatFrequencyExactHz(peak.frequencyHz)}
                                </span>
                                <span className="col-span-3 font-mono text-sm font-medium text-[#C5D0E0] tabular-nums">
                                  {peak.magnitudeDb.toFixed(1)} dB
                                </span>
                                <div className="col-span-3 flex items-center justify-end gap-2">
                                  <div className="w-full max-w-[92px] h-2 rounded-full bg-slate-900 overflow-hidden">
                                    <div
                                      style={{
                                        width: `${Math.round(peak.normalizedStrength * 100)}%`,
                                      }}
                                      className={`h-full rounded-full transition-all duration-150 ${
                                        peak.rank === 1
                                          ? 'bg-gradient-to-r from-cyan-400 to-[#fde073]'
                                          : 'bg-gradient-to-r from-blue-500 to-cyan-400'
                                      }`}
                                    />
                                  </div>
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* Right Column (5 cols): Frequency Band Analysis (Low / Mid / High) */}
                    <div className="lg:col-span-5 space-y-5 lg:border-l lg:border-blue-400/15 lg:pl-8">
                      <div>
                        <h3 className="text-lg sm:text-xl font-semibold text-[#B9EFFF] tracking-[0.01em]">
                          Frequency Band Analysis
                        </h3>
                        <p className="mt-1 text-xs sm:text-sm text-[#B8C4D6]">
                          Measured signal energy distribution calculated directly
                          from FFT spectral bins.
                        </p>
                      </div>

                      <div className="space-y-6 pt-1">
                        {displayedBands.map((band) => {
                          const barGradient =
                            band.id === 'low'
                              ? 'from-blue-600 via-sky-400 to-cyan-300 shadow-[0_0_16px_rgba(56,189,248,0.55)]'
                              : band.id === 'mid'
                                ? 'from-cyan-500 via-sky-300 to-violet-400 shadow-[0_0_16px_rgba(34,211,238,0.55)]'
                                : 'from-violet-600 via-purple-400 to-[#fde073] shadow-[0_0_16px_rgba(168,85,247,0.5)]';

                          return (
                            <div key={band.id} className="space-y-2">
                              <div className="flex items-baseline justify-between gap-2">
                                <div>
                                  <span className="text-base font-semibold text-[#B9EFFF]">
                                    {band.label}
                                  </span>
                                  <span className="ml-2 font-mono text-xs text-[#8999B0]">
                                    {band.rangeLabel}
                                  </span>
                                </div>

                                <div className="font-mono tabular-nums text-right">
                                  <span className="text-lg font-semibold text-[#55E6FF]">
                                    {band.energyPercent.toFixed(1)}%
                                  </span>
                                  <span className="ml-2 text-xs text-[#8999B0]">
                                    {band.levelDb.toFixed(1)} dB
                                  </span>
                                </div>
                              </div>

                              <div className="w-full h-3 rounded-full bg-[#040b24] border border-blue-400/20 overflow-hidden">
                                <div
                                  style={{
                                    width: `${Math.max(2, Math.min(100, band.energyPercent))}%`,
                                  }}
                                  className={`h-full rounded-full bg-gradient-to-r transition-all duration-150 ${barGradient}`}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* ===========================================================
                      5. INTERACTIVE CONTROLS BAR (Play, Pause, Replay, Reset)
                     =========================================================== */}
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
                        <RotateCcw className="w-3.5 h-3.5 text-[#f6d37c]" />
                        <span>Replay</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      {pinnedFreqHz !== null && (
                        <button
                          type="button"
                          onClick={() => {
                            setPinnedFreqHz(null);
                            pinnedFreqHzRef.current = null;
                          }}
                          className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full border border-amber-300/40 bg-amber-950/30 text-xs sm:text-sm font-medium text-[#fde073] hover:border-amber-200 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Crosshair className="w-3.5 h-3.5" />
                          <span>Clear Cursor ({formatFrequencyExactHz(pinnedFreqHz)})</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isAnalyzing}
                        onClick={handleResetAnalysis}
                        className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2 rounded-full border border-blue-400/35 bg-[#07112b]/85 text-xs sm:text-sm font-medium text-sky-200 hover:border-sky-300/75 hover:text-white transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Reset Analysis</span>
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
