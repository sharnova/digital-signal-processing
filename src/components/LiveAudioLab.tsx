import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Radio } from 'lucide-react';
import {
  detectPitchAutocorrelation,
  frequencyToMusicalNote,
} from '../dsp/audioEngine';
import { FeatureOverview } from './FeatureOverview';

type MicStatus = 'idle' | 'live' | 'simulated' | 'error';

export const LiveAudioLab: React.FC = () => {
  const [status, setStatus] = useState<MicStatus>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [telemetry, setTelemetry] = useState({
    pitchHz: 0,
    note: '—',
    confidence: 0,
    rmsDb: -60,
    peakFreqHz: 0,
    sampleRate: 48000,
  });

  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const specCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const simPhaseRef = useRef<number>(0);

  const stopLiveCapture = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (ctxRef.current) {
      void ctxRef.current.close();
      ctxRef.current = null;
    }
    setStatus('idle');
  };

  useEffect(() => {
    return () => {
      stopLiveCapture();
    };
  }, []);

  const drawCanvases = (
    timeDomain: Float32Array,
    freqBins: Uint8Array,
    sampleRate: number
  ) => {
    // Draw Oscilloscope
    const waveCanvas = waveCanvasRef.current;
    if (waveCanvas) {
      const ctx = waveCanvas.getContext('2d');
      if (ctx) {
        const w = waveCanvas.width;
        const h = waveCanvas.height;
        ctx.fillStyle = '#07090E';
        ctx.fillRect(0, 0, w, h);

        // Center zero line
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, h / 2);
        ctx.lineTo(w, h / 2);
        ctx.stroke();

        ctx.strokeStyle = '#06B6D4';
        ctx.lineWidth = 2;
        ctx.beginPath();
        const step = Math.max(1, Math.floor(timeDomain.length / w));
        for (let x = 0; x < w; x++) {
          const idx = Math.min(timeDomain.length - 1, x * step);
          const y = h / 2 - timeDomain[idx] * (h * 0.44);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }

    // Draw Spectrum
    const specCanvas = specCanvasRef.current;
    if (specCanvas) {
      const ctx = specCanvas.getContext('2d');
      if (ctx) {
        const w = specCanvas.width;
        const h = specCanvas.height;
        ctx.fillStyle = '#07090E';
        ctx.fillRect(0, 0, w, h);

        // Display up to ~4000 Hz
        const nyquist = sampleRate / 2;
        const maxBins = Math.min(
          freqBins.length,
          Math.floor((4000 / nyquist) * freqBins.length)
        );
        const barW = w / Math.max(1, maxBins);

        for (let i = 0; i < maxBins; i++) {
          const mag = freqBins[i] / 255;
          const barH = mag * (h - 14);
          ctx.fillStyle = mag > 0.6 ? '#8B5CF6' : '#06B6D4';
          ctx.fillRect(i * barW, h - barH, Math.max(1, barW - 0.5), barH);
        }
      }
    }
  };

  const startMicrophone = async () => {
    stopLiveCapture();
    setErrorMsg(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('error');
      setErrorMsg(
        'Microphone capture is unavailable in this browser context. You can test the real-time visualizer with the Simulated Sweep mode below.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      streamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const audioCtx = new AudioCtx();
      ctxRef.current = audioCtx;
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }

      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      const timeDomain = new Float32Array(analyser.fftSize);
      const freqData = new Uint8Array(analyser.frequencyBinCount);
      setStatus('live');

      let frameCounter = 0;
      const tick = () => {
        analyser.getFloatTimeDomainData(timeDomain);
        analyser.getByteFrequencyData(freqData);
        drawCanvases(timeDomain, freqData, audioCtx.sampleRate);

        frameCounter++;
        if (frameCounter % 4 === 0) {
          const pitch = detectPitchAutocorrelation(timeDomain, audioCtx.sampleRate);
          let peakBin = 0;
          let peakVal = 0;
          for (let i = 1; i < freqData.length; i++) {
            if (freqData[i] > peakVal) {
              peakVal = freqData[i];
              peakBin = i;
            }
          }
          const peakFreqHz =
            (peakBin * (audioCtx.sampleRate / 2)) / freqData.length;
          const rmsDb = 20 * Math.log10(Math.max(pitch.rms, 1e-4));

          setTelemetry({
            pitchHz: pitch.frequencyHz,
            note: frequencyToMusicalNote(pitch.frequencyHz),
            confidence: pitch.confidence,
            rmsDb,
            peakFreqHz,
            sampleRate: audioCtx.sampleRate,
          });
        }

        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      setStatus('error');
      const msg =
        err instanceof Error
          ? err.message
          : 'Microphone permission was denied or no input device was found.';
      setErrorMsg(
        `Microphone unavailable (${msg}). Allow microphone access or launch Simulated Live Sweep.`
      );
    }
  };

  const startSimulatedSweep = () => {
    stopLiveCapture();
    setErrorMsg(null);
    setStatus('simulated');

    const sampleRate = 16000;
    const N = 1024;
    const timeBuf = new Float32Array(N);
    const freqBuf = new Uint8Array(512);

    const tick = () => {
      simPhaseRef.current += 0.025;
      const f0 = 330 + 180 * Math.sin(simPhaseRef.current * 0.5);
      for (let i = 0; i < N; i++) {
        const t = i / sampleRate + simPhaseRef.current * 0.05;
        timeBuf[i] =
          0.55 * Math.sin(2 * Math.PI * f0 * t) +
          0.25 * Math.sin(2 * Math.PI * 2 * f0 * t) +
          0.06 * (Math.random() - 0.5);
      }
      freqBuf.fill(8);
      const bin1 = Math.min(511, Math.round((f0 / (sampleRate / 2)) * 512));
      const bin2 = Math.min(511, Math.round(((2 * f0) / (sampleRate / 2)) * 512));
      for (let d = -3; d <= 3; d++) {
        if (bin1 + d >= 0 && bin1 + d < 512) {
          freqBuf[bin1 + d] = Math.round(230 * Math.exp(-d * d * 0.45));
        }
        if (bin2 + d >= 0 && bin2 + d < 512) {
          freqBuf[bin2 + d] = Math.round(135 * Math.exp(-d * d * 0.45));
        }
      }

      drawCanvases(timeBuf, freqBuf, sampleRate);
      setTelemetry({
        pitchHz: f0,
        note: frequencyToMusicalNote(f0),
        confidence: 0.96,
        rmsDb: -7.8,
        peakFreqHz: f0,
        sampleRate,
      });

      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div>
          <p className="text-xs font-mono text-cyan-400 tracking-wide">
            08 · Real-Time Microphone Oscilloscope & Pitch Estimator
          </p>
          <h2 className="text-2xl font-semibold text-slate-50 mt-1">
            Audio Live
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Stream live acoustic input from your microphone into a real-time Web Audio AnalyserNode to inspect waveforms, harmonic spectra, and autocorrelation pitch tracking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {status === 'live' || status === 'simulated' ? (
            <button
              type="button"
              onClick={stopLiveCapture}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-rose-500/20 text-rose-300 border border-rose-500/40 rounded-lg hover:bg-rose-500/30 cursor-pointer"
            >
              <MicOff className="w-3.5 h-3.5" />
              Stop Stream
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={startMicrophone}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 rounded-lg hover:bg-cyan-400 cursor-pointer"
              >
                <Mic className="w-3.5 h-3.5" />
                Enable Microphone
              </button>
              <button
                type="button"
                onClick={startSimulatedSweep}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-slate-900 text-slate-200 border border-slate-700 rounded-lg hover:border-violet-500/50 cursor-pointer"
              >
                <Radio className="w-3.5 h-3.5" />
                Simulated Mic Sweep
              </button>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-4 py-3 text-xs text-amber-200">
          {errorMsg}
        </div>
      )}

      {/* Telemetry Readouts */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
          <div className="text-xs text-slate-400">Input Stream State</div>
          <div className="text-sm font-mono font-semibold mt-1.5 flex items-center gap-2">
            {status === 'live' && (
              <>
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span className="text-emerald-300">Live Microphone</span>
              </>
            )}
            {status === 'simulated' && (
              <>
                <span className="w-2 h-2 rounded-full bg-violet-400" />
                <span className="text-violet-300">Simulated Sweep</span>
              </>
            )}
            {(status === 'idle' || status === 'error') && (
              <span className="text-slate-400">Standby</span>
            )}
          </div>
          <div className="text-xs font-mono text-slate-500 mt-1">
            fₛ = {telemetry.sampleRate} Hz
          </div>
        </div>

        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
          <div className="text-xs text-slate-400">Detected Pitch (Autocorr)</div>
          <div className="text-2xl font-mono font-semibold text-cyan-300 mt-1">
            {telemetry.pitchHz > 0 ? telemetry.pitchHz.toFixed(1) : '—'}{' '}
            <span className="text-xs text-slate-400">Hz</span>
          </div>
          <div className="text-xs font-mono text-slate-400 mt-1">
            Musical Note: {telemetry.note}
          </div>
        </div>

        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
          <div className="text-xs text-slate-400">Spectral Peak Bin</div>
          <div className="text-2xl font-mono font-semibold text-violet-300 mt-1">
            {telemetry.peakFreqHz > 0 ? telemetry.peakFreqHz.toFixed(1) : '—'}{' '}
            <span className="text-xs text-slate-400">Hz</span>
          </div>
          <div className="text-xs font-mono text-slate-400 mt-1">
            Confidence {(telemetry.confidence * 100).toFixed(0)}%
          </div>
        </div>

        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4">
          <div className="text-xs text-slate-400">Input RMS Level</div>
          <div className="text-2xl font-mono font-semibold text-slate-100 mt-1">
            {telemetry.rmsDb.toFixed(1)}{' '}
            <span className="text-xs text-slate-400">dBFS</span>
          </div>
          <div className="text-xs font-mono text-slate-500 mt-1">
            2048-point FFT frame
          </div>
        </div>
      </div>

      {/* Live Canvases */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-100">
              Real-Time Time-Domain Waveform
            </h3>
            <span className="text-xs font-mono text-slate-400">x(t)</span>
          </div>
          <canvas
            ref={waveCanvasRef}
            width={640}
            height={240}
            className="w-full h-56 rounded-lg border border-slate-800 bg-[#07090E]"
          />
        </div>

        <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-100">
              Real-Time Frequency Spectrum (0 – 4000 Hz)
            </h3>
            <span className="text-xs font-mono text-slate-400">|X(f)|</span>
          </div>
          <canvas
            ref={specCanvasRef}
            width={640}
            height={240}
            className="w-full h-56 rounded-lg border border-slate-800 bg-[#07090E]"
          />
        </div>
      </div>

      <FeatureOverview
        whatIsIt="A live acoustic oscilloscope, spectrum analyzer, and pitch detector powered by your microphone."
        howItWorks="With explicit microphone permission, captures audio frames via Web Audio AnalyserNode, computes real-time FFT magnitude bins, and runs autocorrelation pitch tracking."
        mathUsed="Autocorrelation R(τ) = Σ x[n]·x[n+τ] · Real-Time 2048-pt FFT · 20·log10(RMS)"
        realLife="Voice assistants, guitar tuners, hearing aids, and speech recognition front-ends."
      />
    </div>
  );
};
