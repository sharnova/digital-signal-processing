import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart2,
  Layers,
  Mic,
  RadioTower,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { FFTResult } from '../dsp/types';
import {
  buildFourierVisualWaves,
  computePitchContour,
  computePitchWithCents,
  computeSTFTSpectrogram,
} from '../dsp/soundAnalysis';
import { SciChart } from './SciChart';

import pitchImg from '../assets/images/dsp_live_pitch_tuner_1797060142812.jpg';
import spectrogramImg from '../assets/images/dsp_audio_spectrogram_1797060144401.jpg';
import harmonicsImg from '../assets/images/dsp_harmonic_breakdown_1797060144723.jpg';

export type ProToolId = 'pitch' | 'spectrogram' | 'harmonics';

export interface SoundToMathProSuiteProps {
  rawSamples: Float32Array | null;
  sampleRate: number;
  sourceLabel: string;
  isStreaming: boolean;
  isLiveMic?: boolean;
  isRecording?: boolean;
  liveFreqHz: number;
  liveRms: number;
  liveHarmonics: FFTResult['harmonics'];
  liveThdPercent: number;
  analyzedFft: FFTResult | null;
  liveSpecCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  onAskTutor: (prompt: string) => void;
  onStartLiveMic?: () => void;
  onStartRecording?: () => void;
  onUploadClick?: () => void;
}

const PRO_JUMP_LINKS: Array<{
  id: ProToolId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'pitch', label: '1. Live Pitch & Frequency Detector', icon: Activity },
  { id: 'spectrogram', label: '2. Real-Time Audio Spectrogram', icon: Layers },
  { id: 'harmonics', label: '3. Harmonic Breakdown & Fourier Series', icon: BarChart2 },
];

/** Maps normalized intensity [0..1] to an obsidian -> indigo -> cyan -> bright white scientific color ramp. */
export function spectrogramColor(v: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, v));
  if (x < 0.25) {
    const t = x / 0.25;
    return [Math.round(7 + t * 18), Math.round(9 + t * 24), Math.round(14 + t * 62)];
  }
  if (x < 0.55) {
    const t = (x - 0.25) / 0.3;
    return [Math.round(25 - t * 19), Math.round(33 + t * 149), Math.round(76 + t * 136)];
  }
  if (x < 0.82) {
    const t = (x - 0.55) / 0.27;
    return [Math.round(6 + t * 120), Math.round(182 + t * 58), Math.round(212 + t * 34)];
  }
  const t = (x - 0.82) / 0.18;
  return [Math.round(126 + t * 129), Math.round(240 + t * 15), Math.round(246 + t * 9)];
}

