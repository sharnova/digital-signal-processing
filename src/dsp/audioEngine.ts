let sharedAudioCtx: AudioContext | null = null;
let currentSource: AudioBufferSourceNode | null = null;

function getAudioContext(): AudioContext {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is not supported in this browser.');
  }
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume();
  }
  return sharedAudioCtx;
}

export function stopAudioPlayback(): void {
  if (currentSource) {
    try {
      currentSource.stop();
      currentSource.disconnect();
    } catch {
      // Ignore already stopped source
    }
    currentSource = null;
  }
}

/**
 * Plays a Float32Array buffer through Web Audio API with safe peak normalization and anti-click fade envelope.
 */
export async function playFloat32Buffer(
  samples: Float32Array,
  sampleRate: number,
  options?: { volume?: number; loop?: boolean; onEnded?: () => void }
): Promise<void> {
  if (samples.length === 0) {
    throw new Error('Cannot play an empty signal buffer.');
  }

  stopAudioPlayback();
  const ctx = getAudioContext();
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  // Clamp sample rate to Web Audio supported range (3000 - 96000 Hz) by interpolating if below 3000 Hz
  let targetRate = sampleRate;
  let playSamples = samples;

  if (sampleRate < 3000) {
    const factor = Math.ceil(8000 / sampleRate);
    targetRate = sampleRate * factor;
    const upsampled = new Float32Array(samples.length * factor);
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i];
      const b = samples[i + 1];
      for (let f = 0; f < factor; f++) {
        upsampled[i * factor + f] = a + (b - a) * (f / factor);
      }
    }
    playSamples = upsampled;
  } else if (sampleRate > 96000) {
    targetRate = 44100;
  }

  const audioBuffer = ctx.createBuffer(1, playSamples.length, targetRate);
  const channel = audioBuffer.getChannelData(0);

  let maxAbs = 0;
  for (let i = 0; i < playSamples.length; i++) {
    const a = Math.abs(playSamples[i]);
    if (a > maxAbs) maxAbs = a;
  }
  const normScale = maxAbs > 1 ? 0.9 / maxAbs : 1;
  const fadeSamples = Math.min(Math.floor(targetRate * 0.015), Math.floor(playSamples.length / 4));

  for (let i = 0; i < playSamples.length; i++) {
    let env = 1;
    if (fadeSamples > 0) {
      if (i < fadeSamples) env = i / fadeSamples;
      else if (i > playSamples.length - fadeSamples) {
        env = (playSamples.length - i) / fadeSamples;
      }
    }
    channel[i] = Math.max(-1, Math.min(1, playSamples[i] * normScale * env));
  }

  const gainNode = ctx.createGain();
  gainNode.gain.value = Math.max(0.05, Math.min(0.9, options?.volume ?? 0.35));

  const source = ctx.createBufferSource();
  source.buffer = audioBuffer;
  source.loop = Boolean(options?.loop);
  source.connect(gainNode);
  gainNode.connect(ctx.destination);

  source.onended = () => {
    if (currentSource === source) {
      currentSource = null;
    }
    options?.onEnded?.();
  };

  currentSource = source;
  source.start();
}

/**
 * Safely decodes an uploaded audio file into a mono Float32Array capped to a manageable analysis window.
 */
export async function decodeUploadedAudioFile(
  file: File,
  maxDurationSec = 4.0
): Promise<{ samples: Float32Array; sampleRate: number; durationSec: number }> {
  if (!file) {
    throw new Error('No audio file selected.');
  }
  if (file.size === 0) {
    throw new Error('The uploaded file is empty.');
  }
  if (file.size > 25 * 1024 * 1024) {
    throw new Error('File exceeds 25 MB limit. Please upload a shorter clip.');
  }

  const ctx = getAudioContext();
  const arrayBuffer = await file.arrayBuffer();

  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(arrayBuffer);
  } catch {
    throw new Error(
      'Unable to decode this audio file. Please upload a valid WAV, MP3, OGG, or M4A recording.'
    );
  }

  const targetSampleRate = 16000;
  const maxSamples = Math.min(
    decoded.length,
    Math.floor(decoded.sampleRate * maxDurationSec)
  );

  // Mix down channels to mono
  const mono = new Float32Array(maxSamples);
  const channels = decoded.numberOfChannels;
  for (let ch = 0; ch < channels; ch++) {
    const chData = decoded.getChannelData(ch);
    for (let i = 0; i < maxSamples; i++) {
      mono[i] += chData[i] / channels;
    }
  }

  // Downsample to 16 kHz for responsive browser FFT & IIR comparison
  if (decoded.sampleRate <= targetSampleRate) {
    return {
      samples: mono,
      sampleRate: decoded.sampleRate,
      durationSec: mono.length / decoded.sampleRate,
    };
  }

  const ratio = decoded.sampleRate / targetSampleRate;
  const outLen = Math.floor(mono.length / ratio);
  const resampled = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const a = mono[idx] ?? 0;
    const b = mono[Math.min(idx + 1, mono.length - 1)] ?? a;
    resampled[i] = a + (b - a) * frac;
  }

  return {
    samples: resampled,
    sampleRate: targetSampleRate,
    durationSec: outLen / targetSampleRate,
  };
}

