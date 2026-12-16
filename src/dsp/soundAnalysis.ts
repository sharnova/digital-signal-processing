import { computeAveragedFFT, getWindowValue, nextPowerOfTwo, radix2FFT } from './fft';
import { applyFilter } from './filters';
import { detectPitchAutocorrelation } from './audioEngine';
import type { FFTResult } from './types';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export interface PitchDetail {
  frequencyHz: number;
  note: string;
  targetHz: number;
  cents: number; // -50 to +50
}

/**
 * Converts a detected frequency in Hz into its nearest equal-temperament musical note and cents offset.
 */
export function computePitchWithCents(freqHz: number): PitchDetail {
  if (!Number.isFinite(freqHz) || freqHz <= 20) {
    return { frequencyHz: 0, note: '—', targetHz: 0, cents: 0 };
  }
  const exactMidi = 12 * Math.log2(freqHz / 440) + 69;
  const nearestMidi = Math.round(exactMidi);
  const cents = Math.round((exactMidi - nearestMidi) * 100);
  const targetHz = 440 * Math.pow(2, (nearestMidi - 69) / 12);
  const noteName = NOTE_NAMES[((nearestMidi % 12) + 12) % 12];
  const octave = Math.floor(nearestMidi / 12) - 1;
  return {
    frequencyHz: freqHz,
    note: `${noteName}${octave}`,
    targetHz,
    cents: Math.max(-50, Math.min(50, cents)),
  };
}

export interface SpectrogramData {
  columns: Float32Array[]; // each column holds normalized [0..1] magnitudes up to maxHz
  numBins: number;
  maxHz: number;
  durationSec: number;
  fftSize: number;
}

/**
 * Computes a real Short-Time Fourier Transform (STFT) spectrogram across an actual audio clip.
 */
export function computeSTFTSpectrogram(
  samples: Float32Array,
  sampleRate: number,
  fftSize = 1024,
  maxColumns = 140
): SpectrogramData {
  const N = nextPowerOfTwo(Math.max(256, fftSize));
  const maxHz = Math.min(sampleRate / 2, 4000);
  const binRes = sampleRate / N;
  const numBins = Math.min(N >> 1, Math.max(16, Math.floor(maxHz / binRes)));

  if (samples.length < N) {
    const padded = new Float32Array(N);
    padded.set(samples);
    samples = padded;
  }

  const totalFrames = Math.max(1, Math.floor((samples.length - N) / (N >> 2)) + 1);
  const stepSamples = Math.max(
    N >> 3,
    Math.floor((samples.length - N) / Math.max(1, Math.min(maxColumns, totalFrames) - 1))
  );

  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = getWindowValue('hann', i, N);

  const real = new Float64Array(N);
  const imag = new Float64Array(N);
  const rawCols: Float32Array[] = [];
  let globalMaxDb = -80;
  const floorDb = -72;

  for (let start = 0; start + N <= samples.length && rawCols.length < maxColumns; start += stepSamples) {
    for (let i = 0; i < N; i++) {
      real[i] = samples[start + i] * win[i];
      imag[i] = 0;
    }
    radix2FFT(real, imag, false);

    const col = new Float32Array(numBins);
    for (let k = 0; k < numBins; k++) {
      const mag = (Math.hypot(real[k], imag[k]) * 2) / (N * 0.5);
      const db = 20 * Math.log10(Math.max(mag, 1e-6));
      col[k] = db;
      if (db > globalMaxDb) globalMaxDb = db;
    }
    rawCols.push(col);
  }

  const span = Math.max(12, globalMaxDb - floorDb);
  const columns = rawCols.map((col) => {
    const norm = new Float32Array(numBins);
    for (let k = 0; k < numBins; k++) {
      norm[k] = Math.max(0, Math.min(1, (col[k] - floorDb) / span));
    }
    return norm;
  });

  return {
    columns,
    numBins,
    maxHz,
    durationSec: samples.length / sampleRate,
    fftSize: N,
  };
}

export interface NoiseReductionResult {
  cleaned: Float32Array;
  originalRms: number;
  cleanedRms: number;
  noiseFloorBeforeDb: number;
  noiseFloorAfterDb: number;
  noiseReductionDb: number;
  estimatedNoiseRms: number;
}

/**
 * Real STFT Overlap-Add Spectral Subtraction Noise Reduction on actual audio.
 * Estimates the quietest 15% frames as the ambient noise profile, subtracts scaled noise magnitude
 * per bin while preserving original phase, and optionally removes sub-80 Hz rumble.
 */
