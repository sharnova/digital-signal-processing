import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Download,
  FileAudio,
  Loader2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { FuturisticMic3D } from './FuturisticMic3D';
import { SectionVisualHeader } from './SectionVisualHeader';

export type RecordingStatus = 'Ready' | 'Recording' | 'Paused' | 'Completed';

export interface SelectedAudioPayload {
  id: string;
  name: string;
  source: 'recording' | 'upload';
  blob: Blob;
  url: string;
  duration: number;
  sizeBytes: number;
}

type ActiveAudioTrack = SelectedAudioPayload;

const MAX_UPLOAD_BYTES = 40 * 1024 * 1024; // 40 MB
const ALLOWED_MIME_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/x-mp3',
  'audio/x-mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/vnd.wave',
  'audio/webm',
  'video/webm',
  '',
]);

function formatTimer(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function formatDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Validate that a Blob/File actually decodes or loads as playable audio and extract its real duration */
async function probePlayableDuration(blob: Blob, url: string): Promise<number> {
  // 1. First try Web Audio API decodeAudioData for strict validity + exact duration
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      try {
        const ab = await blob.arrayBuffer();
        const decoded = await ctx.decodeAudioData(ab.slice(0));
        if (Number.isFinite(decoded.duration) && decoded.duration > 0) {
          return decoded.duration;
        }
      } finally {
        await ctx.close().catch(() => {});
      }
    }
  } catch {
    // Fall back to HTML5 Audio element metadata probe
  }

  // 2. Fallback HTML5 Audio element probe (handles Chromium MediaRecorder WebM Infinity duration)
  return new Promise<number>((resolve, reject) => {
    const probe = new Audio();
    probe.preload = 'metadata';

    const timeoutId = window.setTimeout(() => {
      cleanup();
      reject(new Error('Audio validation timed out.'));
    }, 6000);

    const cleanup = () => {
      window.clearTimeout(timeoutId);
      probe.onloadedmetadata = null;
      probe.ondurationchange = null;
      probe.ontimeupdate = null;
      probe.onerror = null;
      probe.src = '';
    };

    const resolveFiniteDuration = () => {
      if (Number.isFinite(probe.duration) && probe.duration > 0) {
        const dur = probe.duration;
        cleanup();
        resolve(dur);
        return true;
      }
      return false;
    };

    probe.onloadedmetadata = () => {
      if (resolveFiniteDuration()) return;
      if (probe.duration === Infinity) {
        // Trigger browser duration calculation on headerless MediaRecorder WebM recordings
        probe.ondurationchange = () => {
          resolveFiniteDuration();
        };
        probe.ontimeupdate = () => {
          resolveFiniteDuration();
        };
        try {
          probe.currentTime = 1e7;
        } catch {
          cleanup();
          resolve(0);
        }
      } else {
        cleanup();
        resolve(0);
      }
    };

    probe.onerror = () => {
      cleanup();
      reject(new Error('Audio file is corrupted or unreadable.'));
    };

    probe.src = url;
    probe.load();
  });
}

interface VoiceRecordingSectionProps {
  selectedAudio?: SelectedAudioPayload | null;
  onBackToTop?: () => void;
  onAnalyzeAudio?: (audio: SelectedAudioPayload) => void;
  onResetAudio?: () => void;
  onAudioChange?: (audio: SelectedAudioPayload | null) => void;
}