/**
 * Autocorrelation-based fundamental pitch detector for Live Audio Lab.
 */
export function detectPitchAutocorrelation(
  buffer: Float32Array,
  sampleRate: number
): { frequencyHz: number; confidence: number; rms: number } {
  const N = buffer.length;
  let rms = 0;
  for (let i = 0; i < N; i++) rms += buffer[i] * buffer[i];
  rms = Math.sqrt(rms / N);

  if (rms < 0.01) {
    return { frequencyHz: 0, confidence: 0, rms };
  }

  const minLag = Math.floor(sampleRate / 1200);
  const maxLag = Math.min(Math.floor(sampleRate / 60), Math.floor(N / 2));

  let bestLag = -1;
  let bestCorr = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    let norm1 = 0;
    let norm2 = 0;
    for (let i = 0; i < N - lag; i++) {
      corr += buffer[i] * buffer[i + lag];
      norm1 += buffer[i] * buffer[i];
      norm2 += buffer[i + lag] * buffer[i + lag];
    }
    const denom = Math.sqrt(norm1 * norm2);
    const normalized = denom > 1e-9 ? corr / denom : 0;
    if (normalized > bestCorr) {
      bestCorr = normalized;
      bestLag = lag;
    }
  }

  if (bestLag <= 0 || bestCorr < 0.45) {
    return { frequencyHz: 0, confidence: bestCorr, rms };
  }

  return {
    frequencyHz: sampleRate / bestLag,
    confidence: bestCorr,
    rms,
  };
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function frequencyToMusicalNote(freqHz: number): string {
  if (freqHz <= 20 || !Number.isFinite(freqHz)) return '—';
  const midi = Math.round(12 * Math.log2(freqHz / 440) + 69);
  const noteName = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${noteName}${octave}`;
}

export function downsampleFloat32(
  samples: Float32Array,
  sourceRate: number,
  targetRate = 16000
): { samples: Float32Array; sampleRate: number } {
  if (sourceRate <= targetRate || samples.length === 0) {
    return { samples, sampleRate: sourceRate };
  }
  const ratio = sourceRate / targetRate;
  const outLen = Math.floor(samples.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = samples[idx] ?? 0;
    const b = samples[Math.min(idx + 1, samples.length - 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return { samples: out, sampleRate: targetRate };
}

export interface MicRecordingHandle {
  analyser: AnalyserNode;
  sampleRate: number;
  stop: () => { samples: Float32Array; sampleRate: number; durationSec: number };
}

/**
 * Starts real-time PCM microphone capture using Web Audio API with permission handling.
 */
export async function startMicrophonePCMRecorder(): Promise<MicRecordingHandle> {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('Microphone recording is not supported in this browser.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  const ctx = new AudioCtx();
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.7;

  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  let totalSamples = 0;
  const maxSamples = ctx.sampleRate * 10; // cap at 10s

  processor.onaudioprocess = (event) => {
    if (totalSamples >= maxSamples) return;
    const input = event.inputBuffer.getChannelData(0);
    const copy = new Float32Array(input.length);
    copy.set(input);
    chunks.push(copy);
    totalSamples += copy.length;
  };

  source.connect(analyser);
  analyser.connect(processor);
  // Connect through silent gain to destination so onaudioprocess fires cleanly without feedback
  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;
  processor.connect(silentGain);
  silentGain.connect(ctx.destination);

  return {
    analyser,
    sampleRate: ctx.sampleRate,
    stop: () => {
      try {
        processor.disconnect();
        source.disconnect();
        analyser.disconnect();
        silentGain.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close();
      } catch {
        // Ignore teardown errors
      }

      const merged = new Float32Array(totalSamples);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.length;
      }

      const resampled = downsampleFloat32(merged, ctx.sampleRate, 16000);
      return {
        samples: resampled.samples,
        sampleRate: resampled.sampleRate,
        durationSec: resampled.samples.length / resampled.sampleRate,
      };
    },
  };
}