export function applySpectralNoiseReduction(
  samples: Float32Array,
  sampleRate: number,
  strength = 1.2, // 0.0 to 2.5
  removeRumble = true
): NoiseReductionResult {
  const pre = removeRumble
    ? applyFilter(
        samples,
        { type: 'highpass', cutoffHz: 75, cutoffHighHz: 2000, qFactor: 0.71, order: 2 },
        sampleRate
      )
    : samples;

  const N = 1024;
  const hop = N >> 1; // 50% Hann overlap-add (COLA property: sum of shifted Hann windows = 1)
  if (pre.length < N) {
    return {
      cleaned: new Float32Array(pre),
      originalRms: 0,
      cleanedRms: 0,
      noiseFloorBeforeDb: -60,
      noiseFloorAfterDb: -60,
      noiseReductionDb: 0,
      estimatedNoiseRms: 0,
    };
  }

  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    // Sqrt-Hann analysis + synthesis window guarantees exact unity overlap-add reconstruction
    win[i] = Math.sqrt(getWindowValue('hann', i, N));
  }

  // Pass 1: compute frame energies to locate quietest 18% ambient-noise frames
  const frameStarts: number[] = [];
  const frameEnergies: Array<{ idx: number; rms: number }> = [];
  for (let start = 0; start + N <= pre.length; start += hop) {
    let sq = 0;
    for (let i = 0; i < N; i++) sq += pre[start + i] * pre[start + i];
    const rms = Math.sqrt(sq / N);
    frameEnergies.push({ idx: frameStarts.length, rms });
    frameStarts.push(start);
  }

  const sortedByQuiet = [...frameEnergies].sort((a, b) => a.rms - b.rms);
  const quietCount = Math.max(1, Math.floor(sortedByQuiet.length * 0.18));
  const noiseProfile = new Float64Array(N);
  const real = new Float64Array(N);
  const imag = new Float64Array(N);

  let quietRmsSum = 0;
  for (let q = 0; q < quietCount; q++) {
    const start = frameStarts[sortedByQuiet[q].idx];
    quietRmsSum += sortedByQuiet[q].rms;
    for (let i = 0; i < N; i++) {
      real[i] = pre[start + i] * win[i];
      imag[i] = 0;
    }
    radix2FFT(real, imag, false);
    for (let k = 0; k < N; k++) {
      noiseProfile[k] += Math.hypot(real[k], imag[k]) / quietCount;
    }
  }
  const estimatedNoiseRms = quietRmsSum / quietCount;

  // Pass 2: STFT spectral subtraction + inverse FFT overlap-add synthesis
  const out = new Float32Array(pre.length);
  const weightSum = new Float32Array(pre.length);
  const spectralFloor = 0.08;

  for (let f = 0; f < frameStarts.length; f++) {
    const start = frameStarts[f];
    for (let i = 0; i < N; i++) {
      real[i] = pre[start + i] * win[i];
      imag[i] = 0;
    }
    radix2FFT(real, imag, false);

    for (let k = 0; k < N; k++) {
      const mag = Math.hypot(real[k], imag[k]);
      if (mag > 1e-12) {
        const cleanedMag = Math.max(
          mag * spectralFloor,
          mag - strength * noiseProfile[k]
        );
        const gain = cleanedMag / mag;
        real[k] *= gain;
        imag[k] *= gain;
      }
    }

    radix2FFT(real, imag, true);

    for (let i = 0; i < N; i++) {
      out[start + i] += real[i] * win[i];
      weightSum[start + i] += win[i] * win[i];
    }
  }

  for (let i = 0; i < out.length; i++) {
    if (weightSum[i] > 1e-4) {
      out[i] /= weightSum[i];
    } else {
      out[i] = pre[i];
    }
  }

  // Measure actual noise-floor reduction on the same quietest frames
  let cleanedQuietRmsSum = 0;
  for (let q = 0; q < quietCount; q++) {
    const start = frameStarts[sortedByQuiet[q].idx];
    let sq = 0;
    for (let i = 0; i < N; i++) sq += out[start + i] * out[start + i];
    cleanedQuietRmsSum += Math.sqrt(sq / N);
  }
  const cleanedQuietRms = cleanedQuietRmsSum / quietCount;

  let origSq = 0;
  let cleanSq = 0;
  for (let i = 0; i < samples.length; i++) {
    origSq += samples[i] * samples[i];
    cleanSq += out[i] * out[i];
  }
  const originalRms = Math.sqrt(origSq / samples.length);
  const cleanedRms = Math.sqrt(cleanSq / samples.length);

  const noiseFloorBeforeDb = 20 * Math.log10(Math.max(estimatedNoiseRms, 1e-6));
  const noiseFloorAfterDb = 20 * Math.log10(Math.max(cleanedQuietRms, 1e-6));
  const noiseReductionDb = Math.max(0, noiseFloorBeforeDb - noiseFloorAfterDb);

  return {
    cleaned: out,
    originalRms,
    cleanedRms,
    noiseFloorBeforeDb,
    noiseFloorAfterDb,
    noiseReductionDb,
    estimatedNoiseRms,
  };
}