export const SoundToMathProSuite: React.FC<SoundToMathProSuiteProps> = ({
  rawSamples,
  sampleRate,
  sourceLabel,
  isStreaming,
  liveFreqHz,
  liveRms,
  liveHarmonics,
  liveThdPercent,
  analyzedFft,
  liveSpecCanvasRef,
  onAskTutor,
  onStartLiveMic,
  onStartRecording,
  onUploadClick,
}) => {
  const clipSpecCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Rolling live frequency history (Hz) captured strictly from real microphone stream
  const [livePitchHistory, setLivePitchHistory] = useState<
    Array<{ tLabel: string; hz: number }>
  >([]);
  const streamTickRef = useRef<number>(0);

  useEffect(() => {
    if (!isStreaming) {
      streamTickRef.current = 0;
      setLivePitchHistory([]);
      return;
    }
    streamTickRef.current += 1;
    const secLabel = `${(streamTickRef.current * 0.1).toFixed(1)}s`;
    const validHz = liveFreqHz > 25 ? Number(liveFreqHz.toFixed(1)) : 0;
    setLivePitchHistory((prev) => [...prev.slice(-49), { tLabel: secLabel, hz: validHz }]);
  }, [isStreaming, liveFreqHz]);

  const scrollToFeature = (id: ProToolId) => {
    const el = document.getElementById(`pro-dsp-${id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // 1. Live Pitch & Frequency Detail + Clip Pitch Contour Graph
  const activePitchHz = isStreaming
    ? liveFreqHz
    : analyzedFft?.dominantFrequency ?? 0;
  const pitchDetail = useMemo(
    () => computePitchWithCents(activePitchHz),
    [activePitchHz]
  );

  const clipPitchContour = useMemo(() => {
    if (!rawSamples || isStreaming) return [];
    return computePitchContour(rawSamples, sampleRate, 60);
  }, [rawSamples, sampleRate, isStreaming]);

  const pitchGraphData = useMemo(() => {
    if (isStreaming) {
      return {
        labels: livePitchHistory.map((p) => p.tLabel),
        values: livePitchHistory.map((p) => p.hz),
        xLabel: 'Live Stream Time (s)',
      };
    }
    return {
      labels: clipPitchContour.map((p) => p.timeLabel),
      values: clipPitchContour.map((p) => p.freqHz),
      xLabel: 'Clip Time (s)',
    };
  }, [isStreaming, livePitchHistory, clipPitchContour]);

  // 2. Full-Clip STFT Spectrogram (computed from actual recorded/uploaded MP3/WAV clip)
  const clipSpectrogram = useMemo(() => {
    if (!rawSamples || isStreaming) return null;
    return computeSTFTSpectrogram(rawSamples, sampleRate, 1024, 150);
  }, [rawSamples, sampleRate, isStreaming]);

  useEffect(() => {
    if (!clipSpectrogram || !clipSpecCanvasRef.current) return;
    const canvas = clipSpecCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#07090E';
    ctx.fillRect(0, 0, w, h);

    const cols = clipSpectrogram.columns;
    const numCols = cols.length;
    const numBins = clipSpectrogram.numBins;
    if (numCols === 0 || numBins === 0) return;

    const colW = w / numCols;
    const binH = h / numBins;

    for (let c = 0; c < numCols; c++) {
      const col = cols[c];
      for (let b = 0; b < numBins; b++) {
        const [r, g, bl] = spectrogramColor(col[b]);
        ctx.fillStyle = `rgb(${r},${g},${bl})`;
        const y = h - (b + 1) * binH;
        ctx.fillRect(c * colW, y, Math.ceil(colW + 0.5), Math.ceil(binH + 0.5));
      }
    }

    // Subtle frequency guide ticks
    ctx.fillStyle = 'rgba(241, 245, 249, 0.82)';
    ctx.font = '11px "JetBrains Mono", monospace';
    const maxHz = clipSpectrogram.maxHz;
    [500, 1000, 2000, 3000].forEach((f) => {
      if (f < maxHz) {
        const y = h - (f / maxHz) * h;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
        ctx.fillText(`${f} Hz`, 8, Math.max(12, y - 4));
      }
    });
  }, [clipSpectrogram]);

  // 3. Harmonics & Visual Fourier Series Waves
  const harmonicsList = isStreaming
    ? liveHarmonics
    : analyzedFft?.harmonics ?? [];
  const activeThd = isStreaming
    ? liveThdPercent
    : analyzedFft?.thdPercent ?? 0;

  const fundamentalHarmonic = harmonicsList.length > 0 ? harmonicsList[0] : null;
  const fundamentalNote = useMemo(
    () =>
      fundamentalHarmonic
        ? computePitchWithCents(fundamentalHarmonic.frequency).note
        : '—',
    [fundamentalHarmonic]
  );

  const fourierVisual = useMemo(
    () => buildFourierVisualWaves(harmonicsList, 140),
    [harmonicsList]
  );

  const renderCaptureButtons = (primaryLabel?: string) => (
    <div className="flex flex-wrap gap-2 pt-1">
      {onStartLiveMic && (
        <button
          type="button"
          onClick={onStartLiveMic}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-cyan-500 text-slate-950 hover:bg-cyan-400 transition-colors whitespace-nowrap cursor-pointer"
        >
          <RadioTower className="w-3.5 h-3.5" />
          {primaryLabel || 'Start Live Mic'}
        </button>
      )}
      {onStartRecording && (
        <button
          type="button"
          onClick={onStartRecording}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-teal-200 border border-teal-500/40 hover:bg-teal-500/15 transition-colors whitespace-nowrap cursor-pointer"
        >
          <Mic className="w-3.5 h-3.5" />
          Record Voice Clip
        </button>
      )}
      {onUploadClick && (
        <button
          type="button"
          onClick={onUploadClick}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-slate-200 border border-slate-700 hover:border-cyan-500/50 transition-colors whitespace-nowrap cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" />
          Upload MP3 / WAV
        </button>
      )}
    </div>
  );

  return (
    <div className="space-y-8">
      {/* Compact Header + Smooth Jump Bar for the 3 Core Features */}
      <div className="rounded-2xl bg-[#0B1428] border border-cyan-500/20 p-6 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <p className="text-sm font-mono text-cyan-300">
              Sound to Math · 3 Core Audio-Math Modules (1 by 1)
            </p>
            <h3 className="text-xl sm:text-2xl font-bold text-white">
              Live Pitch, Real-Time Spectrogram &amp; Visual Fourier Harmonics
            </h3>
          </div>
          <span className="text-sm font-mono text-slate-300">
            {isStreaming
              ? 'Live Microphone Stream Active'
              : rawSamples
                ? `Audio Loaded · ${sourceLabel}`
                : 'Ready · Use Microphone or Upload MP3 / WAV'}
          </span>
        </div>

        <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
          {PRO_JUMP_LINKS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToFeature(item.id)}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-xl bg-[#060C1A] text-slate-200 border border-slate-800 hover:border-cyan-400/50 hover:text-cyan-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Icon className="w-4 h-4 text-cyan-300" />
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* ====================================================================
          01. LIVE PITCH & FREQUENCY DETECTOR
         ==================================================================== */}
      <section
        id="pro-dsp-pitch"
        className="scroll-mt-24 rounded-2xl bg-[#0B1428] border border-cyan-500/20 overflow-hidden shadow-[0_10px_36px_-18px_rgba(6,182,212,0.22)]"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 border-b border-slate-800/80">
          <div className="lg:col-span-5 bg-[#060C1A] border-b lg:border-b-0 lg:border-r border-slate-800/80 overflow-hidden">
            <img
              src={pitchImg}
              alt="Acoustic tuning fork emitting glowing sound waves with precision pitch dial"
              className="w-full h-56 lg:h-full object-cover"
            />
          </div>
          <div className="lg:col-span-7 p-6 sm:p-7 flex flex-col justify-between gap-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-mono text-cyan-300">
                  01 / 03 · Pitch &amp; Musical Frequency Mathematics
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onAskTutor(
                      `My Live Pitch & Frequency Detector measured ${pitchDetail.frequencyHz.toFixed(
                        1
                      )} Hz (musical note ${pitchDetail.note}, ${pitchDetail.cents} cents). Explain how sound frequency in Hz maps to musical notes step by step.`
                    )
                  }
                  className="inline-flex items-center gap-1.5 text-sm text-cyan-300 hover:text-cyan-200 whitespace-nowrap cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  Explain with Math AI
                </button>
              </div>
              <h4 className="text-2xl font-bold text-white">
                Live Pitch &amp; Frequency Detector
              </h4>
              <p className="text-base text-slate-300 leading-relaxed">
                Detects your sound&apos;s exact frequency in Hertz (Hz), identifies the matching musical note (like A4 or C4), and plots a live frequency graph over time.
              </p>
            </div>
            <div className="rounded-xl bg-[#060C1A] border border-slate-800 px-4 py-3 font-mono text-sm text-cyan-200">
              MIDI = 69 + 12 · log₂(f₀ / 440) · Cents = 100 · (MIDI − round(MIDI))
            </div>
          </div>
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          {/* Musical Note + Hz Readout + Cents Tuner */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
            <div className="lg:col-span-7 rounded-xl bg-[#07090E] border border-slate-800 p-5 space-y-5">
              <div className="flex flex-wrap items-baseline justify-between gap-4">
                <div>
                  <span className="text-xs font-mono text-slate-400 block">
                    Musical Note
                  </span>
                  <span className="text-4xl sm:text-5xl font-bold font-display text-cyan-300">
                    {pitchDetail.note}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-xs font-mono text-slate-400 block">
                    Detected Frequency (Hz)
                  </span>
                  <span className="text-2xl sm:text-3xl font-mono font-bold text-slate-100 tabular-nums">
                    {pitchDetail.frequencyHz > 0
                      ? `${pitchDetail.frequencyHz.toFixed(2)} Hz`
                      : '— Hz'}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between text-[11px] font-mono text-slate-500">
                  <span>−50¢ Flat</span>
                  <span className="text-emerald-400">0¢ In Tune</span>
                  <span>+50¢ Sharp</span>
                </div>
                <div className="relative h-4 rounded-full bg-slate-900 border border-slate-800 overflow-hidden">
                  <div className="absolute left-1/2 top-0 bottom-0 w-0.5 bg-emerald-400/70 -translate-x-1/2" />
                  {pitchDetail.frequencyHz > 0 && (
                    <div
                      className="absolute top-0.5 bottom-0.5 w-3 rounded-full bg-cyan-400 transition-all duration-100"
                      style={{
                        left: `calc(${((pitchDetail.cents + 50) / 100) * 100}% - 6px)`,
                      }}
                    />
                  )}
                </div>
                <div className="text-xs text-slate-400 flex justify-between font-mono">
                  <span>Signal Level (RMS): {(isStreaming ? liveRms : 0).toFixed(3)}</span>
                  <span>
                    {pitchDetail.frequencyHz > 0
                      ? Math.abs(pitchDetail.cents) <= 8
                        ? 'In tune'
                        : pitchDetail.cents > 0
                          ? 'Slightly sharp'
                          : 'Slightly flat'
                      : isStreaming
                        ? 'Speak, sing, or hum to detect pitch'
                        : 'Waiting for real audio input'}
                  </span>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 space-y-3">
              <div className="grid grid-cols-2 gap-3 text-xs font-mono">
                <div className="rounded-lg bg-[#07090E] border border-slate-800 p-3.5">
                  <span className="text-slate-400 block">Exact Note Target</span>
                  <span className="text-slate-100 font-semibold text-base mt-1 block tabular-nums">
                    {pitchDetail.targetHz > 0 ? `${pitchDetail.targetHz.toFixed(1)} Hz` : '—'}
                  </span>
                </div>
                <div className="rounded-lg bg-[#07090E] border border-slate-800 p-3.5">
                  <span className="text-slate-400 block">Tuning Offset</span>
                  <span
                    className={`font-semibold text-base mt-1 block tabular-nums ${
                      Math.abs(pitchDetail.cents) <= 10
                        ? 'text-emerald-400'
                        : 'text-amber-300'
                    }`}
                  >
                    {pitchDetail.frequencyHz > 0
                      ? `${pitchDetail.cents >= 0 ? '+' : ''}${pitchDetail.cents} ¢`
                      : '—'}
                  </span>
                </div>
              </div>

              {!isStreaming && !rawSamples && (
                <div className="rounded-lg bg-[#07090E] border border-slate-800 p-3.5 space-y-2.5">
                  <p className="text-xs text-slate-400">
                    Start live microphone or upload an MP3/WAV file to detect pitch in Hz:
                  </p>
                  {renderCaptureButtons('Start Live Pitch Detector')}
                </div>
              )}
            </div>
          </div>

          {/* Live Frequency Graph (Hz over time) */}
          <div className="rounded-xl bg-[#07090E] border border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                {isStreaming
                  ? 'Live Frequency Graph (Detected Hz Over Time)'
                  : 'Clip Pitch Contour Graph (Frequency in Hz Over Time)'}
              </span>
              <span className="text-[11px] font-mono text-cyan-300">
                Autocorrelation Fundamental Tracker
              </span>
            </div>

            {pitchGraphData.values.length > 1 ? (
              <SciChart
                type="line"
                labels={pitchGraphData.labels}
                xLabel={pitchGraphData.xLabel}
                yLabel="Frequency (Hz)"
                heightClass="h-52"
                datasets={[
                  {
                    label: 'Detected Pitch (Hz)',
                    data: pitchGraphData.values,
                    borderColor: '#06B6D4',
                    backgroundColor: 'rgba(6, 182, 212, 0.14)',
                    fill: true,
                    borderWidth: 2,
                    pointRadius: 0,
                  },
                ]}
              />
            ) : (
              <div className="h-36 rounded-lg border border-dashed border-slate-800 flex items-center justify-center text-xs text-slate-500 font-mono text-center px-4">
                Start Live Mic, record your voice, or upload MP3/WAV to see your live frequency graph in Hz.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ====================================================================
          02. REAL-TIME AUDIO SPECTROGRAM
         ==================================================================== */}
      <section
        id="pro-dsp-spectrogram"
        className="scroll-mt-24 rounded-2xl bg-[#0B1428] border border-cyan-500/20 overflow-hidden shadow-[0_10px_36px_-18px_rgba(6,182,212,0.22)]"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 border-b border-slate-800/80">
          <div className="lg:col-span-5 bg-[#060C1A] border-b lg:border-b-0 lg:border-r border-slate-800/80 overflow-hidden">
            <img
              src={spectrogramImg}
              alt="Glowing cyan, indigo, and white 3D audio frequency spectrogram ribbon"
              className="w-full h-56 lg:h-full object-cover"
            />
          </div>
          <div className="lg:col-span-7 p-6 sm:p-7 flex flex-col justify-between gap-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-mono text-teal-300">
                  02 / 03 · Short-Time Fourier Transform (STFT) Color Map
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onAskTutor(
                      `Explain how a Real-Time Audio Spectrogram uses Short-Time Fourier Transform (STFT) and colors to show changing sound frequencies over time.`
                    )
                  }
                  className="inline-flex items-center gap-1.5 text-sm text-cyan-300 hover:text-cyan-200 whitespace-nowrap cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  Explain with Math AI
                </button>
              </div>
              <h4 className="text-2xl font-bold text-white">
                Real-Time Audio Spectrogram
              </h4>
              <p className="text-base text-slate-300 leading-relaxed">
                Visualizes how sound frequencies change over time using colors—supporting both live microphone streaming and uploaded MP3/WAV audio files.
              </p>
            </div>
            <div className="rounded-xl bg-[#060C1A] border border-slate-800 px-4 py-3 font-mono text-sm text-teal-200">
              STFT(m, k) = Σ x[n] · w[n − m] · e^(−j2πkn / N)
            </div>
          </div>
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          {isStreaming ? (
            <canvas
              ref={liveSpecCanvasRef}
              width={960}
              height={260}
              className="w-full h-64 rounded-xl border border-slate-800 bg-[#07090E]"
            />
          ) : rawSamples ? (
            <canvas
              ref={clipSpecCanvasRef}
              width={960}
              height={260}
              className="w-full h-64 rounded-xl border border-slate-800 bg-[#07090E]"
            />
          ) : (
            <div className="rounded-xl border border-dashed border-slate-700 bg-[#07090E] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-200">
                  Live Microphone &amp; MP3/WAV Spectrogram Ready
                </p>
                <p className="text-xs text-slate-400">
                  Start your microphone to watch frequencies scroll in glowing colors in real time, or upload an MP3/WAV file to map its entire frequency timeline.
                </p>
              </div>
              {renderCaptureButtons('Start Live Spectrogram')}
            </div>
          )}

          {/* Explicit Color Intensity Legend */}
          <div className="rounded-lg bg-[#07090E] border border-slate-800 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-1">
              <span className="text-[11px] font-mono text-slate-400 whitespace-nowrap">
                Quiet
              </span>
              <div
                className="h-2.5 flex-1 max-w-xs rounded-full"
                style={{
                  background:
                    'linear-gradient(90deg, #07090E 0%, #19214C 28%, #06B6D4 60%, #7EF0F6 85%, #FFFFFF 100%)',
                }}
              />
              <span className="text-[11px] font-mono text-cyan-200 whitespace-nowrap">
                Loud Peak
              </span>
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              X-Axis: Time · Y-Axis: Frequency (0–4000 Hz) · Hann Window STFT
            </span>
          </div>
        </div>
      </section>

      {/* ====================================================================
          03. HARMONIC BREAKDOWN & VISUAL FOURIER SERIES
         ==================================================================== */}
      <section
        id="pro-dsp-harmonics"
        className="scroll-mt-24 rounded-2xl bg-[#0B1428] border border-cyan-500/20 overflow-hidden shadow-[0_10px_36px_-18px_rgba(6,182,212,0.22)]"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 border-b border-slate-800/80">
          <div className="lg:col-span-5 bg-[#060C1A] border-b lg:border-b-0 lg:border-r border-slate-800/80 overflow-hidden">
            <img
              src={harmonicsImg}
              alt="Wave prism separating a composite sound wave into stacked harmonic sine waves"
              className="w-full h-56 lg:h-full object-cover"
            />
          </div>
          <div className="lg:col-span-7 p-6 sm:p-7 flex flex-col justify-between gap-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-mono text-violet-300">
                  03 / 03 · Fundamental Frequency &amp; Visual Fourier Series
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onAskTutor(
                      `My Harmonic Breakdown detected fundamental frequency ${
                        fundamentalHarmonic
                          ? `${fundamentalHarmonic.frequency.toFixed(1)} Hz`
                          : 'f1'
                      }, ${harmonicsList.length} harmonics, and ${activeThd.toFixed(
                        1
                      )}% THD. Explain how the Fourier Series adds harmonic sine waves to create sound timbre.`
                    )
                  }
                  className="inline-flex items-center gap-1.5 text-sm text-cyan-300 hover:text-cyan-200 whitespace-nowrap cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  Explain with Math AI
                </button>
              </div>
              <h4 className="text-2xl font-bold text-white">
                Harmonic Breakdown &amp; Fourier Series
              </h4>
              <p className="text-base text-slate-300 leading-relaxed">
                Identifies the fundamental frequency f₁, lists every overtone harmonic (2f₁, 3f₁, 4f₁…), and visually demonstrates how Fourier Series adds pure sine waves together to build your sound.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#060C1A] border border-slate-800 px-4 py-3 font-mono text-sm text-violet-200">
              <span>x(t) = Σ c_k · sin(2π · k · f₁ · t + θ_k)</span>
              <span className="text-cyan-300 tabular-nums">THD = {activeThd.toFixed(1)}%</span>
            </div>
          </div>
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          {/* Fundamental Frequency Highlight Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono tabular-nums">
            <div className="rounded-xl bg-[#07090E] border border-cyan-500/35 p-3.5">
              <span className="text-[11px] text-slate-400 block">
                Fundamental Frequency (f₁)
              </span>
              <span className="text-xl font-bold text-cyan-300 mt-1 block">
                {fundamentalHarmonic
                  ? `${fundamentalHarmonic.frequency.toFixed(1)} Hz`
                  : '— Hz'}
              </span>
              <span className="text-[11px] text-teal-300">Note: {fundamentalNote}</span>
            </div>
            <div className="rounded-xl bg-[#07090E] border border-slate-800 p-3.5">
              <span className="text-[11px] text-slate-400 block">
                Detected Harmonics
              </span>
              <span className="text-xl font-bold text-slate-100 mt-1 block">
                {harmonicsList.length}
              </span>
              <span className="text-[11px] text-slate-400">
                Integer multiples (k · f₁)
              </span>
            </div>
            <div className="rounded-xl bg-[#07090E] border border-slate-800 p-3.5">
              <span className="text-[11px] text-slate-400 block">
                Harmonic Richness (THD)
              </span>
              <span className="text-xl font-bold text-violet-300 mt-1 block">
                {activeThd.toFixed(1)}%
              </span>
              <span className="text-[11px] text-slate-400">
                Overtones relative to f₁
              </span>
            </div>
          </div>

          {harmonicsList.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-700 bg-[#07090E] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-200">
                  {isStreaming || rawSamples
                    ? 'No Clear Periodic Harmonics Detected Yet'
                    : 'Harmonic Breakdown & Visual Fourier Series Ready'}
                </p>
                <p className="text-xs text-slate-400">
                  {isStreaming || rawSamples
                    ? 'Hum a steady note or upload a musical recording to inspect its fundamental frequency and Fourier sine waves.'
                    : 'Start Live Mic, hum a note, or upload an MP3/WAV file to see its fundamental frequency, harmonics, and visual Fourier wave addition.'}
                </p>
              </div>
              {!isStreaming && !rawSamples && renderCaptureButtons('Analyze Harmonics')}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Visual Fourier Series Wave Decomposition Chart */}
              {fourierVisual && (
                <div className="rounded-xl bg-[#07090E] border border-slate-800 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-semibold text-slate-100 block">
                        Visual Fourier Series: Adding Your Real Harmonic Sine Waves
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Each dashed curve is one harmonic sine wave from your sound (f₁, 2f₁, 3f₁…). Adding them produces the solid cyan composite waveform.
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-violet-300">
                      2 Cycles of f₁ ({fourierVisual.fundamentalHz.toFixed(1)} Hz)
                    </span>
                  </div>

                  <SciChart
                    type="line"
                    labels={fourierVisual.labels}
                    xLabel="Time (ms)"
                    yLabel="Normalized Amplitude"
                    heightClass="h-60"
                    datasets={[
                      {
                        label: 'Fourier Series Sum (Composite Wave)',
                        data: fourierVisual.summedWave,
                        borderColor: '#06B6D4',
                        backgroundColor: 'rgba(6, 182, 212, 0.12)',
                        fill: true,
                        borderWidth: 2.5,
                        pointRadius: 0,
                      },
                      ...fourierVisual.harmonicWaves.map((hw, idx) => {
                        const colors = ['#14B8A6', '#8B5CF6', '#F59E0B', '#EC4899'];
                        return {
                          label: `k=${hw.order} (${hw.frequencyHz.toFixed(0)} Hz)`,
                          data: hw.values,
                          borderColor: colors[idx % colors.length],
                          borderDash: [5, 4],
                          borderWidth: 1.4,
                          pointRadius: 0,
                        };
                      }),
                    ]}
                  />
                </div>
              )}

              {/* Harmonics & Frequencies Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-800 bg-[#07090E]">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400 font-mono">
                      <th className="py-2.5 px-4">Harmonic</th>
                      <th className="py-2.5 px-4">Frequency</th>
                      <th className="py-2.5 px-4">Amplitude</th>
                      <th className="py-2.5 px-4">Relative Strength</th>
                      <th className="py-2.5 px-4">Phase</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono text-slate-200 tabular-nums">
                    {harmonicsList.map((h) => (
                      <tr key={h.order}>
                        <td className="py-2.5 px-4 text-cyan-300">
                          k = {h.order} {h.order === 1 ? '(Fundamental f₁)' : `(${h.order}·f₁)`}
                        </td>
                        <td className="py-2.5 px-4">{h.frequency.toFixed(1)} Hz</td>
                        <td className="py-2.5 px-4">{h.amplitude.toFixed(4)}</td>
                        <td className="py-2.5 px-4 w-56">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-gradient-to-r from-cyan-500 to-violet-500"
                                style={{ width: `${Math.min(100, h.relativePercent)}%` }}
                              />
                            </div>
                            <span className="w-12 text-right">{h.relativePercent.toFixed(1)}%</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-slate-400">{h.phaseDeg.toFixed(1)}°</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
