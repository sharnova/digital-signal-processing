import React, { useEffect, useMemo, useState } from 'react';
import { Volume2, Square as StopIcon, CheckCircle2, XCircle, RotateCcw } from 'lucide-react';
import { computeFFT } from '../dsp/fft';
import { addControlledNoise, generateSignalBuffer } from '../dsp/signalGenerator';
import { playFloat32Buffer, stopAudioPlayback } from '../dsp/audioEngine';
import type { SignalParams } from '../dsp/types';
import { SciChart } from './SciChart';
import { FeatureOverview } from './FeatureOverview';

interface ChallengeQuestion {
  id: string;
  title: string;
  category: string;
  prompt: string;
  plotMode: 'time' | 'fft';
  sampleRate: number;
  buildSignal: () => Float32Array;
  options: string[];
  correctIndex: number;
  explanation: string;
}

const BASE_PARAMS: SignalParams = {
  waveform: 'sine',
  amplitude: 1,
  frequency: 220,
  phaseDeg: 0,
  sampleRate: 8000,
  durationSec: 0.4,
  harmonicsCount: 7,
  secondaryFreq: 440,
  secondaryAmp: 0.8,
};

const CHALLENGES: ChallengeQuestion[] = [
  {
    id: 'ch-harmonics',
    title: 'Harmonic Fingerprint Identification',
    category: 'Fourier Series',
    prompt:
      'Inspect the computed FFT magnitude spectrum below (fundamental at 200 Hz, peaks strictly at odd multiples 200, 600, 1000, 1400 Hz decaying as 1/k). Which waveform generated this spectrum?',
    plotMode: 'fft',
    sampleRate: 8000,
    buildSignal: () =>
      generateSignalBuffer({
        ...BASE_PARAMS,
        waveform: 'square',
        frequency: 200,
        sampleRate: 8000,
        durationSec: 0.4,
      }).samples,
    options: [
      'Pure Sine Wave (200 Hz)',
      'Square Wave (200 Hz)',
      'Sawtooth Wave (200 Hz)',
      'White Gaussian Noise',
    ],
    correctIndex: 1,
    explanation:
      'A Square wave contains only odd harmonics (k = 1, 3, 5, 7…) whose amplitudes fall off proportionally to 1/k. A Sawtooth wave contains both even and odd harmonics, while a pure Sine wave has only a single peak.',
  },
  {
    id: 'ch-aliasing',
    title: 'Nyquist Aliasing Prediction',
    category: 'Sampling Theorem',
    prompt:
      'A pure 900 Hz sine wave is sampled at fₛ = 1000 Hz (Nyquist limit = 500 Hz). At what apparent aliased frequency does the sampled wave fold back into?',
    plotMode: 'fft',
    sampleRate: 1000,
    buildSignal: () =>
      generateSignalBuffer({
        ...BASE_PARAMS,
        waveform: 'sine',
        frequency: 900,
        sampleRate: 1000,
        durationSec: 0.6,
      }).samples,
    options: ['100 Hz', '400 Hz', '500 Hz', '900 Hz'],
    correctIndex: 0,
    explanation:
      'By the folding formula f_alias = |f − fₛ · round(f / fₛ)| = |900 − 1000 · 1| = 100 Hz. The FFT confirms a single spike at 100 Hz.',
  },
  {
    id: 'ch-filter',
    title: 'Filter Selection for Noise Rescue',
    category: 'Digital Filtering',
    prompt:
      'A 180 Hz sensor signal is corrupted by strong 2400 Hz electromagnetic interference (visible in the FFT). Which digital filter preserves the 180 Hz signal while rejecting 2400 Hz?',
    plotMode: 'fft',
    sampleRate: 8000,
    buildSignal: () => {
      const clean = generateSignalBuffer({
        ...BASE_PARAMS,
        waveform: 'sine',
        frequency: 180,
        sampleRate: 8000,
        durationSec: 0.4,
      }).samples;
      return addControlledNoise(clean, 8000, {
        gaussianSigma: 0.04,
        hum60HzAmp: 0,
        highFreqToneAmp: 0.85,
        highFreqToneHz: 2400,
      });
    },
    options: [
      'High-Pass Filter with f_c = 1200 Hz',
      'Low-Pass Filter with f_c = 600 Hz',
      'Band-Pass Filter centered at 2400 Hz',
      'All-Pass Gain Multiplier',
    ],
    correctIndex: 1,
    explanation:
      'A Low-Pass filter at f_c = 600 Hz passes the 180 Hz signal cleanly in the passband and sharply attenuates the 2400 Hz interference in the stopband.',
  },
  {
    id: 'ch-beating',
    title: 'Acoustic Beat Frequency Calculus',
    category: 'Trigonometry',
    prompt:
      'Listen to or inspect the time-domain envelope of this 2-tone superposition (f₁ = 440 Hz, f₂ = 450 Hz). By the sum-to-product identity, what is the beat envelope frequency?',
    plotMode: 'time',
    sampleRate: 8000,
    buildSignal: () =>
      generateSignalBuffer({
        ...BASE_PARAMS,
        waveform: 'composite',
        frequency: 440,
        secondaryFreq: 450,
        secondaryAmp: 1.0,
        sampleRate: 8000,
        durationSec: 0.3,
      }).samples,
    options: ['5 Hz', '10 Hz', '445 Hz', '890 Hz'],
    correctIndex: 1,
    explanation:
      'sin(2πf₁t) + sin(2πf₂t) = 2·sin(2π·((f₁+f₂)/2)t)·cos(2π·((f₂−f₁)/2)t). Because amplitude peaks twice per cosine period, the audible beat rate is |f₂ − f₁| = |450 − 440| = 10 Hz.',
  },
  {
    id: 'ch-nyquist',
    title: 'Composite Signal Sampling Floor',
    category: 'Sampling Theorem',
    prompt:
      'A signal contains harmonics at 250 Hz, 500 Hz, and 1150 Hz (shown in the FFT). What is the strict minimum sampling rate fₛ required to avoid aliasing?',
    plotMode: 'fft',
    sampleRate: 8000,
    buildSignal: () => {
      const len = 3200;
      const buf = new Float32Array(len);
      for (let n = 0; n < len; n++) {
        const t = n / 8000;
        buf[n] =
          0.6 * Math.sin(2 * Math.PI * 250 * t) +
          0.5 * Math.sin(2 * Math.PI * 500 * t) +
          0.7 * Math.sin(2 * Math.PI * 1150 * t);
      }
      return buf;
    },
    options: ['500 Hz', '1150 Hz', '2300 Hz', '4600 Hz'],
    correctIndex: 2,
    explanation:
      'By the Nyquist-Shannon sampling theorem, fₛ must exceed twice the highest frequency component: fₛ > 2 · f_max = 2 · 1150 Hz = 2300 Hz.',
  },
  {
    id: 'ch-snr',
    title: 'Decibel SNR Calculation',
    category: 'Signal Metrics',
    prompt:
      'A clean signal has RMS amplitude 1.0 V, and additive noise has RMS amplitude 0.1 V (power ratio P_signal / P_noise = (1.0 / 0.1)² = 100). What is the SNR in dB?',
    plotMode: 'time',
    sampleRate: 8000,
    buildSignal: () => {
      const clean = generateSignalBuffer({
        ...BASE_PARAMS,
        waveform: 'sine',
        frequency: 220,
        amplitude: 1.414,
        sampleRate: 8000,
        durationSec: 0.2,
      }).samples;
      return addControlledNoise(clean, 8000, {
        gaussianSigma: 0.1,
        hum60HzAmp: 0,
        highFreqToneAmp: 0,
        highFreqToneHz: 0,
      });
    },
    options: ['10 dB', '20 dB', '40 dB', '100 dB'],
    correctIndex: 1,
    explanation:
      'SNR_dB = 10 · log₁₀(P_signal / P_noise) = 10 · log₁₀(100) = 10 · 2 = 20 dB.',
  },
  {
    id: 'ch-anc-phase',
    title: 'Active Noise-Cancelling Headphones',
    category: 'Phase Cancellation',
    prompt:
      'An airplane cabin produces a 180 Hz rumble modeled by x(t) = A·sin(2π·180·t). To cancel it inside headphones via destructive interference, what phase shift φ must the anti-noise wave have?',
    plotMode: 'time',
    sampleRate: 8000,
    buildSignal: () => {
      const len = 1600;
      const buf = new Float32Array(len);
      for (let n = 0; n < len; n++) {
        const t = n / 8000;
        // Show partial cancellation with 160 deg shift so wave is visibly reduced
        buf[n] =
          Math.sin(2 * Math.PI * 180 * t) +
          Math.sin(2 * Math.PI * 180 * t + (165 * Math.PI) / 180);
      }
      return buf;
    },
    options: ['0° (In Phase)', '90° (Quadrature)', '180° (Inverted Phase)', '360° (Full Cycle)'],
    correctIndex: 2,
    explanation:
      'By the identity sin(θ + 180°) = −sin(θ), a 180° phase shift produces an exact mirror-image wave so x(t) + x_anti(t) = 0.',
  },
  {
    id: 'ch-wifi-ofdm',
    title: 'Wi-Fi Orthogonal Subcarrier Recovery',
    category: 'Linear Algebra & FFT',
    prompt:
      'A Wi-Fi OFDM receiver records a combined signal carrying data at 350 Hz, 950 Hz, and 1550 Hz (shown in the FFT). Which mathematical operation isolates all three subcarriers simultaneously?',
    plotMode: 'fft',
    sampleRate: 8000,
    buildSignal: () => {
      const len = 2048;
      const buf = new Float32Array(len);
      for (let n = 0; n < len; n++) {
        const t = n / 8000;
        buf[n] =
          0.6 * Math.sin(2 * Math.PI * 350 * t) +
          0.6 * Math.sin(2 * Math.PI * 950 * t) +
          0.6 * Math.sin(2 * Math.PI * 1550 * t);
      }
      return buf;
    },
    options: [
      'Time-Domain Derivative',
      'Fast Fourier Transform (Orthogonal Basis Projection)',
      'Box-Muller Gaussian Sampling',
      'DC Offset Subtraction',
    ],
    correctIndex: 1,
    explanation:
      'The FFT projects the received vector onto orthogonal complex exponential basis vectors (Linear Algebra), recovering each subcarrier amplitude cleanly in O(N log N) operations.',
  },
];

