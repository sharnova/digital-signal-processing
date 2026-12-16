import type { FFTBin, FFTResult, HarmonicComponent, WindowFunctionType } from './types';

export function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

export function getWindowValue(
  type: WindowFunctionType,
  n: number,
  N: number
): number {
  if (N <= 1) return 1;
  switch (type) {
    case 'hann':
      return 0.5 * (1 - Math.cos((2 * Math.PI * n) / (N - 1)));
    case 'hamming':
      return 0.54 - 0.46 * Math.cos((2 * Math.PI * n) / (N - 1));
    case 'blackman':
      return (
        0.42 -
        0.5 * Math.cos((2 * Math.PI * n) / (N - 1)) +
        0.08 * Math.cos((4 * Math.PI * n) / (N - 1))
      );
    case 'rectangular':
    default:
      return 1;
  }
}

export function getWindowCoherentGain(type: WindowFunctionType): number {
  switch (type) {
    case 'hann':
      return 0.5;
    case 'hamming':
      return 0.54;
    case 'blackman':
      return 0.42;
    case 'rectangular':
    default:
      return 1.0;
  }
}

/**
 * Iterative Cooley-Tukey Radix-2 Decimation-in-Time FFT.
 * Mutates `real` and `imag` arrays in place; length MUST be a power of 2.
 */
