export interface SpectralPeak {
  rank: number;
  frequencyHz: number;
  magnitudeDb: number;
  normalizedStrength: number; // 0..1 relative to dominant peak
  binIndex: number;
}

export interface FrequencyBandMetric {
  id: 'low' | 'mid' | 'high';
  label: string;
  rangeLabel: string;
  minHz: number;
  maxHz: number;
  energyPercent: number; // 0..100 share of total spectral energy
  levelDb: number; // RMS dB level in band
  normalizedLevel: number; // 0..1 for visual bar height
}

export interface SpectralAnalysisData {
  sampleRate: number;
  duration: number;
  fftSize: number;
  freqBins: number;
  nyquistHz: number;
  frameCount: number;
  frameTimes: Float32Array;
  /** Real STFT magnitudes in dB: flat [frameIndex * freqBins + binIndex], clamped to [MIN_DB, 0] */
  stftDb: Float32Array;
  /** Real average/RMS full-track FFT spectrum in dB [freqBins] */
  globalSpectrumDb: Float32Array;
  /** Real average linear magnitudes [freqBins] */
  globalSpectrumLinear: Float32Array;
  /** Dominant peaks detected across the full recording */
  globalPeaks: SpectralPeak[];
  /** Energy distribution across Low, Mid, and High bands for full recording */
  globalBands: FrequencyBandMetric[];
  /** Track peak magnitude in dB (typically ~0 dB after relative normalization) */
  peakDb: number;
  /** Minimum display dB floor */
  minDb: number;
}

export const MIN_DB = -100;
export const MAX_DB = 0;

/**
 * In-place Radix-2 Cooley-Tukey Fast Fourier Transform (real + imaginary typed arrays).
 * Requires `re.length === im.length` and power-of-2 length.
 */
function fftRadix2(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  if (n <= 1) return;

  // Bit-reversal permutation
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;

    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;

      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  // Iterative butterfly stages
  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wStepRe = Math.cos(angle);
    const wStepIm = Math.sin(angle);

    for (let start = 0; start < n; start += len) {
      let wRe = 1;
      let wIm = 0;

      for (let k = 0; k < halfLen; k++) {
        const evenIdx = start + k;
        const oddIdx = evenIdx + halfLen;

        const oddRe = re[oddIdx];
        const oddIm = im[oddIdx];

        const tRe = wRe * oddRe - wIm * oddIm;
        const tIm = wRe * oddIm + wIm * oddRe;

        re[oddIdx] = re[evenIdx] - tRe;
        im[oddIdx] = im[evenIdx] - tIm;
        re[evenIdx] += tRe;
        im[evenIdx] += tIm;

        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }
}

/** Downmix all AudioBuffer channels into a single mono Float32Array of real PCM samples */
function downmixToMono(buffer: AudioBuffer): Float32Array {
  const numChannels = Math.max(1, buffer.numberOfChannels);
  const length = buffer.length;
  if (numChannels === 1) {
    return new Float32Array(buffer.getChannelData(0));
  }

  const mono = new Float32Array(length);
  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  const inv = 1 / numChannels;
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let c = 0; c < numChannels; c++) {
      sum += channels[c][i];
    }
    mono[i] = sum * inv;
  }
  return mono;
}

/**
 * Detect true local spectral maxima from a real dB magnitude spectrum with
 * quadratic (parabolic) bin interpolation for accurate frequency estimation in Hz.
 */
