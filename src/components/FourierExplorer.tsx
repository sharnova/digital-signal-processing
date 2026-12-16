import React, { useMemo, useState } from 'react';
import { Volume2, Square as StopIcon, Sparkles } from 'lucide-react';
import type { SignalParams, WindowFunctionType } from '../dsp/types';
import { computeFFT, reconstructFromTopBins } from '../dsp/fft';
import { generateSignalBuffer } from '../dsp/signalGenerator';
import { playFloat32Buffer, stopAudioPlayback } from '../dsp/audioEngine';
import { SciChart } from './SciChart';
import { FeatureOverview } from './FeatureOverview';

interface FourierExplorerProps {
  studioParams: SignalParams;
  onAskTutor: (prompt: string) => void;
}

type PresetId = 'studio' | 'square220' | 'beat440' | 'saw180' | 'triad';

export const FourierExplorer: React.FC<FourierExplorerProps> = ({
  studioParams,
  onAskTutor,
}) => {
  const [preset, setPreset] = useState<PresetId>('studio');
  const [fftSize, setFftSize] = useState<number>(1024);
  const [windowType, setWindowType] = useState<WindowFunctionType>('hann');
  const [scaleMode, setScaleMode] = useState<'linear' | 'db'>('linear');
  const [reconstructBins, setReconstructBins] = useState<number>(6);
  const [isPlayingMode, setIsPlayingMode] = useState<'orig' | 'recon' | null>(null);

  const activeData = useMemo(() => {
    let sampleRate = studioParams.sampleRate;
    let samples: Float32Array;
    let title = 'Signal Studio Waveform';

    if (preset === 'studio') {
      sampleRate = Math.max(2000, studioParams.sampleRate);
      samples = generateSignalBuffer({
        ...studioParams,
        sampleRate,
        durationSec: Math.max(0.25, fftSize / sampleRate + 0.05),
      }).samples;
      title = `Studio: ${studioParams.waveform} (${studioParams.frequency} Hz)`;
    } else if (preset === 'square220') {
      sampleRate = 8000;
      samples = generateSignalBuffer({
        ...studioParams,
        waveform: 'square',
        amplitude: 1.0,
        frequency: 220,
        phaseDeg: 0,
        sampleRate,
        durationSec: 0.4,
      }).samples;
      title = 'Square Wave (220 Hz · Odd Harmonics)';
    } else if (preset === 'beat440') {
      sampleRate = 8000;
      samples = generateSignalBuffer({
        ...studioParams,
        waveform: 'composite',
        amplitude: 0.8,
        frequency: 440,
        secondaryFreq: 452,
        secondaryAmp: 0.8,
        phaseDeg: 0,
        sampleRate,
        durationSec: 0.5,
      }).samples;
      title = 'Acoustic Beating (440 Hz + 452 Hz)';
    } else if (preset === 'saw180') {
      sampleRate = 8000;
      samples = generateSignalBuffer({
        ...studioParams,
        waveform: 'sawtooth',
        amplitude: 1.0,
        frequency: 180,
        phaseDeg: 0,
        sampleRate,
        durationSec: 0.4,
      }).samples;
      title = 'Sawtooth (180 Hz · All Harmonics)';
    } else {
      sampleRate = 8000;
      const count = Math.floor(sampleRate * 0.5);
      samples = new Float32Array(count);
      for (let n = 0; n < count; n++) {
        const t = n / sampleRate;
        samples[n] =
          0.55 * Math.sin(2 * Math.PI * 261.63 * t) +
          0.45 * Math.sin(2 * Math.PI * 329.63 * t) +
          0.4 * Math.sin(2 * Math.PI * 392.0 * t);
      }
      title = 'C Major Triad (261.6 + 329.6 + 392.0 Hz)';
    }

    const fft = computeFFT(samples, sampleRate, fftSize, windowType);
    const reconstructed = reconstructFromTopBins(samples, fftSize, reconstructBins);

    return { samples, sampleRate, fft, reconstructed, title };
  }, [preset, studioParams, fftSize, windowType, reconstructBins]);

  const timeChartPoints = useMemo(() => {
    const viewCount = Math.min(240, activeData.samples.length, activeData.reconstructed.length);
    const labels: string[] = [];
    const orig: number[] = [];
    const recon: number[] = [];
    for (let i = 0; i < viewCount; i++) {
      labels.push(((i / activeData.sampleRate) * 1000).toFixed(1));
      orig.push(Number(activeData.samples[i].toFixed(4)));
      recon.push(Number(activeData.reconstructed[i].toFixed(4)));
    }
    return { labels, orig, recon };
  }, [activeData]);

  const freqChartPoints = useMemo(() => {
    const maxDisplayHz = Math.min(activeData.sampleRate / 2, 3200);
    const filteredBins = activeData.fft.bins.filter((b) => b.frequency <= maxDisplayHz);
    const step = Math.max(1, Math.floor(filteredBins.length / 220));
    const labels: string[] = [];
    const vals: number[] = [];
    for (let i = 0; i < filteredBins.length; i += step) {
      const b = filteredBins[i];
      labels.push(`${b.frequency.toFixed(0)}`);
      vals.push(
        scaleMode === 'linear'
          ? Number(b.magnitude.toFixed(4))
          : Number(Math.max(-90, b.magnitudeDb).toFixed(2))
      );
    }
    return { labels, vals };
  }, [activeData, scaleMode]);

  const handlePlay = async (mode: 'orig' | 'recon') => {
    if (isPlayingMode === mode) {
      stopAudioPlayback();
      setIsPlayingMode(null);
      return;
    }
    const buf =
      mode === 'orig' ? activeData.samples : activeData.reconstructed;
    // Tile buffer up to 1.0 sec for comfortable listening
    const targetLen = Math.floor(activeData.sampleRate * 1.0);
    const tiled = new Float32Array(targetLen);
    for (let i = 0; i < targetLen; i++) {
      tiled[i] = buf[i % buf.length];
    }
    setIsPlayingMode(mode);
    await playFloat32Buffer(tiled, activeData.sampleRate, {
      volume: 0.3,
      onEnded: () => setIsPlayingMode(null),
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div>
          <p className="text-xs font-mono text-cyan-400 tracking-wide">
            03 · Cooley-Tukey Radix-2 FFT & Harmonic Superposition
          </p>
          <h2 className="text-2xl font-semibold text-slate-50 mt-1">
            Frequency Lab
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Decompose any time-domain waveform into complex sinusoids X[k] = Σ x[n]e^(-j2πkn/N), inspect harmonics, and reconstruct the sound from its strongest frequency bins.
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            onAskTutor(
              `Explain the FFT spectrum for "${activeData.title}". The dominant peak is ${activeData.fft.dominantFrequency.toFixed(
                1
              )} Hz with THD ${activeData.fft.thdPercent.toFixed(1)}% and ${
                activeData.fft.harmonics.length
              } detected harmonics using a ${windowType} window.`
            )
          }
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-violet-200 bg-violet-500/15 border border-violet-500/35 rounded-lg hover:bg-violet-500/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start lg:self-auto"
        >
          <Sparkles className="w-3.5 h-3.5" />
          Explain Fourier Decomposition
        </button>
      </div>

      {/* Controls Bar */}
      <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-mono text-slate-400 mr-1">Signal Source:</span>
          {(
            [
              ['studio', 'From Studio'],
              ['square220', 'Square 220Hz'],
              ['beat440', 'Beat 440+452Hz'],
              ['saw180', 'Sawtooth 180Hz'],
              ['triad', 'C Major Triad'],
            ] as Array<[PresetId, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setPreset(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                preset === id
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                  : 'bg-[#07090E] text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-2 text-slate-300">
            <span className="text-slate-400">FFT Size</span>
            <select
              value={fftSize}
              onChange={(e) => setFftSize(parseInt(e.target.value, 10))}
              className="bg-[#07090E] border border-slate-700 rounded-md px-2.5 py-1.5 font-mono text-slate-100"
            >
              {[256, 512, 1024, 2048].map((n) => (
                <option key={n} value={n}>
                  {n} pts
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 text-slate-300">
            <span className="text-slate-400">Window</span>
            <select
              value={windowType}
              onChange={(e) => setWindowType(e.target.value as WindowFunctionType)}
              className="bg-[#07090E] border border-slate-700 rounded-md px-2.5 py-1.5 font-mono text-slate-100"
            >
              <option value="hann">Hann</option>
              <option value="hamming">Hamming</option>
              <option value="blackman">Blackman</option>
              <option value="rectangular">Rectangular</option>
            </select>
          </label>

          <div className="flex items-center p-0.5 bg-[#07090E] rounded-md border border-slate-800">
            <button
              type="button"
              onClick={() => setScaleMode('linear')}
              className={`px-2.5 py-1 rounded text-xs font-mono cursor-pointer ${
                scaleMode === 'linear' ? 'bg-slate-800 text-cyan-300' : 'text-slate-400'
              }`}
            >
              Linear |X|
            </button>
            <button
              type="button"
              onClick={() => setScaleMode('db')}
              className={`px-2.5 py-1 rounded text-xs font-mono cursor-pointer ${
                scaleMode === 'db' ? 'bg-slate-800 text-cyan-300' : 'text-slate-400'
              }`}
            >
              dB Scale
            </button>
          </div>
        </div>
      </div>

      {/* Dual Domain Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Time Domain & Inverse-FFT Reconstruction
              </h3>
              <p className="text-xs text-slate-400">
                Reconstructing using top {reconstructBins} spectral bins
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handlePlay('orig')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
              >
                {isPlayingMode === 'orig' ? <StopIcon className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                Original
              </button>
              <button
                type="button"
                onClick={() => handlePlay('recon')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-violet-500/20 text-violet-200 border border-violet-500/40 hover:bg-violet-500/30 cursor-pointer"
              >
                {isPlayingMode === 'recon' ? <StopIcon className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                Reconstructed
              </button>
            </div>
          </div>

          <SciChart
            type="line"
            labels={timeChartPoints.labels}
            xLabel="Time (ms)"
            yLabel="Amplitude"
            heightClass="h-64"
            datasets={[
              {
                label: 'Original Signal',
                data: timeChartPoints.orig,
                borderColor: '#06B6D4',
                borderWidth: 2,
                pointRadius: 0,
              },
              {
                label: `IFFT (${reconstructBins} bins)`,
                data: timeChartPoints.recon,
                borderColor: '#8B5CF6',
                borderWidth: 1.75,
                borderDash: [4, 3],
                pointRadius: 0,
              },
            ]}
          />

          <div className="pt-2">
            <div className="flex justify-between text-xs mb-1">
              <span className="text-slate-300">Inverse FFT Synthesis Bins (K)</span>
              <span className="font-mono text-violet-300">{reconstructBins} complex conjugate pairs</span>
            </div>
            <input
              type="range"
              min={1}
              max={32}
              step={1}
              value={reconstructBins}
              onChange={(e) => setReconstructBins(parseInt(e.target.value, 10))}
              className="w-full sci-slider"
            />
          </div>
        </div>

        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Frequency Domain Spectrum |X(f)|
              </h3>
              <p className="text-xs text-slate-400">
                Δf = {activeData.fft.binResolution.toFixed(2)} Hz/bin · Dominant Peak {activeData.fft.dominantFrequency.toFixed(1)} Hz
              </p>
            </div>
            <span className="text-xs font-mono text-cyan-300">
              Centroid {activeData.fft.spectralCentroidHz.toFixed(0)} Hz
            </span>
          </div>

          <SciChart
            type="bar"
            labels={freqChartPoints.labels}
            xLabel="Frequency (Hz)"
            yLabel={scaleMode === 'linear' ? 'Magnitude' : 'Magnitude (dB)'}
            heightClass="h-64"
            showLegend={false}
            datasets={[
              {
                label: 'FFT Magnitude',
                data: freqChartPoints.vals,
                backgroundColor: 'rgba(6, 182, 212, 0.75)',
                borderColor: '#06B6D4',
                borderWidth: 1,
              },
            ]}
          />

          <div className="grid grid-cols-3 gap-3 pt-2 border-t border-slate-800 text-xs">
            <div>
              <span className="text-slate-400 block">Fundamental f₁</span>
              <span className="font-mono text-slate-100 text-sm font-semibold">
                {activeData.fft.dominantFrequency.toFixed(1)} Hz
              </span>
            </div>
            <div>
              <span className="text-slate-400 block">Peak Amplitude</span>
              <span className="font-mono text-slate-100 text-sm font-semibold">
                {activeData.fft.dominantMagnitude.toFixed(3)}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block">Total Harmonic Distortion</span>
              <span className="font-mono text-slate-100 text-sm font-semibold">
                {activeData.fft.thdPercent.toFixed(1)}%
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Harmonic Decomposition Table */}
      <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h3 className="text-sm font-semibold text-slate-100">
            Extracted Harmonic Series Breakdown
          </h3>
          <span className="text-xs font-mono text-slate-400">
            Fourier Series: x(t) = Σ c_k · sin(2π·k·f₁·t + θ_k)
          </span>
        </div>

        {activeData.fft.harmonics.length === 0 ? (
          <p className="text-xs text-slate-400">No harmonic peaks detected above noise floor.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-mono">
                  <th className="py-2 pr-4">Harmonic</th>
                  <th className="py-2 pr-4">Frequency</th>
                  <th className="py-2 pr-4">Magnitude</th>
                  <th className="py-2 pr-4">Relative Strength</th>
                  <th className="py-2">Phase Angle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {activeData.fft.harmonics.map((h) => (
                  <tr key={h.order} className="text-slate-200">
                    <td className="py-2.5 pr-4 text-cyan-300">
                      k = {h.order} {h.order === 1 ? '(Fundamental)' : ''}
                    </td>
                    <td className="py-2.5 pr-4">{h.frequency.toFixed(1)} Hz</td>
                    <td className="py-2.5 pr-4">{h.amplitude.toFixed(4)}</td>
                    <td className="py-2.5 pr-4 w-56">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-cyan-500 to-violet-500"
                            style={{ width: `${Math.min(100, h.relativePercent)}%` }}
                          />
                        </div>
                        <span className="w-12 text-right">{h.relativePercent.toFixed(1)}%</span>
                      </div>
                    </td>
                    <td className="py-2.5 text-slate-400">{h.phaseDeg.toFixed(1)}°</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <FeatureOverview
        whatIsIt="A frequency-domain analyzer displaying the original time waveform alongside its computed FFT spectrum."
        howItWorks="Applies a window function (Hann/Hamming) and runs an iterative Cooley-Tukey Radix-2 FFT, then reconstructs the wave via Inverse FFT from top bins."
        mathUsed="X[k] = Σ x[n]·e^(-j2πkn/N) · Linear Algebra Orthogonal Basis"
        realLife="Wi-Fi OFDM subcarrier decoding, Shazam audio fingerprinting, and music equalizers."
      />
    </div>
  );
};
