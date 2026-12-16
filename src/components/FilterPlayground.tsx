import React, { useMemo, useState } from 'react';
import { Volume2, Square as StopIcon, Sparkles } from 'lucide-react';
import type { FilterParams, FilterType } from '../dsp/types';
import {
  applyFilter,
  computeBiquadCoefficients,
  computeFrequencyResponse,
  computeWindowedSincKernel,
  convolveDiscrete,
} from '../dsp/filters';
import { computeFFT } from '../dsp/fft';
import { playFloat32Buffer, stopAudioPlayback } from '../dsp/audioEngine';
import { SciChart } from './SciChart';
import { FeatureOverview } from './FeatureOverview';

interface FilterPlaygroundProps {
  filterParams: FilterParams;
  onChange: (next: FilterParams) => void;
  onAskTutor: (prompt: string) => void;
}

export const FilterPlayground: React.FC<FilterPlaygroundProps> = ({
  filterParams,
  onChange,
  onAskTutor,
}) => {
  const sampleRate = 8000;
  const [implementation, setImplementation] = useState<'iir' | 'fir'>('iir');
  const [playingMode, setPlayingMode] = useState<'before' | 'after' | null>(null);

  const coeff = useMemo(
    () =>
      computeBiquadCoefficients(
        filterParams.type,
        filterParams.cutoffHz,
        sampleRate,
        filterParams.qFactor,
        filterParams.cutoffHighHz
      ),
    [filterParams]
  );

  const freqResponse = useMemo(
    () => computeFrequencyResponse(filterParams, sampleRate, 160),
    [filterParams]
  );

  const firKernel = useMemo(
    () =>
      computeWindowedSincKernel(
        filterParams.type === 'bandpass' || filterParams.type === 'bandstop'
          ? 'lowpass'
          : filterParams.type,
        filterParams.cutoffHz,
        sampleRate,
        41
      ),
    [filterParams]
  );

  // Broadband test mixture: 120 Hz + 480 Hz + 1350 Hz + 2600 Hz
  const testSignals = useMemo(() => {
    const count = 4000;
    const raw = new Float32Array(count);
    for (let n = 0; n < count; n++) {
      const t = n / sampleRate;
      raw[n] =
        0.5 * Math.sin(2 * Math.PI * 120 * t) +
        0.5 * Math.sin(2 * Math.PI * 480 * t) +
        0.5 * Math.sin(2 * Math.PI * 1350 * t) +
        0.5 * Math.sin(2 * Math.PI * 2600 * t);
    }
    const filtered =
      implementation === 'iir'
        ? applyFilter(raw, filterParams, sampleRate)
        : convolveDiscrete(raw, firKernel);

    const fftBefore = computeFFT(raw, sampleRate, 1024, 'hann');
    const fftAfter = computeFFT(filtered, sampleRate, 1024, 'hann');
    return { raw, filtered, fftBefore, fftAfter };
  }, [filterParams, implementation, firKernel]);

  const bodeLabels = useMemo(
    () => freqResponse.map((p) => p.frequency.toFixed(0)),
    [freqResponse]
  );

  const testSpecPlot = useMemo(() => {
    const step = Math.max(1, Math.floor(testSignals.fftBefore.bins.length / 150));
    const labels: string[] = [];
    const before: number[] = [];
    const after: number[] = [];
    for (let i = 0; i < testSignals.fftBefore.bins.length; i += step) {
      labels.push(testSignals.fftBefore.bins[i].frequency.toFixed(0));
      before.push(Number(testSignals.fftBefore.bins[i].magnitude.toFixed(4)));
      after.push(Number(testSignals.fftAfter.bins[i].magnitude.toFixed(4)));
    }
    return { labels, before, after };
  }, [testSignals]);

  const handlePlay = async (mode: 'before' | 'after') => {
    if (playingMode === mode) {
      stopAudioPlayback();
      setPlayingMode(null);
      return;
    }
    const buf = mode === 'before' ? testSignals.raw : testSignals.filtered;
    setPlayingMode(mode);
    await playFloat32Buffer(buf, sampleRate, {
      volume: 0.25,
      onEnded: () => setPlayingMode(null),
    });
  };

  const update = <K extends keyof FilterParams>(key: K, val: FilterParams[K]) => {
    onChange({ ...filterParams, [key]: val });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div>
          <p className="text-xs font-mono text-cyan-400 tracking-wide">
            05 · Transfer Functions H(z), Bode Plots & Convolution
          </p>
          <h2 className="text-2xl font-semibold text-slate-50 mt-1">
            Filter Lab
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Shape frequency responses with real bilinear-transform Biquad IIR filters or direct FIR Windowed-Sinc convolution, and audition how 120 / 480 / 1350 / 2600 Hz tones respond.
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            onAskTutor(
              `Explain the transfer function and frequency response of my ${filterParams.order}th-order ${filterParams.type} filter with cutoff ${filterParams.cutoffHz} Hz and Q = ${filterParams.qFactor.toFixed(
                2
              )}. What happens to frequencies above and below cutoff?`
            )
          }
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-violet-200 bg-violet-500/15 border border-violet-500/35 rounded-lg hover:bg-violet-500/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start lg:self-auto"
        >
          <Sparkles className="w-3.5 h-3.5" />
          Explain Filter Math
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Controls */}
        <div className="lg:col-span-4 rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-5">
          <div>
            <label className="block text-xs font-mono text-slate-400 mb-2">
              Filter Topology
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {(['lowpass', 'highpass', 'bandpass', 'bandstop'] as FilterType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => update('type', t)}
                  className={`px-3 py-2 text-xs font-medium rounded-md border capitalize cursor-pointer ${
                    filterParams.type === t
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                      : 'bg-[#07090E] text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <span className="text-slate-300">
                {filterParams.type === 'bandpass' || filterParams.type === 'bandstop'
                  ? 'Lower Cutoff (f₁)'
                  : 'Cutoff Frequency (f_c)'}
              </span>
              <span className="font-mono text-cyan-300">{filterParams.cutoffHz} Hz</span>
            </div>
            <input
              type="range"
              min={60}
              max={3600}
              step={20}
              value={filterParams.cutoffHz}
              onChange={(e) => update('cutoffHz', parseInt(e.target.value, 10))}
              className="w-full sci-slider"
            />
          </div>

          {(filterParams.type === 'bandpass' || filterParams.type === 'bandstop') && (
            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">Upper Cutoff (f₂)</span>
                <span className="font-mono text-cyan-300">{filterParams.cutoffHighHz} Hz</span>
              </div>
              <input
                type="range"
                min={Math.min(3800, filterParams.cutoffHz + 60)}
                max={3850}
                step={20}
                value={filterParams.cutoffHighHz}
                onChange={(e) => update('cutoffHighHz', parseInt(e.target.value, 10))}
                className="w-full sci-slider"
              />
            </div>
          )}

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <span className="text-slate-300">Resonance (Q-Factor)</span>
              <span className="font-mono text-violet-300">{filterParams.qFactor.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0.35}
              max={6.0}
              step={0.05}
              value={filterParams.qFactor}
              onChange={(e) => update('qFactor', parseFloat(e.target.value))}
              className="w-full sci-slider"
            />
          </div>

          <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-800">
            <span className="text-slate-300">Cascade Slope</span>
            <div className="flex gap-1.5">
              {([2, 4] as const).map((ord) => (
                <button
                  key={ord}
                  type="button"
                  onClick={() => update('order', ord)}
                  className={`px-3 py-1 rounded border font-mono cursor-pointer ${
                    filterParams.order === ord
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                      : 'bg-[#07090E] text-slate-400 border-slate-800'
                  }`}
                >
                  {ord === 2 ? '12 dB/oct' : '24 dB/oct'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300">Processing Kernel</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setImplementation('iir')}
                className={`px-2.5 py-1 rounded border font-mono cursor-pointer ${
                  implementation === 'iir'
                    ? 'bg-violet-500/20 text-violet-200 border-violet-500/40'
                    : 'bg-[#07090E] text-slate-400 border-slate-800'
                }`}
              >
                Biquad IIR
              </button>
              <button
                type="button"
                onClick={() => setImplementation('fir')}
                className={`px-2.5 py-1 rounded border font-mono cursor-pointer ${
                  implementation === 'fir'
                    ? 'bg-violet-500/20 text-violet-200 border-violet-500/40'
                    : 'bg-[#07090E] text-slate-400 border-slate-800'
                }`}
              >
                Sinc FIR
              </button>
            </div>
          </div>

          {/* Biquad Coefficients Box */}
          <div className="rounded-lg bg-[#07090E] border border-slate-800 p-3.5 space-y-1.5 text-xs font-mono">
            <div className="text-slate-400 mb-1">Difference Equation Coefficients</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-slate-200">
              <span>b₀ = {coeff.b0.toFixed(5)}</span>
              <span>a₁ = {coeff.a1.toFixed(5)}</span>
              <span>b₁ = {coeff.b1.toFixed(5)}</span>
              <span>a₂ = {coeff.a2.toFixed(5)}</span>
              <span>b₂ = {coeff.b2.toFixed(5)}</span>
              <span className="text-cyan-400">fₛ = {sampleRate} Hz</span>
            </div>
          </div>
        </div>

        {/* Charts */}
        <div className="lg:col-span-8 space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5">
              <h3 className="text-sm font-semibold text-slate-100 mb-1">
                Bode Magnitude Response |H(f)|
              </h3>
              <p className="text-xs text-slate-400 mb-3">
                Gain in decibels (dB) · Dashed line marks −3 dB half-power cutoff
              </p>
              <SciChart
                type="line"
                labels={bodeLabels}
                xLabel="Frequency (Hz)"
                yLabel="Gain (dB)"
                yMin={-60}
                yMax={15}
                heightClass="h-56"
                datasets={[
                  {
                    label: '|H(f)| dB',
                    data: freqResponse.map((p) => Number(p.magnitudeDb.toFixed(2))),
                    borderColor: '#06B6D4',
                    backgroundColor: 'rgba(6, 182, 212, 0.12)',
                    fill: true,
                    borderWidth: 2,
                    pointRadius: 0,
                  },
                  {
                    label: '-3 dB Threshold',
                    data: freqResponse.map(() => -3),
                    borderColor: 'rgba(148, 163, 184, 0.45)',
                    borderWidth: 1,
                    borderDash: [4, 4],
                    pointRadius: 0,
                  },
                ]}
              />
            </div>

            <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5">
              <h3 className="text-sm font-semibold text-slate-100 mb-1">
                Phase Response ∠H(f) & FIR Impulse h[n]
              </h3>
              <p className="text-xs text-slate-400 mb-3">
                Phase shift across passband and transition band (degrees)
              </p>
              <SciChart
                type="line"
                labels={bodeLabels}
                xLabel="Frequency (Hz)"
                yLabel="Phase (deg)"
                heightClass="h-56"
                showLegend={false}
                datasets={[
                  {
                    label: 'Phase (deg)',
                    data: freqResponse.map((p) => Number(p.phaseDeg.toFixed(1))),
                    borderColor: '#8B5CF6',
                    borderWidth: 2,
                    pointRadius: 0,
                  },
                ]}
              />
            </div>
          </div>

          <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  4-Tone Broadband Test (120 · 480 · 1350 · 2600 Hz)
                </h3>
                <p className="text-xs text-slate-400">
                  Direct comparison of input spectrum vs. {implementation === 'iir' ? 'Biquad IIR' : 'Windowed-Sinc Convolution'} output
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handlePlay('before')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
                >
                  {playingMode === 'before' ? <StopIcon className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                  Unfiltered
                </button>
                <button
                  type="button"
                  onClick={() => handlePlay('after')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-cyan-500 text-slate-950 hover:bg-cyan-400 cursor-pointer"
                >
                  {playingMode === 'after' ? <StopIcon className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                  Filtered Audio
                </button>
              </div>
            </div>

            <SciChart
              type="line"
              labels={testSpecPlot.labels}
              xLabel="Frequency (Hz)"
              yLabel="Magnitude"
              heightClass="h-56"
              datasets={[
                {
                  label: 'Before Filter',
                  data: testSpecPlot.before,
                  borderColor: 'rgba(148, 163, 184, 0.5)',
                  borderWidth: 1.5,
                  borderDash: [4, 3],
                  pointRadius: 0,
                },
                {
                  label: 'After Filter',
                  data: testSpecPlot.after,
                  borderColor: '#06B6D4',
                  backgroundColor: 'rgba(6, 182, 212, 0.14)',
                  fill: true,
                  borderWidth: 2,
                  pointRadius: 0,
                },
              ]}
            />
          </div>
        </div>
      </div>

      <FeatureOverview
        whatIsIt="An interactive frequency-shaping workbench for Low-Pass, High-Pass, Band-Pass, and Band-Stop filters."
        howItWorks="Evaluates the complex z-domain transfer function H(e^jω) to plot Bode gain and phase, then runs real IIR difference equations or FIR convolution on a 4-tone mix."
        mathUsed="H(z) = (b₀ + b₁z⁻¹ + b₂z⁻²) / (1 + a₁z⁻¹ + a₂z⁻²) · Convolution (x ∗ h)[n]"
        realLife="Audio crossovers in speakers, ECG baseline wander removal, and camera spatial sharpening."
      />
    </div>
  );
};