export function detectSpectralPeaks(
  spectrumDb: Float32Array,
  sampleRate: number,
  fftSize: number,
  maxDisplayHz: number,
  maxPeaks = 5
): SpectralPeak[] {
  const binHz = sampleRate / fftSize;
  const minBin = Math.max(1, Math.ceil(20 / binHz)); // Consistent with Low Frequency band start (20 Hz)
  const maxBin = Math.min(
    spectrumDb.length - 2,
    Math.floor(maxDisplayHz / binHz)
  );

  if (maxBin <= minBin) return [];

  // Find dynamic floor so we don't pick silent noise bins as peaks
  let maxDbFound = MIN_DB;
  for (let k = minBin; k <= maxBin; k++) {
    if (spectrumDb[k] > maxDbFound) maxDbFound = spectrumDb[k];
  }
  if (maxDbFound <= MIN_DB + 3) return [];

  const minProminenceDb = 2.0;
  const candidates: Array<{
    bin: number;
    freqHz: number;
    magDb: number;
  }> = [];

  for (let k = minBin; k <= maxBin; k++) {
    const val = spectrumDb[k];
    if (val < maxDbFound - 42) continue;

    const prev = spectrumDb[k - 1];
    const next = spectrumDb[k + 1];
    if (val >= prev && val > next) {
      // Check local neighborhood prominence
      const leftRef = spectrumDb[Math.max(minBin, k - 3)];
      const rightRef = spectrumDb[Math.min(maxBin, k + 3)];
      if (val - Math.min(leftRef, rightRef) < minProminenceDb) continue;

      // Parabolic interpolation around peak bin for sub-bin Hz precision
      const denom = prev - 2 * val + next;
      const delta =
        Math.abs(denom) > 1e-6 ? Math.max(-0.5, Math.min(0.5, (0.5 * (prev - next)) / denom)) : 0;
      const interpBin = k + delta;
      const interpMag = val - 0.25 * (prev - next) * delta;

      candidates.push({
        bin: k,
        freqHz: Math.max(0, interpBin * binHz),
        magDb: Math.min(MAX_DB, Math.max(MIN_DB, interpMag)),
      });
    }
  }

  candidates.sort((a, b) => b.magDb - a.magDb);

  // Enforce minimum spectral spacing (~55 Hz or 2.5 bins) to avoid duplicate side-lobes
  const minSeparationHz = Math.max(55, binHz * 2.5);
  const selected: SpectralPeak[] = [];
  const strongestDb = candidates.length > 0 ? candidates[0].magDb : MIN_DB;

  for (const cand of candidates) {
    if (selected.length >= maxPeaks) break;
    const tooClose = selected.some(
      (p) => Math.abs(p.frequencyHz - cand.freqHz) < minSeparationHz
    );
    if (tooClose) continue;

    const relLinear = Math.pow(10, (cand.magDb - strongestDb) / 20);
    selected.push({
      rank: selected.length + 1,
      frequencyHz: cand.freqHz,
      magnitudeDb: cand.magDb,
      normalizedStrength: Math.max(0.05, Math.min(1, relLinear)),
      binIndex: cand.bin,
    });
  }

  return selected;
}

/**
 * Compute real Low / Mid / High frequency band energies directly from FFT magnitudes,
 * strictly bounded by the active FFT graph display ceiling (`maxDisplayHz`) so the
 * FFT graph and Low/Mid/High band readouts are 100% consistent.
 * - Low Frequency:  20 – 300 Hz
 * - Mid Frequency:  300 Hz – 2.5 kHz
 * - High Frequency: 2.5 kHz – maxDisplayHz
 */
