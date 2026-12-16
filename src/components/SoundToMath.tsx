import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  Mic,
  Square as StopIcon,
  Volume2,
  Sliders,
  Waves,
  BarChart3,
  Radio,
  Headphones,
  Music,
  Smartphone,
  Activity,
  Sparkles,
  RadioTower,
  Trash2,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { FFTResult, FilterType } from '../dsp/types';
import { computeAveragedFFT, computeFFT } from '../dsp/fft';
import { applyFilter } from '../dsp/filters';
import { computeSignalMetrics } from '../dsp/metrics';
import {
  decodeUploadedAudioFile,
  detectPitchAutocorrelation,
  frequencyToMusicalNote,
  playFloat32Buffer,
  startMicrophonePCMRecorder,
  stopAudioPlayback,
  type MicRecordingHandle,
} from '../dsp/audioEngine';
import { FeatureOverview } from './FeatureOverview';
import { SciChart } from './SciChart';
import { SoundToMathProSuite, spectrogramColor } from './SoundToMathProSuite';

interface SoundToMathProps {
  onAskTutor: (prompt: string) => void;
  onNavigateTab: (tab: string) => void;
}

interface LiveStats {
  dominantHz: number;
  filteredDominantHz: number;
  note: string;
  rms: number;
  filteredRms: number;
  peak: number;
  sampleRate: number;
  fftSize: number;
  binResolution: number;
  lowPct: number;
  midPct: number;
  highPct: number;
  filteredLowPct: number;
  filteredMidPct: number;
  filteredHighPct: number;
  energyRemovedPct: number;
  harmonics: FFTResult['harmonics'];
  thdPercent: number;
}

function computeBandBalance(bins: Array<{ frequency: number; magnitude: number }>) {
  let lowE = 0;
  let midE = 0;
  let highE = 0;
  for (let i = 1; i < bins.length; i++) {
    const b = bins[i];
    const p = b.magnitude * b.magnitude;
    if (b.frequency < 300) lowE += p;
    else if (b.frequency < 1500) midE += p;
    else highE += p;
  }
  const total = lowE + midE + highE;
  if (total <= 1e-12) {
    return { low: 0, mid: 0, high: 0 };
  }
  return {
    low: (lowE / total) * 100,
    mid: (midE / total) * 100,
    high: (highE / total) * 100,
  };
}

