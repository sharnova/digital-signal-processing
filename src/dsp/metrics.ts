import { computeFFT } from './fft';
import type { SignalMetrics } from './types';

export function computeRMS(samples: Float32Array | number[]): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    sumSq += samples[i] * samples[i];
  }
  return Math.sqrt(sumSq / samples.length);
}

export function computePeak(samples: Float32Array | number[]): {
  peakAbs: number;
  min: number;
  max: number;
  peakToPeak: number;
} {
  if (samples.length === 0) {
    return { peakAbs: 0, min: 0, max: 0, peakToPeak: 0 };
  }
  let min = Infinity;
  let max = -Infinity;
  let peakAbs = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (v < min) min = v;
    if (v > max) max = v;
    const abs = Math.abs(v);
    if (abs > peakAbs) peakAbs = abs;
  }
  return { peakAbs, min, max, peakToPeak: max - min };
}

export function computeZeroCrossingRate(
  samples: Float32Array | number[],
  sampleRate: number
): number {
  if (samples.length < 2) return 0;
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) {
    if (
      (samples[i - 1] >= 0 && samples[i] < 0) ||
      (samples[i - 1] < 0 && samples[i] >= 0)
    ) {
      crossings++;
    }
  }
  const duration = samples.length / sampleRate;
  return duration > 0 ? crossings / duration : 0;
}

/**
 * Computes genuine Signal-to-Noise Ratio (dB) and RMSE relative to a clean reference signal.
 */
export function computeSNR(
  reference: Float32Array,
  test: Float32Array
): { snrDb: number; rmse: number } {
  const N = Math.min(reference.length, test.length);
  if (N === 0) return { snrDb: 0, rmse: 0 };

  let signalPower = 0;
  let noisePower = 0;
  for (let i = 0; i < N; i++) {
    const s = reference[i];
    const err = test[i] - s;
    signalPower += s * s;
    noisePower += err * err;
  }

  const rmse = Math.sqrt(noisePower / N);
  if (noisePower < 1e-12) {
    return { snrDb: 96, rmse };
  }
  if (signalPower < 1e-12) {
    return { snrDb: -60, rmse };
  }

  const snrDb = 10 * Math.log10(signalPower / noisePower);
  return { snrDb, rmse };
}

export function computeSignalMetrics(
  samples: Float32Array,
  sampleRate: number
): SignalMetrics {
  const rms = computeRMS(samples);
  const { peakAbs, peakToPeak } = computePeak(samples);
  const crestFactor = rms > 1e-9 ? peakAbs / rms : 0;
  const zeroCrossingRate = computeZeroCrossingRate(samples, sampleRate);
  const fftSize = Math.min(2048, Math.max(256, 1 << Math.floor(Math.log2(samples.length || 256))));
  const fft = computeFFT(samples, sampleRate, fftSize, 'hann');

  return {
    sampleCount: samples.length,
    rms,
    peak: peakAbs,
    peakToPeak,
    crestFactor,
    zeroCrossingRate,
    dominantFrequencyHz: fft.dominantFrequency,
    spectralCentroidHz: fft.spectralCentroidHz,
    thdPercent: fft.thdPercent,
  };
}