export function computeFrequencyBandsFromDb(
  spectrumDb: Float32Array,
  sampleRate: number,
  fftSize: number,
  maxDisplayHz?: number
): FrequencyBandMetric[] {
  const binHz = sampleRate / fftSize;
  const nyquist = sampleRate / 2;
  const upperHz = Math.max(
    3000,
    Math.min(nyquist, maxDisplayHz ?? nyquist)
  );

  const upperKhzLabel = Number.isInteger(upperHz / 1000)
    ? `${upperHz / 1000}`
    : (upperHz / 1000).toFixed(1);

  const bandDefs: Array<{
    id: 'low' | 'mid' | 'high';
    label: string;
    rangeLabel: string;
    minHz: number;
    maxHz: number;
  }> = [
    {
      id: 'low',
      label: 'Low Frequency',
      rangeLabel: '20 – 300 Hz',
      minHz: 20,
      maxHz: 300,
    },
    {
      id: 'mid',
      label: 'Mid Frequency',
      rangeLabel: '300 Hz – 2.5 kHz',
      minHz: 300,
      maxHz: 2500,
    },
    {
      id: 'high',
      label: 'High Frequency',
      rangeLabel: `2.5 – ${upperKhzLabel} kHz`,
      minHz: 2500,
      maxHz: upperHz,
    },
  ];

  const rawEnergies: number[] = [];
  const rmsDbLevels: number[] = [];
  let totalEnergy = 0;

  // Strictly disjoint bin boundaries so no FFT bin is double-counted across bands
  const maxAllowedBin = Math.min(
    spectrumDb.length - 1,
    Math.floor(upperHz / binHz)
  );
  const lowStart = Math.max(1, Math.ceil(20 / binHz));
  const lowEnd = Math.min(maxAllowedBin, Math.floor(300 / binHz));
  const midStart = Math.min(maxAllowedBin + 1, lowEnd + 1);
  const midEnd = Math.min(maxAllowedBin, Math.floor(2500 / binHz));
  const highStart = Math.min(maxAllowedBin + 1, midEnd + 1);
  const highEnd = maxAllowedBin;

  const binRanges: Array<[number, number]> = [
    [lowStart, lowEnd],
    [midStart, midEnd],
    [highStart, highEnd],
  ];

  for (let idx = 0; idx < bandDefs.length; idx++) {
    const [startBin, endBin] = binRanges[idx];
    let bandPower = 0;
    let binCount = 0;

    if (endBin >= startBin) {
      for (let k = startBin; k <= endBin; k++) {
        const db = spectrumDb[k];
        const power = Math.pow(10, db / 10);
        bandPower += power;
        binCount++;
      }
    }

    const avgPower = binCount > 0 ? bandPower / binCount : 1e-12;
    const avgDb = Math.max(
      MIN_DB,
      Math.min(MAX_DB, 10 * Math.log10(Math.max(1e-12, avgPower)))
    );
    rawEnergies.push(bandPower);
    rmsDbLevels.push(avgDb);
    totalEnergy += bandPower;
  }

  // Largest-remainder rounding in tenths of a percent (total = 1000 tenths = 100.0%)
  // Guarantees displayed Low + Mid + High percentages ALWAYS add up to exactly 100.0%
  const exactTenths = rawEnergies.map((e) =>
    totalEnergy > 1e-18 ? (e / totalEnergy) * 1000 : 1000 / 3
  );
  const floored = exactTenths.map((v) => Math.floor(v));
  let remainder = 1000 - floored.reduce((a, b) => a + b, 0);
  const order = exactTenths
    .map((v, idx) => ({ idx, frac: v - floored[idx] }))
    .sort((a, b) => b.frac - a.frac);

  for (let i = 0; i < remainder; i++) {
    floored[order[i % order.length].idx] += 1;
  }

  return bandDefs.map((def, idx) => {
    const pct = floored[idx] / 10;
    const levelDb = rmsDbLevels[idx];
    const normLevel = Math.max(
      0,
      Math.min(1, (levelDb - MIN_DB) / (MAX_DB - MIN_DB))
    );

    return {
      ...def,
      energyPercent: pct,
      levelDb,
      normalizedLevel: normLevel,
    };
  });
}

/**
 * Perform real FFT & STFT (Short-Time Fourier Transform) analysis on a decoded Web Audio AudioBuffer.
 * Never uses random, simulated, or decorative values.
 */