export interface NyquistAnalysisResult {
  virtualSampleRate: number;
  nyquistHz: number;
  dominantOriginalHz: number;
  dominantAliasedHz: number;
  isDominantAliased: boolean;
  aliasingEnergyPercent: number;
  resampledBuffer: Float32Array;
  reconstructedAtOrigRate: Float32Array;
  specLabels: string[];
  origSpec: number[];
  aliasedSpec: number[];
}

/**
 * Simulates real digital sampling at `virtualSampleRate` on the user's actual audio
 * without an anti-aliasing filter so aliasing energy and folded frequencies are genuinely computed and audible.
 */
export function computeNyquistResampling(
  samples: Float32Array,
  origSampleRate: number,
  virtualSampleRate: number
): NyquistAnalysisResult {
  const clampedFs = Math.max(800, Math.min(origSampleRate, virtualSampleRate));
  const nyquistHz = clampedFs / 2;

  // Decimate actual audio at virtualSampleRate (exact sample-and-hold sampling)
  const stride = origSampleRate / clampedFs;
  const outLen = Math.max(64, Math.floor(samples.length / stride));
  const resampledBuffer = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcIdx = Math.min(samples.length - 1, Math.round(i * stride));
    resampledBuffer[i] = samples[srcIdx];
  }

  // Zero-order hold reconstruction back to origSampleRate for side-by-side playback & waveform comparison
  const reconstructedAtOrigRate = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const decIdx = Math.min(outLen - 1, Math.floor(i / stride));
    reconstructedAtOrigRate[i] = resampledBuffer[decIdx];
  }

  const origFft = computeAveragedFFT(samples, origSampleRate, 2048, 'hann');
  const decFft = computeAveragedFFT(
    resampledBuffer,
    clampedFs,
    resampledBuffer.length >= 1024 ? 1024 : 512,
    'hann'
  );

  // Calculate exact % of actual audio spectral energy residing ABOVE nyquistHz
  let totalPower = 0;
  let aboveNyquistPower = 0;
  for (let k = 1; k < origFft.bins.length; k++) {
    const b = origFft.bins[k];
    const p = b.magnitude * b.magnitude;
    totalPower += p;
    if (b.frequency > nyquistHz) {
      aboveNyquistPower += p;
    }
  }
  const aliasingEnergyPercent =
    totalPower > 1e-12 ? (aboveNyquistPower / totalPower) * 100 : 0;

  // Exact Nyquist folding formula for dominant peak
  const f0 = origFft.dominantFrequency;
  const isDominantAliased = f0 > nyquistHz;
  const dominantAliasedHz = isDominantAliased
    ? Math.abs(f0 - clampedFs * Math.round(f0 / clampedFs))
    : f0;

  // Build aligned spectrum plot up to 4000 Hz
  const maxHz = Math.min(origSampleRate / 2, 4000);
  const specLabels: string[] = [];
  const origSpec: number[] = [];
  const aliasedSpec: number[] = [];
  const numPts = 80;
  const freqStep = maxHz / numPts;

  for (let i = 0; i < numPts; i++) {
    const f = i * freqStep;
    specLabels.push(f.toFixed(0));

    const oIdx = Math.min(
      origFft.bins.length - 1,
      Math.round(f / Math.max(1e-6, origFft.binResolution))
    );
    origSpec.push(Number((origFft.bins[oIdx]?.magnitude ?? 0).toFixed(4)));

    if (f <= nyquistHz) {
      const dIdx = Math.min(
        decFft.bins.length - 1,
        Math.round(f / Math.max(1e-6, decFft.binResolution))
      );
      aliasedSpec.push(Number((decFft.bins[dIdx]?.magnitude ?? 0).toFixed(4)));
    } else {
      aliasedSpec.push(0);
    }
  }

  return {
    virtualSampleRate: clampedFs,
    nyquistHz,
    dominantOriginalHz: f0,
    dominantAliasedHz,
    isDominantAliased,
    aliasingEnergyPercent,
    resampledBuffer,
    reconstructedAtOrigRate,
    specLabels,
    origSpec,
    aliasedSpec,
  };
}