export const VoiceRecordingSection: React.FC<VoiceRecordingSectionProps> = ({
  selectedAudio = null,
  onBackToTop,
  onAnalyzeAudio,
  onResetAudio,
  onAudioChange,
}) => {
  // Core functional state (restored seamlessly when returning to Slide 1)
  const [status, setStatus] = useState<RecordingStatus>(
    selectedAudio ? 'Completed' : 'Ready'
  );
  const [activeTrack, setActiveTrack] = useState<ActiveAudioTrack | null>(
    selectedAudio
  );
  const [isRequestingPermission, setIsRequestingPermission] = useState(false);
  const [isValidatingFile, setIsValidatingFile] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [isDragOver, setIsDragOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [analyzedTrackId, setAnalyzedTrackId] = useState<string | null>(null);

  // Audio player state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [takeCounter, setTakeCounter] = useState(1);

  // Refs for microphone, MediaRecorder, Web Audio metering, and strict resource cleanup
  const mountedRef = useRef(true);
  const recordingLockRef = useRef(false);
  const audioLevelRef = useRef<number>(0);

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const recElapsedRef = useRef<number>(0);
  const recStartTickRef = useRef<number>(0);
  const meterCtxRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef<number>(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const activeUrlRef = useRef<string | null>(selectedAudio?.url ?? null);

  const isRecording = status === 'Recording';
  const isPaused = status === 'Paused';
  const isRecordingSessionActive = isRecording || isPaused;

  /** Immediately release all microphone hardware tracks, timers, and metering AudioContext */
  const releaseMicrophoneResources = useCallback(() => {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (meterRafRef.current) {
      window.cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = 0;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors during teardown
        }
      });
      mediaStreamRef.current = null;
    }
    if (meterCtxRef.current) {
      meterCtxRef.current.close().catch(() => {});
      meterCtxRef.current = null;
    }
    audioLevelRef.current = 0;
  }, []);

  /** Clean up every resource when the section closes or unmounts */
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      recordingLockRef.current = false;
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== 'inactive'
      ) {
        try {
          mediaRecorderRef.current.ondataavailable = null;
          mediaRecorderRef.current.onstop = null;
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore stop errors on unmount
        }
      }
      mediaRecorderRef.current = null;
      releaseMicrophoneResources();
      // Do NOT revoke activeUrlRef on slide unmount so Slides 2–4 keep playing the audio cleanly
    };
  }, [releaseMicrophoneResources]);

  /** Replace the current playable track cleanly and revoke any previous object URL */
  const setPlayableTrack = useCallback(
    (next: ActiveAudioTrack | null) => {
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current.currentTime = 0;
      }
      setIsPlaying(false);
      setCurrentTime(0);

      if (activeUrlRef.current && activeUrlRef.current !== next?.url) {
        URL.revokeObjectURL(activeUrlRef.current);
      }
      activeUrlRef.current = next?.url ?? null;
      setActiveTrack(next);
      onAudioChange?.(next);
    },
    [onAudioChange]
  );

  /** Smooth 60fps progress bar animation & subtle 3D mic pulse during playback */
  useEffect(() => {
    if (!isPlaying) {
      if (!isRecording) audioLevelRef.current = 0;
      return;
    }

    let rafId = 0;
    const syncPlayback = (now: number) => {
      const audioEl = audioElRef.current;
      if (audioEl && !audioEl.paused) {
        setCurrentTime(audioEl.currentTime);
        // Gentle reactive glow pulse for the 3D microphone while audio plays
        audioLevelRef.current =
          0.32 + 0.16 * Math.abs(Math.sin(now * 0.006)) + 0.1 * Math.abs(Math.cos(now * 0.011));
      }
      rafId = window.requestAnimationFrame(syncPlayback);
    };

    rafId = window.requestAnimationFrame(syncPlayback);
    return () => {
      window.cancelAnimationFrame(rafId);
      if (!isRecording) audioLevelRef.current = 0;
    };
  }, [isPlaying, isRecording]);

  /** STEP 1: Start Real Microphone Recording (with permission delay handling & duplicate lock) */
  const handleStartRecording = async () => {
    // Prevent multiple simultaneous recordings or double-clicks during permission prompt
    if (recordingLockRef.current || isRecordingSessionActive || isRequestingPermission) {
      return;
    }

    setErrorMsg(null);

    // Pause any playing audio before starting a microphone recording
    if (audioElRef.current && !audioElRef.current.paused) {
      audioElRef.current.pause();
      setIsPlaying(false);
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setErrorMsg(
        'Microphone recording is not supported in this browser. Please upload an MP3 or WAV audio file instead.'
      );
      return;
    }

    if (typeof MediaRecorder === 'undefined') {
      setErrorMsg(
        'MediaRecorder is unavailable in this browser. Please try a modern browser or upload an MP3/WAV file.'
      );
      return;
    }

    recordingLockRef.current = true;
    setIsRequestingPermission(true);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      // Handle edge case where component unmounted during a delayed permission prompt
      if (!mountedRef.current) {
        stream.getTracks().forEach((tr) => tr.stop());
        recordingLockRef.current = false;
        return;
      }

      mediaStreamRef.current = stream;

      // Live audio amplitude metering for the glowing 3D microphone illustration
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          meterCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.8;
          src.connect(analyser);

          const buf = new Uint8Array(analyser.frequencyBinCount);
          const sampleLevel = () => {
            if (!mountedRef.current || !meterCtxRef.current) return;
            if (mediaRecorderRef.current?.state === 'recording') {
              analyser.getByteTimeDomainData(buf);
              let sumSq = 0;
              for (let i = 0; i < buf.length; i++) {
                const v = (buf[i] - 128) / 128;
                sumSq += v * v;
              }
              audioLevelRef.current = Math.min(
                1,
                Math.sqrt(sumSq / buf.length) * 3.4
              );
            } else {
              audioLevelRef.current = 0;
            }
            meterRafRef.current = window.requestAnimationFrame(sampleLevel);
          };
          meterRafRef.current = window.requestAnimationFrame(sampleLevel);
        }
      } catch {
        // Metering is visual-only; recording still proceeds cleanly if AudioContext fails
      }

      const preferredMimes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const chosenMime = preferredMimes.find((m) =>
        MediaRecorder.isTypeSupported(m)
      );

      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onerror = () => {
        releaseMicrophoneResources();
        mediaRecorderRef.current = null;
        recordingLockRef.current = false;
        if (mountedRef.current) {
          setStatus(activeTrack ? 'Completed' : 'Ready');
          setErrorMsg('An unexpected recording error occurred. Please try recording again.');
        }
      };

      recorder.onstop = () => {
        const recordedMime = recorder.mimeType || 'audio/webm';
        const recordedBlob = new Blob(chunksRef.current, { type: recordedMime });
        const recordedDur = Math.max(0.1, recElapsedRef.current);

        releaseMicrophoneResources();
        mediaRecorderRef.current = null;
        recordingLockRef.current = false;

        if (!mountedRef.current) return;

        if (recordedBlob.size === 0) {
          setStatus(activeTrack ? 'Completed' : 'Ready');
          setErrorMsg('No audio data was captured. Please check your microphone input and try again.');
          return;
        }

        const ext = recordedMime.includes('mp4')
          ? 'm4a'
          : recordedMime.includes('ogg')
            ? 'ogg'
            : 'webm';
        const clipUrl = URL.createObjectURL(recordedBlob);
        const takeNum = takeCounter;
        setTakeCounter((n) => n + 1);

        // Immediately save as a playable recording & refine exact duration asynchronously
        const trackId = `rec-${Date.now()}`;
        setAnalyzedTrackId(null);
        setPlayableTrack({
          id: trackId,
          name: `Voice Recording ${String(takeNum).padStart(2, '0')}.${ext}`,
          source: 'recording',
          blob: recordedBlob,
          url: clipUrl,
          duration: recordedDur,
          sizeBytes: recordedBlob.size,
        });
        setStatus('Completed');

        void probePlayableDuration(recordedBlob, clipUrl)
          .then((exactDur) => {
            if (mountedRef.current && Number.isFinite(exactDur) && exactDur > 0) {
              setActiveTrack((prev) =>
                prev && prev.id === trackId ? { ...prev, duration: exactDur } : prev
              );
            }
          })
          .catch(() => {
            // Keep accurate timer duration if browser cannot decode the WebM container metadata
          });
      };

      mediaRecorderRef.current = recorder;
      recorder.start(150);

      recElapsedRef.current = 0;
      recStartTickRef.current = performance.now();
      setRecordingSeconds(0);
      setIsRequestingPermission(false);
      setStatus('Recording');

      recTimerRef.current = window.setInterval(() => {
        const total =
          recElapsedRef.current + (performance.now() - recStartTickRef.current) / 1000;
        setRecordingSeconds(total);
      }, 100);
    } catch (err) {
      releaseMicrophoneResources();
      recordingLockRef.current = false;
      if (!mountedRef.current) return;

      setIsRequestingPermission(false);
      if (err instanceof Error && err.name === 'NotAllowedError') {
        setErrorMsg(
          'Microphone permission was denied. Please allow microphone access in your browser settings, or upload an MP3, WAV, or WebM file.'
        );
      } else if (err instanceof Error && err.name === 'NotFoundError') {
        setErrorMsg(
          'No microphone was detected on this device. Please connect a microphone or upload an MP3, WAV, or WebM file.'
        );
      } else {
        setErrorMsg(
          'Unable to start microphone recording. Make sure no other app is locking the microphone and try again.'
        );
      }
    }
  };

  /** STEP 2: Pause & Resume Recording while preserving all captured audio chunks */
  const handleTogglePauseResume = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || !isRecordingSessionActive) return;

    setErrorMsg(null);

    if (status === 'Recording' && recorder.state === 'recording') {
      try {
        recorder.pause();
        recElapsedRef.current += (performance.now() - recStartTickRef.current) / 1000;
        setRecordingSeconds(recElapsedRef.current);
        if (recTimerRef.current !== null) {
          window.clearInterval(recTimerRef.current);
          recTimerRef.current = null;
        }
        audioLevelRef.current = 0;
        setStatus('Paused');
      } catch {
        setErrorMsg('Pause is not supported by this browser recorder. Use Stop to save your recording.');
      }
    } else if (status === 'Paused' && recorder.state === 'paused') {
      try {
        recorder.resume();
        recStartTickRef.current = performance.now();
        recTimerRef.current = window.setInterval(() => {
          const total =
            recElapsedRef.current + (performance.now() - recStartTickRef.current) / 1000;
          setRecordingSeconds(total);
        }, 100);
        setStatus('Recording');
      } catch {
        setErrorMsg('Unable to resume recording. Please stop and save the current recording.');
      }
    }
  };

  /** STEP 3: Stop Recording, save as playable audio, and release microphone resources */
  const handleStopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || !isRecordingSessionActive) return;

    if (status === 'Recording') {
      recElapsedRef.current += (performance.now() - recStartTickRef.current) / 1000;
      setRecordingSeconds(recElapsedRef.current);
    }

    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }

    if (recorder.state !== 'inactive') {
      recorder.stop();
    } else {
      releaseMicrophoneResources();
      recordingLockRef.current = false;
    }
  };

  /** AUDIO UPLOAD: Validate MP3, WAV & WEBM files (including downloaded Voice Recorder files) */
  const handleUploadFile = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;

    if (isRecordingSessionActive || isRequestingPermission) {
      setErrorMsg('Please stop your current recording before uploading an audio file.');
      return;
    }

    const file = fileList[0];
    setErrorMsg(null);

    const fileName = file.name || '';
    const isWebmExt = /\.webm$/i.test(fileName);
    const hasValidExt = /\.(mp3|wav|webm)$/i.test(fileName);
    const baseMime = (file.type || '').toLowerCase().split(';')[0].trim();
    const hasAllowedMime =
      ALLOWED_MIME_TYPES.has(baseMime) &&
      (baseMime !== 'video/webm' || isWebmExt);

    if (!hasValidExt || !hasAllowedMime) {
      setErrorMsg(
        `Unsupported file "${fileName}". Please upload a valid MP3 (.mp3), WAV (.wav), or WebM (.webm) audio file.`
      );
      return;
    }

    if (file.size === 0) {
      setErrorMsg(
        `"${fileName}" is empty (0 bytes). Please choose a valid MP3, WAV, or WebM audio file.`
      );
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      setErrorMsg(
        `"${fileName}" (${formatFileSize(file.size)}) exceeds the 40 MB upload limit. Please select a smaller MP3, WAV, or WebM file.`
      );
      return;
    }

    setIsValidatingFile(true);
    const objectUrl = URL.createObjectURL(file);

    try {
      const duration = await probePlayableDuration(file, objectUrl);

      if (!mountedRef.current) {
        URL.revokeObjectURL(objectUrl);
        return;
      }

      if (!Number.isFinite(duration) || duration <= 0) {
        URL.revokeObjectURL(objectUrl);
        setErrorMsg(
          `"${fileName}" does not contain playable audio. Please select a valid MP3, WAV, or WebM file.`
        );
        setIsValidatingFile(false);
        return;
      }

      setRecordingSeconds(0);
      setAnalyzedTrackId(null);
      setPlayableTrack({
        id: `upload-${Date.now()}`,
        name: fileName,
        source: 'upload',
        blob: file,
        url: objectUrl,
        duration,
        sizeBytes: file.size,
      });
      setStatus('Completed');
    } catch {
      URL.revokeObjectURL(objectUrl);
      if (mountedRef.current) {
        setErrorMsg(
          `"${fileName}" appears to be corrupted or unreadable. Please upload a valid MP3, WAV, or WebM file.`
        );
      }
    } finally {
      if (mountedRef.current) {
        setIsValidatingFile(false);
      }
    }
  };

  /** AUDIO PLAYER: Play / Pause */
  const handlePlay = async () => {
    const audioEl = audioElRef.current;
    if (!audioEl || !activeTrack || isRecordingSessionActive) return;

    setErrorMsg(null);
    try {
      const effectiveDuration =
        Number.isFinite(audioEl.duration) && audioEl.duration > 0
          ? audioEl.duration
          : activeTrack.duration;
      if (
        effectiveDuration > 0 &&
        audioEl.currentTime >= effectiveDuration - 0.05
      ) {
        audioEl.currentTime = 0;
        setCurrentTime(0);
      }
      await audioEl.play();
      setIsPlaying(true);
    } catch {
      setErrorMsg('Audio playback could not start. Please click Play again.');
    }
  };

  const handlePausePlayback = () => {
    const audioEl = audioElRef.current;
    if (!audioEl) return;
    audioEl.pause();
    setIsPlaying(false);
  };

  /** AUDIO PLAYER: Replay from 00:00 */
  const handleReplay = async () => {
    const audioEl = audioElRef.current;
    if (!audioEl || !activeTrack || isRecordingSessionActive) return;

    setErrorMsg(null);
    try {
      audioEl.currentTime = 0;
      setCurrentTime(0);
      await audioEl.play();
      setIsPlaying(true);
    } catch {
      setErrorMsg('Unable to replay this audio track.');
    }
  };

  /** AUDIO PLAYER: Scrub along the playback progress bar */
  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const audioEl = audioElRef.current;
    if (!audioEl || !activeTrack) return;
    const nextTime = Number(e.target.value);
    if (Number.isFinite(nextTime)) {
      audioEl.currentTime = nextTime;
      setCurrentTime(nextTime);
    }
  };

  /** RESET AUDIO: Clear current recording or uploaded file and reset to Ready */
  const handleResetAudio = () => {
    if (isRecordingSessionActive) {
      handleStopRecording();
    }
    setPlayableTrack(null);
    setRecordingSeconds(0);
    setAnalyzedTrackId(null);
    setErrorMsg(null);
    setStatus('Ready');
    onResetAudio?.();
  };

  /** Pass the actual selected audio (recording or upload) to the Waveform Visualization stage */
  const handleAnalyzeMyVoice = () => {
    if (!activeTrack || isRecordingSessionActive) return;
    setAnalyzedTrackId(activeTrack.id);
    onAnalyzeAudio?.(activeTrack);
  };

  const totalDuration = activeTrack?.duration ?? 0;
  const progressPercent =
    totalDuration > 0 ? Math.min(100, Math.max(0, (currentTime / totalDuration) * 100)) : 0;

  const statusToneClass =
    status === 'Recording'
      ? 'border-amber-300/65 bg-amber-500/15 text-[#ffe69c]'
      : status === 'Paused'
        ? 'border-violet-400/60 bg-violet-500/15 text-violet-200'
        : status === 'Completed'
          ? 'border-sky-400/65 bg-sky-500/15 text-sky-100'
          : 'border-blue-400/35 bg-blue-950/60 text-slate-200';

  return (
    <section
      id="voice-recording-section"
      aria-labelledby="voice-recording-heading"
      className="relative z-20 w-full pt-6 pb-28 sm:pt-8 sm:pb-32"
    >
      {/* Topic-Specific Acoustic Studio Atmospheric Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="absolute top-6 left-[8%] w-[42vw] h-[44vh] rounded-full bg-[radial-gradient(circle,rgba(56,189,248,0.22)_0%,rgba(37,99,235,0.1)_46%,transparent_72%)]" />
        <div className="absolute bottom-8 right-[8%] w-[42vw] h-[44vh] rounded-full bg-[radial-gradient(circle,rgba(139,92,246,0.2)_0%,rgba(56,189,248,0.08)_48%,transparent_72%)]" />
      </div>

      <div className="relative z-10 max-w-[1260px] mx-auto px-5 sm:px-8">
        {/* Animated Topic-Visual Section Header + Live Status Indicator */}
        <SectionVisualHeader
          badgeLabel="Voice Studio"
          categoryLabel="Audio Studio Input"
          headingId="voice-recording-heading"
          title="Voice Recording & Upload"
          description="Record your voice directly with your device microphone or upload an MP3, WAV, or WebM audio file, then listen back and step straight into signal analysis."
          topic="voice"
          rightSlot={
            <>
              <div
                role="status"
                aria-live="polite"
                className={`inline-flex items-center gap-2.5 px-4 py-2 rounded-full border text-xs font-mono tracking-wider uppercase transition-colors ${statusToneClass}`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    status === 'Recording'
                      ? 'bg-[#55E6FF] animate-pulse shadow-[0_0_10px_rgba(85,230,255,0.95)]'
                      : status === 'Paused'
                        ? 'bg-violet-300'
                        : status === 'Completed'
                          ? 'bg-sky-300 shadow-[0_0_8px_rgba(56,189,248,0.85)]'
                          : 'bg-slate-400'
                  }`}
                />
                <span>
                  {isRequestingPermission ? 'Requesting Mic...' : status}
                </span>
              </div>

              {onBackToTop && (
                <button
                  type="button"
                  onClick={onBackToTop}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs sm:text-sm font-medium btn-blue-pill cursor-pointer whitespace-nowrap"
                >
                  <ArrowUp className="w-3.5 h-3.5 text-[#55E6FF]" />
                  <span>Home</span>
                </button>
              )}
            </>
          }
        />

        {/* Validation & Permission Error Banner */}
        <AnimatePresence>
          {errorMsg && (
            <motion.div
              role="alert"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="mb-6 rounded-2xl border border-rose-400/45 bg-rose-950/55 px-4 py-3.5 text-sm text-rose-100 flex items-start sm:items-center justify-between gap-4"
            >
              <div className="flex items-start sm:items-center gap-2.5">
                <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5 sm:mt-0" />
                <span>{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-xs font-medium text-rose-200 hover:text-white underline cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Clean 2-Column Glassmorphism Studio Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-7 items-stretch">
          {/* =================================================================
              LEFT CARD: Glowing 3D Microphone & Step 1 / 2 / 3 Recording Controls
             ================================================================= */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.15 }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-6 ref-glass-card rounded-3xl p-5 sm:p-7 flex flex-col justify-between overflow-hidden"
          >
            {/* Card Header + Live Recording Timer */}
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-sky-300/90">
                  Live Microphone Capture
                </p>
                <h3 className="mt-0.5 text-lg sm:text-xl font-semibold text-white">
                  Voice Recorder
                </h3>
              </div>

              <div className="text-right">
                <div
                  aria-label="Recording timer"
                  className="font-mono text-2xl sm:text-[26px] font-medium tracking-wider text-white tabular-nums"
                >
                  {formatTimer(recordingSeconds)}
                </div>
                <p
                  className={`text-[11px] font-mono uppercase tracking-[0.18em] mt-0.5 ${
                    isRequestingPermission
                      ? 'text-sky-300'
                      : status === 'Recording'
                        ? 'text-[#ffd373]'
                        : status === 'Paused'
                          ? 'text-violet-300'
                          : status === 'Completed'
                            ? 'text-sky-300'
                            : 'text-slate-400'
                  }`}
                >
                  {isRequestingPermission ? 'Requesting Mic' : status}
                </p>
              </div>
            </div>

            {/* Centerpiece: Beautiful Glowing 3D Microphone Illustration */}
            <div className="relative my-4 w-full h-[270px] sm:h-[305px] flex items-center justify-center">
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute w-[250px] h-[250px] rounded-full transition-all duration-500 ${
                  isRecording
                    ? 'bg-[radial-gradient(circle,rgba(246,204,104,0.3)_0%,rgba(56,189,248,0.2)_46%,transparent_72%)] scale-110'
                    : isPaused
                      ? 'bg-[radial-gradient(circle,rgba(168,85,247,0.26)_0%,rgba(37,99,235,0.16)_46%,transparent_72%)] scale-100'
                      : 'bg-[radial-gradient(circle,rgba(56,189,248,0.24)_0%,rgba(139,92,246,0.15)_48%,transparent_72%)] scale-100'
                }`}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute w-[238px] h-[238px] rounded-full border border-sky-400/15"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute w-[186px] h-[186px] rounded-full border border-amber-300/15"
              />

              <FuturisticMic3D
                audioLevelRef={audioLevelRef}
                isRecording={isRecording}
                isPlaying={isPlaying}
              />
            </div>

            {/* Step 1 / Step 2 / Step 3 Recording Controls */}
            <div className="pt-2 space-y-3">
              <div className="flex flex-wrap items-center justify-center gap-3">
                {!isRecordingSessionActive ? (
                  <button
                    type="button"
                    disabled={isRequestingPermission || isValidatingFile}
                    onClick={() => void handleStartRecording()}
                    className="w-full sm:w-auto min-h-[48px] inline-flex items-center justify-center gap-2.5 px-7 py-2.5 rounded-full text-sm font-semibold btn-gold-pill cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {isRequestingPermission ? (
                      <>
                        <Loader2 className="w-4 h-4 text-slate-950 animate-spin" />
                        <span>Requesting Microphone…</span>
                      </>
                    ) : (
                      <>
                        <Mic className="w-4 h-4 text-slate-950" />
                        <span>Start Recording</span>
                      </>
                    )}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleTogglePauseResume}
                      className="flex-1 sm:flex-initial min-h-[48px] inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full text-sm font-medium btn-blue-pill cursor-pointer"
                    >
                      {isPaused ? (
                        <>
                          <Play className="w-4 h-4 text-sky-300" />
                          <span>Resume</span>
                        </>
                      ) : (
                        <>
                          <Pause className="w-4 h-4 text-sky-300" />
                          <span>Pause</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleStopRecording}
                      className="flex-1 sm:flex-initial min-h-[48px] inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full text-sm font-semibold btn-gold-pill cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-slate-950 text-slate-950" />
                      <span>Stop Recording</span>
                    </button>
                  </>
                )}
              </div>

              <p className="text-center text-xs text-slate-400">
                {isRecording
                  ? 'Microphone is actively recording. Pause anytime or press Stop Recording to save.'
                  : isPaused
                    ? 'Your recording is paused and preserved. Press Resume to continue or Stop Recording to finish.'
                    : 'Click Start Recording to grant microphone permission and capture your voice.'}
              </p>
            </div>
          </motion.div>

          {/* =================================================================
              RIGHT COLUMN: Audio Upload Card (MP3 / WAV) + Audio Player Card
             ================================================================= */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.15 }}
            transition={{ duration: 0.6, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-6 flex flex-col gap-6"
          >
            {/* Card 1: Audio Upload (MP3, WAV & WEBM with Validation) */}
            <div className="ref-glass-card rounded-3xl p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3 mb-4">
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-violet-300/90">
                    Device Audio Import
                  </p>
                  <h3 className="mt-0.5 text-lg sm:text-xl font-semibold text-white">
                    Upload Audio
                  </h3>
                </div>
                <span className="font-mono text-[11px] text-sky-200/85">
                  MP3, WAV &amp; WEBM SUPPORTED
                </span>
              </div>

              {/* Hidden file input supporting laptop & mobile device audio pickers */}
              <input
                ref={fileInputRef}
                type="file"
                accept=".mp3,.wav,.webm,audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/wave,audio/webm,video/webm"
                className="sr-only"
                onChange={(e) => {
                  void handleUploadFile(e.target.files);
                  e.target.value = '';
                }}
              />

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isRecordingSessionActive) setIsDragOver(true);
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragOver(false);
                  void handleUploadFile(e.dataTransfer.files);
                }}
                className={`rounded-2xl border border-dashed px-5 py-7 text-center transition-all duration-300 ${
                  isDragOver
                    ? 'border-[#ffd373] bg-sky-500/15 shadow-[0_0_32px_-6px_rgba(246,204,104,0.55)]'
                    : 'border-sky-400/35 bg-[#040a1e]/75 hover:border-sky-300/70'
                }`}
              >
                <div className="mx-auto mb-3 h-12 w-12 rounded-2xl border border-sky-400/35 bg-gradient-to-b from-sky-500/20 to-violet-500/20 flex items-center justify-center shadow-[0_0_24px_-4px_rgba(56,189,248,0.5)]">
                  {isValidatingFile ? (
                    <Loader2 className="w-5 h-5 text-sky-200 animate-spin" />
                  ) : (
                    <Upload className="w-5 h-5 text-sky-200" />
                  )}
                </div>

                <p className="text-sm sm:text-[15px] font-medium text-white">
                  {isValidatingFile
                    ? 'Validating audio file…'
                    : isDragOver
                      ? 'Drop your MP3, WAV, or WebM file here'
                      : 'Drag & drop an MP3, WAV, or WebM file here'}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Select an audio file from your laptop or mobile device (max 40 MB)
                </p>

                <div className="mt-4 flex justify-center">
                  <button
                    type="button"
                    disabled={isRecordingSessionActive || isRequestingPermission || isValidatingFile}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 px-6 py-2 rounded-full text-sm font-medium btn-blue-pill cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <FileAudio className="w-4 h-4 text-sky-300" />
                    <span>Upload Audio</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Card 2: Audio Player & Remove Audio Controls */}
            <div className="ref-glass-card rounded-3xl p-5 sm:p-6 flex-1 flex flex-col justify-between">
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="min-w-0">
                  <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-amber-300/90">
                    Audio Player
                  </p>
                  <h3 className="mt-0.5 text-lg font-semibold text-white truncate">
                    {activeTrack ? activeTrack.name : 'No Audio Selected'}
                  </h3>
                </div>

                {activeTrack && (
                  <span className="shrink-0 inline-flex items-center gap-1.5 text-[11px] font-mono text-sky-200">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#ffd373]" />
                    <span>Completed</span>
                  </span>
                )}
              </div>

              {/* Hidden HTML5 Audio Element */}
              <audio
                ref={audioElRef}
                src={activeTrack?.url}
                preload="metadata"
                onLoadedMetadata={(e) => {
                  const dur = e.currentTarget.duration;
                  if (activeTrack && Number.isFinite(dur) && dur > 0) {
                    setActiveTrack((prev) =>
                      prev && prev.id === activeTrack.id ? { ...prev, duration: dur } : prev
                    );
                  }
                }}
                onTimeUpdate={(e) => {
                  setCurrentTime(e.currentTarget.currentTime);
                }}
                onEnded={() => {
                  setIsPlaying(false);
                  setCurrentTime(totalDuration);
                  audioLevelRef.current = 0;
                }}
                onError={() => {
                  if (!activeTrack) return;
                  setIsPlaying(false);
                  setErrorMsg('Unable to play this audio file in the browser.');
                }}
              />

              {activeTrack ? (
                <div className="space-y-5">
                  {/* Audio Details: Filename, Duration and File Size */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-2xl border border-blue-400/15 bg-[#03081a]/65 px-3.5 py-2.5 text-xs font-mono">
                    <div className="min-w-0">
                      <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                        Filename
                      </span>
                      <strong
                        title={activeTrack.name}
                        className="block truncate text-white font-medium mt-0.5"
                      >
                        {activeTrack.name}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                        Duration
                      </span>
                      <strong className="block text-sky-200 font-medium mt-0.5 tabular-nums">
                        {formatDuration(totalDuration)}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                        File Size
                      </span>
                      <strong className="block text-sky-200 font-medium mt-0.5 tabular-nums">
                        {formatFileSize(activeTrack.sizeBytes)}
                      </strong>
                    </div>
                  </div>

                  {/* Luminous Interactive Playback Progress Bar */}
                  <div className="rounded-2xl border border-blue-400/20 bg-[#03081a]/80 px-4 py-3.5 space-y-2">
                    <div className="relative h-6 flex items-center">
                      {/* Track Base */}
                      <div className="w-full h-2 rounded-full bg-blue-950/90 border border-blue-400/20 overflow-hidden">
                        <div
                          style={{ width: `${progressPercent}%` }}
                          className="h-full rounded-full bg-gradient-to-r from-sky-400 via-violet-400 to-[#ffd373] shadow-[0_0_12px_rgba(56,189,248,0.85)] transition-[width] duration-75"
                        />
                      </div>

                      {/* Glowing Scrubber Handle */}
                      <div
                        aria-hidden="true"
                        style={{ left: `calc(${progressPercent}% - 7px)` }}
                        className="pointer-events-none absolute top-1/2 -translate-y-1/2 h-3.5 w-3.5 rounded-full bg-[#fff5d1] border-2 border-sky-400 shadow-[0_0_12px_rgba(255,211,115,0.95)]"
                      />

                      {/* Accessible Range Slider Overlay for Smooth Seeking */}
                      <input
                        type="range"
                        aria-label="Audio playback progress"
                        min={0}
                        max={totalDuration > 0 ? totalDuration : 1}
                        step={0.05}
                        value={Math.min(currentTime, totalDuration > 0 ? totalDuration : 1)}
                        onChange={handleSeek}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      />
                    </div>

                    <div className="flex items-center justify-between font-mono text-xs text-slate-300">
                      <span className="tabular-nums">{formatDuration(currentTime)}</span>
                      <span className="text-[11px] text-slate-400">
                        {isPlaying ? 'Playing' : 'Playback Progress'}
                      </span>
                      <span className="tabular-nums">{formatDuration(totalDuration)}</span>
                    </div>
                  </div>

                  {/* Explicit Play, Pause, Replay, Download & Remove Audio Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={isPlaying || isRecordingSessionActive}
                        onClick={() => void handlePlay()}
                        className="min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2 rounded-full text-sm font-semibold btn-gold-pill cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Play className="w-3.5 h-3.5 fill-slate-950 text-slate-950" />
                        <span>Play</span>
                      </button>

                      <button
                        type="button"
                        disabled={!isPlaying}
                        onClick={handlePausePlayback}
                        className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full text-sm font-medium btn-blue-pill cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <Pause className="w-3.5 h-3.5 text-sky-300" />
                        <span>Pause</span>
                      </button>

                      <button
                        type="button"
                        disabled={isRecordingSessionActive}
                        onClick={() => void handleReplay()}
                        className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full text-sm font-medium btn-gold-outline-pill cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-[#f6d37c]" />
                        <span>Replay</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <a
                        href={activeTrack.url}
                        download={activeTrack.name}
                        aria-label="Download audio file"
                        className="h-[42px] w-[42px] rounded-full border border-blue-400/30 bg-[#071029]/80 text-sky-200 hover:border-sky-300/70 hover:text-white inline-flex items-center justify-center transition-colors"
                      >
                        <Download className="w-4 h-4" />
                      </a>

                      <button
                        type="button"
                        disabled={isRecordingSessionActive}
                        onClick={handleResetAudio}
                        className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full border border-rose-400/35 bg-rose-950/35 text-xs sm:text-sm font-medium text-rose-200 hover:border-rose-300/75 hover:bg-rose-950/60 hover:text-white transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Reset Audio</span>
                      </button>
                    </div>
                  </div>

                  {/* Primary Next-Stage Action: Analyze My Voice -> Pass Audio to Waveform Visualization */}
                  <div className="pt-3 border-t border-blue-400/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <button
                      type="button"
                      disabled={isRecordingSessionActive}
                      onClick={handleAnalyzeMyVoice}
                      className="w-full sm:w-auto min-h-[46px] inline-flex items-center justify-center gap-2.5 px-6 py-2.5 rounded-full text-sm font-semibold btn-gold-pill cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <Sparkles className="w-4 h-4 text-slate-950" />
                      <span>Analyze My Voice</span>
                      <ArrowRight className="w-4 h-4 text-slate-950" />
                    </button>

                    {analyzedTrackId === activeTrack.id && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-mono text-sky-200">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#ffd373] shrink-0" />
                        <span>Audio ready for Waveform Visualization</span>
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex-1 rounded-2xl border border-blue-400/15 bg-[#03081a]/65 px-5 py-8 flex flex-col items-center justify-center text-center">
                  <Volume2 className="w-7 h-7 text-sky-400/65 mb-2.5" />
                  <p className="text-sm text-slate-200/90 font-medium">
                    Ready for your voice recording or audio upload.
                  </p>
                  <p className="mt-1 text-xs text-slate-400 max-w-sm">
                    Record using your microphone on the left or upload an MP3, WAV, or WebM
                    file above to enable Play, Pause, Replay, and playback progress controls.
                  </p>
                </div>
              )}
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
};