export function computeRealSpectralAnalysis(
  buffer: AudioBuffer
): SpectralAnalysisData {
  const sampleRate = buffer.sampleRate;
  const duration = buffer.duration;
  const samples = downmixToMono(buffer);
  const totalSamples = samples.length;

  // Choose an appropriate power-of-2 FFT window size (2048 standard for crisp vocal resolution)
  let fftSize = 2048;
  while (fftSize > 256 && fftSize > totalSamples) {
    fftSize >>= 1;
  }
  const freqBins = fftSize / 2 + 1;

  // Precompute Hann window for clean side-lobe suppression
  const hann = new Float32Array(fftSize);
  let windowSum = 0;
  for (let i = 0; i < fftSize; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
    hann[i] = w;
    windowSum += w;
  }
  const magNorm = 2 / Math.max(1, windowSum);

  // Target up to 300 real STFT frames evenly spanning the recording
  const maxFrames = 300;
  const usableSamples = Math.max(1, totalSamples - fftSize);
  const idealHop = Math.max(128, Math.floor(fftSize / 4));
  const hopSize =
    totalSamples <= fftSize
      ? fftSize
      : Math.max(idealHop, Math.floor(usableSamples / Math.max(1, maxFrames - 1)));

  const frameCount =
    totalSamples <= fftSize
      ? 1
      : Math.min(maxFrames, Math.floor(usableSamples / hopSize) + 1);

  const frameTimes = new Float32Array(frameCount);
  const stftLinear = new Float32Array(frameCount * freqBins);
  const accumPower = new Float64Array(freqBins);

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);

  for (let f = 0; f < frameCount; f++) {
    const startSample =
      frameCount === 1
        ? 0
        : Math.min(
            Math.max(0, totalSamples - fftSize),
            Math.floor((f / Math.max(1, frameCount - 1)) * Math.max(0, totalSamples - fftSize))
          );

    const centerSample = Math.min(totalSamples - 1, startSample + fftSize / 2);
    frameTimes[f] = centerSample / sampleRate;

    // Apply Hann window to actual audio PCM frame (zero-pad if audio shorter than fftSize)
    for (let i = 0; i < fftSize; i++) {
      const idx = startSample + i;
      re[i] = idx < totalSamples ? samples[idx] * hann[i] : 0;
      im[i] = 0;
    }

    fftRadix2(re, im);

    const rowOffset = f * freqBins;
    for (let k = 0; k < freqBins; k++) {
      const mag = Math.hypot(re[k], im[k]) * magNorm;
      stftLinear[rowOffset + k] = mag;
      accumPower[k] += mag * mag;
    }
  }

  // Convert real STFT linear magnitudes directly to true calibrated dBFS ([MIN_DB, 0]).
  // Never peak-normalize to 0.0 dB so real voice peaks report authentic dBFS magnitudes.
  const stftDb = new Float32Array(frameCount * freqBins);
  let maxStftDb = MIN_DB;
  for (let i = 0; i < stftLinear.length; i++) {
    const mag = stftLinear[i];
    const db = mag > 1e-6 ? 20 * Math.log10(mag) : MIN_DB;
    const clamped = Math.max(MIN_DB, Math.min(MAX_DB, db));
    stftDb[i] = clamped;
    if (clamped > maxStftDb) maxStftDb = clamped;
  }

  // Compute global RMS FFT spectrum across the entire recording in true calibrated dBFS
  const globalSpectrumLinear = new Float32Array(freqBins);
  const globalSpectrumDb = new Float32Array(freqBins);

  for (let k = 0; k < freqBins; k++) {
    const rmsMag = Math.sqrt(accumPower[k] / Math.max(1, frameCount));
    globalSpectrumLinear[k] = rmsMag;
    const db = rmsMag > 1e-6 ? 20 * Math.log10(rmsMag) : MIN_DB;
    globalSpectrumDb[k] = Math.max(MIN_DB, Math.min(MAX_DB, db));
  }

  const nyquistHz = sampleRate / 2;
  const defaultDisplayHz = Math.min(nyquistHz, 8000);
  const globalPeaks = detectSpectralPeaks(
    globalSpectrumDb,
    sampleRate,
    fftSize,
    defaultDisplayHz,
    5
  );
  const globalBands = computeFrequencyBandsFromDb(
    globalSpectrumDb,
    sampleRate,
    fftSize,
    defaultDisplayHz
  );

  return {
    sampleRate,
    duration,
    fftSize,
    freqBins,
    nyquistHz,
    frameCount,
    frameTimes,
    stftDb,
    globalSpectrumDb,
    globalSpectrumLinear,
    globalPeaks,
    globalBands,
    peakDb: Number.isFinite(maxStftDb) && maxStftDb > MIN_DB ? maxStftDb : -12,
    minDb: MIN_DB,
  };
}

/**
 * Map a normalized spectral intensity (0..1) into SIGNALVERSE's
 * Deep Navy -> Electric Blue -> Cyan -> Luminous Violet -> Subtle Yellow palette.
 */
export function spectrogramColorLUT(norm: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, norm));

  // Color stops: [position, r, g, b]
  const stops: Array<[number, number, number, number]> = [
    [0.0, 3, 8, 26],       // Deep midnight navy
    [0.2, 16, 42, 118],    // Deep cobalt blue
    [0.42, 37, 99, 235],   // Electric blue
    [0.64, 34, 211, 238],  // Luminous cyan
    [0.84, 155, 92, 246],  // Vibrant violet
    [1.0, 253, 224, 115],  // Subtle radiant yellow-gold peak
  ];

  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, r0, g0, b0] = stops[i];
    const [t1, r1, g1, b1] = stops[i + 1];
    if (t >= t0 && t <= t1) {
      const local = (t - t0) / Math.max(1e-6, t1 - t0);
      return [
        Math.round(r0 + (r1 - r0) * local),
        Math.round(g0 + (g1 - g0) * local),
        Math.round(b0 + (b1 - b0) * local),
      ];
    }
  }

  return [253, 224, 115];
}

export function formatFrequencyHz(hz: number): string {
  if (!Number.isFinite(hz) || hz < 0) return '0 Hz';
  if (hz >= 1000) {
    return `${(hz / 1000).toFixed(2)} kHz`;
  }
  return `${Math.round(hz)} Hz`;
}

export function formatFrequencyExactHz(hz: number): string {
  if (!Number.isFinite(hz) || hz < 0) return '0 Hz';
  return `${Math.round(hz).toLocaleString()} Hz`;
}
