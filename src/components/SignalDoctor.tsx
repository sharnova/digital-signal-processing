import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Upload, Volume2, Square as StopIcon, Sparkles } from 'lucide-react';
import type { DoctorComparisonResult, FilterParams, FilterType } from '../dsp/types';
import {
  addControlledNoise,
  generatePresetSignal,
} from '../dsp/signalGenerator';
import { applyFilter } from '../dsp/filters';
import { computeFFT } from '../dsp/fft';
import { computeSignalMetrics, computeSNR } from '../dsp/metrics';
import {
  decodeUploadedAudioFile,
  playFloat32Buffer,
  stopAudioPlayback,
} from '../dsp/audioEngine';
import { SciChart } from './SciChart';
import { FeatureOverview } from './FeatureOverview';

interface SignalDoctorProps {
  onComparisonUpdate: (result: DoctorComparisonResult) => void;
  onAskTutor: (prompt: string) => void;
}

type SamplePreset = 'harmonic-violin' | 'dual-telemetry' | 'biomedical-ecg';

export const SignalDoctor: React.FC<SignalDoctorProps> = ({
  onComparisonUpdate,
  onAskTutor,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [sourceName, setSourceName] = useState('Harmonic Violin (220 Hz)');
  const [sampleRate, setSampleRate] = useState(8000);
  const [cleanSignal, setCleanSignal] = useState<Float32Array>(() =>
    generatePresetSignal('harmonic-violin', 8000, 1.0)
  );
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDecoding, setIsDecoding] = useState(false);

  // Noise controls
  const [gaussianSigma, setGaussianSigma] = useState(0.18);
  const [hum60Amp, setHum60Amp] = useState(0.22);
  const [hfAmp, setHfAmp] = useState(0.28);
  const [hfFreq, setHfFreq] = useState(2100);

  // Filter prescription
  const [filterParams, setFilterParams] = useState<FilterParams>({
    type: 'lowpass',
    cutoffHz: 1100,
    cutoffHighHz: 2400,
    qFactor: 0.71,
    order: 4,
  });

  const [playingTrack, setPlayingTrack] = useState<'clean' | 'noisy' | 'filtered' | null>(null);

  const handleLoadPreset = (presetId: SamplePreset, label: string) => {
    setUploadError(null);
    const sr = 8000;
    setSampleRate(sr);
    setSourceName(label);
    setCleanSignal(generatePresetSignal(presetId, sr, 1.0));
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    setIsDecoding(true);
    try {
      const decoded = await decodeUploadedAudioFile(file, 3.5);
      setCleanSignal(decoded.samples);
      setSampleRate(decoded.sampleRate);
      setSourceName(file.name);
      // Keep cutoff valid below Nyquist
      setFilterParams((prev) => ({
        ...prev,
        cutoffHz: Math.min(prev.cutoffHz, Math.floor(decoded.sampleRate * 0.42)),
        cutoffHighHz: Math.min(prev.cutoffHighHz, Math.floor(decoded.sampleRate * 0.45)),
      }));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Audio upload failed.');
    } finally {
      setIsDecoding(false);
      e.target.value = '';
    }
  };

  const analysis = useMemo<DoctorComparisonResult>(() => {
    const noisy = addControlledNoise(cleanSignal, sampleRate, {
      gaussianSigma,
      hum60HzAmp: hum60Amp,
      highFreqToneAmp: hfAmp,
      highFreqToneHz: hfFreq,
    });
    const filtered = applyFilter(noisy, filterParams, sampleRate);

    const noisyStats = computeSNR(cleanSignal, noisy);
    const filteredStats = computeSNR(cleanSignal, filtered);

    return {
      sourceName,
      sampleRate,
      clean: cleanSignal,
      noisy,
      filtered,
      noisySnrDb: noisyStats.snrDb,
      filteredSnrDb: filteredStats.snrDb,
      snrGainDb: filteredStats.snrDb - noisyStats.snrDb,
      noisyRmse: noisyStats.rmse,
      filteredRmse: filteredStats.rmse,
      cleanMetrics: computeSignalMetrics(cleanSignal, sampleRate),
      noisyMetrics: computeSignalMetrics(noisy, sampleRate),
      filteredMetrics: computeSignalMetrics(filtered, sampleRate),
    };
  }, [cleanSignal, sampleRate, sourceName, gaussianSigma, hum60Amp, hfAmp, hfFreq, filterParams]);

  useEffect(() => {
    onComparisonUpdate(analysis);
  }, [analysis, onComparisonUpdate]);

  const timePlot = useMemo(() => {
    const len = Math.min(240, analysis.clean.length);
    const labels: string[] = [];
    const c: number[] = [];
    const n: number[] = [];
    const f: number[] = [];
    for (let i = 0; i < len; i++) {
      labels.push(((i / sampleRate) * 1000).toFixed(1));
      c.push(Number(analysis.clean[i].toFixed(4)));
      n.push(Number(analysis.noisy[i].toFixed(4)));
      f.push(Number(analysis.filtered[i].toFixed(4)));
    }
    return { labels, c, n, f };
  }, [analysis, sampleRate]);

  const specPlot = useMemo(() => {
    const fftClean = computeFFT(analysis.clean, sampleRate, 1024, 'hann');
    const fftNoisy = computeFFT(analysis.noisy, sampleRate, 1024, 'hann');
    const fftFilt = computeFFT(analysis.filtered, sampleRate, 1024, 'hann');
    const step = Math.max(1, Math.floor(fftClean.bins.length / 160));
    const labels: string[] = [];
    const c: number[] = [];
    const n: number[] = [];
    const f: number[] = [];
    for (let i = 0; i < fftClean.bins.length; i += step) {
      labels.push(fftClean.bins[i].frequency.toFixed(0));
      c.push(Number(fftClean.bins[i].magnitude.toFixed(4)));
      n.push(Number(fftNoisy.bins[i].magnitude.toFixed(4)));
      f.push(Number(fftFilt.bins[i].magnitude.toFixed(4)));
    }
    return { labels, c, n, f };
  }, [analysis, sampleRate]);

  const handlePlay = async (track: 'clean' | 'noisy' | 'filtered') => {
    if (playingTrack === track) {
      stopAudioPlayback();
      setPlayingTrack(null);
      return;
    }
    const buf =
      track === 'clean'
        ? analysis.clean
        : track === 'noisy'
        ? analysis.noisy
        : analysis.filtered;
    setPlayingTrack(track);
    try {
      await playFloat32Buffer(buf, sampleRate, {
        volume: 0.35,
        onEnded: () => setPlayingTrack(null),
      });
    } catch (err) {
      setPlayingTrack(null);
      setUploadError(err instanceof Error ? err.message : 'Audio playback error.');
    }
  };

  const maxCutoff = Math.floor(sampleRate * 0.46);

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div>
          <p className="text-xs font-mono text-cyan-400 tracking-wide">
            04 · Noise Injection, Denoising Filters & SNR Diagnostics
          </p>
          <h2 className="text-2xl font-semibold text-slate-50 mt-1">
            Signal Fix
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Upload a real audio clip or load a calibration signal, inject controlled noise, prescribe an IIR filter, and quantify recovery using Signal-to-Noise Ratio (SNR).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isDecoding}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 rounded-lg hover:bg-cyan-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Upload className="w-3.5 h-3.5" />
            {isDecoding ? 'Decoding Audio…' : 'Upload Audio File'}
          </button>

          <button
            type="button"
            onClick={() =>
              onAskTutor(
                `In Signal Doctor on "${sourceName}", noisy SNR is ${analysis.noisySnrDb.toFixed(
                  2
                )} dB and after a ${filterParams.order}th-order ${
                  filterParams.type
                } filter at ${filterParams.cutoffHz} Hz, filtered SNR is ${analysis.filteredSnrDb.toFixed(
                  2
                )} dB (gain ${analysis.snrGainDb >= 0 ? '+' : ''}${analysis.snrGainDb.toFixed(
                  2
                )} dB). Explain why this filter did or did not improve SNR.`
              )
            }
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-violet-200 bg-violet-500/15 border border-violet-500/35 rounded-lg hover:bg-violet-500/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Diagnose with AI Tutor
          </button>
        </div>
      </div>

      {uploadError && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-200">
          {uploadError}
        </div>
      )}

      {/* Sample Selector + Audio A/B/C Playback Strip */}
      <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-mono text-slate-400 mr-1">Built-in Samples:</span>
          <button
            type="button"
            onClick={() => handleLoadPreset('harmonic-violin', 'Harmonic Violin (220 Hz)')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
              sourceName === 'Harmonic Violin (220 Hz)'
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                : 'bg-[#07090E] text-slate-300 border-slate-800 hover:border-slate-700'
            }`}
          >
            Harmonic Violin
          </button>
          <button
            type="button"
            onClick={() => handleLoadPreset('dual-telemetry', 'Dual-Tone Telemetry')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
              sourceName === 'Dual-Tone Telemetry'
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                : 'bg-[#07090E] text-slate-300 border-slate-800 hover:border-slate-700'
            }`}
          >
            Dual-Tone Telemetry
          </button>
          <button
            type="button"
            onClick={() => handleLoadPreset('biomedical-ecg', 'Biomedical ECG Pulse')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
              sourceName === 'Biomedical ECG Pulse'
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                : 'bg-[#07090E] text-slate-300 border-slate-800 hover:border-slate-700'
            }`}
          >
            Biomedical ECG
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-mono text-slate-400 mr-1">Listen:</span>
          {(['clean', 'noisy', 'filtered'] as const).map((track) => (
            <button
              key={track}
              type="button"
              onClick={() => handlePlay(track)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border capitalize cursor-pointer ${
                playingTrack === track
                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                  : 'bg-[#07090E] text-slate-200 border-slate-700 hover:border-cyan-500/50'
              }`}
            >
              {playingTrack === track ? <StopIcon className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
              {track}
            </button>
          ))}
        </div>
      </div>

      {/* SNR KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
          <div className="text-xs text-slate-400">Corrupted Input SNR</div>
          <div className="text-2xl font-mono font-semibold text-amber-300 mt-1">
            {analysis.noisySnrDb.toFixed(2)} <span className="text-xs text-slate-400">dB</span>
          </div>
          <div className="text-xs font-mono text-slate-500 mt-1">
            RMSE {analysis.noisyRmse.toFixed(4)}
          </div>
        </div>

        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
          <div className="text-xs text-slate-400">Filtered Output SNR</div>
          <div className="text-2xl font-mono font-semibold text-cyan-300 mt-1">
            {analysis.filteredSnrDb.toFixed(2)} <span className="text-xs text-slate-400">dB</span>
          </div>
          <div className="text-xs font-mono text-slate-500 mt-1">
            RMSE {analysis.filteredRmse.toFixed(4)}
          </div>
        </div>

        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
          <div className="text-xs text-slate-400">Net SNR Improvement (ΔSNR)</div>
          <div
            className={`text-2xl font-mono font-semibold mt-1 ${
              analysis.snrGainDb >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {analysis.snrGainDb >= 0 ? '+' : ''}
            {analysis.snrGainDb.toFixed(2)} <span className="text-xs text-slate-400">dB</span>
          </div>
          <div className="text-xs font-mono mt-1 text-slate-400">
            {analysis.snrGainDb > 1
              ? '● Noise Suppressed'
              : analysis.snrGainDb >= 0
              ? '● Marginal Gain'
              : '▲ Signal Attenuated'}
          </div>
        </div>

        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
          <div className="text-xs text-slate-400">Active Sample Stream</div>
          <div className="text-sm font-mono font-semibold text-slate-100 mt-1.5 truncate">
            {sourceName}
          </div>
          <div className="text-xs font-mono text-slate-400 mt-1.5">
            {sampleRate} Hz · {analysis.clean.length} samples
          </div>
        </div>
      </div>

      {/* Controls + Visualizations */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Controls */}
        <div className="lg:col-span-4 rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-6">
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-100">
              1. Controlled Noise Injection
            </h3>
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-300">White Gaussian Noise (σ)</span>
                <span className="font-mono text-amber-300">{gaussianSigma.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.6}
                step={0.02}
                value={gaussianSigma}
                onChange={(e) => setGaussianSigma(parseFloat(e.target.value))}
                className="w-full sci-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-300">60 Hz Powerline Hum</span>
                <span className="font-mono text-amber-300">{hum60Amp.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.5}
                step={0.02}
                value={hum60Amp}
                onChange={(e) => setHum60Amp(parseFloat(e.target.value))}
                className="w-full sci-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-300">HF Interference ({hfFreq} Hz)</span>
                <span className="font-mono text-amber-300">{hfAmp.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.6}
                step={0.02}
                value={hfAmp}
                onChange={(e) => setHfAmp(parseFloat(e.target.value))}
                className="w-full sci-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-300">HF Tone Frequency</span>
                <span className="font-mono text-slate-300">{hfFreq} Hz</span>
              </div>
              <input
                type="range"
                min={900}
                max={Math.min(3800, maxCutoff)}
                step={50}
                value={hfFreq}
                onChange={(e) => setHfFreq(parseInt(e.target.value, 10))}
                className="w-full sci-slider"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-800 space-y-4">
            <h3 className="text-sm font-semibold text-slate-100">
              2. Digital Filter Prescription
            </h3>

            <div className="grid grid-cols-2 gap-1.5">
              {(['lowpass', 'highpass', 'bandpass', 'bandstop'] as FilterType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setFilterParams((p) => ({ ...p, type: t }))}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md border capitalize cursor-pointer ${
                    filterParams.type === t
                      ? 'bg-violet-500/20 text-violet-200 border-violet-500/40'
                      : 'bg-[#07090E] text-slate-400 border-slate-800'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-300">
                  {filterParams.type === 'bandpass' || filterParams.type === 'bandstop'
                    ? 'Low Cutoff (f₁)'
                    : 'Cutoff Frequency (f_c)'}
                </span>
                <span className="font-mono text-cyan-300">{filterParams.cutoffHz} Hz</span>
              </div>
              <input
                type="range"
                min={40}
                max={maxCutoff}
                step={20}
                value={filterParams.cutoffHz}
                onChange={(e) =>
                  setFilterParams((p) => ({ ...p, cutoffHz: parseInt(e.target.value, 10) }))
                }
                className="w-full sci-slider"
              />
            </div>

            {(filterParams.type === 'bandpass' || filterParams.type === 'bandstop') && (
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">High Cutoff (f₂)</span>
                  <span className="font-mono text-cyan-300">{filterParams.cutoffHighHz} Hz</span>
                </div>
                <input
                  type="range"
                  min={Math.min(maxCutoff, filterParams.cutoffHz + 40)}
                  max={maxCutoff}
                  step={20}
                  value={filterParams.cutoffHighHz}
                  onChange={(e) =>
                    setFilterParams((p) => ({
                      ...p,
                      cutoffHighHz: parseInt(e.target.value, 10),
                    }))
                  }
                  className="w-full sci-slider"
                />
              </div>
            )}

            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">Filter Cascade Order</span>
              <div className="flex gap-1.5">
                {([2, 4] as const).map((ord) => (
                  <button
                    key={ord}
                    type="button"
                    onClick={() => setFilterParams((p) => ({ ...p, order: ord }))}
                    className={`px-3 py-1 rounded border font-mono cursor-pointer ${
                      filterParams.order === ord
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                        : 'bg-[#07090E] text-slate-400 border-slate-800'
                    }`}
                  >
                    {ord}th Order
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Right Comparison Charts */}
        <div className="lg:col-span-8 space-y-6">
          <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5">
            <h3 className="text-sm font-semibold text-slate-100 mb-1">
              Time-Domain Comparison: Original vs. Noisy vs. Filtered
            </h3>
            <p className="text-xs text-slate-400 mb-3">
              SNR = 10·log₁₀(Σ s[n]² / Σ (y[n] − s[n])²)
            </p>
            <SciChart
              type="line"
              labels={timePlot.labels}
              xLabel="Time (ms)"
              yLabel="Amplitude"
              heightClass="h-60"
              datasets={[
                {
                  label: 'Noisy',
                  data: timePlot.n,
                  borderColor: 'rgba(245, 158, 11, 0.55)',
                  borderWidth: 1.25,
                  pointRadius: 0,
                },
                {
                  label: 'Original',
                  data: timePlot.c,
                  borderColor: '#94A3B8',
                  borderWidth: 1.5,
                  borderDash: [4, 3],
                  pointRadius: 0,
                },
                {
                  label: 'Filtered',
                  data: timePlot.f,
                  borderColor: '#06B6D4',
                  borderWidth: 2,
                  pointRadius: 0,
                },
              ]}
            />
          </div>

          <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5">
            <h3 className="text-sm font-semibold text-slate-100 mb-1">
              Spectral Recovery Comparison |X(f)|
            </h3>
            <p className="text-xs text-slate-400 mb-3">
              Observe how the digital filter attenuates out-of-band noise peaks while preserving signal harmonics.
            </p>
            <SciChart
              type="line"
              labels={specPlot.labels}
              xLabel="Frequency (Hz)"
              yLabel="Magnitude"
              heightClass="h-56"
              datasets={[
                {
                  label: 'Noisy Spectrum',
                  data: specPlot.n,
                  borderColor: 'rgba(245, 158, 11, 0.7)',
                  borderWidth: 1.5,
                  pointRadius: 0,
                },
                {
                  label: 'Filtered Spectrum',
                  data: specPlot.f,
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
        whatIsIt="A signal diagnostics lab comparing clean, noise-corrupted, and digitally filtered audio side by side."
        howItWorks="Injects Box-Muller Gaussian noise and tonal hum into uploaded or sample audio, applies a Biquad filter, and calculates exact SNR and RMSE before and after."
        mathUsed="SNR_dB = 10·log10(Σ s[n]² / Σ (y[n]−s[n])²) · Gaussian N(0, σ²)"
        realLife="Noise-cancelling headphones, hospital ECG noise removal, and mobile phone call clarity."
      />
    </div>
  );
};
