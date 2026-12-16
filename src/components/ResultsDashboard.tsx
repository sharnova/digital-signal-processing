import React, { useMemo, useRef } from 'react';
import { Download } from 'lucide-react';
import type {
  DoctorComparisonResult,
  FilterParams,
  SignalParams,
} from '../dsp/types';
import { computeFFT } from '../dsp/fft';
import { computeSignalMetrics } from '../dsp/metrics';
import {
  computeAliasingInfo,
  generateSignalBuffer,
} from '../dsp/signalGenerator';
import { SciChart, downloadChartAsPng } from './SciChart';
import { FeatureOverview } from './FeatureOverview';

interface ResultsDashboardProps {
  signalParams: SignalParams;
  filterParams: FilterParams;
  doctorResult: DoctorComparisonResult | null;
}

export const ResultsDashboard: React.FC<ResultsDashboardProps> = ({
  signalParams,
  filterParams,
  doctorResult,
}) => {
  const timeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const specCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const studioSummary = useMemo(() => {
    const buf = generateSignalBuffer({ ...signalParams, durationSec: 0.4 }, 4096);
    const metrics = computeSignalMetrics(buf.samples, signalParams.sampleRate);
    const fft = computeFFT(buf.samples, signalParams.sampleRate, 1024, 'hann');
    const aliasing = computeAliasingInfo(
      signalParams.frequency,
      signalParams.sampleRate
    );
    return { metrics, fft, aliasing };
  }, [signalParams]);

  const timeComparison = useMemo(() => {
    if (doctorResult) {
      const len = Math.min(200, doctorResult.clean.length);
      const labels: string[] = [];
      const clean: number[] = [];
      const noisy: number[] = [];
      const filtered: number[] = [];
      for (let i = 0; i < len; i++) {
        labels.push(((i / doctorResult.sampleRate) * 1000).toFixed(1));
        clean.push(Number(doctorResult.clean[i].toFixed(4)));
        noisy.push(Number(doctorResult.noisy[i].toFixed(4)));
        filtered.push(Number(doctorResult.filtered[i].toFixed(4)));
      }
      return { labels, clean, noisy, filtered };
    }

    const buf = generateSignalBuffer({ ...signalParams, durationSec: 0.05 }, 200);
    return {
      labels: Array.from(buf.timeSec).map((t) => (t * 1000).toFixed(1)),
      clean: Array.from(buf.samples).map((v) => Number(v.toFixed(4))),
      noisy: [],
      filtered: [],
    };
  }, [doctorResult, signalParams]);

  const specComparison = useMemo(() => {
    if (doctorResult) {
      const fftNoisy = computeFFT(doctorResult.noisy, doctorResult.sampleRate, 1024, 'hann');
      const fftFilt = computeFFT(doctorResult.filtered, doctorResult.sampleRate, 1024, 'hann');
      const step = Math.max(1, Math.floor(fftNoisy.bins.length / 130));
      const labels: string[] = [];
      const noisy: number[] = [];
      const filtered: number[] = [];
      for (let i = 0; i < fftNoisy.bins.length; i += step) {
        labels.push(fftNoisy.bins[i].frequency.toFixed(0));
        noisy.push(Number(fftNoisy.bins[i].magnitude.toFixed(4)));
        filtered.push(Number(fftFilt.bins[i].magnitude.toFixed(4)));
      }
      return { labels, noisy, filtered };
    }

    const step = Math.max(1, Math.floor(studioSummary.fft.bins.length / 130));
    const labels: string[] = [];
    const filtered: number[] = [];
    for (let i = 0; i < studioSummary.fft.bins.length; i += step) {
      labels.push(studioSummary.fft.bins[i].frequency.toFixed(0));
      filtered.push(Number(studioSummary.fft.bins[i].magnitude.toFixed(4)));
    }
    return { labels, noisy: [], filtered };
  }, [doctorResult, studioSummary]);

  const exportJsonReport = () => {
    const payload = {
      generatedAt: new Date().toISOString(),
      signalStudio: {
        waveform: signalParams.waveform,
        amplitudeV: signalParams.amplitude,
        frequencyHz: signalParams.frequency,
        phaseDeg: signalParams.phaseDeg,
        sampleRateHz: signalParams.sampleRate,
        nyquistHz: studioSummary.aliasing.nyquistHz,
        isAliased: studioSummary.aliasing.isAliased,
        rmsV: studioSummary.metrics.rms,
        thdPercent: studioSummary.fft.thdPercent,
        spectralCentroidHz: studioSummary.fft.spectralCentroidHz,
      },
      filterConfig: filterParams,
      signalDoctor: doctorResult
        ? {
            sourceName: doctorResult.sourceName,
            sampleRateHz: doctorResult.sampleRate,
            noisySnrDb: doctorResult.noisySnrDb,
            filteredSnrDb: doctorResult.filteredSnrDb,
            snrGainDb: doctorResult.snrGainDb,
            noisyRmse: doctorResult.noisyRmse,
            filteredRmse: doctorResult.filteredRmse,
          }
        : null,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'fourierix-report.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div>
          <p className="text-xs font-mono text-cyan-400 tracking-wide">
            10 · Telemetry Summary, Processing Comparisons & Exportable Plots
          </p>
          <h2 className="text-2xl font-semibold text-slate-50 mt-1">
            Results Dashboard
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Live statistical summary across Signal Studio, Fourier Explorer, and Signal Doctor with downloadable PNG charts and JSON telemetry reports.
          </p>
        </div>

        <button
          type="button"
          onClick={exportJsonReport}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 rounded-lg hover:bg-cyan-400 cursor-pointer self-start lg:self-auto"
        >
          <Download className="w-3.5 h-3.5" />
          Export JSON Report
        </button>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
          <div className="text-xs text-slate-400">Frequency</div>
          <div className="text-xl font-mono font-semibold text-slate-100 mt-1">
            {signalParams.frequency} <span className="text-xs text-slate-400">Hz</span>
          </div>
        </div>
        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
          <div className="text-xs text-slate-400">Amplitude</div>
          <div className="text-xl font-mono font-semibold text-slate-100 mt-1">
            {signalParams.amplitude.toFixed(2)} <span className="text-xs text-slate-400">V</span>
          </div>
        </div>
        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
          <div className="text-xs text-slate-400">Sampling Rate</div>
          <div className="text-xl font-mono font-semibold text-slate-100 mt-1">
            {signalParams.sampleRate} <span className="text-xs text-slate-400">Hz</span>
          </div>
        </div>
        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
          <div className="text-xs text-slate-400">Studio RMS</div>
          <div className="text-xl font-mono font-semibold text-cyan-300 mt-1">
            {studioSummary.metrics.rms.toFixed(3)} <span className="text-xs text-slate-400">V</span>
          </div>
        </div>
        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
          <div className="text-xs text-slate-400">Filtered SNR</div>
          <div className="text-xl font-mono font-semibold text-cyan-300 mt-1">
            {doctorResult ? `${doctorResult.filteredSnrDb.toFixed(1)} dB` : '—'}
          </div>
        </div>
        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
          <div className="text-xs text-slate-400">Doctor ΔSNR</div>
          <div
            className={`text-xl font-mono font-semibold mt-1 ${
              (doctorResult?.snrGainDb ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {doctorResult
              ? `${doctorResult.snrGainDb >= 0 ? '+' : ''}${doctorResult.snrGainDb.toFixed(2)} dB`
              : '—'}
          </div>
        </div>
      </div>

      {/* Downloadable Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                {doctorResult
                  ? `Time-Domain Recovery (${doctorResult.sourceName})`
                  : 'Signal Studio Time-Domain Output'}
              </h3>
              <p className="text-xs text-slate-400">
                High-resolution time-series export
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                downloadChartAsPng(timeCanvasRef.current, 'fourierix-waveform.png')
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 text-slate-200 rounded-md hover:bg-slate-700 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              Download PNG
            </button>
          </div>

          <SciChart
            type="line"
            labels={timeComparison.labels}
            xLabel="Time (ms)"
            yLabel="Amplitude"
            heightClass="h-64"
            onCanvasReady={(c) => {
              timeCanvasRef.current = c;
            }}
            datasets={
              doctorResult
                ? [
                    {
                      label: 'Noisy',
                      data: timeComparison.noisy,
                      borderColor: 'rgba(245, 158, 11, 0.55)',
                      borderWidth: 1.25,
                      pointRadius: 0,
                    },
                    {
                      label: 'Original',
                      data: timeComparison.clean,
                      borderColor: '#94A3B8',
                      borderWidth: 1.5,
                      borderDash: [4, 3],
                      pointRadius: 0,
                    },
                    {
                      label: 'Filtered',
                      data: timeComparison.filtered,
                      borderColor: '#06B6D4',
                      borderWidth: 2,
                      pointRadius: 0,
                    },
                  ]
                : [
                    {
                      label: 'Signal Studio Output',
                      data: timeComparison.clean,
                      borderColor: '#06B6D4',
                      borderWidth: 2,
                      pointRadius: 0,
                    },
                  ]
            }
          />
        </div>

        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Frequency-Domain Comparison |X(f)|
              </h3>
              <p className="text-xs text-slate-400">
                Spectral energy distribution before and after filtering
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                downloadChartAsPng(specCanvasRef.current, 'fourierix-spectrum.png')
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 text-slate-200 rounded-md hover:bg-slate-700 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              Download PNG
            </button>
          </div>

          <SciChart
            type="line"
            labels={specComparison.labels}
            xLabel="Frequency (Hz)"
            yLabel="Magnitude"
            heightClass="h-64"
            onCanvasReady={(c) => {
              specCanvasRef.current = c;
            }}
            datasets={
              doctorResult
                ? [
                    {
                      label: 'Noisy Spectrum',
                      data: specComparison.noisy,
                      borderColor: 'rgba(245, 158, 11, 0.7)',
                      borderWidth: 1.5,
                      pointRadius: 0,
                    },
                    {
                      label: 'Filtered Spectrum',
                      data: specComparison.filtered,
                      borderColor: '#8B5CF6',
                      backgroundColor: 'rgba(139, 92, 246, 0.16)',
                      fill: true,
                      borderWidth: 2,
                      pointRadius: 0,
                    },
                  ]
                : [
                    {
                      label: 'Studio Spectrum',
                      data: specComparison.filtered,
                      borderColor: '#8B5CF6',
                      backgroundColor: 'rgba(139, 92, 246, 0.16)',
                      fill: true,
                      borderWidth: 2,
                      pointRadius: 0,
                    },
                  ]
            }
          />
        </div>
      </div>

      {/* Comparative Diagnostic Table */}
      <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5">
        <h3 className="text-sm font-semibold text-slate-100 mb-3">
          Computed Processing Comparison Table
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-mono">
                <th className="py-2 pr-4">Stage / Metric</th>
                <th className="py-2 pr-4">RMS Amplitude</th>
                <th className="py-2 pr-4">Peak-to-Peak</th>
                <th className="py-2 pr-4">Crest Factor</th>
                <th className="py-2 pr-4">Dominant Freq</th>
                <th className="py-2">THD</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono text-slate-200">
              <tr>
                <td className="py-2.5 pr-4 text-cyan-300">Signal Studio Active</td>
                <td className="py-2.5 pr-4">{studioSummary.metrics.rms.toFixed(4)} V</td>
                <td className="py-2.5 pr-4">{studioSummary.metrics.peakToPeak.toFixed(4)} V</td>
                <td className="py-2.5 pr-4">{studioSummary.metrics.crestFactor.toFixed(2)}</td>
                <td className="py-2.5 pr-4">{studioSummary.fft.dominantFrequency.toFixed(1)} Hz</td>
                <td className="py-2.5">{studioSummary.fft.thdPercent.toFixed(1)}%</td>
              </tr>
              {doctorResult && (
                <>
                  <tr>
                    <td className="py-2.5 pr-4 text-slate-300">Doctor · Clean Reference</td>
                    <td className="py-2.5 pr-4">{doctorResult.cleanMetrics.rms.toFixed(4)}</td>
                    <td className="py-2.5 pr-4">{doctorResult.cleanMetrics.peakToPeak.toFixed(4)}</td>
                    <td className="py-2.5 pr-4">{doctorResult.cleanMetrics.crestFactor.toFixed(2)}</td>
                    <td className="py-2.5 pr-4">
                      {doctorResult.cleanMetrics.dominantFrequencyHz.toFixed(1)} Hz
                    </td>
                    <td className="py-2.5">{doctorResult.cleanMetrics.thdPercent.toFixed(1)}%</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-amber-300">Doctor · Noisy Input</td>
                    <td className="py-2.5 pr-4">{doctorResult.noisyMetrics.rms.toFixed(4)}</td>
                    <td className="py-2.5 pr-4">{doctorResult.noisyMetrics.peakToPeak.toFixed(4)}</td>
                    <td className="py-2.5 pr-4">{doctorResult.noisyMetrics.crestFactor.toFixed(2)}</td>
                    <td className="py-2.5 pr-4">
                      {doctorResult.noisyMetrics.dominantFrequencyHz.toFixed(1)} Hz
                    </td>
                    <td className="py-2.5">{doctorResult.noisyMetrics.thdPercent.toFixed(1)}%</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-emerald-300">Doctor · Filtered Output</td>
                    <td className="py-2.5 pr-4">{doctorResult.filteredMetrics.rms.toFixed(4)}</td>
                    <td className="py-2.5 pr-4">{doctorResult.filteredMetrics.peakToPeak.toFixed(4)}</td>
                    <td className="py-2.5 pr-4">{doctorResult.filteredMetrics.crestFactor.toFixed(2)}</td>
                    <td className="py-2.5 pr-4">
                      {doctorResult.filteredMetrics.dominantFrequencyHz.toFixed(1)} Hz
                    </td>
                    <td className="py-2.5">{doctorResult.filteredMetrics.thdPercent.toFixed(1)}%</td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <FeatureOverview
        whatIsIt="An engineering summary console aggregating live metrics, before/after comparisons, and exportable figures."
        howItWorks="Collects real computed RMS, Crest Factor, THD, Nyquist margin, and Signal Doctor SNR gain into downloadable PNG graphs and JSON telemetry."
        mathUsed="RMS = √(1/N Σ x[n]²) · Crest = Peak / RMS · ΔSNR = SNR_out − SNR_in"
        realLife="Hardware validation labs, medical device QA testing, and audio codec benchmarking."
      />
    </div>
  );
};