export function radix2FFT(
  real: Float64Array,
  imag: Float64Array,
  inverse = false
): void {
  const N = real.length;
  if (N <= 1 || (N & (N - 1)) !== 0) {
    throw new Error(`FFT size must be a power of 2, received ${N}`);
  }

  // Bit-reversal permutation
  let j = 0;
  for (let i = 0; i < N; i++) {
    if (i < j) {
      const tr = real[i];
      const ti = imag[i];
      real[i] = real[j];
      imag[i] = imag[j];
      real[j] = tr;
      imag[j] = ti;
    }
    let m = N >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  // Butterfly stages
  const direction = inverse ? 1 : -1;
  for (let size = 2; size <= N; size <<= 1) {
    const halfSize = size >> 1;
    const angleStep = (direction * 2 * Math.PI) / size;
    const wStepReal = Math.cos(angleStep);
    const wStepImag = Math.sin(angleStep);

    for (let start = 0; start < N; start += size) {
      let wReal = 1;
      let wImag = 0;
      for (let k = 0; k < halfSize; k++) {
        const evenIdx = start + k;
        const oddIdx = evenIdx + halfSize;

        const tReal = wReal * real[oddIdx] - wImag * imag[oddIdx];
        const tImag = wReal * imag[oddIdx] + wImag * real[oddIdx];

        real[oddIdx] = real[evenIdx] - tReal;
        imag[oddIdx] = imag[evenIdx] - tImag;
        real[evenIdx] += tReal;
        imag[evenIdx] += tImag;

        const nextWReal = wReal * wStepReal - wImag * wStepImag;
        wImag = wReal * wStepImag + wImag * wStepReal;
        wReal = nextWReal;
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < N; i++) {
      real[i] /= N;
      imag[i] /= N;
    }
  }
}

export function computeFFT(
  samples: Float32Array | number[],
  sampleRate: number,
  fftSize = 1024,
  windowType: WindowFunctionType = 'hann'
): FFTResult {
  const N = nextPowerOfTwo(Math.max(32, fftSize));
  const real = new Float64Array(N);
  const imag = new Float64Array(N);

  const copyLen = Math.min(samples.length, N);
  const coherentGain = getWindowCoherentGain(windowType);

  for (let i = 0; i < copyLen; i++) {
    const w = getWindowValue(windowType, i, copyLen);
    real[i] = samples[i] * w;
  }

  radix2FFT(real, imag, false);

  const halfN = N >> 1;
  const binResolution = sampleRate / N;
  const scaleFactor = 2 / (copyLen * coherentGain || 1);
  const bins: FFTBin[] = new Array(halfN);

  let dominantIndex = 1;
  let dominantMagnitude = 0;
  let weightedFreqSum = 0;
  let totalMagSum = 0;

  for (let k = 0; k < halfN; k++) {
    const re = real[k];
    const im = imag[k];
    const rawMag = Math.hypot(re, im);
    const mag = (k === 0 ? rawMag / (copyLen * coherentGain || 1) : rawMag * scaleFactor);
    const magDb = 20 * Math.log10(Math.max(mag, 1e-7));
    const frequency = k * binResolution;

    bins[k] = {
      index: k,
      frequency,
      magnitude: mag,
      magnitudeDb: magDb,
      phaseRad: Math.atan2(im, re),
      real: re,
      imag: im,
    };

    if (k >= 1 && mag > dominantMagnitude) {
      dominantMagnitude = mag;
      dominantIndex = k;
    }

    if (k >= 1) {
      weightedFreqSum += frequency * mag;
      totalMagSum += mag;
    }
  }

  // Quadratic (parabolic) bin interpolation for sub-bin peak frequency accuracy
  let dominantFrequency = dominantIndex * binResolution;
  if (dominantIndex > 1 && dominantIndex < halfN - 1) {
    const alpha = bins[dominantIndex - 1].magnitude;
    const beta = bins[dominantIndex].magnitude;
    const gamma = bins[dominantIndex + 1].magnitude;
    const denom = alpha - 2 * beta + gamma;
    if (Math.abs(denom) > 1e-12) {
      const p = 0.5 * ((alpha - gamma) / denom);
      dominantFrequency = (dominantIndex + p) * binResolution;
    }
  }

  const spectralCentroidHz =
    totalMagSum > 1e-9 ? weightedFreqSum / totalMagSum : 0;

  // Extract harmonics 1..8 around integer multiples of dominantFrequency
  const harmonics: HarmonicComponent[] = [];
  let harmonicPowerSum = 0;
  let fundamentalAmplitude = dominantMagnitude;

  if (dominantFrequency > binResolution * 0.5 && dominantMagnitude > 1e-5) {
    for (let h = 1; h <= 8; h++) {
      const targetFreq = dominantFrequency * h;
      if (targetFreq >= sampleRate / 2) break;
      const centerBin = Math.round(targetFreq / binResolution);
      let bestBin = centerBin;
      let bestMag = 0;
      for (let offset = -2; offset <= 2; offset++) {
        const idx = centerBin + offset;
        if (idx >= 1 && idx < halfN && bins[idx].magnitude > bestMag) {
          bestMag = bins[idx].magnitude;
          bestBin = idx;
        }
      }
      if (h === 1) {
        fundamentalAmplitude = Math.max(bestMag, 1e-9);
      } else {
        harmonicPowerSum += bestMag * bestMag;
      }
      harmonics.push({
        order: h,
        frequency: bins[bestBin]?.frequency ?? targetFreq,
        amplitude: bestMag,
        relativePercent:
          fundamentalAmplitude > 0 ? (bestMag / fundamentalAmplitude) * 100 : 0,
        phaseDeg: ((bins[bestBin]?.phaseRad ?? 0) * 180) / Math.PI,
      });
    }
  }

  const thdPercent =
    fundamentalAmplitude > 1e-6
      ? (Math.sqrt(harmonicPowerSum) / fundamentalAmplitude) * 100
      : 0;

  return {
    fftSize: N,
    sampleRate,
    binResolution,
    bins,
    dominantFrequency,
    dominantMagnitude,
    thdPercent,
    spectralCentroidHz,
    harmonics,
  };
}

/**
 * Reconstructs a time-domain signal using only the top K Fourier bins (inverse FFT synthesis).
 */
export function reconstructFromTopBins(
  samples: Float32Array | number[],
  fftSize: number,
  topK: number
): Float32Array {
  const N = nextPowerOfTwo(Math.max(32, fftSize));
  const real = new Float64Array(N);
  const imag = new Float64Array(N);
  const copyLen = Math.min(samples.length, N);

  for (let i = 0; i < copyLen; i++) {
    real[i] = samples[i];
  }

  radix2FFT(real, imag, false);

  const halfN = N >> 1;
  const binMags: Array<{ k: number; mag: number }> = [];
  for (let k = 1; k < halfN; k++) {
    binMags.push({ k, mag: Math.hypot(real[k], imag[k]) });
  }
  binMags.sort((a, b) => b.mag - a.mag);

  const keep = new Set<number>([0]);
  for (let i = 0; i < Math.min(topK, binMags.length); i++) {
    keep.add(binMags[i].k);
  }

  const filteredReal = new Float64Array(N);
  const filteredImag = new Float64Array(N);
  for (let k = 0; k <= halfN; k++) {
    if (keep.has(k)) {
      filteredReal[k] = real[k];
      filteredImag[k] = imag[k];
      if (k > 0 && k < halfN) {
        filteredReal[N - k] = real[N - k];
        filteredImag[N - k] = imag[N - k];
      }
    }
  }

  radix2FFT(filteredReal, filteredImag, true);
  const output = new Float32Array(copyLen);
  for (let i = 0; i < copyLen; i++) {
    output[i] = filteredReal[i];
  }
  return output;
}

/**
 * Computes a Welch-averaged Cooley-Tukey FFT across overlapping Hann-windowed frames
 * of the entire actual audio buffer (ignoring silent intro/outro gaps when voiced frames exist).
 */
export function computeAveragedFFT(
  samples: Float32Array | number[],
  sampleRate: number,
  fftSize = 2048,
  windowType: WindowFunctionType = 'hann'
): FFTResult {
  const N = nextPowerOfTwo(Math.max(64, fftSize));
  if (samples.length <= N) {
    return computeFFT(samples, sampleRate, N, windowType);
  }

  const hop = N >> 1;
  const halfN = N >> 1;
  const binResolution = sampleRate / N;
  const coherentGain = getWindowCoherentGain(windowType);
  const scaleFactor = 2 / (N * coherentGain || 1);

  // Measure per-frame RMS to skip pure silence at start/end of recordings
  const frameStarts: number[] = [];
  const frameRms: number[] = [];
  let maxFrameRms = 0;

  for (let start = 0; start + N <= samples.length; start += hop) {
    let sq = 0;
    for (let i = 0; i < N; i++) {
      const v = samples[start + i];
      sq += v * v;
    }
    const rms = Math.sqrt(sq / N);
    frameStarts.push(start);
    frameRms.push(rms);
    if (rms > maxFrameRms) maxFrameRms = rms;
  }

  // Cap max frames evenly across clip for fast responsiveness on long files
  const activeIndices: number[] = [];
  const silenceThreshold = maxFrameRms * 0.12;
  for (let idx = 0; idx < frameStarts.length; idx++) {
    if (frameRms[idx] >= silenceThreshold || maxFrameRms < 1e-6) {
      activeIndices.push(idx);
    }
  }

  const maxFrames = 64;
  const stride = Math.max(1, Math.floor(activeIndices.length / maxFrames));
  const avgMag = new Float64Array(halfN);
  const lastReal = new Float64Array(halfN);
  const lastImag = new Float64Array(halfN);
  let usedFrames = 0;

  const real = new Float64Array(N);
  const imag = new Float64Array(N);
  const winCache = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    winCache[i] = getWindowValue(windowType, i, N);
  }

  for (let a = 0; a < activeIndices.length; a += stride) {
    const start = frameStarts[activeIndices[a]];
    for (let i = 0; i < N; i++) {
      real[i] = samples[start + i] * winCache[i];
      imag[i] = 0;
    }
    radix2FFT(real, imag, false);
    for (let k = 0; k < halfN; k++) {
      const mag = Math.hypot(real[k], imag[k]) * (k === 0 ? 1 / (N * coherentGain || 1) : scaleFactor);
      avgMag[k] += mag;
      lastReal[k] = real[k];
      lastImag[k] = imag[k];
    }
    usedFrames++;
  }

  const denomFrames = Math.max(1, usedFrames);
  const bins: FFTBin[] = new Array(halfN);
  let dominantIndex = 1;
  let dominantMagnitude = 0;
  let weightedFreqSum = 0;
  let totalMagSum = 0;

  for (let k = 0; k < halfN; k++) {
    const mag = avgMag[k] / denomFrames;
    const frequency = k * binResolution;
    bins[k] = {
      index: k,
      frequency,
      magnitude: mag,
      magnitudeDb: 20 * Math.log10(Math.max(mag, 1e-7)),
      phaseRad: Math.atan2(lastImag[k], lastReal[k]),
      real: lastReal[k],
      imag: lastImag[k],
    };

    if (k >= 1 && mag > dominantMagnitude) {
      dominantMagnitude = mag;
      dominantIndex = k;
    }
    if (k >= 1) {
      weightedFreqSum += frequency * mag;
      totalMagSum += mag;
    }
  }

  let dominantFrequency = dominantIndex * binResolution;
  if (dominantIndex > 1 && dominantIndex < halfN - 1) {
    const alpha = bins[dominantIndex - 1].magnitude;
    const beta = bins[dominantIndex].magnitude;
    const gamma = bins[dominantIndex + 1].magnitude;
    const denom = alpha - 2 * beta + gamma;
    if (Math.abs(denom) > 1e-12) {
      const p = 0.5 * ((alpha - gamma) / denom);
      dominantFrequency = (dominantIndex + p) * binResolution;
    }
  }

  const spectralCentroidHz =
    totalMagSum > 1e-9 ? weightedFreqSum / totalMagSum : 0;

  const harmonics: HarmonicComponent[] = [];
  let harmonicPowerSum = 0;
  let fundamentalAmplitude = dominantMagnitude;

  if (dominantFrequency > binResolution * 0.5 && dominantMagnitude > 1e-5) {
    for (let h = 1; h <= 8; h++) {
      const targetFreq = dominantFrequency * h;
      if (targetFreq >= sampleRate / 2) break;
      const centerBin = Math.round(targetFreq / binResolution);
      let bestBin = centerBin;
      let bestMag = 0;
      for (let offset = -2; offset <= 2; offset++) {
        const idx = centerBin + offset;
        if (idx >= 1 && idx < halfN && bins[idx].magnitude > bestMag) {
          bestMag = bins[idx].magnitude;
          bestBin = idx;
        }
      }
      if (h === 1) {
        fundamentalAmplitude = Math.max(bestMag, 1e-9);
      } else {
        harmonicPowerSum += bestMag * bestMag;
      }
      harmonics.push({
        order: h,
        frequency: bins[bestBin]?.frequency ?? targetFreq,
        amplitude: bestMag,
        relativePercent:
          fundamentalAmplitude > 0 ? (bestMag / fundamentalAmplitude) * 100 : 0,
        phaseDeg: ((bins[bestBin]?.phaseRad ?? 0) * 180) / Math.PI,
      });
    }
  }

  const thdPercent =
    fundamentalAmplitude > 1e-6
      ? (Math.sqrt(harmonicPowerSum) / fundamentalAmplitude) * 100
      : 0;

  return {
    fftSize: N,
    sampleRate,
    binResolution,
    bins,
    dominantFrequency,
    dominantMagnitude,
    thdPercent,
    spectralCentroidHz,
    harmonics,
  };
}

