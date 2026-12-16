import React, { useMemo, useState } from 'react';
import { Volume2, Square as StopIcon, ArrowRight, Sparkles } from 'lucide-react';
import type { SignalParams, WaveformType } from '../dsp/types';
import {
  computeAliasingInfo,
  formatSignalEquation,
  generateContinuousReference,
  generateSignalBuffer,
} from '../dsp/signalGenerator';
import { computeSignalMetrics } from '../dsp/metrics';
import { playFloat32Buffer, stopAudioPlayback } from '../dsp/audioEngine';
import { SciChart } from './SciChart';
import { FeatureOverview } from './FeatureOverview';

interface SignalStudioProps {
  params: SignalParams;
  onChange: (next: SignalParams) => void;
  onNavigateTab: (tab: string) => void;
  onAskTutor: (prompt: string) => void;
}

const WAVEFORMS: Array<{ id: WaveformType; label: string }> = [
  { id: 'sine', label: 'Sine' },
  { id: 'square', label: 'Square' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'sawtooth', label: 'Sawtooth' },
  { id: 'fourier-square', label: 'Fourier Sum' },
  { id: 'composite', label: '2-Tone Mix' },
];

export const SignalStudio: React.FC<SignalStudioProps> = ({
  params,
  onChange,
  onNavigateTab,
  onAskTutor,
}) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(0.32);
  const [audioError, setAudioError] = useState<string | null>(null);

  const aliasing = useMemo(
    () => computeAliasingInfo(params.frequency, params.sampleRate),
    [params.frequency, params.sampleRate]
  );

  const equation = useMemo(() => formatSignalEquation(params), [params]);

  // Display ~3 cycles of the fundamental or minimum 12ms window
  const windowSec = useMemo(() => {
    const cycles = Math.max(0.004, Math.min(0.05, 3.5 / Math.max(20, params.frequency)));
    return cycles;
  }, [params.frequency]);

  const chartData = useMemo(() => {
    const ref = generateContinuousReference(params, windowSec, 320);
    const numSamples = Math.max(8, Math.min(180, Math.floor(windowSec * params.sampleRate)));
    const discrete = generateSignalBuffer(
      { ...params, durationSec: windowSec },
      numSamples
    );

    const refPoints = Array.from(ref.timeSec).map((t, i) => ({
      x: Number((t * 1000).toFixed(3)),
      y: Number(ref.samples[i].toFixed(4)),
    }));

    const samplePoints = Array.from(discrete.timeSec).map((t, i) => ({
      x: Number((t * 1000).toFixed(3)),
      y: Number(discrete.samples[i].toFixed(4)),
    }));

    // If aliased, show the perceived reconstructed sine wave at aliasFreqHz
    const aliasPoints =
      aliasing.isAliased && params.waveform === 'sine'
        ? Array.from(ref.timeSec).map((t) => ({
            x: Number((t * 1000).toFixed(3)),
            y: Number(
              (
                params.amplitude *
                Math.sin(
                  2 * Math.PI * aliasing.aliasFreqHz * t +
                    (params.phaseDeg * Math.PI) / 180
                )
              ).toFixed(4)
            ),
          }))
        : null;

    return { refPoints, samplePoints, aliasPoints, windowMs: windowSec * 1000 };
  }, [params, windowSec, aliasing]);

  const metrics = useMemo(() => {
    const full = generateSignalBuffer({ ...params, durationSec: 0.5 }, 4096);
    return computeSignalMetrics(full.samples, params.sampleRate);
  }, [params]);

  const handleToggleAudio = async () => {
    setAudioError(null);
    if (isPlaying) {
      stopAudioPlayback();
      setIsPlaying(false);
      return;
    }
    try {
      const audioBuffer = generateSignalBuffer({ ...params, durationSec: 1.4 });
      setIsPlaying(true);
      await playFloat32Buffer(audioBuffer.samples, params.sampleRate, {
        volume,
        onEnded: () => setIsPlaying(false),
      });
    } catch (err) {
      setIsPlaying(false);
      setAudioError(err instanceof Error ? err.message : 'Playback failed.');
    }
  };

  const update = <K extends keyof SignalParams>(key: K, value: SignalParams[K]) => {
    onChange({ ...params, [key]: value });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div>
          <p className="text-xs font-mono text-cyan-400 tracking-wide">
            02 · Trigonometric Synthesis & Nyquist Sampling
          </p>
          <h2 className="text-2xl font-semibold text-slate-50 mt-1">
            Wave Lab
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Synthesize periodic functions in continuous time, inspect discrete samples at rate fₛ, and hear how frequency, harmonics, and sampling shape sound.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleToggleAudio}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isPlaying
                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30'
                : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
            }`}
          >
            {isPlaying ? <StopIcon className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            {isPlaying ? 'Stop Sound' : 'Play Sound'}
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('fourier')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-200 bg-slate-900 border border-slate-700/80 rounded-lg hover:border-cyan-500/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Inspect FFT
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() =>
              onAskTutor(
                `Explain my current ${params.waveform} wave at ${params.frequency} Hz sampled at ${params.sampleRate} Hz${
                  aliasing.isAliased
                    ? ` (why is it aliasing to ${aliasing.aliasFreqHz.toFixed(1)} Hz?)`
                    : ' and what its equation means physically.'
                }`
              )
            }
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-violet-200 bg-violet-500/15 border border-violet-500/35 rounded-lg hover:bg-violet-500/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Explain Equation
          </button>
        </div>
      </div>

      {audioError && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-200">
          Audio Error: {audioError}
        </div>
      )}

      {/* Main Split Console */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Parameter Deck */}
        <div className="lg:col-span-4 rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-5">
          <div>
            <label className="block text-xs font-mono text-slate-400 mb-2">
              Waveform Function
            </label>
            <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#07090E] rounded-lg border border-slate-800/80">
              {WAVEFORMS.map((wf) => (
                <button
                  key={wf.id}
                  type="button"
                  onClick={() => update('waveform', wf.id)}
                  className={`px-2 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap truncate cursor-pointer ${
                    params.waveform === wf.id
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {wf.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">Amplitude (A)</span>
                <span className="font-mono text-cyan-300">{params.amplitude.toFixed(2)} V</span>
              </div>
              <input
                type="range"
                min={0.1}
                max={2.0}
                step={0.05}
                value={params.amplitude}
                onChange={(e) => update('amplitude', parseFloat(e.target.value))}
                className="w-full sci-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">Frequency (f₀)</span>
                <span className="font-mono text-cyan-300">{params.frequency.toFixed(0)} Hz</span>
              </div>
              <input
                type="range"
                min={20}
                max={2400}
                step={5}
                value={params.frequency}
                onChange={(e) => update('frequency', parseFloat(e.target.value))}
                className="w-full sci-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">Phase Shift (φ)</span>
                <span className="font-mono text-cyan-300">{params.phaseDeg.toFixed(0)}°</span>
              </div>
              <input
                type="range"
                min={-180}
                max={180}
                step={5}
                value={params.phaseDeg}
                onChange={(e) => update('phaseDeg', parseFloat(e.target.value))}
                className="w-full sci-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">Sampling Rate (fₛ)</span>
                <span className="font-mono text-violet-300">{params.sampleRate.toFixed(0)} Hz</span>
              </div>
              <input
                type="range"
                min={400}
                max={16000}
                step={100}
                value={params.sampleRate}
                onChange={(e) => update('sampleRate', parseFloat(e.target.value))}
                className="w-full sci-slider"
              />
            </div>

            {params.waveform === 'fourier-square' && (
              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-slate-300">Fourier Harmonics (K)</span>
                  <span className="font-mono text-violet-300">{params.harmonicsCount} odd terms</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={15}
                  step={1}
                  value={params.harmonicsCount}
                  onChange={(e) => update('harmonicsCount', parseInt(e.target.value, 10))}
                  className="w-full sci-slider"
                />
              </div>
            )}

            {params.waveform === 'composite' && (
              <>
                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-slate-300">Secondary Freq (f₂)</span>
                    <span className="font-mono text-violet-300">{params.secondaryFreq} Hz</span>
                  </div>
                  <input
                    type="range"
                    min={40}
                    max={2000}
                    step={5}
                    value={params.secondaryFreq}
                    onChange={(e) => update('secondaryFreq', parseFloat(e.target.value))}
                    className="w-full sci-slider"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-slate-300">Secondary Amp (A₂)</span>
                    <span className="font-mono text-violet-300">{params.secondaryAmp.toFixed(2)} V</span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={1.5}
                    step={0.05}
                    value={params.secondaryAmp}
                    onChange={(e) => update('secondaryAmp', parseFloat(e.target.value))}
                    className="w-full sci-slider"
                  />
                </div>
              </>
            )}

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">Monitor Volume</span>
                <span className="font-mono text-slate-400">{Math.round(volume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.05}
                max={0.8}
                step={0.05}
                value={volume}
                onChange={(e) => setVolume(parseFloat(e.target.value))}
                className="w-full sci-slider"
              />
            </div>
          </div>

          {/* Nyquist Status Readout */}
          <div className="pt-3 border-t border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Nyquist Limit (fₛ / 2)</span>
              <span className="font-mono text-slate-200">{aliasing.nyquistHz.toFixed(0)} Hz</span>
            </div>
            <div
              className={`text-xs font-mono ${
                aliasing.isAliased ? 'text-amber-400' : 'text-emerald-400'
              }`}
            >
              {aliasing.isAliased
                ? `▲ Aliasing Active · Folds to ${aliasing.aliasFreqHz.toFixed(1)} Hz`
                : '● Nyquist Satisfied · Exact Reconstruction'}
            </div>
          </div>
        </div>

        {/* Right Waveform Viewport & Live Equations */}
        <div className="lg:col-span-8 space-y-5">
          <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  Continuous vs. Sampled Time-Domain Waveform
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Showing {chartData.windowMs.toFixed(1)} ms window · Cyan curve = x(t), Violet points = x[n] at {params.sampleRate} Hz
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs font-mono text-slate-400">
                <span>RMS {metrics.rms.toFixed(3)} V</span>
                <span aria-hidden="true">·</span>
                <span>Period {(1000 / Math.max(1, params.frequency)).toFixed(2)} ms</span>
              </div>
            </div>

            <SciChart
              type="line"
              xType="linear"
              labels={[]}
              xLabel="Time (ms)"
              yLabel="Amplitude (V)"
              heightClass="h-72"
              datasets={[
                {
                  label: 'Continuous x(t)',
                  data: chartData.refPoints,
                  borderColor: '#06B6D4',
                  borderWidth: 2,
                  pointRadius: 0,
                  tension: 0.1,
                },
                {
                  label: `Sampled x[n] (${params.sampleRate} Hz)`,
                  data: chartData.samplePoints,
                  borderColor: '#8B5CF6',
                  backgroundColor: '#8B5CF6',
                  borderWidth: 1,
                  showLine: false,
                  pointRadius: 3.5,
                },
                ...(chartData.aliasPoints
                  ? [
                      {
                        label: `Aliased Wave (${aliasing.aliasFreqHz.toFixed(1)} Hz)`,
                        data: chartData.aliasPoints,
                        borderColor: '#F59E0B',
                        borderWidth: 1.5,
                        borderDash: [5, 4],
                        pointRadius: 0,
                        tension: 0.2,
                      },
                    ]
                  : []),
              ]}
            />
          </div>

          {/* Mathematical Equations Card */}
          <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">
                Live Mathematical Formulation
              </h3>
              <span className="text-xs font-mono text-slate-400">
                ω = 2πf = {(2 * Math.PI * params.frequency).toFixed(1)} rad/s
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-lg bg-[#07090E] border border-slate-800/80 p-3.5">
                <div className="text-xs text-slate-400 mb-1">Continuous-Time Model</div>
                <div className="font-mono text-xs sm:text-sm text-cyan-300 break-all">
                  {equation.continuousEq}
                </div>
              </div>
              <div className="rounded-lg bg-[#07090E] border border-slate-800/80 p-3.5">
                <div className="text-xs text-slate-400 mb-1">Discrete-Time Sequence (n = 0, 1, 2…)</div>
                <div className="font-mono text-xs sm:text-sm text-violet-300 break-all">
                  {equation.discreteEq}
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              {equation.description}
            </p>

            {/* Telemetry Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-slate-800">
              <div>
                <div className="text-xs text-slate-400">Peak-to-Peak</div>
                <div className="text-lg font-mono font-semibold text-slate-100 mt-0.5">
                  {metrics.peakToPeak.toFixed(3)} <span className="text-xs text-slate-400">V</span>
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Crest Factor</div>
                <div className="text-lg font-mono font-semibold text-slate-100 mt-0.5">
                  {metrics.crestFactor.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Zero-Cross Rate</div>
                <div className="text-lg font-mono font-semibold text-slate-100 mt-0.5">
                  {metrics.zeroCrossingRate.toFixed(0)} <span className="text-xs text-slate-400">Hz</span>
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">THD</div>
                <div className="text-lg font-mono font-semibold text-slate-100 mt-0.5">
                  {metrics.thdPercent.toFixed(1)} <span className="text-xs text-slate-400">%</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <FeatureOverview
        whatIsIt="An interactive mathematical waveform synthesizer and discrete sampling oscilloscope."
        howItWorks="Adjust amplitude, frequency, phase, and sampling rate to compute continuous curves x(t) alongside discrete ADC samples x[n] and synthesize real audio."
        mathUsed="x(t) = A·sin(2πft + φ) · Fourier Partial Sums · Nyquist f_s > 2f_max"
        realLife="Music synthesizers, mobile radio carrier modulation, and digital audio ADCs (44.1 kHz)."
      />
    </div>
  );
};