export interface SoundSimilarityResult {
  cosineSimilarityPercent: number;
  envelopeCorrelationPercent: number;
  pitchAHz: number;
  pitchBHz: number;
  pitchDiffHz: number;
  centroidAHz: number;
  centroidBHz: number;
  verdict: string;
  specLabels: string[];
  specA: number[];
  specB: number[];
}

/**
 * Compares two actual audio buffers mathematically using Spectral Cosine Similarity
 * and Normalized Energy-Envelope Cross-Correlation.
 */
export function computeSoundSimilarity(
  samplesA: Float32Array,
  srA: number,
  samplesB: Float32Array,
  srB: number
): SoundSimilarityResult {
  const fftA = computeAveragedFFT(samplesA, srA, 2048, 'hann');
  const fftB = computeAveragedFFT(samplesB, srB, 2048, 'hann');

  const maxHz = Math.min(srA / 2, srB / 2, 4000);
  const numBins = 64;
  const stepHz = maxHz / numBins;

  const vecA = new Float64Array(numBins);
  const vecB = new Float64Array(numBins);
  const specLabels: string[] = [];

  for (let i = 0; i < numBins; i++) {
    const fLow = i * stepHz;
    const fHigh = (i + 1) * stepHz;
    specLabels.push(Math.round((fLow + fHigh) / 2).toString());

    let sumA = 0;
    let cntA = 0;
    for (const b of fftA.bins) {
      if (b.frequency >= fLow && b.frequency < fHigh) {
        sumA += b.magnitude;
        cntA++;
      }
    }
    vecA[i] = cntA > 0 ? sumA / cntA : 0;

    let sumB = 0;
    let cntB = 0;
    for (const b of fftB.bins) {
      if (b.frequency >= fLow && b.frequency < fHigh) {
        sumB += b.magnitude;
        cntB++;
      }
    }
    vecB[i] = cntB > 0 ? sumB / cntB : 0;
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;
  let maxA = 1e-6;
  let maxB = 1e-6;
  for (let i = 0; i < numBins; i++) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
    if (vecA[i] > maxA) maxA = vecA[i];
    if (vecB[i] > maxB) maxB = vecB[i];
  }

  const cosineSim =
    normA > 1e-12 && normB > 1e-12 ? dot / (Math.sqrt(normA) * Math.sqrt(normB)) : 0;
  const cosineSimilarityPercent = Math.max(0, Math.min(100, cosineSim * 100));

  // Normalized 32-window RMS envelope cross-correlation (measures rhythm/amplitude shape similarity)
  const envBins = 32;
  const getEnv = (buf: Float32Array) => {
    const env = new Float64Array(envBins);
    const seg = Math.max(1, Math.floor(buf.length / envBins));
    for (let e = 0; e < envBins; e++) {
      let sq = 0;
      const start = e * seg;
      const end = Math.min(buf.length, start + seg);
      for (let i = start; i < end; i++) sq += buf[i] * buf[i];
      env[e] = Math.sqrt(sq / Math.max(1, end - start));
    }
    return env;
  };
  const envA = getEnv(samplesA);
  const envB = getEnv(samplesB);
  let eDot = 0;
  let eNA = 0;
  let eNB = 0;
  for (let i = 0; i < envBins; i++) {
    eDot += envA[i] * envB[i];
    eNA += envA[i] * envA[i];
    eNB += envB[i] * envB[i];
  }
  const envelopeCorrelationPercent =
    eNA > 1e-12 && eNB > 1e-12
      ? Math.max(0, Math.min(100, (eDot / (Math.sqrt(eNA) * Math.sqrt(eNB))) * 100))
      : 0;

  let verdict = 'Distinct Frequency Signatures';
  if (cosineSimilarityPercent >= 88) verdict = 'Very High Spectral Match (Nearly Identical Timbre)';
  else if (cosineSimilarityPercent >= 68) verdict = 'Strong Spectral Similarity (Related Pitch/Voice)';
  else if (cosineSimilarityPercent >= 42) verdict = 'Moderate Overlap (Shared Frequency Bands)';

  return {
    cosineSimilarityPercent,
    envelopeCorrelationPercent,
    pitchAHz: fftA.dominantFrequency,
    pitchBHz: fftB.dominantFrequency,
    pitchDiffHz: Math.abs(fftA.dominantFrequency - fftB.dominantFrequency),
    centroidAHz: fftA.spectralCentroidHz,
    centroidBHz: fftB.spectralCentroidHz,
    verdict,
    specLabels,
    specA: Array.from(vecA).map((v) => Number((v / maxA).toFixed(4))),
    specB: Array.from(vecB).map((v) => Number((v / maxB).toFixed(4))),
  };
}

