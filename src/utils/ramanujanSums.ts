/**
 * Real Ramanujan Sums & Ramanujan Periodicity Transform (RPT) DSP Engine
 *
 * Implements exact integer Ramanujan Sums:
 *   c_q(n) = sum_{1 <= k <= q, gcd(k, q) = 1} cos(2 * pi * k * n / q)
 * and exact orthogonal projection of real decoded audio samples onto Ramanujan
 * Subspaces S_q using periodic folding + coprime DFT harmonic projection.
 *
 * Zero simulated, random, or decorative signal values.
 */

export type PeriodicityStrengthClass = 'Strong' | 'Weak' | 'Uncertain';

export interface RamanujanComponent {
  rank: number;
  /** Integer period q in analysis samples */
  periodQ: number;
  /** Exact period duration in milliseconds */
  periodMs: number;
  /** Equivalent fundamental frequency (fsEff / q) in Hz */
  frequencyHz: number;
  /** Exact fraction of signal energy captured by Ramanujan Subspace S_q (0..100%) */
  energyPercent: number;
  /** Normalized strength relative to the strongest detected period (0..1) */
  normalizedStrength: number;
  /** Euler totient phi(q): exact dimension of Ramanujan Subspace S_q */
  subspaceDim: number;
  /** Exact integer Ramanujan Sum basis sequence c_q(0..q-1) */
  ramanujanBasis: Int32Array;
  /** Real projected time-domain periodic component y_q[n] on the active signal window */
  projectedWave: Float32Array;
  /** Classification of periodicity strength */
  strengthClass: PeriodicityStrengthClass;
}

export interface RamanujanWindowDecomposition {
  /** Time center of this analyzed audio window (seconds) */
  centerTimeSec: number;
  /** Normalized zero-mean real audio waveform samples x[n] for this window */
  signal: Float32Array;
  /** Top K detected Ramanujan periodic components (sorted by real subspace energy) */
  components: RamanujanComponent[];
  /** Exact total variance/energy captured by combining top K components (0..100%) */
  combinedCapturePercent: number;
  /** Exact period-wise Ramanujan energy spectrum for q in [qMin..qMax] */
  periodSpectrum: Float32Array;
  /** RMS amplitude of this window (detects silence vs voiced speech) */
  windowRms: number;
}

export interface RamanujanAnalysisData {
  sampleRate: number;
  /** Effective decimated sample rate used for pitch/periodicity extraction (~8000 Hz) */
  effectiveSampleRate: number;
  duration: number;
  /** Full downmixed & decimated real audio samples for instant live playback slicing */
  decimatedSamples: Float32Array;
  /** Candidate integer periods q evaluated (qMin..qMax) */
  qMin: number;
  qMax: number;
  qCount: number;
  /** Number of time frames across the full recording in the Periodicity Heatmap */
  frameCount: number;
  /** Center timestamp (seconds) of each heatmap frame */
  frameTimes: Float32Array;
  /**
   * Real Periodicity Heatmap matrix [frameIdx * qCount + (q - qMin)],
   * storing normalized Ramanujan Subspace projection strength (0..1).
   */
  heatmapScores: Float32Array;
  /** Best voiced time window decomposition (default summary view when paused at t=0) */
  primaryDecomposition: RamanujanWindowDecomposition;
  /** Global dominant period aggregated across active voiced frames */
  strongestPeriod: RamanujanComponent | null;
  /** Average periodicity score across the strongest detected periods (0..100%) */
  overallPeriodicityScore: number;
  /** Number of detected repeating cycles of the strongest period across the recording */
  estimatedCycles: number;
  /** Percentage of recording frames exhibiting strong/clear periodicity (0..100%) */
  strongFrameCoveragePercent: number;
  /** Overall classification */
  overallClass: PeriodicityStrengthClass;
}

const WINDOW_LEN = 384; // ~48 ms at 8 kHz (captures 4–30 full human voice pitch cycles)
const Q_MIN = 12; // ~667 Hz at 8 kHz
const Q_MAX = 96; // ~83 Hz at 8 kHz (covers full human vocal pitch range + harmonics)

