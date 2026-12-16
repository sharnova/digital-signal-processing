import React, { useMemo, useState } from 'react';
import {
  Headphones,
  Smartphone,
  Activity,
  Music,
  Camera,
  Wifi,
  Volume2,
  Square as StopIcon,
  ArrowRight,
} from 'lucide-react';
import { computeFFT } from '../dsp/fft';
import { computeSNR } from '../dsp/metrics';
import { generateGaussianNoise, generatePresetSignal } from '../dsp/signalGenerator';
import { playFloat32Buffer, stopAudioPlayback } from '../dsp/audioEngine';
import { FeatureOverview } from './FeatureOverview';
import { SciChart } from './SciChart';

import headphonesImg from '../assets/images/real_life_headphones_1797055808721.jpg';
import mobileImg from '../assets/images/real_life_mobile_phone_1797056823579.jpg';
import ecgImg from '../assets/images/real_life_ecg_1797055808337.jpg';
import musicImg from '../assets/images/real_life_music_studio_1797056823943.jpg';
import cameraImg from '../assets/images/real_life_audio_camera_1797055809626.jpg';
import wifiImg from '../assets/images/real_life_wireless_1797055809711.jpg';

interface MathInRealLifeProps {
  onNavigateTab: (tab: string) => void;
}

const APP_ANCHORS = [
  { id: 'app-headphones', label: '01. Headphones' },
  { id: 'app-mobile', label: '02. Mobile Phones' },
  { id: 'app-ecg', label: '03. Medical ECG' },
  { id: 'app-music', label: '04. Music Studio' },
  { id: 'app-camera', label: '05. Digital Cameras' },
  { id: 'app-wifi', label: '06. Wi-Fi Routers' },
];