export interface PitchContourPoint {
  timeLabel: string;
  freqHz: number;
}

/**
 * Computes frame-by-frame detected frequency (Hz) across a recorded/uploaded audio clip
 * using autocorrelation so users see how pitch changes over time.
 */
export function computePitchContour(
  samples: Float32Array,
  sampleRate: number,
  maxPoints = 64
): PitchContourPoint[] {
  const frameSize = Math.min(samples.length, Math.max(1024, Math.round(sampleRate * 0.045)));
  if (samples.length < 512) return [];
  const totalSpan = Math.max(1, samples.length - frameSize);
  const step = Math.max(1, Math.floor(totalSpan / Math.max(1, maxPoints - 1)));
  const points: PitchContourPoint[] = [];

  for (let start = 0; start + frameSize <= samples.length && points.length < maxPoints; start += step) {
    const slice = samples.subarray(start, start + frameSize);
    const res = detectPitchAutocorrelation(slice, sampleRate);
    const timeSec = (start + frameSize / 2) / sampleRate;
    points.push({
      timeLabel: `${timeSec.toFixed(2)}s`,
      freqHz: res.rms > 0.01 && res.frequencyHz > 25 ? Number(res.frequencyHz.toFixed(1)) : 0,
    });
  }
  return points;
}

export interface FourierVisualSeries {
  labels: string[];
  fundamentalHz: number;
  harmonicWaves: Array<{
    order: number;
    frequencyHz: number;
    amplitude: number;
    values: number[];
  }>;
  summedWave: number[];
}

/**
 * Builds visual sine waves for each real detected harmonic (k = 1..4) and their Fourier Series sum
 * over 2 full cycles of the detected fundamental frequency f₁.
 */
export function buildFourierVisualWaves(
  harmonics: FFTResult['harmonics'],
  numPoints = 160
): FourierVisualSeries | null {
  if (!harmonics || harmonics.length === 0) return null;
  const f1 = harmonics[0]?.frequency ?? 0;
  if (!Number.isFinite(f1) || f1 <= 15) return null;

  const topHarmonics = harmonics.slice(0, 4);
  const periodMs = (1 / f1) * 1000;
  const totalMs = periodMs * 2; // 2 cycles of f1

  const labels: string[] = [];
  const summedRaw = new Float64Array(numPoints);

  // Normalize amplitudes relative to fundamental (or max harmonic) so the visual plot fits cleanly in [-1, 1]
  let maxAmp = 1e-6;
  for (const h of topHarmonics) {
    if (h.amplitude > maxAmp) maxAmp = h.amplitude;
  }

  const harmonicWaves = topHarmonics.map((h) => ({
    order: h.order,
    frequencyHz: h.frequency,
    amplitude: h.amplitude,
    values: new Array<number>(numPoints),
  }));

  for (let i = 0; i < numPoints; i++) {
    const frac = i / (numPoints - 1);
    const tMs = frac * totalMs;
    const tSec = tMs / 1000;
    labels.push(tMs.toFixed(1));

    let sum = 0;
    for (let j = 0; j < topHarmonics.length; j++) {
      const h = topHarmonics[j];
      const normA = h.amplitude / maxAmp;
      const phaseRad = (h.phaseDeg * Math.PI) / 180;
      const val = normA * Math.sin(2 * Math.PI * h.frequency * tSec + phaseRad);
      harmonicWaves[j].values[i] = Number(val.toFixed(4));
      sum += val;
    }
    summedRaw[i] = sum;
  }

  let peakSum = 1e-6;
  for (let i = 0; i < numPoints; i++) {
    const av = Math.abs(summedRaw[i]);
    if (av > peakSum) peakSum = av;
  }
  const scale = peakSum > 1 ? 1 / peakSum : 1;
  const summedWave = Array.from(summedRaw).map((v) => Number((v * scale).toFixed(4)));

  return {
    labels,
    fundamentalHz: f1,
    harmonicWaves,
    summedWave,
  };
}