export const SoundToMath: React.FC<SoundToMathProps> = ({
  onAskTutor,
  onNavigateTab,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const liveWaveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveSpecCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveSpectrogramCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const recorderRef = useRef<MicRecordingHandle | null>(null);
  const liveCtxRef = useRef<AudioContext | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTelemetryRef = useRef<number>(0);

  // Refs for live filter settings so animation frame always reads latest values
  const filterTypeRef = useRef<FilterType>('lowpass');
  const cutoffHzRef = useRef<number>(1000);
  const compareFilterLiveRef = useRef<boolean>(true);

  // Actual user audio state — starts null (no fake/sample results!)
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [sourceKind, setSourceKind] = useState<'none' | 'upload' | 'mic'>('none');
  const [sampleRate, setSampleRate] = useState<number>(16000);
  const [rawSamples, setRawSamples] = useState<Float32Array | null>(null);

  const [isDecoding, setIsDecoding] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isLiveMic, setIsLiveMic] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filter controls for Original vs. Filtered comparison
  const [filterType, setFilterType] = useState<FilterType>('lowpass');
  const [cutoffHz, setCutoffHz] = useState<number>(1000);
  const [compareFilterLive, setCompareFilterLive] = useState<boolean>(true);
  const [playingMode, setPlayingMode] = useState<'original' | 'filtered' | null>(null);

  const [liveStats, setLiveStats] = useState<LiveStats>({
    dominantHz: 0,
    filteredDominantHz: 0,
    note: '—',
    rms: 0,
    filteredRms: 0,
    peak: 0,
    sampleRate: 48000,
    fftSize: 2048,
    binResolution: 23.4,
    lowPct: 0,
    midPct: 0,
    highPct: 0,
    filteredLowPct: 0,
    filteredMidPct: 0,
    filteredHighPct: 0,
    energyRemovedPct: 0,
    harmonics: [],
    thdPercent: 0,
  });

  useEffect(() => {
    filterTypeRef.current = filterType;
    cutoffHzRef.current = cutoffHz;
    compareFilterLiveRef.current = compareFilterLive;
  }, [filterType, cutoffHz, compareFilterLive]);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    if (isRecording) {
      interval = setInterval(() => {
        setRecordSeconds((s) => Number((s + 0.1).toFixed(1)));
      }, 100);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isRecording]);

  const stopAnimationLoop = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  const stopLiveMicStream = () => {
    stopAnimationLoop();
    if (liveStreamRef.current) {
      liveStreamRef.current.getTracks().forEach((t) => t.stop());
      liveStreamRef.current = null;
    }
    if (liveCtxRef.current) {
      liveCtxRef.current.close().catch(() => {});
      liveCtxRef.current = null;
    }
    setIsLiveMic(false);
  };

  useEffect(() => {
    return () => {
      stopAnimationLoop();
      if (recorderRef.current) {
        recorderRef.current.stop();
        recorderRef.current = null;
      }
      stopLiveMicStream();
    };
  }, []);

  /**
   * Shared real-time analyzer loop used by BOTH Live Mic Input and Record Voice Clip.
   * Uses genuine Cooley-Tukey FFT on the actual Float32Array microphone frame.
   */
  const startRealtimeVisualizer = (
    analyser: AnalyserNode,
    sr: number,
    isActiveCheck: () => boolean
  ) => {
    stopAnimationLoop();
    const N = analyser.fftSize; // 2048
    const timeData = new Float32Array(N);

    const drawFrame = (now: number) => {
      if (!isActiveCheck()) return;

      analyser.getFloatTimeDomainData(timeData);

      // Compute genuine Biquad filtered version of the current live frame when comparison is enabled
      const activeCutoff = Math.min(Math.floor(sr * 0.44), Math.max(80, cutoffHzRef.current));
      const doFilter = compareFilterLiveRef.current;
      const filteredFrame = doFilter
        ? applyFilter(
            timeData,
            {
              type: filterTypeRef.current,
              cutoffHz: activeCutoff,
              cutoffHighHz: Math.min(Math.floor(sr * 0.46), activeCutoff + 900),
              qFactor: 0.71,
              order: 4,
            },
            sr
          )
        : timeData;

      // Compute REAL Cooley-Tukey Radix-2 FFT on the actual microphone Float32 samples
      const origFft = computeFFT(timeData, sr, N, 'hann');
      const filtFft = doFilter ? computeFFT(filteredFrame, sr, N, 'hann') : origFft;

      // 1. Draw live waveform (Original vs. Filtered)
      const waveCanvas = liveWaveCanvasRef.current;
      if (waveCanvas) {
        const wctx = waveCanvas.getContext('2d');
        if (wctx) {
          const w = waveCanvas.width;
          const h = waveCanvas.height;
          wctx.fillStyle = '#07090E';
          wctx.fillRect(0, 0, w, h);

          // Center axis
          wctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
          wctx.lineWidth = 1;
          wctx.beginPath();
          wctx.moveTo(0, h / 2);
          wctx.lineTo(w, h / 2);
          wctx.stroke();

          const step = Math.max(1, Math.floor(N / w));

          // Original trace
          wctx.strokeStyle = doFilter ? 'rgba(148, 163, 184, 0.5)' : '#06B6D4';
          wctx.lineWidth = doFilter ? 1.4 : 2;
          wctx.beginPath();
          for (let x = 0; x < w; x++) {
            const idx = Math.min(N - 1, x * step);
            const y = h / 2 - timeData[idx] * (h * 0.45);
            if (x === 0) wctx.moveTo(x, y);
            else wctx.lineTo(x, y);
          }
          wctx.stroke();

          // Filtered overlay trace
          if (doFilter) {
            wctx.strokeStyle = '#06B6D4';
            wctx.lineWidth = 2;
            wctx.beginPath();
            for (let x = 0; x < w; x++) {
              const idx = Math.min(N - 1, x * step);
              const y = h / 2 - filteredFrame[idx] * (h * 0.45);
              if (x === 0) wctx.moveTo(x, y);
              else wctx.lineTo(x, y);
            }
            wctx.stroke();
          }
        }
      }

      // 2. Draw live computed FFT spectrum (0 - 4000 Hz)
      const specCanvas = liveSpecCanvasRef.current;
      if (specCanvas) {
        const sctx = specCanvas.getContext('2d');
        if (sctx) {
          const w = specCanvas.width;
          const h = specCanvas.height;
          sctx.fillStyle = '#07090E';
          sctx.fillRect(0, 0, w, h);

          const maxHz = Math.min(sr / 2, 4000);
          const maxBin = Math.min(
            origFft.bins.length - 1,
            Math.floor(maxHz / Math.max(1e-6, origFft.binResolution))
          );

          // Normalize against gentle floor so quiet speech is visible without inflating silence
          let maxMag = 0.04;
          for (let k = 1; k <= maxBin; k++) {
            if (origFft.bins[k].magnitude > maxMag) maxMag = origFft.bins[k].magnitude;
          }

          const bars = 76;
          const barW = w / bars;

          for (let i = 0; i < bars; i++) {
            const kStart = Math.max(1, Math.floor((i / bars) * maxBin));
            const kEnd = Math.max(kStart, Math.floor(((i + 1) / bars) * maxBin));
            let oPeak = 0;
            let fPeak = 0;
            for (let k = kStart; k <= kEnd; k++) {
              if (origFft.bins[k].magnitude > oPeak) oPeak = origFft.bins[k].magnitude;
              if (filtFft.bins[k].magnitude > fPeak) fPeak = filtFft.bins[k].magnitude;
            }
            const freq = kStart * origFft.binResolution;
            const oBarH = Math.min(1, oPeak / maxMag) * (h - 22);
            const fBarH = Math.min(1, fPeak / maxMag) * (h - 22);

            if (doFilter) {
              // Original ghost bar behind filtered bar
              sctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
              sctx.fillRect(i * barW + 1, h - oBarH, Math.max(2, barW - 2), oBarH);
            }

            if (freq < 300) sctx.fillStyle = '#06B6D4';
            else if (freq < 1500) sctx.fillStyle = '#14B8A6';
            else sctx.fillStyle = '#8B5CF6';

            const drawH = doFilter ? fBarH : oBarH;
            sctx.fillRect(i * barW + 1, h - drawH, Math.max(2, barW - 2), drawH);
          }

          // Draw cutoff frequency marker line when filter comparison is active
          if (doFilter && activeCutoff <= maxHz) {
            const cutX = (activeCutoff / maxHz) * w;
            sctx.strokeStyle = '#F59E0B';
            sctx.setLineDash([4, 4]);
            sctx.lineWidth = 1.5;
            sctx.beginPath();
            sctx.moveTo(cutX, 0);
            sctx.lineTo(cutX, h);
            sctx.stroke();
            sctx.setLineDash([]);
          }
        }
      }

      // 2b. Paint 1 scrolling time-frequency column onto the Live Spectrogram canvas (if mounted)
      const sgCanvas = liveSpectrogramCanvasRef.current;
      if (sgCanvas) {
        const sgCtx = sgCanvas.getContext('2d');
        if (sgCtx) {
          const sw = sgCanvas.width;
          const sh = sgCanvas.height;
          const colW = 3;
          // Shift existing spectrogram image to the left by colW pixels
          sgCtx.drawImage(sgCanvas, -colW, 0);

          const maxHzSg = Math.min(sr / 2, 4000);
          const maxBinSg = Math.max(
            1,
            Math.min(
              origFft.bins.length - 1,
              Math.floor(maxHzSg / Math.max(1e-6, origFft.binResolution))
            )
          );

          const strip = sgCtx.createImageData(colW, sh);
          for (let y = 0; y < sh; y++) {
            // y = 0 is top (maxHzSg), y = sh - 1 is bottom (0 Hz)
            const freqFrac = 1 - y / Math.max(1, sh - 1);
            const binIdx = Math.max(1, Math.min(maxBinSg, Math.round(freqFrac * maxBinSg)));
            const mag = origFft.bins[binIdx]?.magnitude ?? 0;
            const db = 20 * Math.log10(mag + 1e-6);
            const norm = Math.max(0, Math.min(1, (db + 74) / 62));
            const [r, g, b] = spectrogramColor(norm);
            for (let dx = 0; dx < colW; dx++) {
              const p = (y * colW + dx) * 4;
              strip.data[p] = r;
              strip.data[p + 1] = g;
              strip.data[p + 2] = b;
              strip.data[p + 3] = 255;
            }
          }
          sgCtx.putImageData(strip, sw - colW, 0);
        }
      }

      // 3. Throttle numeric React state updates (~10 Hz) from REAL computed FFT
      if (now - lastTelemetryRef.current > 100) {
        lastTelemetryRef.current = now;
        let sumSq = 0;
        let filtSq = 0;
        let peak = 0;
        for (let i = 0; i < N; i++) {
          const v = timeData[i];
          const fv = filteredFrame[i];
          sumSq += v * v;
          filtSq += fv * fv;
          const av = Math.abs(v);
          if (av > peak) peak = av;
        }
        const rms = Math.sqrt(sumSq / N);
        const filteredRms = Math.sqrt(filtSq / N);

        const isAudible = rms > 0.008;
        const autoPitch = isAudible ? detectPitchAutocorrelation(timeData, sr) : null;
        const detectedHz = isAudible
          ? autoPitch && autoPitch.frequencyHz > 0
            ? autoPitch.frequencyHz
            : origFft.dominantFrequency
          : 0;
        const filtHz = filteredRms > 0.006 ? filtFft.dominantFrequency : 0;

        const origBal = isAudible ? computeBandBalance(origFft.bins) : { low: 0, mid: 0, high: 0 };
        const filtBal =
          filteredRms > 0.005 ? computeBandBalance(filtFft.bins) : { low: 0, mid: 0, high: 0 };

        const energyRemovedPct =
          sumSq > 1e-8 ? Math.max(0, Math.min(100, (1 - filtSq / sumSq) * 100)) : 0;

        setLiveStats({
          dominantHz: detectedHz,
          filteredDominantHz: filtHz,
          note: detectedHz > 30 ? frequencyToMusicalNote(detectedHz) : '—',
          rms,
          filteredRms,
          peak,
          sampleRate: sr,
          fftSize: N,
          binResolution: origFft.binResolution,
          lowPct: origBal.low,
          midPct: origBal.mid,
          highPct: origBal.high,
          filteredLowPct: filtBal.low,
          filteredMidPct: filtBal.mid,
          filteredHighPct: filtBal.high,
          energyRemovedPct,
          harmonics: isAudible ? origFft.harmonics : [],
          thdPercent: isAudible ? origFft.thdPercent : 0,
        });
      }

      rafRef.current = requestAnimationFrame(drawFrame);
    };

    rafRef.current = requestAnimationFrame(drawFrame);
  };

  const handleToggleLiveMic = async () => {
    setErrorMsg(null);
    stopAudioPlayback();
    setPlayingMode(null);

    if (isRecording) {
      await handleStopRecording();
    }

    if (isLiveMic) {
      stopLiveMicStream();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Your browser does not support live microphone access.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.35;
      source.connect(analyser);

      liveStreamRef.current = stream;
      liveCtxRef.current = ctx;
      setIsLiveMic(true);

      startRealtimeVisualizer(analyser, ctx.sampleRate, () => liveCtxRef.current !== null);
    } catch (err) {
      stopLiveMicStream();
      setErrorMsg(
        err instanceof Error
          ? `Microphone permission denied or unavailable: ${err.message}`
          : 'Could not start live microphone.'
      );
    }
  };

  const handleStartRecording = async () => {
    setErrorMsg(null);
    stopAudioPlayback();
    setPlayingMode(null);
    if (isLiveMic) stopLiveMicStream();

    try {
      const handle = await startMicrophonePCMRecorder();
      recorderRef.current = handle;
      setRecordSeconds(0);
      setIsRecording(true);

      startRealtimeVisualizer(handle.analyser, handle.sampleRate, () => recorderRef.current !== null);
    } catch (err) {
      setIsRecording(false);
      setErrorMsg(
        err instanceof Error
          ? `Microphone permission denied or unavailable: ${err.message}`
          : 'Unable to access microphone.'
      );
    }
  };

  const handleStopRecording = async () => {
    stopAnimationLoop();
    if (!recorderRef.current) {
      setIsRecording(false);
      return;
    }
    const recorded = recorderRef.current.stop();
    recorderRef.current = null;
    setIsRecording(false);

    if (recorded.samples.length < 512) {
      setErrorMsg('Recording was too short. Please speak for at least 0.5 seconds before stopping.');
      return;
    }

    setRawSamples(recorded.samples);
    setSampleRate(recorded.sampleRate);
    setSourceLabel(`Recorded Voice Clip (${recorded.durationSec.toFixed(2)} s)`);
    setSourceKind('mic');
    setCutoffHz((prev) =>
      Math.min(prev, Math.max(120, Math.floor(recorded.sampleRate * 0.42)))
    );
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopLiveMicStream();
    if (isRecording) await handleStopRecording();
    setErrorMsg(null);
    setIsDecoding(true);
    stopAudioPlayback();
    setPlayingMode(null);

    try {
      const decoded = await decodeUploadedAudioFile(file, 8.0);
      setRawSamples(decoded.samples);
      setSampleRate(decoded.sampleRate);
      setSourceLabel(file.name);
      setSourceKind('upload');
      setCutoffHz((prev) =>
        Math.min(prev, Math.max(120, Math.floor(decoded.sampleRate * 0.42)))
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to decode audio file.');
    } finally {
      setIsDecoding(false);
      e.target.value = '';
    }
  };

  const handleClearAudio = () => {
    stopAudioPlayback();
    setPlayingMode(null);
    stopLiveMicStream();
    if (recorderRef.current) {
      recorderRef.current.stop();
      recorderRef.current = null;
    }
    setIsRecording(false);
    setRawSamples(null);
    setSourceKind('none');
    setSourceLabel('');
    setErrorMsg(null);
  };

  // Full-clip Welch-averaged Cooley-Tukey FFT & Biquad Filter computation on ACTUAL recorded/uploaded audio
  const analyzed = useMemo(() => {
    if (!rawSamples || rawSamples.length === 0) return null;

    const safeCutoff = Math.min(Math.floor(sampleRate * 0.44), Math.max(80, cutoffHz));
    const filtered = applyFilter(
      rawSamples,
      {
        type: filterType,
        cutoffHz: safeCutoff,
        cutoffHighHz: Math.min(Math.floor(sampleRate * 0.46), safeCutoff + 900),
        qFactor: 0.71,
        order: 4,
      },
      sampleRate
    );

    const fftSize = rawSamples.length >= 2048 ? 2048 : 1024;
    const origFft = computeAveragedFFT(rawSamples, sampleRate, fftSize, 'hann');
    const filtFft = computeAveragedFFT(filtered, sampleRate, fftSize, 'hann');

    const origMetrics = computeSignalMetrics(rawSamples, sampleRate);
    const filtMetrics = computeSignalMetrics(filtered, sampleRate);

    const origBand = computeBandBalance(origFft.bins);
    const filtBand = computeBandBalance(filtFft.bins);

    const origPower = origMetrics.rms * origMetrics.rms;
    const filtPower = filtMetrics.rms * filtMetrics.rms;
    const energyRemovedPct =
      origPower > 1e-10
        ? Math.max(0, Math.min(100, (1 - filtPower / origPower) * 100))
        : 0;

    return {
      filtered,
      origFft,
      filtFft,
      origMetrics,
      filtMetrics,
      origBand,
      filtBand,
      energyRemovedPct,
      durationSec: rawSamples.length / sampleRate,
      origNote: frequencyToMusicalNote(origFft.dominantFrequency),
      filtNote: frequencyToMusicalNote(filtFft.dominantFrequency),
    };
  }, [rawSamples, sampleRate, filterType, cutoffHz]);

  const waveformChart = useMemo(() => {
    if (!rawSamples || !analyzed) return null;
    const maxPts = 280;
    const step = Math.max(1, Math.floor(rawSamples.length / maxPts));
    const labels: string[] = [];
    const orig: number[] = [];
    const filt: number[] = [];
    for (let i = 0; i < rawSamples.length; i += step) {
      labels.push(((i / sampleRate) * 1000).toFixed(0));
      orig.push(Number(rawSamples[i].toFixed(4)));
      filt.push(Number(analyzed.filtered[i].toFixed(4)));
    }
    return { labels, orig, filt };
  }, [rawSamples, analyzed, sampleRate]);

  const spectrumChart = useMemo(() => {
    if (!analyzed) return null;
    const maxHz = Math.min(sampleRate / 2, 4000);
    const origBins = analyzed.origFft.bins.filter((b) => b.frequency <= maxHz);
    const filtBins = analyzed.filtFft.bins.filter((b) => b.frequency <= maxHz);
    const step = Math.max(1, Math.floor(origBins.length / 95));
    const labels: string[] = [];
    const origVals: number[] = [];
    const filtVals: number[] = [];
    const filtColors: string[] = [];

    for (let i = 0; i < origBins.length; i += step) {
      const ob = origBins[i];
      const fb = filtBins[i];
      labels.push(ob.frequency.toFixed(0));
      origVals.push(Number(ob.magnitude.toFixed(4)));
      filtVals.push(Number((fb?.magnitude ?? 0).toFixed(4)));
      if (ob.frequency < 300) filtColors.push('rgba(6, 182, 212, 0.88)');
      else if (ob.frequency < 1500) filtColors.push('rgba(20, 184, 166, 0.88)');
      else filtColors.push('rgba(139, 92, 246, 0.88)');
    }
    return { labels, origVals, filtVals, filtColors };
  }, [analyzed, sampleRate]);

  const handlePlay = async (mode: 'original' | 'filtered') => {
    if (!rawSamples || !analyzed) return;
    if (playingMode === mode) {
      stopAudioPlayback();
      setPlayingMode(null);
      return;
    }
    const buf = mode === 'original' ? rawSamples : analyzed.filtered;
    setPlayingMode(mode);
    try {
      await playFloat32Buffer(buf, sampleRate, {
        volume: 0.45,
        onEnded: () => setPlayingMode(null),
      });
    } catch (err) {
      setPlayingMode(null);
      setErrorMsg(err instanceof Error ? err.message : 'Audio playback error.');
    }
  };

  const isStreaming = isLiveMic || isRecording;
  const hasAudio = isStreaming || analyzed !== null;

  const activeSr = isStreaming ? liveStats.sampleRate : sampleRate;
  const maxCutoff = Math.max(250, Math.floor(activeSr * 0.44));

  const displayFreq = isStreaming
    ? liveStats.dominantHz
    : analyzed?.origFft.dominantFrequency ?? 0;
  const displayFiltFreq = isStreaming
    ? liveStats.filteredDominantHz
    : analyzed?.filtFft.dominantFrequency ?? 0;
  const displayNote = isStreaming ? liveStats.note : analyzed?.origNote ?? '—';
  const displayPeak = isStreaming
    ? liveStats.peak
    : analyzed?.origMetrics.peak ?? 0;
  const displayRms = isStreaming
    ? liveStats.rms
    : analyzed?.origMetrics.rms ?? 0;
  const displayFiltRms = isStreaming
    ? liveStats.filteredRms
    : analyzed?.filtMetrics.rms ?? 0;
  const displayFftSize = isStreaming
    ? liveStats.fftSize
    : analyzed?.origFft.fftSize ?? 2048;
  const displayBinRes = isStreaming
    ? liveStats.binResolution
    : analyzed?.origFft.binResolution ?? 0;
  const displayBands = isStreaming
    ? { low: liveStats.lowPct, mid: liveStats.midPct, high: liveStats.highPct }
    : analyzed?.origBand ?? { low: 0, mid: 0, high: 0 };
  const displayFiltBands = isStreaming
    ? {
        low: liveStats.filteredLowPct,
        mid: liveStats.filteredMidPct,
        high: liveStats.filteredHighPct,
      }
    : analyzed?.filtBand ?? { low: 0, mid: 0, high: 0 };
  const displayEnergyRemoved = isStreaming
    ? liveStats.energyRemovedPct
    : analyzed?.energyRemovedPct ?? 0;

  const filterDescription = useMemo(() => {
    if (filterType === 'lowpass') {
      return `Keeps frequencies below ${cutoffHz} Hz and removes high-pitched hiss above ${cutoffHz} Hz.`;
    }
    if (filterType === 'highpass') {
      return `Removes low rumble below ${cutoffHz} Hz and keeps crisp frequencies above ${cutoffHz} Hz.`;
    }
    return `Isolates the band between ${cutoffHz} Hz and ${Math.min(
      Math.floor(activeSr * 0.46),
      cutoffHz + 900
    )} Hz while blocking outside noise.`;
  }, [filterType, cutoffHz, activeSr]);

  const realLifeApplications = useMemo(() => {
    const f0 = displayFreq;
    return [
      {
        icon: Smartphone,
        title: 'Mobile Phones',
        tag: f0 >= 80 && f0 <= 1100 ? 'Human Voice Range' : 'Digital Sampling',
        desc: `Samples sound at ${activeSr} Hz and tracks pitch (${f0 > 0 ? `${f0.toFixed(1)} Hz` : 'waiting'}) to compress clear phone calls.`,
        accent: 'text-cyan-300',
      },
      {
        icon: Headphones,
        title: 'Noise-Cancelling Headphones',
        tag: `${displayEnergyRemoved.toFixed(0)}% Filtered Out`,
        desc: `Digital filters strip unwanted bass (${displayBands.low.toFixed(0)}%) or high hiss (${displayBands.high.toFixed(0)}%) in real time.`,
        accent: 'text-teal-300',
      },
      {
        icon: Music,
        title: 'Music Tuners & Equalizers',
        tag: `Detected Pitch: ${displayNote}`,
        desc: `FFT finds the exact dominant frequency (${f0 > 0 ? `${f0.toFixed(1)} Hz` : '—'}) to tune instruments and balance studio tracks.`,
        accent: 'text-violet-300',
      },
      {
        icon: Radio,
        title: 'Wi-Fi & Wireless OFDM',
        tag: `${displayFftSize}-pt Cooley-Tukey FFT`,
        desc: `Uses the same Fast Fourier Transform algorithm running here to separate overlapping wireless data channels.`,
        accent: 'text-cyan-300',
      },
    ];
  }, [displayFreq, displayNote, activeSr, displayBands, displayEnergyRemoved, displayFftSize]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      className="space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 border-b border-cyan-500/15 pb-6">
        <div className="space-y-2">
          <p className="text-sm font-mono text-cyan-300">
            01 · Sound to Math · 100% Real Audio FFT
          </p>
          <h2 className="text-3xl sm:text-4xl font-bold text-white">
            Turn Your Real Sound Into Mathematics
          </h2>
          <p className="text-base text-slate-300 max-w-2xl leading-relaxed">
            Speak into your live microphone, record a voice clip, or upload an MP3/WAV file. Every waveform, Hz readout, and FFT bar comes directly from your actual audio.
          </p>
        </div>

        {hasAudio && (
          <button
            type="button"
            onClick={() =>
              onAskTutor(
                `I analyzed my actual audio (${isLiveMic ? 'Live Microphone' : sourceLabel || 'Voice Recording'}) at ${activeSr} Hz. Detected frequency is ${displayFreq.toFixed(
                  1
                )} Hz (note ${displayNote}), peak amplitude ${displayPeak.toFixed(
                  3
                )}, and my ${filterType} filter at ${cutoffHz} Hz removed ${displayEnergyRemoved.toFixed(
                  1
                )}% of signal energy. Explain the waveform formula and FFT spectrum in simple steps.`
              )
            }
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-cyan-200 bg-cyan-500/15 border border-cyan-400/40 rounded-xl hover:bg-cyan-500/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start lg:self-auto"
          >
            <Sparkles className="w-4 h-4" />
            Explain My Audio with Math AI
          </button>
        )}
      </div>

      {/* Primary Audio Input Bar */}
      <div className="rounded-2xl bg-[#0B1428] border border-cyan-500/20 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleToggleLiveMic}
            className={`inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              isLiveMic
                ? 'bg-rose-600 text-white hover:bg-rose-500'
                : 'bg-cyan-400 text-slate-950 hover:bg-cyan-300 cyan-btn-glow'
            }`}
          >
            {isLiveMic ? <StopIcon className="w-4 h-4" /> : <RadioTower className="w-4 h-4" />}
            {isLiveMic ? 'Stop Live Mic' : 'Live Mic Input'}
          </button>

          {!isRecording ? (
            <button
              type="button"
              onClick={handleStartRecording}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl bg-[#060C1A] text-teal-200 border border-teal-400/45 hover:bg-teal-500/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Mic className="w-4 h-4" />
              Record Voice Clip
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStopRecording}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl bg-rose-600 text-white hover:bg-rose-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <StopIcon className="w-4 h-4" />
              Stop Recording ({recordSeconds.toFixed(1)}s)
            </button>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.ogg,.m4a"
            onChange={handleUploadFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isDecoding || isRecording}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-[#060C1A] text-slate-100 border border-slate-700 rounded-xl hover:border-cyan-400/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Upload className="w-4 h-4" />
            {isDecoding ? 'Decoding Audio…' : 'Upload MP3 / WAV'}
          </button>
        </div>

        {rawSamples && !isStreaming && (
          <button
            type="button"
            onClick={handleClearAudio}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm text-slate-300 hover:text-rose-300 border border-slate-800 rounded-xl hover:border-rose-500/40 transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            Clear Audio
          </button>
        )}
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Clear Prominent Recording / Live Banner with Stop Button */}
      {isStreaming && (
        <div
          className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-4 ${
            isRecording
              ? 'bg-rose-950/25 border-rose-500/50'
              : 'bg-cyan-950/20 border-cyan-500/45'
          }`}
        >
          <div className="flex items-center gap-3">
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                isRecording ? 'bg-rose-400' : 'bg-emerald-400'
              }`}
            />
            <div>
              <div className="text-sm font-semibold text-slate-100">
                {isRecording
                  ? `Recording Voice Clip · ${recordSeconds.toFixed(1)}s`
                  : 'Live Microphone Stream Active'}
              </div>
              <div className="text-xs text-slate-400">
                {isRecording
                  ? 'Speak or hum now — watch the waveform & frequency update live, then press Stop Recording to compare Original vs. Filtered audio.'
                  : 'Speak, hum, or play an instrument — waveform, FFT spectrum, and detected Hz update live from your actual audio.'}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={isRecording ? handleStopRecording : handleToggleLiveMic}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <StopIcon className="w-3.5 h-3.5" />
            {isRecording ? 'Stop Recording & Analyze' : 'Stop Live Mic'}
          </button>
        </div>
      )}

      {/* EMPTY STATE — Compact Notice (No Fake / Sample FFT Data Shown Until Real Audio Is Provided) */}
      {!hasAudio && (
        <div className="rounded-2xl bg-[#0B1428] border border-dashed border-cyan-500/30 px-6 py-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center shrink-0 text-cyan-300 mt-0.5">
              <Mic className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">
                Waiting for Your Real Audio
              </h3>
              <p className="text-sm text-slate-300 mt-0.5 leading-relaxed">
                Start Live Mic, record a clip, or upload MP3/WAV above to run live FFT graphs and all 3 audio-math modules below.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleToggleLiveMic}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-cyan-400 text-slate-950 rounded-xl hover:bg-cyan-300 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RadioTower className="w-4 h-4" />
              Start Live Mic
            </button>
            <button
              type="button"
              onClick={handleStartRecording}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-[#060C1A] text-teal-200 border border-teal-400/45 rounded-xl hover:bg-teal-500/15 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Mic className="w-4 h-4" />
              Record Clip
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-[#060C1A] text-slate-100 border border-slate-700 rounded-xl hover:border-cyan-400/50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              Upload MP3 / WAV
            </button>
          </div>
        </div>
      )}

      {/* REAL AUDIO ANALYSIS WORKSPACE */}
      {hasAudio && (
        <div className="space-y-6">
          {/* Live Detected Frequency (Hz) & Key Real Metrics Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl bg-[#0D1119] border border-cyan-500/40 p-4">
              <div className="text-xs text-slate-400">Detected Frequency</div>
              <div className="text-2xl font-mono font-bold text-cyan-300 mt-1">
                {displayFreq > 0 ? `${displayFreq.toFixed(1)}` : '0.0'}
                <span className="text-xs font-normal text-slate-400 ml-1.5">Hz</span>
              </div>
              <div className="text-xs font-mono text-teal-300 mt-1">
                Musical Pitch: {displayNote}
              </div>
            </div>

            <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
              <div className="text-xs text-slate-400">Filtered Peak Frequency</div>
              <div className="text-2xl font-mono font-bold text-slate-100 mt-1">
                {displayFiltFreq > 0 ? `${displayFiltFreq.toFixed(1)}` : '0.0'}
                <span className="text-xs font-normal text-slate-400 ml-1.5">Hz</span>
              </div>
              <div className="text-xs font-mono text-slate-400 mt-1">
                Filter: {filterType} @ {cutoffHz} Hz
              </div>
            </div>

            <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
              <div className="text-xs text-slate-400">Loudness (Original → Filtered)</div>
              <div className="text-lg sm:text-xl font-mono font-semibold text-slate-100 mt-1">
                {displayRms.toFixed(3)} → <span className="text-cyan-300">{displayFiltRms.toFixed(3)}</span>
              </div>
              <div className="text-xs font-mono text-amber-300 mt-1">
                {displayEnergyRemoved.toFixed(1)}% energy filtered out
              </div>
            </div>

            <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
              <div className="text-xs text-slate-400">Actual Audio Source</div>
              <div className="text-sm font-semibold text-slate-100 mt-1 truncate">
                {isRecording
                  ? 'Live Recording (PCM)'
                  : isLiveMic
                    ? 'Live Microphone'
                    : sourceLabel}
              </div>
              <div className="text-xs font-mono text-slate-400 mt-1">
                f_s = {activeSr} Hz · {displayFftSize}-pt FFT
              </div>
            </div>
          </div>

          {/* Digital Filter & Original vs. Filtered Controls */}
          <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                <Sliders className="w-4 h-4" />
                <span>Original vs. Filtered Audio</span>
              </div>

              <div className="flex items-center gap-1 bg-[#07090E] p-1 rounded-lg border border-slate-800">
                {(['lowpass', 'highpass', 'bandpass'] as FilterType[]).map((ft) => (
                  <button
                    key={ft}
                    type="button"
                    onClick={() => setFilterType(ft)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      filterType === ft
                        ? 'bg-cyan-500/20 text-cyan-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {ft === 'lowpass' ? 'Low-Pass' : ft === 'highpass' ? 'High-Pass' : 'Band-Pass'}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2.5 text-xs font-mono">
                <span className="text-slate-400">Cutoff f_c:</span>
                <input
                  type="range"
                  min={100}
                  max={maxCutoff}
                  step={20}
                  value={Math.min(cutoffHz, maxCutoff)}
                  onChange={(e) => setCutoffHz(parseInt(e.target.value, 10))}
                  className="w-28 sm:w-36 sci-slider"
                />
                <span className="text-teal-300 w-16">{Math.min(cutoffHz, maxCutoff)} Hz</span>
              </div>

              {isStreaming && (
                <button
                  type="button"
                  onClick={() => setCompareFilterLive((v) => !v)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer whitespace-nowrap ${
                    compareFilterLive
                      ? 'bg-teal-500/20 text-teal-200 border-teal-500/50'
                      : 'bg-[#07090E] text-slate-400 border-slate-700'
                  }`}
                >
                  {compareFilterLive ? 'Live Filter Overlay: ON' : 'Live Filter Overlay: OFF'}
                </button>
              )}
            </div>

            {!isStreaming && analyzed && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handlePlay('original')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border whitespace-nowrap cursor-pointer ${
                    playingMode === 'original'
                      ? 'bg-rose-500/20 text-rose-200 border-rose-500/50'
                      : 'bg-[#07090E] text-slate-200 border-slate-700 hover:border-cyan-500/50'
                  }`}
                >
                  {playingMode === 'original' ? <StopIcon className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  {playingMode === 'original' ? 'Stop Original' : 'Play Original'}
                </button>

                <button
                  type="button"
                  onClick={() => handlePlay('filtered')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border whitespace-nowrap cursor-pointer ${
                    playingMode === 'filtered'
                      ? 'bg-rose-500/20 text-rose-200 border-rose-500/50'
                      : 'bg-cyan-500 text-slate-950 border-cyan-500 hover:bg-cyan-400'
                  }`}
                >
                  {playingMode === 'filtered' ? <StopIcon className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  {playingMode === 'filtered' ? 'Stop Filtered' : 'Play Filtered'}
                </button>
              </div>
            )}
          </div>

          {/* LIVE STREAMING CANVASES (Updates continuously while speaking in Live Mic OR Record Clip) */}
          {isStreaming ? (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
              <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100">
                      Live Waveform While Speaking {compareFilterLive ? '(Original vs. Filtered)' : ''}
                    </h3>
                    <p className="text-xs text-slate-400">
                      {compareFilterLive
                        ? 'Gray: Original Mic · Cyan: Filtered Output'
                        : 'Live microphone pressure samples x[n]'}
                    </p>
                  </div>
                  <Waves className="w-4 h-4 text-cyan-400" />
                </div>
                <canvas
                  ref={liveWaveCanvasRef}
                  width={680}
                  height={240}
                  className="w-full h-60 rounded-lg border border-slate-800 bg-[#07090E]"
                />
              </div>

              <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100">
                      Live Cooley-Tukey FFT Spectrum (0–4000 Hz)
                    </h3>
                    <p className="text-xs text-slate-400">
                      Cyan: Bass · Teal: Mid · Purple: High {compareFilterLive ? '· Dashed Amber: Cutoff f_c' : ''}
                    </p>
                  </div>
                  <BarChart3 className="w-4 h-4 text-teal-400" />
                </div>
                <canvas
                  ref={liveSpecCanvasRef}
                  width={680}
                  height={240}
                  className="w-full h-60 rounded-lg border border-slate-800 bg-[#07090E]"
                />
              </div>
            </div>
          ) : (
            /* RECORDED CLIP OR UPLOADED FILE CHARTS (Original vs. Filtered) */
            waveformChart &&
            spectrumChart && (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-100">
                        Audio Waveform Comparison (Original vs. Filtered)
                      </h3>
                      <p className="text-xs text-slate-400">
                        Gray: Original Audio · Cyan: {filterType} @ {cutoffHz} Hz
                      </p>
                    </div>
                    <Waves className="w-4 h-4 text-cyan-400" />
                  </div>

                  <SciChart
                    type="line"
                    labels={waveformChart.labels}
                    xLabel="Time (ms)"
                    yLabel="Amplitude"
                    heightClass="h-64"
                    datasets={[
                      {
                        label: 'Original Audio',
                        data: waveformChart.orig,
                        borderColor: 'rgba(148, 163, 184, 0.5)',
                        borderWidth: 1.35,
                        pointRadius: 0,
                      },
                      {
                        label: `Filtered (${filterType} @ ${cutoffHz} Hz)`,
                        data: waveformChart.filt,
                        borderColor: '#06B6D4',
                        borderWidth: 2,
                        pointRadius: 0,
                      },
                    ]}
                  />
                </div>

                <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-100">
                        FFT Frequency Spectrum Comparison (Original vs. Filtered)
                      </h3>
                      <p className="text-xs text-slate-400">
                        Computed via Welch-averaged Cooley-Tukey FFT across your full clip
                      </p>
                    </div>
                    <BarChart3 className="w-4 h-4 text-teal-400" />
                  </div>

                  <SciChart
                    type="line"
                    labels={spectrumChart.labels}
                    xLabel="Frequency (Hz)"
                    yLabel="FFT Magnitude |X(f)|"
                    heightClass="h-64"
                    datasets={[
                      {
                        label: 'Original FFT',
                        data: spectrumChart.origVals,
                        borderColor: 'rgba(148, 163, 184, 0.65)',
                        borderDash: [4, 3],
                        borderWidth: 1.5,
                        pointRadius: 0,
                      },
                      {
                        label: 'Filtered FFT',
                        data: spectrumChart.filtVals,
                        borderColor: '#14B8A6',
                        backgroundColor: 'rgba(20, 184, 166, 0.16)',
                        fill: true,
                        borderWidth: 2,
                        pointRadius: 0,
                      },
                    ]}
                  />
                </div>
              </div>
            )
          )}

          {/* Frequency Balance Comparison Bar (Original vs. Filtered) */}
          <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-100">
                Frequency Balance Comparison (Original vs. Filtered Audio)
              </h3>
              <span className="text-xs font-mono text-slate-400">
                Bass (&lt;300 Hz) · Mid (300–1500 Hz) · High (&gt;1500 Hz)
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Original Audio Balance */}
              <div className="space-y-2.5">
                <div className="flex justify-between text-xs font-mono">
                  <span className="text-slate-300 font-semibold">Original Audio</span>
                  <span className="text-slate-400">
                    Peak {displayFreq.toFixed(1)} Hz · RMS {displayRms.toFixed(3)}
                  </span>
                </div>
                <div className="space-y-2 text-xs font-mono">
                  <div className="flex items-center gap-3">
                    <span className="w-12 text-cyan-300">Bass</span>
                    <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">
                      <div className="h-full bg-cyan-500 transition-all duration-150" style={{ width: `${displayBands.low}%` }} />
                    </div>
                    <span className="w-11 text-right text-slate-300">{displayBands.low.toFixed(0)}%</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="w-12 text-teal-300">Mid</span>
                    <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">
                      <div className="h-full bg-teal-500 transition-all duration-150" style={{ width: `${displayBands.mid}%` }} />
                    </div>
                    <span className="w-11 text-right text-slate-300">{displayBands.mid.toFixed(0)}%</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="w-12 text-violet-300">High</span>
                    <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">
                      <div className="h-full bg-violet-500 transition-all duration-150" style={{ width: `${displayBands.high}%` }} />
                    </div>
                    <span className="w-11 text-right text-slate-300">{displayBands.high.toFixed(0)}%</span>
                  </div>
                </div>
              </div>

              {/* Filtered Audio Balance */}
              <div className="space-y-2.5 md:border-l md:border-slate-800 md:pl-5">
                <div className="flex justify-between text-xs font-mono">
                  <span className="text-cyan-300 font-semibold">
                    Filtered Audio ({filterType} @ {cutoffHz} Hz)
                  </span>
                  <span className="text-slate-400">
                    Peak {displayFiltFreq.toFixed(1)} Hz · RMS {displayFiltRms.toFixed(3)}
                  </span>
                </div>
                <div className="space-y-2 text-xs font-mono">
                  <div className="flex items-center gap-3">
                    <span className="w-12 text-cyan-300">Bass</span>
                    <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">
                      <div className="h-full bg-cyan-400 transition-all duration-150" style={{ width: `${displayFiltBands.low}%` }} />
                    </div>
                    <span className="w-11 text-right text-slate-200">{displayFiltBands.low.toFixed(0)}%</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="w-12 text-teal-300">Mid</span>
                    <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">
                      <div className="h-full bg-teal-400 transition-all duration-150" style={{ width: `${displayFiltBands.mid}%` }} />
                    </div>
                    <span className="w-11 text-right text-slate-200">{displayFiltBands.mid.toFixed(0)}%</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="w-12 text-violet-300">High</span>
                    <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">
                      <div className="h-full bg-violet-400 transition-all duration-150" style={{ width: `${displayFiltBands.high}%` }} />
                    </div>
                    <span className="w-11 text-right text-slate-200">{displayFiltBands.high.toFixed(0)}%</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Mathematical Formulas with Simple Explanations */}
          <div className="space-y-3">
            <h3 className="text-xs font-mono text-slate-400">
              Mathematical Formulas Computed From Your Audio
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4 space-y-2">
                <div className="flex items-center justify-between text-cyan-300">
                  <span className="text-xs font-semibold">1. Dominant Wave Equation</span>
                  <Waves className="w-4 h-4" />
                </div>
                <div className="font-mono text-xs sm:text-sm text-slate-100 bg-[#07090E] border border-slate-800/80 rounded-lg p-2.5">
                  x(t) = {displayPeak.toFixed(2)} · sin(2π · {displayFreq.toFixed(1)} · t)
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {displayFreq > 0
                    ? `Your sound's strongest vibration repeats ${displayFreq.toFixed(1)} times every second (pitch ${displayNote}) with a peak strength of ${displayPeak.toFixed(2)}.`
                    : 'Speak or play audio to measure its main vibration rate in Hertz (Hz).'}
                </p>
              </div>

              <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4 space-y-2">
                <div className="flex items-center justify-between text-teal-300">
                  <span className="text-xs font-semibold">2. Digital Sampling (ADC)</span>
                  <Activity className="w-4 h-4" />
                </div>
                <div className="font-mono text-xs sm:text-sm text-slate-100 bg-[#07090E] border border-slate-800/80 rounded-lg p-2.5">
                  x[n] = x(n / {activeSr}) · f_nyquist = {Math.round(activeSr / 2)} Hz
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Your audio is measured {activeSr.toLocaleString()} times per second, allowing accurate capture of frequencies up to {Math.round(activeSr / 2).toLocaleString()} Hz.
                </p>
              </div>

              <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4 space-y-2">
                <div className="flex items-center justify-between text-violet-300">
                  <span className="text-xs font-semibold">3. Fast Fourier Transform (FFT)</span>
                  <BarChart3 className="w-4 h-4" />
                </div>
                <div className="font-mono text-xs sm:text-sm text-slate-100 bg-[#07090E] border border-slate-800/80 rounded-lg p-2.5">
                  X[k] = Σ x[n]·e^(-j2πkn/{displayFftSize}) · Δf = {displayBinRes.toFixed(1)} Hz
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Converts your time waveform into {displayFftSize / 2} frequency bins spaced {displayBinRes.toFixed(1)} Hz apart so we can see every pitch inside the sound.
                </p>
              </div>

              <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4 space-y-2">
                <div className="flex items-center justify-between text-cyan-300">
                  <span className="text-xs font-semibold">4. Digital Filter Equation</span>
                  <Sliders className="w-4 h-4" />
                </div>
                <div className="font-mono text-xs sm:text-sm text-slate-100 bg-[#07090E] border border-slate-800/80 rounded-lg p-2.5">
                  y[n] = b₀x[n] + b₁x[n−1] + b₂x[n−2] − a₁y[n−1] − a₂y[n−2]
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {filterDescription} Right now this filter removes {displayEnergyRemoved.toFixed(1)}% of the original audio energy.
                </p>
              </div>
            </div>
          </div>

          {/* Real-Life Applications */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-mono text-slate-400">
                Where This Math Is Used in Real Life
              </h3>
              <button
                type="button"
                onClick={() => onNavigateTab('real-life')}
                className="text-xs text-cyan-400 hover:text-cyan-300 cursor-pointer"
              >
                Explore All 6 Real-Life Labs →
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {realLifeApplications.map((app) => {
                const Icon = app.icon;
                return (
                  <div
                    key={app.title}
                    className="rounded-xl bg-[#0D1119] border border-slate-800 p-4 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <Icon className={`w-4 h-4 ${app.accent} shrink-0`} />
                      <span className="text-xs font-semibold text-slate-100">{app.title}</span>
                    </div>
                    <div className={`text-[11px] font-mono ${app.accent}`}>{app.tag}</div>
                    <p className="text-xs text-slate-400 leading-relaxed">{app.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 6 Professional DSP Analysis Features — Always Visible & Powered by Real Audio */}
      <SoundToMathProSuite
        rawSamples={rawSamples}
        sampleRate={activeSr}
        sourceLabel={
          isRecording
            ? 'Live Recording'
            : isLiveMic
              ? 'Live Microphone'
              : sourceLabel
        }
        isStreaming={isStreaming}
        isLiveMic={isLiveMic}
        isRecording={isRecording}
        liveFreqHz={liveStats.dominantHz}
        liveRms={liveStats.rms}
        liveHarmonics={liveStats.harmonics}
        liveThdPercent={liveStats.thdPercent}
        analyzedFft={analyzed?.origFft ?? null}
        liveSpecCanvasRef={liveSpectrogramCanvasRef}
        onAskTutor={onAskTutor}
        onStartLiveMic={handleToggleLiveMic}
        onStartRecording={handleStartRecording}
        onUploadClick={() => fileInputRef.current?.click()}
      />

      <FeatureOverview
        whatIsIt="A genuine real-audio analyzer that computes waveforms, FFT spectra, frequency balance, and digital filtering strictly from your live microphone, voice recordings, or MP3/WAV uploads."
        howItWorks="Runs Hann-windowed Cooley-Tukey Radix-2 FFT on every live mic frame and Welch-averaged FFT across recorded/uploaded clips, paired with 4th-order Biquad filtering for original vs. filtered comparison."
        mathUsed="x(t) = A·sin(2πf₀t) · Sampling x[n] · Cooley-Tukey FFT · 4th-Order Biquad Filter"
        realLife="Voice assistants, music tuners, noise-cancelling headphones, mobile calls, and Wi-Fi."
      />
    </motion.div>
  );
};