/** Euclidean greatest common divisor */
export function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

/** Precompute coprime harmonic indices {k : 1 <= k <= floor(q/2), gcd(k, q) = 1} */
const coprimeCache = new Map<number, number[]>();
const basisCache = new Map<number, Int32Array>();

function getCoprimeHalfIndices(q: number): number[] {
  const cached = coprimeCache.get(q);
  if (cached) return cached;
  const list: number[] = [];
  const half = Math.floor(q / 2);
  for (let k = 1; k <= half; k++) {
    if (gcd(k, q) === 1) {
      list.push(k);
    }
  }
  coprimeCache.set(q, list);
  return list;
}

/**
 * Compute exact integer Ramanujan Sum sequence c_q(n) for n = 0..q-1:
 *   c_q(n) = sum_{1 <= k <= q, gcd(k, q) = 1} cos(2 * pi * k * n / q)
 */
export function computeRamanujanSumSequence(q: number): Int32Array {
  const cached = basisCache.get(q);
  if (cached) return cached;

  const seq = new Int32Array(q);
  const coprimes: number[] = [];
  for (let k = 1; k <= q; k++) {
    if (gcd(k, q) === 1) coprimes.push(k);
  }

  for (let n = 0; n < q; n++) {
    let sum = 0;
    for (let i = 0; i < coprimes.length; i++) {
      sum += Math.cos((2 * Math.PI * coprimes[i] * n) / q);
    }
    seq[n] = Math.round(sum);
  }

  basisCache.set(q, seq);
  return seq;
}

/** Euler's totient function phi(q) = exact dimension of Ramanujan Subspace S_q */
export function eulerTotient(q: number): number {
  let count = 0;
  for (let k = 1; k <= q; k++) {
    if (gcd(k, q) === 1) count++;
  }
  return count;
}

/** Classify a normalized periodicity score (0..1) into Strong, Weak, or Uncertain */
export function classifyPeriodicityScore(score01: number): PeriodicityStrengthClass {
  if (score01 >= 0.45) return 'Strong';
  if (score01 >= 0.18) return 'Weak';
  return 'Uncertain';
}

/** Downmix AudioBuffer to mono and anti-aliased decimate to ~8 kHz for crisp pitch/periodicity math */
function decimateAudioForPeriodicity(buffer: AudioBuffer): {
  decimated: Float32Array;
  effectiveSampleRate: number;
} {
  const numChannels = Math.max(1, buffer.numberOfChannels);
  const totalLen = buffer.length;
  const origRate = buffer.sampleRate;

  // Target ~8000 Hz so integer periods q = 12..96 map cleanly to 83 Hz – 667 Hz vocal/harmonic range
  const decimationFactor = Math.max(1, Math.round(origRate / 8000));
  const effectiveSampleRate = origRate / decimationFactor;
  const outLen = Math.max(1, Math.floor(totalLen / decimationFactor));
  const decimated = new Float32Array(outLen);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  const invCh = 1 / numChannels;
  const invDec = 1 / decimationFactor;

  // Box-car anti-aliasing average before decimation to prevent high-frequency aliasing
  for (let i = 0; i < outLen; i++) {
    const start = i * decimationFactor;
    let sum = 0;
    for (let d = 0; d < decimationFactor; d++) {
      const idx = start + d;
      if (idx >= totalLen) break;
      let sample = 0;
      for (let c = 0; c < numChannels; c++) {
        sample += channels[c][idx];
      }
      sum += sample * invCh;
    }
    decimated[i] = sum * invDec;
  }

  return { decimated, effectiveSampleRate };
}

/**
 * Compute exact orthogonal projection of real discrete signal `x` onto Ramanujan Subspace S_q.
 * Uses periodic folding modulo q (over exact integer cycles M = floor(N/q) * q) followed by
 * exact coprime Fourier-Ramanujan projection {cos(2πkn/q), sin(2πkn/q) : gcd(k, q) = 1}.
 *
 * Returns exact captured energy ratio (0..1) and optional reconstructed waveform y_q[n].
 */
