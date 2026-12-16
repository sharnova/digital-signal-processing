import type { FilterParams, FilterType, FrequencyResponsePoint } from './types';

export interface BiquadCoefficients {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * Robert Bristow-Johnson Audio EQ Cookbook bilinear-transform Biquad coefficients.
 */
export function computeBiquadCoefficients(
  type: FilterType,
  cutoffHz: number,
  sampleRate: number,
  qFactor = 0.7071,
  cutoffHighHz?: number
): BiquadCoefficients {
  const nyquist = sampleRate * 0.495;
  let fc = Math.max(1, Math.min(cutoffHz, nyquist));
  let Q = Math.max(0.1, Math.min(qFactor, 20));

  if ((type === 'bandpass' || type === 'bandstop') && cutoffHighHz && cutoffHighHz > cutoffHz) {
    const fLow = Math.max(1, Math.min(cutoffHz, nyquist * 0.95));
    const fHigh = Math.max(fLow + 2, Math.min(cutoffHighHz, nyquist));
    fc = Math.sqrt(fLow * fHigh);
    const bw = fHigh - fLow;
    Q = Math.max(0.25, Math.min(fc / Math.max(bw, 1), 20));
  }

  const omega0 = (2 * Math.PI * fc) / sampleRate;
  const sinW = Math.sin(omega0);
  const cosW = Math.cos(omega0);
  const alpha = sinW / (2 * Q);

  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;

  switch (type) {
    case 'lowpass':
      b0 = (1 - cosW) / 2;
      b1 = 1 - cosW;
      b2 = (1 - cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;

    case 'highpass':
      b0 = (1 + cosW) / 2;
      b1 = -(1 + cosW);
      b2 = (1 + cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;

    case 'bandpass':
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;

    case 'bandstop':
      b0 = 1;
      b1 = -2 * cosW;
      b2 = 1;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
  }

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
  };
}

/**
 * Applies a single 2nd-order Biquad IIR filter difference equation:
 * y[n] = b0*x[n] + b1*x[n-1] + b2*x[n-2] - a1*y[n-1] - a2*y[n-2]
 */
export function applyBiquad(
  input: Float32Array,
  coeff: BiquadCoefficients
): Float32Array {
  const output = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  for (let n = 0; n < input.length; n++) {
    const x0 = input[n];
    const y0 =
      coeff.b0 * x0 +
      coeff.b1 * x1 +
      coeff.b2 * x2 -
      coeff.a1 * y1 -
      coeff.a2 * y2;
    output[n] = Number.isFinite(y0) ? y0 : 0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = output[n];
  }

  return output;
}

export function applyFilter(
  input: Float32Array,
  params: FilterParams,
  sampleRate: number
): Float32Array {
  const coeff = computeBiquadCoefficients(
    params.type,
    params.cutoffHz,
    sampleRate,
    params.qFactor,
    params.cutoffHighHz
  );
  const stage1 = applyBiquad(input, coeff);
  if (params.order === 4) {
    return applyBiquad(stage1, coeff);
  }
  return stage1;
}

/**
 * Evaluates exact complex transfer function H(e^{jw}) across frequencies.
 */
export function computeFrequencyResponse(
  params: FilterParams,
  sampleRate: number,
  numPoints = 180
): FrequencyResponsePoint[] {
  const coeff = computeBiquadCoefficients(
    params.type,
    params.cutoffHz,
    sampleRate,
    params.qFactor,
    params.cutoffHighHz
  );
  const stages = params.order === 4 ? 2 : 1;
  const maxFreq = sampleRate * 0.495;
  const minFreq = Math.max(5, maxFreq / 400);
  const points: FrequencyResponsePoint[] = [];

  for (let i = 0; i < numPoints; i++) {
    const frac = i / (numPoints - 1);
    const freq = minFreq + frac * (maxFreq - minFreq);
    const omega = (2 * Math.PI * freq) / sampleRate;

    const cos1 = Math.cos(omega);
    const sin1 = Math.sin(omega);
    const cos2 = Math.cos(2 * omega);
    const sin2 = Math.sin(2 * omega);

    // Numerator B(e^-jw) = b0 + b1*e^-jw + b2*e^-j2w
    const numReal = coeff.b0 + coeff.b1 * cos1 + coeff.b2 * cos2;
    const numImag = -coeff.b1 * sin1 - coeff.b2 * sin2;

    // Denominator A(e^-jw) = 1 + a1*e^-jw + a2*e^-j2w
    const denReal = 1 + coeff.a1 * cos1 + coeff.a2 * cos2;
    const denImag = -coeff.a1 * sin1 - coeff.a2 * sin2;

    const denMagSq = Math.max(1e-18, denReal * denReal + denImag * denImag);
    const hReal = (numReal * denReal + numImag * denImag) / denMagSq;
    const hImag = (numImag * denReal - numReal * denImag) / denMagSq;

    const singleMag = Math.hypot(hReal, hImag);
    const singlePhase = Math.atan2(hImag, hReal);

    const magnitudeLinear = Math.pow(singleMag, stages);
    const magnitudeDb = Math.max(-60, 20 * Math.log10(Math.max(magnitudeLinear, 1e-6)));
    const phaseDeg = ((singlePhase * stages) * 180) / Math.PI;

    points.push({
      frequency: freq,
      magnitudeLinear,
      magnitudeDb,
      phaseDeg,
    });
  }

  return points;
}

/**
 * Computes windowed-sinc FIR impulse response kernel and performs direct time-domain convolution.
 */
export function computeWindowedSincKernel(
  type: FilterType,
  cutoffHz: number,
  sampleRate: number,
  taps = 41
): Float32Array {
  const M = taps % 2 === 0 ? taps + 1 : taps;
  const half = (M - 1) / 2;
  const fcNorm = Math.max(0.005, Math.min(0.49, cutoffHz / sampleRate));
  const h = new Float32Array(M);
  let sum = 0;

  for (let n = 0; n < M; n++) {
    const k = n - half;
    const w = 0.54 - 0.46 * Math.cos((2 * Math.PI * n) / (M - 1));
    let val = k === 0 ? 2 * fcNorm : Math.sin(2 * Math.PI * fcNorm * k) / (Math.PI * k);
    val *= w;
    h[n] = val;
    sum += val;
  }

  if (Math.abs(sum) > 1e-9) {
    for (let n = 0; n < M; n++) h[n] /= sum;
  }

  if (type === 'highpass') {
    for (let n = 0; n < M; n++) h[n] = -h[n];
    h[half] += 1;
  }

  return h;
}

export function convolveDiscrete(
  signal: Float32Array,
  kernel: Float32Array
): Float32Array {
  const N = signal.length;
  const K = kernel.length;
  const half = Math.floor(K / 2);
  const output = new Float32Array(N);

  for (let n = 0; n < N; n++) {
    let acc = 0;
    for (let k = 0; k < K; k++) {
      const idx = n - k + half;
      if (idx >= 0 && idx < N) {
        acc += signal[idx] * kernel[k];
      }
    }
    output[n] = acc;
  }
  return output;
}
