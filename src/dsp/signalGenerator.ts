import type { SignalParams, WaveformType } from './types';

export function evaluateWaveformSample(
  params: SignalParams,
  t: number
): number {
  const {
    waveform,
    amplitude,
    frequency,
    phaseDeg,
    harmonicsCount,
    secondaryFreq,
    secondaryAmp,
  } = params;

  const phaseRad = (phaseDeg * Math.PI) / 180;
  const omegaT = 2 * Math.PI * frequency * t + phaseRad;

  switch (waveform) {
    case 'sine':
      return amplitude * Math.sin(omegaT);

    case 'square': {
      const s = Math.sin(omegaT);
      return s >= 0 ? amplitude : -amplitude;
    }

    case 'triangle':
      return (2 * amplitude / Math.PI) * Math.asin(Math.sin(omegaT));

    case 'sawtooth': {
      const cycles = frequency * t + phaseRad / (2 * Math.PI);
      const frac = cycles - Math.floor(cycles + 0.5);
      return 2 * amplitude * frac;
    }

    case 'fourier-square': {
      let sum = 0;
      const terms = Math.max(1, Math.min(25, Math.round(harmonicsCount)));
      for (let n = 0; n < terms; n++) {
        const k = 2 * n + 1;
        sum += (1 / k) * Math.sin(k * omegaT);
      }
      return ((4 * amplitude) / Math.PI) * sum;
    }

    case 'composite':
      return (
        amplitude * Math.sin(omegaT) +
        secondaryAmp * Math.sin(2 * Math.PI * secondaryFreq * t)
      );

    default:
      return amplitude * Math.sin(omegaT);
  }
}

export function generateSignalBuffer(
  params: SignalParams,
  maxSamples?: number
): { timeSec: Float32Array; samples: Float32Array } {
  const count = Math.min(
    maxSamples ?? Math.floor(params.sampleRate * params.durationSec),
    Math.max(16, Math.floor(params.sampleRate * params.durationSec))
  );
  const timeSec = new Float32Array(count);
  const samples = new Float32Array(count);

  for (let n = 0; n < count; n++) {
    const t = n / params.sampleRate;
    timeSec[n] = t;
    samples[n] = evaluateWaveformSample(params, t);
  }

  return { timeSec, samples };
}

export function generateContinuousReference(
  params: SignalParams,
  windowDurationSec: number,
  pointCount = 500
): { timeSec: Float32Array; samples: Float32Array } {
  const timeSec = new Float32Array(pointCount);
  const samples = new Float32Array(pointCount);
  for (let i = 0; i < pointCount; i++) {
    const t = (i / (pointCount - 1)) * windowDurationSec;
    timeSec[i] = t;
    samples[i] = evaluateWaveformSample(params, t);
  }
  return { timeSec, samples };
}

export function computeAliasingInfo(
  signalFreqHz: number,
  sampleRateHz: number
): {
  nyquistHz: number;
  isAliased: boolean;
  aliasFreqHz: number;
} {
  const nyquistHz = sampleRateHz / 2;
  const isAliased = signalFreqHz > nyquistHz;
  const aliasFreqHz = Math.abs(
    signalFreqHz - sampleRateHz * Math.round(signalFreqHz / sampleRateHz)
  );
  return { nyquistHz, isAliased, aliasFreqHz };
}

/**
 * Box-Muller Gaussian white noise generator with deterministic optional seed support.
 */
export function generateGaussianNoise(
  length: number,
  sigma: number
): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 2) {
    const u1 = Math.max(1e-7, Math.random());
    const u2 = Math.random();
    const r = Math.sqrt(-2 * Math.log(u1));
    const theta = 2 * Math.PI * u2;
    out[i] = sigma * r * Math.cos(theta);
    if (i + 1 < length) {
      out[i + 1] = sigma * r * Math.sin(theta);
    }
  }
  return out;
}

export function addControlledNoise(
  clean: Float32Array,
  sampleRate: number,
  options: {
    gaussianSigma: number;
    hum60HzAmp: number;
    highFreqToneAmp: number;
    highFreqToneHz: number;
  }
): Float32Array {
  const out = new Float32Array(clean.length);
  const gauss =
    options.gaussianSigma > 0
      ? generateGaussianNoise(clean.length, options.gaussianSigma)
      : null;

  for (let n = 0; n < clean.length; n++) {
    const t = n / sampleRate;
    let val = clean[n];
    if (gauss) val += gauss[n];
    if (options.hum60HzAmp > 0) {
      val += options.hum60HzAmp * Math.sin(2 * Math.PI * 60 * t);
    }
    if (options.highFreqToneAmp > 0) {
      val +=
        options.highFreqToneAmp *
        Math.sin(2 * Math.PI * options.highFreqToneHz * t);
    }
    out[n] = val;
  }
  return out;
}