export const MathInRealLife: React.FC<MathInRealLifeProps> = ({ onNavigateTab }) => {
  // 1. Headphones (Trigonometry)
  const [trigFreq, setTrigFreq] = useState(220);
  const [phaseShiftDeg, setPhaseShiftDeg] = useState(180);
  const [isPlayingAudio, setIsPlayingAudio] = useState<'headphones' | 'music' | null>(null);

  // 2. Mobile Communication (Probability & Statistics)
  const [noiseSigma, setNoiseSigma] = useState(0.45);
  const [avgTrials, setAvgTrials] = useState(8);

  // 3. Medical ECG (Calculus)
  const [calcMode, setCalcMode] = useState<'derivative' | 'integral'>('derivative');
  const [smoothWindow, setSmoothWindow] = useState(7);

  // 4. Music Production (Fourier Harmonics)
  const [harmonicsCount, setHarmonicsCount] = useState(4);
  const [musicFundamental, setMusicFundamental] = useState(220);

  // 5. Digital Camera (Linear Algebra Kernel Convolution)
  const [cameraKernel, setCameraKernel] = useState<'sharpen' | 'blur' | 'edge'>('sharpen');
  const [kernelGain, setKernelGain] = useState(1.0);

  // 6. Wi-Fi Communication (OFDM Subcarriers)
  const [ch1, setCh1] = useState(true);
  const [ch2, setCh2] = useState(true);
  const [ch3, setCh3] = useState(true);
  const [wifiPower, setWifiPower] = useState(0.7);

  // 1. Headphones Computation
  const headphonesData = useMemo(() => {
    const sr = 8000;
    const len = 180;
    const phi = (phaseShiftDeg * Math.PI) / 180;
    const labels: string[] = [];
    const waveA: number[] = [];
    const waveB: number[] = [];
    const waveSum: number[] = [];
    const audioOut = new Float32Array(sr);

    for (let n = 0; n < sr; n++) {
      const t = n / sr;
      const a = Math.sin(2 * Math.PI * trigFreq * t);
      const b = Math.sin(2 * Math.PI * trigFreq * t + phi);
      const sum = a + b;
      audioOut[n] = sum * 0.45;
      if (n < len) {
        labels.push((t * 1000).toFixed(1));
        waveA.push(Number(a.toFixed(4)));
        waveB.push(Number(b.toFixed(4)));
        waveSum.push(Number(sum.toFixed(4)));
      }
    }
    const residualPeak = Math.max(...waveSum.map((v) => Math.abs(v)));
    const cancelPct = Math.max(0, Math.min(100, (1 - residualPeak / 2) * 100));
    return { labels, waveA, waveB, waveSum, residualPeak, cancelPct, audioOut, sr };
  }, [trigFreq, phaseShiftDeg]);

  // 2. Mobile Communication Computation
  const mobileData = useMemo(() => {
    const sr = 2000;
    const len = 160;
    const clean = new Float32Array(len);
    const singleNoisy = new Float32Array(len);
    const averaged = new Float32Array(len);
    for (let n = 0; n < len; n++) {
      clean[n] = Math.sin(2 * Math.PI * 25 * (n / sr));
    }
    const n0 = generateGaussianNoise(len, noiseSigma);
    for (let n = 0; n < len; n++) {
      singleNoisy[n] = clean[n] + n0[n];
      averaged[n] = singleNoisy[n];
    }
    for (let t = 1; t < avgTrials; t++) {
      const nt = generateGaussianNoise(len, noiseSigma);
      for (let n = 0; n < len; n++) averaged[n] += clean[n] + nt[n];
    }
    for (let n = 0; n < len; n++) averaged[n] /= avgTrials;

    const singleSnr = computeSNR(clean, singleNoisy).snrDb;
    const avgSnr = computeSNR(clean, averaged).snrDb;
    const labels = Array.from({ length: len }, (_, i) => ((i / sr) * 1000).toFixed(0));
    return {
      labels,
      clean: Array.from(clean).map((v) => Number(v.toFixed(4))),
      singleNoisy: Array.from(singleNoisy).map((v) => Number(v.toFixed(4))),
      averaged: Array.from(averaged).map((v) => Number(v.toFixed(4))),
      singleSnr,
      avgSnr,
      snrGain: avgSnr - singleSnr,
    };
  }, [noiseSigma, avgTrials]);

  // 3. Medical ECG Computation
  const ecgData = useMemo(() => {
    const sr = 500;
    const ecg = generatePresetSignal('biomedical-ecg', sr, 0.8);
    const len = Math.min(260, ecg.length);
    const labels: string[] = [];
    const raw: number[] = [];
    const derived: number[] = [];
    let maxDerived = 0;
    for (let n = 0; n < len; n++) {
      labels.push(((n / sr) * 1000).toFixed(0));
      raw.push(Number(ecg[n].toFixed(4)));
      let val = 0;
      if (calcMode === 'derivative') {
        val = n === 0 ? 0 : (ecg[n] - ecg[n - 1]) * 6;
      } else {
        let sum = 0;
        const w = Math.max(1, smoothWindow);
        for (let k = Math.max(0, n - w + 1); k <= n; k++) sum += ecg[k];
        val = sum / w;
      }
      if (Math.abs(val) > maxDerived) maxDerived = Math.abs(val);
      derived.push(Number(val.toFixed(4)));
    }
    return { labels, raw, derived, maxDerived };
  }, [calcMode, smoothWindow]);

  // 4. Music Production Computation
  const musicData = useMemo(() => {
    const sr = 8000;
    const buf = new Float32Array(sr);
    for (let n = 0; n < sr; n++) {
      const t = n / sr;
      let val = 0;
      for (let h = 1; h <= harmonicsCount; h++) {
        val += (0.7 / h) * Math.sin(2 * Math.PI * h * musicFundamental * t);
      }
      buf[n] = val;
    }
    const fft = computeFFT(buf, sr, 1024, 'hann');
    const specLabels: string[] = [];
    const specVals: number[] = [];
    for (let i = 0; i < fft.bins.length && fft.bins[i].frequency <= 2800; i += 2) {
      specLabels.push(fft.bins[i].frequency.toFixed(0));
      specVals.push(Number(fft.bins[i].magnitude.toFixed(4)));
    }
    return { buf, sr, specLabels, specVals, topHarmonicHz: harmonicsCount * musicFundamental };
  }, [harmonicsCount, musicFundamental]);

  // 5. Digital Camera (Linear Algebra 1D Scanline Kernel Convolution)
  const cameraData = useMemo(() => {
    const len = 64;
    const scanline = new Float32Array(len);
    for (let x = 0; x < len; x++) {
      const base = x > 18 && x < 44 ? 0.85 : 0.15;
      const texture = 0.08 * Math.sin(x * 0.9);
      scanline[x] = base + texture;
    }

    const baseKernels: Record<'sharpen' | 'blur' | 'edge', number[]> = {
      sharpen: [-0.5 * kernelGain, 1 + kernelGain, -0.5 * kernelGain],
      blur: [0.25 * kernelGain, Math.max(0.1, 1 - 0.5 * kernelGain), 0.25 * kernelGain],
      edge: [-1.0 * kernelGain, 0.0, 1.0 * kernelGain],
    };

    const weights = baseKernels[cameraKernel];
    const eq = `K = [${weights[0].toFixed(2)}, ${weights[1].toFixed(2)}, ${weights[2].toFixed(2)}]`;
    const out = new Float32Array(len);
    for (let x = 0; x < len; x++) {
      const left = scanline[Math.max(0, x - 1)];
      const center = scanline[x];
      const right = scanline[Math.min(len - 1, x + 1)];
      out[x] = left * weights[0] + center * weights[1] + right * weights[2];
    }

    const peakContrast = Math.max(...Array.from(out).map((v) => Math.abs(v)));
    const labels = Array.from({ length: len }, (_, i) => `px ${i}`);
    return {
      labels,
      raw: Array.from(scanline).map((v) => Number(v.toFixed(3))),
      processed: Array.from(out).map((v) => Number(v.toFixed(3))),
      kernelEq: eq,
      peakContrast,
    };
  }, [cameraKernel, kernelGain]);

  // 6. Wi-Fi OFDM Computation
  const wifiData = useMemo(() => {
    const sr = 8000;
    const len = 1024;
    const buf = new Float32Array(len);
    for (let n = 0; n < len; n++) {
      const t = n / sr;
      let v = 0;
      if (ch1) v += wifiPower * Math.sin(2 * Math.PI * 300 * t);
      if (ch2) v += wifiPower * Math.sin(2 * Math.PI * 900 * t);
      if (ch3) v += wifiPower * Math.sin(2 * Math.PI * 1600 * t);
      buf[n] = v;
    }
    const fft = computeFFT(buf, sr, 1024, 'hann');
    const specLabels: string[] = [];
    const specVals: number[] = [];
    for (let i = 0; i < fft.bins.length && fft.bins[i].frequency <= 2200; i += 2) {
      specLabels.push(fft.bins[i].frequency.toFixed(0));
      specVals.push(Number(fft.bins[i].magnitude.toFixed(4)));
    }
    const activeCount = [ch1, ch2, ch3].filter(Boolean).length;
    return { specLabels, specVals, activeCount };
  }, [ch1, ch2, ch3, wifiPower]);

  const handlePlay = async (mode: 'headphones' | 'music') => {
    if (isPlayingAudio === mode) {
      stopAudioPlayback();
      setIsPlayingAudio(null);
      return;
    }
    setIsPlayingAudio(mode);
    const data = mode === 'headphones' ? headphonesData : musicData;
    await playFloat32Buffer(
      mode === 'headphones' ? headphonesData.audioOut : musicData.buf,
      data.sr,
      { volume: 0.25, onEnded: () => setIsPlayingAudio(null) }
    );
  };

  const scrollToApp = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="space-y-8">
      {/* Section Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div>
          <p className="text-xs font-mono text-teal-400">
            02 · Real-Life Math
          </p>
          <h2 className="text-2xl sm:text-3xl font-semibold text-slate-50 mt-1">
            Six Everyday Technologies Powered by Signal Math
          </h2>
          <p className="text-sm text-slate-400 mt-1.5 max-w-2xl">
            Scroll through all six applications below. Adjust any slider or toggle to watch the mathematical formula and live graph change immediately.
          </p>
        </div>

        {/* Compact Jump Links */}
        <div className="flex flex-wrap items-center gap-1.5">
          {APP_ANCHORS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => scrollToApp(item.id)}
              className="px-2.5 py-1.5 text-xs font-medium rounded-md bg-[#0D1119] border border-slate-800 text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300 transition-colors whitespace-nowrap cursor-pointer"
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* CLEAN VERTICAL STACK OF ALL 6 APPLICATIONS */}
      <div className="space-y-8">
        {/* ============================================================
            1. NOISE-CANCELLING HEADPHONES
           ============================================================ */}
        <article
          id="app-headphones"
          className="scroll-mt-24 rounded-2xl bg-[#0D1119] border border-slate-800 overflow-hidden"
        >
          <div className="flex flex-col md:flex-row border-b border-slate-800/80">
            <div className="md:w-72 lg:w-80 shrink-0 bg-[#07090E] border-b md:border-b-0 md:border-r border-slate-800/80 overflow-hidden">
              <img
                src={headphonesImg}
                alt="Noise-cancelling headphones cancelling ambient sound waves"
                referrerPolicy="no-referrer"
                className="w-full h-48 md:h-full object-cover"
              />
            </div>

            <div className="flex-1 p-5 sm:p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-cyan-400">
                  01 · Trigonometry · Phase Cancellation
                </span>
                <Headphones className="w-4 h-4 text-cyan-400 shrink-0" />
              </div>

              <h3 className="text-xl font-semibold text-slate-50">
                Noise-Cancelling Headphones
              </h3>

              <p className="text-sm text-slate-400 leading-relaxed max-w-2xl">
                Microphones measure outside cabin noise as a sine wave and play an identical wave shifted by 180°. When the peaks of one wave meet the valleys of the other, they cancel to silence.
              </p>

              <div className="rounded-lg bg-[#07090E] border border-slate-800 px-3.5 py-2.5 font-mono text-xs sm:text-sm text-cyan-300">
                y(t) = sin(2π·{trigFreq}·t) + sin(2π·{trigFreq}·t + {phaseShiftDeg}°)
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 space-y-4">
              <div className="space-y-3">
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-300">Noise Frequency (f)</span>
                    <span className="font-mono text-cyan-300">{trigFreq} Hz</span>
                  </div>
                  <input
                    type="range"
                    min={110}
                    max={660}
                    step={10}
                    value={trigFreq}
                    onChange={(e) => setTrigFreq(parseInt(e.target.value, 10))}
                    className="w-full sci-slider"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-300">Anti-Noise Phase Shift (φ)</span>
                    <span className="font-mono text-teal-300">{phaseShiftDeg}°</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={360}
                    step={5}
                    value={phaseShiftDeg}
                    onChange={(e) => setPhaseShiftDeg(parseInt(e.target.value, 10))}
                    className="w-full sci-slider"
                  />
                </div>
              </div>

              <div className="rounded-lg bg-[#07090E] border border-slate-800/80 p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between font-mono">
                  <span className="text-slate-400">Effect on Graph</span>
                  <span className="text-emerald-400">
                    {headphonesData.cancelPct.toFixed(0)}% cancelled · Peak {headphonesData.residualPeak.toFixed(2)} V
                  </span>
                </div>
                <p className="text-slate-400 leading-relaxed">
                  {phaseShiftDeg === 180
                    ? 'At 180°, the teal anti-wave mirrors the noise exactly, flattening the cyan sum line to zero.'
                    : phaseShiftDeg === 0 || phaseShiftDeg === 360
                      ? 'At 0°, both waves align and double the cyan output height to 2.0 V.'
                      : 'Slide φ toward 180° to shrink the cyan sum wave; raising f packs more cycles into the graph.'}
                </p>
              </div>

              <button
                type="button"
                onClick={() => handlePlay('headphones')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 rounded-lg hover:bg-cyan-400 transition-colors cursor-pointer"
              >
                {isPlayingAudio === 'headphones' ? <StopIcon className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                {isPlayingAudio === 'headphones' ? 'Stop Audio' : 'Hear Resulting Sound'}
              </button>
            </div>

            <div className="lg:col-span-7">
              <SciChart
                type="line"
                labels={headphonesData.labels}
                xLabel="Time (ms)"
                yLabel="Amplitude (V)"
                yMin={-2.2}
                yMax={2.2}
                heightClass="h-64 sm:h-72"
                datasets={[
                  { label: 'Outside Noise', data: headphonesData.waveA, borderColor: 'rgba(148,163,184,0.55)', borderWidth: 1.5, borderDash: [4, 3], pointRadius: 0 },
                  { label: `Anti-Wave (${phaseShiftDeg}°)`, data: headphonesData.waveB, borderColor: '#14B8A6', borderWidth: 1.5, pointRadius: 0 },
                  { label: 'Resulting Sum', data: headphonesData.waveSum, borderColor: '#06B6D4', borderWidth: 2.5, pointRadius: 0 },
                ]}
              />
            </div>
          </div>
        </article>

        {/* ============================================================
            2. MOBILE COMMUNICATION
           ============================================================ */}
        <article
          id="app-mobile"
          className="scroll-mt-24 rounded-2xl bg-[#0D1119] border border-slate-800 overflow-hidden"
        >
          <div className="flex flex-col md:flex-row border-b border-slate-800/80">
            <div className="md:w-72 lg:w-80 shrink-0 bg-[#07090E] border-b md:border-b-0 md:border-r border-slate-800/80 overflow-hidden">
              <img
                src={mobileImg}
                alt="Smartphone filtering noisy wireless wave into clean cyan voice signal"
                referrerPolicy="no-referrer"
                className="w-full h-48 md:h-full object-cover"
              />
            </div>

            <div className="flex-1 p-5 sm:p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-teal-400">
                  02 · Probability & Statistics · Signal-to-Noise Ratio
                </span>
                <Smartphone className="w-4 h-4 text-teal-400 shrink-0" />
              </div>

              <h3 className="text-xl font-semibold text-slate-50">
                Mobile Communication
              </h3>

              <p className="text-sm text-slate-400 leading-relaxed max-w-2xl">
                Random static noise corrupts wireless phone signals. Because random noise averages toward zero while the real voice repeats cleanly, averaging multiple frames raises Signal-to-Noise Ratio (SNR).
              </p>

              <div className="rounded-lg bg-[#07090E] border border-slate-800 px-3.5 py-2.5 font-mono text-xs sm:text-sm text-cyan-300">
                SNR = 10·log₁₀(P_signal / P_noise) · Noise Variance = ({noiseSigma.toFixed(2)})² / {avgTrials}
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 space-y-4">
              <div className="space-y-3">
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-300">Channel Noise Level (σ)</span>
                    <span className="font-mono text-amber-300">{noiseSigma.toFixed(2)} V</span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={0.9}
                    step={0.05}
                    value={noiseSigma}
                    onChange={(e) => setNoiseSigma(parseFloat(e.target.value))}
                    className="w-full sci-slider"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-300">Averaged Frames (M)</span>
                    <span className="font-mono text-cyan-300">{avgTrials} frames</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={32}
                    step={1}
                    value={avgTrials}
                    onChange={(e) => setAvgTrials(parseInt(e.target.value, 10))}
                    className="w-full sci-slider"
                  />
                </div>
              </div>

              <div className="rounded-lg bg-[#07090E] border border-slate-800/80 p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between font-mono">
                  <span className="text-amber-300">Single: {mobileData.singleSnr.toFixed(1)} dB</span>
                  <span className="text-emerald-400">
                    Recovered: {mobileData.avgSnr.toFixed(1)} dB (+{mobileData.snrGain.toFixed(1)} dB)
                  </span>
                </div>
                <p className="text-slate-400 leading-relaxed">
                  Raising σ makes the amber signal jagged. Increasing M pulls the cyan recovered wave right back onto the smooth dashed original curve.
                </p>
              </div>
            </div>

            <div className="lg:col-span-7">
              <SciChart
                type="line"
                labels={mobileData.labels}
                xLabel="Time (ms)"
                yLabel="Amplitude"
                heightClass="h-64 sm:h-72"
                datasets={[
                  { label: 'Noisy Reception', data: mobileData.singleNoisy, borderColor: 'rgba(245,158,11,0.5)', borderWidth: 1.25, pointRadius: 0 },
                  { label: 'Original Signal', data: mobileData.clean, borderColor: '#94A3B8', borderWidth: 1.5, borderDash: [4, 3], pointRadius: 0 },
                  { label: `Recovered (${avgTrials}× Avg)`, data: mobileData.averaged, borderColor: '#06B6D4', borderWidth: 2.25, pointRadius: 0 },
                ]}
              />
            </div>
          </div>
        </article>

        {/* ============================================================
            3. MEDICAL ECG SIGNALS
           ============================================================ */}
        <article
          id="app-ecg"
          className="scroll-mt-24 rounded-2xl bg-[#0D1119] border border-slate-800 overflow-hidden"
        >
          <div className="flex flex-col md:flex-row border-b border-slate-800/80">
            <div className="md:w-72 lg:w-80 shrink-0 bg-[#07090E] border-b md:border-b-0 md:border-r border-slate-800/80 overflow-hidden">
              <img
                src={ecgImg}
                alt="Medical ECG heartbeat waveform glowing cyan over measurement grid"
                referrerPolicy="no-referrer"
                className="w-full h-48 md:h-full object-cover"
              />
            </div>

            <div className="flex-1 p-5 sm:p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-cyan-400">
                  03 · Calculus · Derivatives & Integrals
                </span>
                <Activity className="w-4 h-4 text-cyan-400 shrink-0" />
              </div>

              <h3 className="text-xl font-semibold text-slate-50">
                Medical ECG Signals
              </h3>

              <p className="text-sm text-slate-400 leading-relaxed max-w-2xl">
                Heart monitors measure tiny electrical pulses. Taking the derivative (rate of change) highlights each sharp heartbeat peak to count BPM, while integrating smooths out muscle jitter.
              </p>

              <div className="rounded-lg bg-[#07090E] border border-slate-800 px-3.5 py-2.5 font-mono text-xs sm:text-sm text-cyan-300">
                {calcMode === 'derivative'
                  ? 'Derivative: y[n] = (x[n] − x[n−1]) / Δt'
                  : `Moving Integral: y[n] = (1/${smoothWindow}) · Σ_(k=0..${smoothWindow - 1}) x[n−k]`}
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 space-y-4">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setCalcMode('derivative')}
                  className={`flex-1 py-2 px-3 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                    calcMode === 'derivative'
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50'
                      : 'bg-[#07090E] text-slate-400 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  Derivative (dx/dt)
                </button>
                <button
                  type="button"
                  onClick={() => setCalcMode('integral')}
                  className={`flex-1 py-2 px-3 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                    calcMode === 'integral'
                      ? 'bg-teal-500/20 text-teal-300 border-teal-500/50'
                      : 'bg-[#07090E] text-slate-400 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  Integral Smoother
                </button>
              </div>

              {calcMode === 'integral' && (
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-300">Smoothing Window (W)</span>
                    <span className="font-mono text-teal-300">{smoothWindow} samples</span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={25}
                    step={1}
                    value={smoothWindow}
                    onChange={(e) => setSmoothWindow(parseInt(e.target.value, 10))}
                    className="w-full sci-slider"
                  />
                </div>
              )}

              <div className="rounded-lg bg-[#07090E] border border-slate-800/80 p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between font-mono">
                  <span className="text-slate-400">Effect on Graph</span>
                  <span className="text-cyan-300">Peak Output: {ecgData.maxDerived.toFixed(2)}</span>
                </div>
                <p className="text-slate-400 leading-relaxed">
                  {calcMode === 'derivative'
                    ? 'Derivative mode amplifies steep vertical jumps, turning every heartbeat QRS complex into a tall cyan spike while flat baseline regions drop near zero.'
                    : `Averaging ${smoothWindow} nearby samples smooths sudden spikes—wider windows make the cyan curve gentler and rounder.`}
                </p>
              </div>
            </div>

            <div className="lg:col-span-7">
              <SciChart
                type="line"
                labels={ecgData.labels}
                xLabel="Time (ms)"
                yLabel="Voltage (mV)"
                heightClass="h-64 sm:h-72"
                datasets={[
                  { label: 'Raw ECG Pulse', data: ecgData.raw, borderColor: 'rgba(148,163,184,0.6)', borderWidth: 1.5, pointRadius: 0 },
                  { label: calcMode === 'derivative' ? 'Derivative dx/dt' : `Smoothed (${smoothWindow} pts)`, data: ecgData.derived, borderColor: '#06B6D4', borderWidth: 2, pointRadius: 0 },
                ]}
              />
            </div>
          </div>
        </article>

        {/* ============================================================
            4. MUSIC PRODUCTION
           ============================================================ */}
        <article
          id="app-music"
          className="scroll-mt-24 rounded-2xl bg-[#0D1119] border border-slate-800 overflow-hidden"
        >
          <div className="flex flex-col md:flex-row border-b border-slate-800/80">
            <div className="md:w-72 lg:w-80 shrink-0 bg-[#07090E] border-b md:border-b-0 md:border-r border-slate-800/80 overflow-hidden">
              <img
                src={musicImg}
                alt="Studio microphone and synthesizer beside harmonic sine waves and equalizer bars"
                referrerPolicy="no-referrer"
                className="w-full h-48 md:h-full object-cover"
              />
            </div>

            <div className="flex-1 p-5 sm:p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-violet-300">
                  04 · Fourier Series · Harmonic Overtones
                </span>
                <Music className="w-4 h-4 text-violet-300 shrink-0" />
              </div>

              <h3 className="text-xl font-semibold text-slate-50">
                Music Production
              </h3>

              <p className="text-sm text-slate-400 leading-relaxed max-w-2xl">
                Every musical instrument gets its unique tone color by stacking whole-number multiples (harmonics) above a base note. Equalizers and synthesizers sculpt music by adjusting each bar.
              </p>

              <div className="rounded-lg bg-[#07090E] border border-slate-800 px-3.5 py-2.5 font-mono text-xs sm:text-sm text-cyan-300">
                x(t) = Σ_(k=1..{harmonicsCount}) (0.7/k) · sin(2π · k · {musicFundamental} · t)
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 space-y-4">
              <div className="space-y-3">
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-300">Base Musical Pitch (f₀)</span>
                    <span className="font-mono text-cyan-300">{musicFundamental} Hz</span>
                  </div>
                  <input
                    type="range"
                    min={110}
                    max={520}
                    step={10}
                    value={musicFundamental}
                    onChange={(e) => setMusicFundamental(parseInt(e.target.value, 10))}
                    className="w-full sci-slider"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-300">Harmonic Overtones (K)</span>
                    <span className="font-mono text-violet-300">{harmonicsCount} harmonics</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={8}
                    step={1}
                    value={harmonicsCount}
                    onChange={(e) => setHarmonicsCount(parseInt(e.target.value, 10))}
                    className="w-full sci-slider"
                  />
                </div>
              </div>

              <div className="rounded-lg bg-[#07090E] border border-slate-800/80 p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between font-mono">
                  <span className="text-slate-400">Effect on Graph</span>
                  <span className="text-violet-300">Top Bar: {musicData.topHarmonicHz} Hz</span>
                </div>
                <p className="text-slate-400 leading-relaxed">
                  Raising f₀ shifts every bar right along the frequency axis. Increasing K adds new vertical harmonic bars at {musicFundamental} Hz, {musicFundamental * 2} Hz, up to {musicData.topHarmonicHz} Hz, making the tone brighter.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handlePlay('music')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 rounded-lg hover:bg-cyan-400 transition-colors cursor-pointer"
                >
                  {isPlayingAudio === 'music' ? <StopIcon className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  {isPlayingAudio === 'music' ? 'Stop Tone' : 'Play Tone'}
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('fourier')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#07090E] text-slate-200 border border-slate-700 rounded-lg hover:border-cyan-500/50 cursor-pointer"
                >
                  Open Frequency Lab
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="lg:col-span-7">
              <SciChart
                type="bar"
                labels={musicData.specLabels}
                xLabel="Frequency (Hz)"
                yLabel="Harmonic Strength"
                heightClass="h-64 sm:h-72"
                showLegend={false}
                datasets={[
                  {
                    label: 'Harmonic Spectrum',
                    data: musicData.specVals,
                    backgroundColor: 'rgba(139, 92, 246, 0.82)',
                    borderColor: '#8B5CF6',
                    borderWidth: 1,
                  },
                ]}
              />
            </div>
          </div>
        </article>

        {/* ============================================================
            5. DIGITAL CAMERAS
           ============================================================ */}
        <article
          id="app-camera"
          className="scroll-mt-24 rounded-2xl bg-[#0D1119] border border-slate-800 overflow-hidden"
        >
          <div className="flex flex-col md:flex-row border-b border-slate-800/80">
            <div className="md:w-72 lg:w-80 shrink-0 bg-[#07090E] border-b md:border-b-0 md:border-r border-slate-800/80 overflow-hidden">
              <img
                src={cameraImg}
                alt="Digital camera lens projecting a glowing 3x3 pixel matrix kernel"
                referrerPolicy="no-referrer"
                className="w-full h-48 md:h-full object-cover"
              />
            </div>

            <div className="flex-1 p-5 sm:p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-teal-400">
                  05 · Linear Algebra · Matrix Kernel Convolution
                </span>
                <Camera className="w-4 h-4 text-teal-400 shrink-0" />
              </div>

              <h3 className="text-xl font-semibold text-slate-50">
                Digital Cameras
              </h3>

              <p className="text-sm text-slate-400 leading-relaxed max-w-2xl">
                A digital photo is a grid of pixel brightness numbers. Cameras slide small matrix kernels across neighboring pixels to sharpen crisp outlines, blur sensor grain, or detect object borders.
              </p>

              <div className="rounded-lg bg-[#07090E] border border-slate-800 px-3.5 py-2.5 font-mono text-xs sm:text-sm text-teal-300">
                {cameraData.kernelEq} · Output[x] = Σ K[i] · Pixel[x−i]
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 space-y-4">
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['sharpen', 'Sharpen'],
                    ['blur', 'Smooth Blur'],
                    ['edge', 'Edge Detect'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setCameraKernel(id)}
                    className={`py-2 px-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                      cameraKernel === id
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50'
                        : 'bg-[#07090E] text-slate-400 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Kernel Strength</span>
                  <span className="font-mono text-teal-300">{kernelGain.toFixed(1)}×</span>
                </div>
                <input
                  type="range"
                  min={0.4}
                  max={1.8}
                  step={0.1}
                  value={kernelGain}
                  onChange={(e) => setKernelGain(parseFloat(e.target.value))}
                  className="w-full sci-slider"
                />
              </div>

              <div className="rounded-lg bg-[#07090E] border border-slate-800/80 p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between font-mono">
                  <span className="text-slate-400">Effect on Graph</span>
                  <span className="text-teal-300">Peak Output: {cameraData.peakContrast.toFixed(2)}</span>
                </div>
                <p className="text-slate-400 leading-relaxed">
                  {cameraKernel === 'sharpen'
                    ? 'Sharpen exaggerates brightness steps at object borders (pixels 18 and 44), adding crisp overshoot spikes as you raise strength.'
                    : cameraKernel === 'blur'
                      ? 'Smooth Blur averages neighboring pixels together, rounding off sharp corners and flattening small ripples.'
                      : 'Edge Detect drops flat uniform areas to zero and spikes sharply only where dark and bright regions meet.'}
                </p>
              </div>
            </div>

            <div className="lg:col-span-7">
              <SciChart
                type="line"
                labels={cameraData.labels}
                xLabel="Horizontal Pixel Column"
                yLabel="Brightness Value"
                heightClass="h-64 sm:h-72"
                datasets={[
                  { label: 'Raw Sensor Row', data: cameraData.raw, borderColor: 'rgba(148,163,184,0.6)', borderWidth: 1.5, borderDash: [4, 3], pointRadius: 0 },
                  { label: `Kernel Output (${cameraKernel})`, data: cameraData.processed, borderColor: '#14B8A6', borderWidth: 2.25, pointRadius: 0 },
                ]}
              />
            </div>
          </div>
        </article>

        {/* ============================================================
            6. WI-FI COMMUNICATION
           ============================================================ */}
        <article
          id="app-wifi"
          className="scroll-mt-24 rounded-2xl bg-[#0D1119] border border-slate-800 overflow-hidden"
        >
          <div className="flex flex-col md:flex-row border-b border-slate-800/80">
            <div className="md:w-72 lg:w-80 shrink-0 bg-[#07090E] border-b md:border-b-0 md:border-r border-slate-800/80 overflow-hidden">
              <img
                src={wifiImg}
                alt="Wireless antenna transmitting parallel orthogonal Wi-Fi frequency waves"
                referrerPolicy="no-referrer"
                className="w-full h-48 md:h-full object-cover"
              />
            </div>

            <div className="flex-1 p-5 sm:p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-cyan-400">
                  06 · Fourier Transform · Wi-Fi OFDM Channels
                </span>
                <Wifi className="w-4 h-4 text-cyan-400 shrink-0" />
              </div>

              <h3 className="text-xl font-semibold text-slate-50">
                Wi-Fi Communication
              </h3>

              <p className="text-sm text-slate-400 leading-relaxed max-w-2xl">
                Modern Wi-Fi sends dozens of data streams at once on separate orthogonal frequencies. Your phone runs a Fast Fourier Transform (FFT) to pull each frequency spike apart cleanly without interference.
              </p>

              <div className="rounded-lg bg-[#07090E] border border-slate-800 px-3.5 py-2.5 font-mono text-xs sm:text-sm text-cyan-300">
                X[k] = Σ x[n]·e^(-j2πkn/N) · Active Subcarriers = {wifiData.activeCount} · Gain = {wifiPower.toFixed(1)}
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 space-y-4">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setCh1((v) => !v)}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                    ch1 ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50' : 'bg-[#07090E] text-slate-500 border-slate-800'
                  }`}
                >
                  Channel 1 · 300 Hz
                </button>
                <button
                  type="button"
                  onClick={() => setCh2((v) => !v)}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                    ch2 ? 'bg-teal-500/20 text-teal-300 border-teal-500/50' : 'bg-[#07090E] text-slate-500 border-slate-800'
                  }`}
                >
                  Channel 2 · 900 Hz
                </button>
                <button
                  type="button"
                  onClick={() => setCh3((v) => !v)}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                    ch3 ? 'bg-violet-500/20 text-violet-300 border-violet-500/50' : 'bg-[#07090E] text-slate-500 border-slate-800'
                  }`}
                >
                  Channel 3 · 1600 Hz
                </button>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Transmit Signal Power</span>
                  <span className="font-mono text-cyan-300">{(wifiPower * 100).toFixed(0)}%</span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={1.2}
                  step={0.1}
                  value={wifiPower}
                  onChange={(e) => setWifiPower(parseFloat(e.target.value))}
                  className="w-full sci-slider"
                />
              </div>

              <div className="rounded-lg bg-[#07090E] border border-slate-800/80 p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between font-mono">
                  <span className="text-slate-400">Effect on Graph</span>
                  <span className="text-cyan-300">{wifiData.activeCount} / 3 spikes decoded</span>
                </div>
                <p className="text-slate-400 leading-relaxed">
                  Toggle any channel to switch its exact FFT spike on or off without disturbing neighboring frequencies. Increasing power scales the decoded spike heights linearly.
                </p>
              </div>
            </div>

            <div className="lg:col-span-7">
              <SciChart
                type="bar"
                labels={wifiData.specLabels}
                xLabel="Subcarrier Frequency (Hz)"
                yLabel="Decoded Strength"
                yMin={0}
                yMax={1.4}
                heightClass="h-64 sm:h-72"
                showLegend={false}
                datasets={[
                  {
                    label: 'OFDM Subcarriers',
                    data: wifiData.specVals,
                    backgroundColor: 'rgba(6, 182, 212, 0.82)',
                    borderColor: '#06B6D4',
                    borderWidth: 1,
                  },
                ]}
              />
            </div>
          </div>
        </article>
      </div>

      <FeatureOverview
        whatIsIt="Six interactive simulations connecting Trigonometry, Probability, Calculus, Fourier Series, Linear Algebra, and FFT to everyday devices."
        howItWorks="Every vertical card displays a custom illustration, live formula, interactive controls, and a real-time computed graph showing how parameter changes shape the math."
        mathUsed="sin(ωt + φ) · SNR = 10·log10(P_s/P_n) · dx/dt · Σ (0.7/k)sin(2πkf₀t) · Matrix Kernel · FFT"
        realLife="Noise-cancelling headphones, mobile phones, hospital ECGs, music studios, digital cameras, and Wi-Fi routers."
      />
    </div>
  );
};