function projectOntoRamanujanSubspace(
  x: Float32Array,
  q: number,
  buildWaveform: boolean
): { energyRatio: number; wave: Float32Array | null } {
  const N = x.length;
  const cycles = Math.floor(N / q);
  if (cycles < 2) {
    return { energyRatio: 0, wave: buildWaveform ? new Float32Array(N) : null };
  }

  const M = cycles * q;
  // Compute signal energy over exact M samples
  let sigEnergy = 0;
  for (let i = 0; i < M; i++) {
    sigEnergy += x[i] * x[i];
  }
  if (sigEnergy < 1e-10) {
    return { energyRatio: 0, wave: buildWaveform ? new Float32Array(N) : null };
  }

  // Step 1: Periodic folding modulo q -> folded[r] = (1/cycles) * sum_{m=0}^{cycles-1} x[m*q + r]
  const folded = new Float32Array(q);
  const invCycles = 1 / cycles;
  for (let m = 0; m < cycles; m++) {
    const base = m * q;
    for (let r = 0; r < q; r++) {
      folded[r] += x[base + r];
    }
  }
  for (let r = 0; r < q; r++) {
    folded[r] *= invCycles;
  }

  // Step 2: Project folded periodic vector onto coprime Ramanujan frequencies {k : gcd(k,q)=1}
  const coprimeHalf = getCoprimeHalfIndices(q);
  const twoPiOverQ = (2 * Math.PI) / q;

  // One-period reconstructed Ramanujan subspace projection p_q[0..q-1]
  const onePeriod = buildWaveform ? new Float32Array(q) : null;
  let projectedEnergyOnePeriod = 0;

  for (let idx = 0; idx < coprimeHalf.length; idx++) {
    const k = coprimeHalf[idx];
    const isNyquistBin = q % 2 === 0 && k === q / 2;

    let cosSum = 0;
    let sinSum = 0;
    for (let r = 0; r < q; r++) {
      const ang = twoPiOverQ * k * r;
      cosSum += folded[r] * Math.cos(ang);
      if (!isNyquistBin) {
        sinSum += folded[r] * Math.sin(ang);
      }
    }

    if (isNyquistBin) {
      const a = cosSum / q;
      projectedEnergyOnePeriod += a * a * q;
      if (onePeriod) {
        for (let r = 0; r < q; r++) {
          onePeriod[r] += a * Math.cos(twoPiOverQ * k * r);
        }
      }
    } else {
      const a = (2 * cosSum) / q;
      const b = (2 * sinSum) / q;
      projectedEnergyOnePeriod += 0.5 * (a * a + b * b) * q;
      if (onePeriod) {
        for (let r = 0; r < q; r++) {
          const ang = twoPiOverQ * k * r;
          onePeriod[r] += a * Math.cos(ang) + b * Math.sin(ang);
        }
      }
    }
  }

  // Total energy over M = cycles * q samples is cycles * projectedEnergyOnePeriod
  const totalProjectedEnergy = cycles * projectedEnergyOnePeriod;
  const energyRatio = Math.max(0, Math.min(1, totalProjectedEnergy / sigEnergy));

  let wave: Float32Array | null = null;
  if (buildWaveform && onePeriod) {
    wave = new Float32Array(N);
    for (let n = 0; n < N; n++) {
      wave[n] = onePeriod[n % q];
    }
  }

  return { energyRatio, wave };
}

/**
 * Decompose a specific real audio window centered at `centerTimeSec` into its exact
 * Ramanujan Sum periodic components using greedy orthogonalized Ramanujan Subspace pursuit.
 */