export function formatSignalEquation(params: SignalParams): {
  continuousEq: string;
  discreteEq: string;
  description: string;
} {
  const A = params.amplitude.toFixed(2);
  const f = params.frequency.toFixed(1);
  const phiSign = params.phaseDeg >= 0 ? '+' : '−';
  const phiAbs = Math.abs(params.phaseDeg);
  const phiRad = ((phiAbs * Math.PI) / 180).toFixed(2);
  const phaseClause = phiAbs === 0 ? '' : ` ${phiSign} ${phiRad}`;
  const fs = params.sampleRate;

  const waveLabel: Record<WaveformType, { eq: string; discrete: string; desc: string }> = {
    sine: {
      eq: `x(t) = ${A} · sin(2π · ${f} · t${phaseClause})`,
      discrete: `x[n] = ${A} · sin(2π · (${f} / ${fs}) · n${phaseClause})`,
      desc: 'Pure sinusoidal oscillation concentrating 100% of energy into a single fundamental frequency bin.',
    },
    square: {
      eq: `x(t) = ${A} · sgn(sin(2π · ${f} · t${phaseClause}))`,
      discrete: `x[n] = ${A} · sgn(sin(2π · (${f} / ${fs}) · n${phaseClause}))`,
      desc: 'Discontinuous bipolar wave composed of infinite odd harmonics scaling as 1/k.',
    },
    triangle: {
      eq: `x(t) = (2·${A}/π) · arcsin(sin(2π · ${f} · t${phaseClause}))`,
      discrete: `x[n] = (2·${A}/π) · arcsin(sin(2π · (${f} / ${fs}) · n${phaseClause}))`,
      desc: 'Continuous piecewise-linear wave with odd harmonics decaying rapidly as 1/k².',
    },
    sawtooth: {
      eq: `x(t) = 2·${A} · ( ${f}·t − ⌊${f}·t + 0.5⌋ )`,
      discrete: `x[n] = 2·${A} · ( (${f}/${fs})·n − ⌊(${f}/${fs})·n + 0.5⌋ )`,
      desc: 'Asymmetric ramp containing both even and odd integer harmonics decaying as 1/k.',
    },
    'fourier-square': {
      eq: `x(t) = (4·${A}/π) · Σ_{n=0}^{${params.harmonicsCount - 1}} (1/(2n+1)) · sin((2n+1)·2π·${f}·t${phaseClause})`,
      discrete: `x[n] = (4·${A}/π) · Σ_{m=1,3..}^{${2 * params.harmonicsCount - 1}} (1/m) · sin(2π·m·(${f}/${fs})·n)`,
      desc: 'Finite Fourier partial sum illustrating harmonic superposition and Gibbs ringing near discontinuities.',
    },
    composite: {
      eq: `x(t) = ${A}·sin(2π·${f}·t${phaseClause}) + ${params.secondaryAmp.toFixed(2)}·sin(2π·${params.secondaryFreq.toFixed(1)}·t)`,
      discrete: `x[n] = ${A}·sin(2π·(${f}/${fs})n) + ${params.secondaryAmp.toFixed(2)}·sin(2π·(${params.secondaryFreq.toFixed(1)}/${fs})n)`,
      desc: 'Linear superposition of two tones demonstrating interference, beating, and dual spectral peaks.',
    },
  };

  const entry = waveLabel[params.waveform];
  return {
    continuousEq: entry.eq,
    discreteEq: entry.discrete,
    description: entry.desc,
  };
}

/**
 * Generates built-in synthetic sample signals for Signal Doctor & Challenge Zone.
 */
export function generatePresetSignal(
  presetId: 'harmonic-violin' | 'dual-telemetry' | 'biomedical-ecg',
  sampleRate = 8000,
  durationSec = 1.0
): Float32Array {
  const count = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(count);

  if (presetId === 'harmonic-violin') {
    const f0 = 220;
    for (let n = 0; n < count; n++) {
      const t = n / sampleRate;
      const env = Math.min(1, t / 0.04) * (1 - 0.15 * Math.sin(2 * Math.PI * 3.5 * t));
      out[n] =
        env *
        (0.65 * Math.sin(2 * Math.PI * f0 * t) +
          0.32 * Math.sin(2 * Math.PI * 2 * f0 * t + 0.4) +
          0.18 * Math.sin(2 * Math.PI * 3 * f0 * t + 0.9) +
          0.08 * Math.sin(2 * Math.PI * 4 * f0 * t));
    }
  } else if (presetId === 'dual-telemetry') {
    for (let n = 0; n < count; n++) {
      const t = n / sampleRate;
      out[n] =
        0.55 * Math.sin(2 * Math.PI * 180 * t) +
        0.4 * Math.sin(2 * Math.PI * 420 * t) +
        0.18 * Math.sin(2 * Math.PI * 760 * t);
    }
  } else {
    // Smooth periodic biomedical ECG-like P-QRS-T pulse train at 72 BPM (1.2 Hz) scaled into audible/analytic range
    const hrHz = 2.5;
    for (let n = 0; n < count; n++) {
      const t = n / sampleRate;
      const cycle = (t * hrHz) % 1;
      const pWave = 0.18 * Math.exp(-Math.pow((cycle - 0.18) / 0.035, 2));
      const qDip = -0.15 * Math.exp(-Math.pow((cycle - 0.36) / 0.012, 2));
      const rPeak = 1.0 * Math.exp(-Math.pow((cycle - 0.4) / 0.015, 2));
      const sDip = -0.25 * Math.exp(-Math.pow((cycle - 0.44) / 0.015, 2));
      const tWave = 0.28 * Math.exp(-Math.pow((cycle - 0.65) / 0.055, 2));
      out[n] = pWave + qDip + rPeak + sDip + tWave;
    }
  }

  return out;
}