const STORAGE_KEY = 'signalverse_challenge_progress_v1';

export const ChallengeZone: React.FC = () => {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Record<string, number>) : {};
    } catch {
      return {};
    }
  });
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(selectedAnswers));
    } catch {
      // Ignore storage quota errors
    }
  }, [selectedAnswers]);

  const challenge = CHALLENGES[currentIndex];
  const chosenIndex = selectedAnswers[challenge.id];
  const isAnswered = chosenIndex !== undefined;
  const isCorrect = chosenIndex === challenge.correctIndex;

  const computedPlot = useMemo(() => {
    const samples = challenge.buildSignal();
    if (challenge.plotMode === 'time') {
      const viewLen = Math.min(1600, samples.length);
      const step = Math.max(1, Math.floor(viewLen / 220));
      const labels: string[] = [];
      const values: number[] = [];
      for (let i = 0; i < viewLen; i += step) {
        labels.push(((i / challenge.sampleRate) * 1000).toFixed(0));
        values.push(Number(samples[i].toFixed(4)));
      }
      return { samples, labels, values, isFft: false };
    }

    const fftSize = Math.min(1024, samples.length >= 1024 ? 1024 : 512);
    const fft = computeFFT(samples, challenge.sampleRate, fftSize, 'hann');
    const maxBins = fft.bins.filter(
      (b) => b.frequency <= Math.min(challenge.sampleRate / 2, 3000)
    );
    const step = Math.max(1, Math.floor(maxBins.length / 120));
    const labels: string[] = [];
    const values: number[] = [];
    for (let i = 0; i < maxBins.length; i += step) {
      labels.push(maxBins[i].frequency.toFixed(0));
      values.push(Number(maxBins[i].magnitude.toFixed(4)));
    }
    return { samples, labels, values, isFft: true };
  }, [challenge]);

  const stats = useMemo(() => {
    const attempted = Object.keys(selectedAnswers).length;
    const correct = CHALLENGES.filter(
      (c) => selectedAnswers[c.id] === c.correctIndex
    ).length;
    return { attempted, correct, total: CHALLENGES.length };
  }, [selectedAnswers]);

  const handlePlayMystery = async () => {
    if (isPlaying) {
      stopAudioPlayback();
      setIsPlaying(false);
      return;
    }
    const buf = computedPlot.samples;
    const rate = Math.max(3000, challenge.sampleRate);
    const tiled = new Float32Array(Math.floor(rate * 0.8));
    for (let i = 0; i < tiled.length; i++) {
      tiled[i] = buf[i % buf.length];
    }
    setIsPlaying(true);
    await playFloat32Buffer(tiled, rate, {
      volume: 0.25,
      onEnded: () => setIsPlaying(false),
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div>
          <p className="text-xs font-mono text-cyan-400 tracking-wide">
            09 · Mathematical Signal Identification & Mastery Quiz
          </p>
          <h2 className="text-2xl font-semibold text-slate-50 mt-1">
            Challenge Zone
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Diagnose real computed waveforms and FFT spectra to test your intuition across Fourier harmonics, Nyquist aliasing, filtering, and SNR.
          </p>
        </div>

        <div className="flex items-center gap-4">
          <div className="text-right font-mono text-xs">
            <div className="text-slate-400">Progress & Score</div>
            <div className="text-sm font-semibold text-cyan-300">
              {stats.correct} / {stats.total} Solved
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSelectedAnswers({})}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-300 bg-slate-900 border border-slate-700 rounded-lg hover:border-slate-600 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Score
          </button>
        </div>
      </div>

      {/* Challenge Selector Bar */}
      <div className="flex flex-wrap gap-2">
        {CHALLENGES.map((c, idx) => {
          const ans = selectedAnswers[c.id];
          const solved = ans === c.correctIndex;
          const wrong = ans !== undefined && ans !== c.correctIndex;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                stopAudioPlayback();
                setIsPlaying(false);
                setCurrentIndex(idx);
              }}
              className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                idx === currentIndex
                  ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50'
                  : solved
                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  : wrong
                  ? 'bg-rose-500/10 text-rose-300 border-rose-500/30'
                  : 'bg-[#0D1119] text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              {idx + 1}. {c.category}
            </button>
          );
        })}
      </div>

      {/* Challenge Content */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-mono text-violet-300">
                Challenge {currentIndex + 1} · {challenge.category}
              </div>
              <h3 className="text-base font-semibold text-slate-100 mt-0.5">
                {challenge.title}
              </h3>
            </div>
            <button
              type="button"
              onClick={handlePlayMystery}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
            >
              {isPlaying ? <StopIcon className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
              {isPlaying ? 'Stop' : 'Listen to Signal'}
            </button>
          </div>

          <SciChart
            type={computedPlot.isFft ? 'bar' : 'line'}
            labels={computedPlot.labels}
            xLabel={computedPlot.isFft ? 'Frequency (Hz)' : 'Time (ms)'}
            yLabel={computedPlot.isFft ? 'FFT Magnitude' : 'Amplitude'}
            heightClass="h-64"
            showLegend={false}
            datasets={[
              {
                label: computedPlot.isFft ? '|X(f)|' : 'x(t)',
                data: computedPlot.values,
                borderColor: '#06B6D4',
                backgroundColor: computedPlot.isFft
                  ? 'rgba(6, 182, 212, 0.75)'
                  : 'transparent',
                borderWidth: computedPlot.isFft ? 1 : 2,
                pointRadius: 0,
              },
            ]}
          />
        </div>

        <div className="lg:col-span-5 rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-4">
          <p className="text-sm text-slate-200 leading-relaxed">{challenge.prompt}</p>

          <div className="space-y-2.5">
            {challenge.options.map((opt, idx) => {
              const isChosen = chosenIndex === idx;
              const isRightOpt = idx === challenge.correctIndex;
              let styleClass =
                'bg-[#07090E] border-slate-800 text-slate-200 hover:border-cyan-500/50';
              if (isAnswered) {
                if (isRightOpt) {
                  styleClass = 'bg-emerald-500/15 border-emerald-500/50 text-emerald-200';
                } else if (isChosen) {
                  styleClass = 'bg-rose-500/15 border-rose-500/50 text-rose-200';
                }
              }

              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() =>
                    setSelectedAnswers((prev) => ({ ...prev, [challenge.id]: idx }))
                  }
                  className={`w-full text-left px-4 py-3 text-xs font-medium rounded-lg border transition-colors flex items-center justify-between cursor-pointer ${styleClass}`}
                >
                  <span>{opt}</span>
                  {isAnswered && isRightOpt && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  )}
                  {isAnswered && isChosen && !isRightOpt && (
                    <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>

          {isAnswered && (
            <div className="rounded-lg bg-[#07090E] border border-slate-800 p-4 space-y-2">
              <div
                className={`text-xs font-mono font-semibold ${
                  isCorrect ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {isCorrect ? '● Correct Derivation' : '▲ Review Mathematical Proof'}
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                {challenge.explanation}
              </p>
              {currentIndex < CHALLENGES.length - 1 && (
                <button
                  type="button"
                  onClick={() => setCurrentIndex((i) => i + 1)}
                  className="mt-2 px-3.5 py-1.5 text-xs font-medium bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 cursor-pointer"
                >
                  Next Challenge
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <FeatureOverview
        whatIsIt="A practical problem-solving arena testing your grasp of DSP mathematics on real computed plots and audio."
        howItWorks="Generates mystery waveforms and spectra on the fly—solve each scenario to unlock step-by-step proofs and persist your score."
        mathUsed="Harmonic Series · Nyquist Folding · Filter Cutoff · Decibel SNR · Phase Cancellation"
        realLife="Debugging wireless interference, designing anti-aliasing ADCs, and tuning acoustic noise cancellation."
      />
    </div>
  );
};