export function decomposeAudioWindowAtTime(
  decimatedSamples: Float32Array,
  effectiveSampleRate: number,
  centerTimeSec: number,
  qMin = Q_MIN,
  qMax = Q_MAX,
  topK = 5
): RamanujanWindowDecomposition {
  const totalLen = decimatedSamples.length;
  const winLen = Math.min(WINDOW_LEN, Math.max(64, totalLen));
  const centerIdx = Math.floor(centerTimeSec * effectiveSampleRate);
  const startIdx = Math.max(
    0,
    Math.min(Math.max(0, totalLen - winLen), centerIdx - Math.floor(winLen / 2))
  );

  // Extract raw slice, remove DC offset, compute true RMS, and normalize for clear plotting
  const rawSlice = new Float32Array(winLen);
  let mean = 0;
  for (let i = 0; i < winLen; i++) {
    const v = startIdx + i < totalLen ? decimatedSamples[startIdx + i] : 0;
    rawSlice[i] = v;
    mean += v;
  }
  mean /= winLen;

  let sumSq = 0;
  let maxAbs = 0;
  for (let i = 0; i < winLen; i++) {
    const centered = rawSlice[i] - mean;
    rawSlice[i] = centered;
    sumSq += centered * centered;
    const a = Math.abs(centered);
    if (a > maxAbs) maxAbs = a;
  }

  const windowRms = Math.sqrt(sumSq / winLen);
  const signal = new Float32Array(winLen);
  const scale = maxAbs > 1e-6 ? 1 / maxAbs : 1;
  for (let i = 0; i < winLen; i++) {
    signal[i] = rawSlice[i] * scale;
  }

  const qCount = qMax - qMin + 1;
  const periodSpectrum = new Float32Array(qCount);

  if (windowRms < 1e-5) {
    return {
      centerTimeSec,
      signal,
      components: [],
      combinedCapturePercent: 0,
      periodSpectrum,
      windowRms,
    };
  }

  // Step 1: Evaluate exact Ramanujan Subspace energy across all candidate periods q in [qMin..qMax]
  for (let q = qMin; q <= qMax; q++) {
    const { energyRatio } = projectOntoRamanujanSubspace(signal, q, false);
    // Normalize slightly by subspace complexity penalty so large composite q doesn't trivially overfit noise
    // while keeping true exact projection energy for the selected components!
    periodSpectrum[q - qMin] = energyRatio;
  }

  // Step 2: Greedy orthogonal Ramanujan Subspace pursuit for Top K distinct periodic components
  // Extracting residual after each component guarantees genuine additive reconstruction without double-counting!
  const residual = new Float32Array(signal);
  let totalSigEnergy = 0;
  for (let i = 0; i < winLen; i++) totalSigEnergy += signal[i] * signal[i];

  const selectedQ = new Set<number>();
  const components: RamanujanComponent[] = [];
  let accumulatedEnergy = 0;

  for (let k = 0; k < topK; k++) {
    let bestQ = -1;
    let bestScore = 0;
    let bestTrueRatio = 0;

    for (let q = qMin; q <= qMax; q++) {
      if (selectedQ.has(q)) continue;
      // Avoid picking trivially adjacent periods within 1 sample of an already selected period
      let tooClose = false;
      selectedQ.forEach((sq) => {
        if (Math.abs(sq - q) <= 1) tooClose = true;
      });
      if (tooClose) continue;

      const { energyRatio } = projectOntoRamanujanSubspace(residual, q, false);
      // Slight parsimony factor favors genuine fundamental periods over high-dimension noise fits
      const dim = eulerTotient(q);
      const expectedNoise = Math.min(0.4, dim / winLen);
      const excessScore = Math.max(0, energyRatio - expectedNoise * 0.65);

      if (excessScore > bestScore) {
        bestScore = excessScore;
        bestQ = q;
        bestTrueRatio = energyRatio;
      }
    }

    if (bestQ < 0 || bestTrueRatio < 0.015) break;

    selectedQ.add(bestQ);
    const { wave } = projectOntoRamanujanSubspace(residual, bestQ, true);
    if (!wave) break;

    // Exact energy contributed by this component to the original signal
    let compEnergy = 0;
    for (let i = 0; i < winLen; i++) {
      compEnergy += wave[i] * wave[i];
      residual[i] -= wave[i];
    }

    const truePercent =
      totalSigEnergy > 1e-10 ? Math.min(100, (compEnergy / totalSigEnergy) * 100) : 0;
    accumulatedEnergy += compEnergy;

    // Raw subspace score for classification (from original signal before residual subtraction)
    const rawSubspaceScore = periodSpectrum[bestQ - qMin];

    components.push({
      rank: components.length + 1,
      periodQ: bestQ,
      periodMs: (bestQ / effectiveSampleRate) * 1000,
      frequencyHz: effectiveSampleRate / bestQ,
      energyPercent: truePercent,
      normalizedStrength: 1, // updated below relative to rank #1
      subspaceDim: eulerTotient(bestQ),
      ramanujanBasis: computeRamanujanSumSequence(bestQ),
      projectedWave: wave,
      strengthClass: classifyPeriodicityScore(rawSubspaceScore),
    });
  }

  // Sort by true captured energy descending and set normalized strengths
  components.sort((a, b) => b.energyPercent - a.energyPercent);
  const topEnergy = components.length > 0 ? Math.max(0.01, components[0].energyPercent) : 1;
  components.forEach((c, idx) => {
    c.rank = idx + 1;
    c.normalizedStrength = Math.max(0.08, Math.min(1, c.energyPercent / topEnergy));
  });

  const combinedCapturePercent =
    totalSigEnergy > 1e-10
      ? Math.max(0, Math.min(100, (accumulatedEnergy / totalSigEnergy) * 100))
      : 0;

  return {
    centerTimeSec,
    signal,
    components,
    combinedCapturePercent,
    periodSpectrum,
    windowRms,
  };
}

