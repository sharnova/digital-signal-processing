export type WaveformType =
  | 'sine'
  | 'square'
  | 'triangle'
  | 'sawtooth'
  | 'fourier-square'
  | 'composite';

export type WindowFunctionType = 'hann' | 'hamming' | 'blackman' | 'rectangular';

export type FilterType = 'lowpass' | 'highpass' | 'bandpass' | 'bandstop';

export interface SignalParams {
  waveform: WaveformType;
  amplitude: number; // 0.1 to 2.0
  frequency: number; // Hz
  phaseDeg: number; // degrees (-180 to 180)
  sampleRate: number; // Hz (e.g. 1000 to 44100)
  durationSec: number;
  harmonicsCount: number; // for fourier-square
  secondaryFreq: number; // for composite
  secondaryAmp: number; // for composite
}

export interface FFTBin {
  index: number;
  frequency: number;
  magnitude: number;
  magnitudeDb: number;
  phaseRad: number;
  real: number;
  imag: number;
}

export interface HarmonicComponent {
  order: number;
  frequency: number;
  amplitude: number;
  relativePercent: number;
  phaseDeg: number;
}

export interface FFTResult {
  fftSize: number;
  sampleRate: number;
  binResolution: number;
  bins: FFTBin[];
  dominantFrequency: number;
  dominantMagnitude: number;
  thdPercent: number;
  spectralCentroidHz: number;
  harmonics: HarmonicComponent[];
}

export interface FilterParams {
  type: FilterType;
  cutoffHz: number;
  cutoffHighHz: number; // used for bandpass / bandstop bounds
  qFactor: number;
  order: 2 | 4;
}

export interface FrequencyResponsePoint {
  frequency: number;
  magnitudeLinear: number;
  magnitudeDb: number;
  phaseDeg: number;
}

export interface SignalMetrics {
  sampleCount: number;
  rms: number;
  peak: number;
  peakToPeak: number;
  crestFactor: number;
  zeroCrossingRate: number;
  dominantFrequencyHz: number;
  spectralCentroidHz: number;
  thdPercent: number;
}

export interface DoctorComparisonResult {
  sourceName: string;
  sampleRate: number;
  clean: Float32Array;
  noisy: Float32Array;
  filtered: Float32Array;
  noisySnrDb: number;
  filteredSnrDb: number;
  snrGainDb: number;
  noisyRmse: number;
  filteredRmse: number;
  cleanMetrics: SignalMetrics;
  noisyMetrics: SignalMetrics;
  filteredMetrics: SignalMetrics;
}

export type DSPNodeType =
  | 'generator'
  | 'noise'
  | 'filter'
  | 'quantizer'
  | 'gain'
  | 'fft'
  | 'output';

export interface DSPNode {
  id: string;
  type: DSPNodeType;
  label: string;
  enabled: boolean;
  config: Record<string, number | string | boolean>;
}

export interface TutorContextSnapshot {
  activeWorkspace: string;
  signalParams: SignalParams;
  nyquistHz: number;
  isAliased: boolean;
  aliasFreqHz: number;
  dominantFreqHz: number;
  thdPercent: number;
  filterParams: FilterParams;
  doctorSummary?: {
    sourceName: string;
    noisySnrDb: number;
    filteredSnrDb: number;
    snrGainDb: number;
  };
}