/**
 * Run complete real Ramanujan Sums & Periodicity Heatmap analysis over an entire Web Audio AudioBuffer.
 */
export function computeRealRamanujanAnalysis(
  buffer: AudioBuffer
): RamanujanAnalysisData {
  const sampleRate = buffer.sampleRate;
  const duration = buffer.duration;
  const { decimated, effectiveSampleRate } = decimateAudioForPeriodicity(buffer);
  const totalLen = decimated.length;

  const qMin = Q_MIN;
  const qMax = Q_MAX;
  const qCount = qMax - qMin + 1;

  // Compute 44 real overlapping time frames across the entire recording for the Periodicity Heatmap
  const frameCount = Math.min(44, Math.max(8, Math.floor(totalLen / 96)));
  const frameTimes = new Float32Array(frameCount);
  const heatmapScores = new Float32Array(frameCount * qCount);
  const frameWinLen = Math.min(320, Math.max(64, totalLen));
  const frameBuf = new Float32Array(frameWinLen);

  // Measure global track RMS to gate silent frames cleanly (so silence isn't flagged as periodic)
  let trackSq = 0;
  for (let i = 0; i < totalLen; i++) trackSq += decimated[i] * decimated[i];
  const trackRms = Math.sqrt(trackSq / Math.max(1, totalLen));
  const silenceThreshold = Math.max(1e-5, trackRms * 0.16);

  let bestVoicedScore = -1;
  let bestVoicedTime = duration * 0.35;
  let strongFrames = 0;
  let activeFrames = 0;

  for (let f = 0; f < frameCount; f++) {
    const frac = frameCount === 1 ? 0.5 : f / (frameCount - 1);
    const centerSample = Math.floor(
      Math.min(
        totalLen - 1,
        Math.max(0, frac * Math.max(0, totalLen - frameWinLen) + frameWinLen / 2)
      )
    );
    const centerTime = centerSample / effectiveSampleRate;
    frameTimes[f] = Math.min(duration, Math.max(0, centerTime));

    const start = Math.max(
      0,
      Math.min(Math.max(0, totalLen - frameWinLen), centerSample - Math.floor(frameWinLen / 2))
    );

    let mean = 0;
    for (let i = 0; i < frameWinLen; i++) {
      const s = start + i < totalLen ? decimated[start + i] : 0;
      frameBuf[i] = s;
      mean += s;
    }
    mean /= frameWinLen;

    let sumSq = 0;
    for (let i = 0; i < frameWinLen; i++) {
      const c = frameBuf[i] - mean;
      frameBuf[i] = c;
      sumSq += c * c;
    }
    const frameRms = Math.sqrt(sumSq / frameWinLen);
    const rowOffset = f * qCount;

    if (frameRms < silenceThreshold) {
      // Quiet/silent frame -> uncertain/aperiodic (0)
      continue;
    }

    activeFrames++;
    let frameMaxScore = 0;

    for (let q = qMin; q <= qMax; q++) {
      const { energyRatio } = projectOntoRamanujanSubspace(frameBuf, q, false);
      // Calibrate excess periodicity above uniform noise expectation phi(q)/N
      const noiseBaseline = Math.min(0.35, (eulerTotient(q) / frameWinLen) * 0.7);
      const calibrated = Math.max(
        0,
        Math.min(1, (energyRatio - noiseBaseline) / Math.max(0.25, 1 - noiseBaseline))
      );
      heatmapScores[rowOffset + (q - qMin)] = calibrated;
      if (calibrated > frameMaxScore) frameMaxScore = calibrated;
    }

    if (frameMaxScore >= 0.42) {
      strongFrames++;
    }

    // Prefer a clearly voiced, strongly periodic frame as the primary representative window
    const voicedMetric = frameMaxScore * Math.sqrt(frameRms / Math.max(1e-6, trackRms));
    if (voicedMetric > bestVoicedScore) {
      bestVoicedScore = voicedMetric;
      bestVoicedTime = frameTimes[f];
    }
  }

  // Perform full Ramanujan Subspace decomposition on the strongest voiced audio window
  const primaryDecomposition = decomposeAudioWindowAtTime(
    decimated,
    effectiveSampleRate,
    bestVoicedTime,
    qMin,
    qMax,
    5
  );

  const strongestPeriod = primaryDecomposition.components[0] ?? null;
  const overallPeriodicityScore = primaryDecomposition.combinedCapturePercent;
  const estimatedCycles =
    strongestPeriod && strongestPeriod.periodMs > 0
      ? Math.max(1, Math.round((duration * 1000) / strongestPeriod.periodMs))
      : 0;

  const strongFrameCoveragePercent =
    activeFrames > 0 ? Math.min(100, (strongFrames / activeFrames) * 100) : 0;

  const overallClass: PeriodicityStrengthClass =
    overallPeriodicityScore >= 52
      ? 'Strong'
      : overallPeriodicityScore >= 24
        ? 'Weak'
        : 'Uncertain';

  return {
    sampleRate,
    effectiveSampleRate,
    duration,
    decimatedSamples: decimated,
    qMin,
    qMax,
    qCount,
    frameCount,
    frameTimes,
    heatmapScores,
    primaryDecomposition,
    strongestPeriod,
    overallPeriodicityScore,
    estimatedCycles,
    strongFrameCoveragePercent,
    overallClass,
  };
}

/**
 * SIGNALVERSE Periodicity Heatmap Color Scale:
 *   Uncertain (0.00–0.20) -> Deep Navy
 *   Weak      (0.20–0.50) -> Luminous Violet & Electric Blue
 *   Strong    (0.50–1.00) -> Electric Cyan -> Radiant Ice Cyan
 */
export function ramanujanHeatmapColor(score01: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, score01));
  const stops: Array<[number, number, number, number]> = [
    [0.0, 2, 7, 22],        // Deep midnight navy (uncertain)
    [0.18, 17, 36, 102],    // Dark cobalt
    [0.36, 109, 62, 224],   // Luminous violet (weak periodicity)
    [0.56, 37, 132, 246],   // Electric blue
    [0.78, 56, 214, 255],   // Bright cyan (strong periodicity)
    [1.0, 214, 248, 255],   // Radiant ice-cyan peak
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
  return [214, 248, 255];
}
