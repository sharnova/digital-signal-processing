import React, { useMemo, useState } from 'react';
import {
  ArrowUp,
  ArrowDown,
  Plus,
  Trash2,
  Volume2,
  Square as StopIcon,
  Sparkles,
} from 'lucide-react';
import type { DSPNode, FilterType, SignalParams, WaveformType } from '../dsp/types';
import { addControlledNoise, generateSignalBuffer } from '../dsp/signalGenerator';
import { applyFilter } from '../dsp/filters';
import { computeFFT } from '../dsp/fft';
import { computeRMS, computeSNR } from '../dsp/metrics';
import { playFloat32Buffer, stopAudioPlayback } from '../dsp/audioEngine';
import { SciChart } from './SciChart';
import { FeatureOverview } from './FeatureOverview';

interface DSPChainBuilderProps {
  studioParams: SignalParams;
  onAskTutor: (prompt: string) => void;
}

const INITIAL_NODES: DSPNode[] = [
  {
    id: 'node-gen',
    type: 'generator',
    label: 'Signal Generator',
    enabled: true,
    config: { waveform: 'sine', frequency: 240, amplitude: 1.0 },
  },
  {
    id: 'node-noise',
    type: 'noise',
    label: 'Noise Injector',
    enabled: true,
    config: { sigma: 0.2, hum60: 0.15, hfAmp: 0.25, hfFreq: 2200 },
  },
  {
    id: 'node-filter',
    type: 'filter',
    label: 'Digital Filter',
    enabled: true,
    config: { filterType: 'lowpass', cutoffHz: 900, qFactor: 0.71 },
  },
  {
    id: 'node-gain',
    type: 'gain',
    label: 'Gain & Limiter',
    enabled: true,
    config: { gain: 1.0 },
  },
  {
    id: 'node-fft',
    type: 'fft',
    label: 'FFT Spectrum Probe',
    enabled: true,
    config: { fftSize: 1024 },
  },
  {
    id: 'node-out',
    type: 'output',
    label: 'Output Scope & DAC',
    enabled: true,
    config: {},
  },
];

export const DSPChainBuilder: React.FC<DSPChainBuilderProps> = ({
  studioParams,
  onAskTutor,
}) => {
  const sampleRate = 8000;
  const [nodes, setNodes] = useState<DSPNode[]>(INITIAL_NODES);
  const [selectedId, setSelectedId] = useState<string>('node-filter');
  const [isPlaying, setIsPlaying] = useState(false);

  const pipelineExecution = useMemo(() => {
    const stageSnapshots: Array<{
      id: string;
      label: string;
      rms: number;
      snrVsClean: number | null;
      buffer: Float32Array;
    }> = [];

    let cleanRef: Float32Array = new Float32Array(Math.floor(sampleRate * 0.5));
    let current: Float32Array = new Float32Array(cleanRef.length);
    let hasGenerator = false;
    let fftSize = 1024;

    for (const node of nodes) {
      if (!node.enabled) {
        stageSnapshots.push({
          id: node.id,
          label: `${node.label} (Bypassed)`,
          rms: computeRMS(current),
          snrVsClean: hasGenerator ? computeSNR(cleanRef, current).snrDb : null,
          buffer: current,
        });
        continue;
      }

      if (node.type === 'generator') {
        const wf = (node.config.waveform as WaveformType) || 'sine';
        const freq = Number(node.config.frequency) || 240;
        const amp = Number(node.config.amplitude) || 1.0;
        const generated = generateSignalBuffer({
          ...studioParams,
          waveform: wf,
          frequency: freq,
          amplitude: amp,
          sampleRate,
          durationSec: 0.5,
        }).samples;
        cleanRef = generated;
        current = new Float32Array(generated);
        hasGenerator = true;
      } else if (node.type === 'noise') {
        current = addControlledNoise(current, sampleRate, {
          gaussianSigma: Number(node.config.sigma) || 0,
          hum60HzAmp: Number(node.config.hum60) || 0,
          highFreqToneAmp: Number(node.config.hfAmp) || 0,
          highFreqToneHz: Number(node.config.hfFreq) || 2200,
        });
      } else if (node.type === 'filter') {
        current = applyFilter(
          current,
          {
            type: (node.config.filterType as FilterType) || 'lowpass',
            cutoffHz: Number(node.config.cutoffHz) || 900,
            cutoffHighHz: Number(node.config.cutoffHighHz) || 1800,
            qFactor: Number(node.config.qFactor) || 0.71,
            order: 2,
          },
          sampleRate
        );
      } else if (node.type === 'quantizer') {
        const bits = Math.max(2, Math.min(16, Number(node.config.bits) || 4));
        const levels = Math.pow(2, bits - 1);
        const q = new Float32Array(current.length);
        for (let i = 0; i < current.length; i++) {
          q[i] = Math.round(current[i] * levels) / levels;
        }
        current = q;
      } else if (node.type === 'gain') {
        const g = Number(node.config.gain) ?? 1.0;
        const scaled = new Float32Array(current.length);
        for (let i = 0; i < current.length; i++) {
          scaled[i] = Math.max(-2, Math.min(2, current[i] * g));
        }
        current = scaled;
      } else if (node.type === 'fft') {
        fftSize = Number(node.config.fftSize) || 1024;
      }

      stageSnapshots.push({
        id: node.id,
        label: node.label,
        rms: computeRMS(current),
        snrVsClean: hasGenerator ? computeSNR(cleanRef, current).snrDb : null,
        buffer: current,
      });
    }

    const selectedIdx = Math.max(
      0,
      stageSnapshots.findIndex((s) => s.id === selectedId)
    );
    const inspectedBuffer = stageSnapshots[selectedIdx]?.buffer ?? current;
    const finalFft = computeFFT(current, sampleRate, fftSize, 'hann');

    return {
      stageSnapshots,
      cleanRef,
      finalBuffer: current,
      inspectedBuffer,
      inspectedLabel: stageSnapshots[selectedIdx]?.label ?? 'Output',
      finalFft,
    };
  }, [nodes, selectedId, studioParams]);

  const selectedNode = nodes.find((n) => n.id === selectedId) ?? nodes[0];

  const moveNode = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= nodes.length) return;
    // Keep generator first and output last for coherent DSP flow
    if (nodes[idx].type === 'generator' || nodes[idx].type === 'output') return;
    if (nodes[target].type === 'generator' || nodes[target].type === 'output') return;
    const next = [...nodes];
    const tmp = next[idx];
    next[idx] = next[target];
    next[target] = tmp;
    setNodes(next);
  };

  const addProcessingNode = (type: 'filter' | 'quantizer') => {
    const id = `node-${type}-${Date.now()}`;
    const newNode: DSPNode =
      type === 'filter'
        ? {
            id,
            type: 'filter',
            label: 'Extra Filter Stage',
            enabled: true,
            config: { filterType: 'highpass', cutoffHz: 110, qFactor: 0.71 },
          }
        : {
            id,
            type: 'quantizer',
            label: 'ADC Bit Quantizer',
            enabled: true,
            config: { bits: 4 },
          };
    const outIdx = nodes.findIndex((n) => n.type === 'fft');
    const insertAt = outIdx > 0 ? outIdx : nodes.length - 1;
    const next = [...nodes];
    next.splice(insertAt, 0, newNode);
    setNodes(next);
    setSelectedId(id);
  };

  const updateNodeConfig = (id: string, key: string, value: number | string | boolean) => {
    setNodes((prev) =>
      prev.map((n) => (n.id === id ? { ...n, config: { ...n.config, [key]: value } } : n))
    );
  };

  const toggleNode = (id: string) => {
    setNodes((prev) =>
      prev.map((n) => (n.id === id ? { ...n, enabled: !n.enabled } : n))
    );
  };

  const removeNode = (id: string) => {
    setNodes((prev) => prev.filter((n) => n.id !== id));
  };

  const wavePlot = useMemo(() => {
    const count = Math.min(200, pipelineExecution.finalBuffer.length);
    const labels: string[] = [];
    const finalArr: number[] = [];
    const inspectedArr: number[] = [];
    for (let i = 0; i < count; i++) {
      labels.push(((i / sampleRate) * 1000).toFixed(1));
      finalArr.push(Number(pipelineExecution.finalBuffer[i].toFixed(4)));
      inspectedArr.push(Number((pipelineExecution.inspectedBuffer[i] ?? 0).toFixed(4)));
    }
    return { labels, finalArr, inspectedArr };
  }, [pipelineExecution]);

  const specPlot = useMemo(() => {
    const step = Math.max(1, Math.floor(pipelineExecution.finalFft.bins.length / 120));
    const labels: string[] = [];
    const vals: number[] = [];
    for (let i = 0; i < pipelineExecution.finalFft.bins.length; i += step) {
      labels.push(pipelineExecution.finalFft.bins[i].frequency.toFixed(0));
      vals.push(Number(pipelineExecution.finalFft.bins[i].magnitude.toFixed(4)));
    }
    return { labels, vals };
  }, [pipelineExecution]);

  const handlePlayOutput = async () => {
    if (isPlaying) {
      stopAudioPlayback();
      setIsPlaying(false);
      return;
    }
    setIsPlaying(true);
    await playFloat32Buffer(pipelineExecution.finalBuffer, sampleRate, {
      volume: 0.3,
      onEnded: () => setIsPlaying(false),
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div>
          <p className="text-xs font-mono text-cyan-400 tracking-wide">
            06 · Modular Signal Flow Architecture
          </p>
          <h2 className="text-2xl font-semibold text-slate-50 mt-1">
            DSP Flow
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Assemble, reorder, bypass, and tune modular DSP nodes from waveform synthesis through noise, cascading filters, quantization, and FFT output.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => addProcessingNode('filter')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-900 text-slate-200 border border-slate-700 rounded-lg hover:border-cyan-500/50 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Filter
          </button>
          <button
            type="button"
            onClick={() => addProcessingNode('quantizer')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-900 text-slate-200 border border-slate-700 rounded-lg hover:border-violet-500/50 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Quantizer
          </button>
          <button
            type="button"
            onClick={handlePlayOutput}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg cursor-pointer ${
              isPlaying
                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
            }`}
          >
            {isPlaying ? <StopIcon className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            {isPlaying ? 'Stop Output' : 'Play Chain Output'}
          </button>
          <button
            type="button"
            onClick={() =>
              onAskTutor(
                `Explain how signals transform across my current DSP pipeline: ${nodes
                  .filter((n) => n.enabled)
                  .map((n) => n.label)
                  .join(' -> ')}. Dominant output peak is ${pipelineExecution.finalFft.dominantFrequency.toFixed(
                  1
                )} Hz.`
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-violet-200 bg-violet-500/15 border border-violet-500/35 rounded-lg hover:bg-violet-500/25 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Explain Pipeline
          </button>
        </div>
      </div>

      {/* Horizontal Chain Strip */}
      <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4 overflow-x-auto">
        <div className="flex items-stretch gap-3 min-w-max">
          {nodes.map((node, idx) => {
            const snap = pipelineExecution.stageSnapshots[idx];
            const isSelected = node.id === selectedId;
            return (
              <React.Fragment key={node.id}>
                <div
                  onClick={() => setSelectedId(node.id)}
                  className={`w-48 rounded-lg p-3 border transition-colors cursor-pointer flex flex-col justify-between ${
                    isSelected
                      ? 'bg-cyan-500/10 border-cyan-500/60'
                      : 'bg-[#07090E] border-slate-800 hover:border-slate-700'
                  } ${!node.enabled ? 'opacity-55' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-mono text-slate-400">
                        Stage {idx + 1}
                      </div>
                      <div className="text-xs font-semibold text-slate-100 mt-0.5">
                        {node.label}
                      </div>
                    </div>
                    {node.type !== 'generator' && node.type !== 'output' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleNode(node.id);
                        }}
                        className={`px-1.5 py-0.5 text-[10px] font-mono rounded border cursor-pointer ${
                          node.enabled
                            ? 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'
                            : 'text-slate-400 border-slate-700 bg-slate-900'
                        }`}
                      >
                        {node.enabled ? 'ON' : 'BYP'}
                      </button>
                    )}
                  </div>

                  <div className="mt-3 pt-2 border-t border-slate-800/70 flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span>RMS {snap?.rms.toFixed(2)}</span>
                    {snap?.snrVsClean !== null && snap?.snrVsClean !== undefined && (
                      <span className="text-cyan-300">
                        {snap.snrVsClean > 70 ? 'Ref' : `${snap.snrVsClean.toFixed(1)}dB`}
                      </span>
                    )}
                  </div>

                  {node.type !== 'generator' && node.type !== 'output' && (
                    <div
                      className="mt-2 flex items-center justify-end gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => moveNode(idx, -1)}
                        className="p-1 text-slate-400 hover:text-slate-100 cursor-pointer"
                        title="Move earlier"
                      >
                        <ArrowUp className="w-3 h-3 -rotate-90" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveNode(idx, 1)}
                        className="p-1 text-slate-400 hover:text-slate-100 cursor-pointer"
                        title="Move later"
                      >
                        <ArrowDown className="w-3 h-3 -rotate-90" />
                      </button>
                      {nodes.length > 4 && (
                        <button
                          type="button"
                          onClick={() => removeNode(node.id)}
                          className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                          title="Remove node"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {idx < nodes.length - 1 && (
                  <div className="flex items-center text-slate-600 font-mono text-sm">
                    →
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Inspector + Live Pipeline Plots */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Selected Node Inspector */}
        <div className="lg:col-span-4 rounded-xl bg-[#0D1119] border border-slate-800 p-5 space-y-4">
          <div>
            <div className="text-xs font-mono text-cyan-400">Selected Node Inspector</div>
            <h3 className="text-base font-semibold text-slate-100 mt-0.5">
              {selectedNode.label}
            </h3>
          </div>

          {selectedNode.type === 'generator' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs text-slate-300 mb-1.5">Waveform</label>
                <select
                  value={String(selectedNode.config.waveform)}
                  onChange={(e) => updateNodeConfig(selectedNode.id, 'waveform', e.target.value)}
                  className="w-full bg-[#07090E] border border-slate-700 rounded-md px-3 py-2 text-xs text-slate-100"
                >
                  <option value="sine">Sine</option>
                  <option value="square">Square</option>
                  <option value="triangle">Triangle</option>
                  <option value="sawtooth">Sawtooth</option>
                </select>
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Frequency</span>
                  <span className="font-mono text-cyan-300">{selectedNode.config.frequency} Hz</span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={1500}
                  step={10}
                  value={Number(selectedNode.config.frequency)}
                  onChange={(e) =>
                    updateNodeConfig(selectedNode.id, 'frequency', parseInt(e.target.value, 10))
                  }
                  className="w-full sci-slider"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Amplitude</span>
                  <span className="font-mono text-cyan-300">
                    {Number(selectedNode.config.amplitude).toFixed(2)} V
                  </span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={1.5}
                  step={0.05}
                  value={Number(selectedNode.config.amplitude)}
                  onChange={(e) =>
                    updateNodeConfig(selectedNode.id, 'amplitude', parseFloat(e.target.value))
                  }
                  className="w-full sci-slider"
                />
              </div>
            </div>
          )}

          {selectedNode.type === 'noise' && (
            <div className="space-y-4">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Gaussian Noise (σ)</span>
                  <span className="font-mono text-amber-300">
                    {Number(selectedNode.config.sigma).toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.02}
                  value={Number(selectedNode.config.sigma)}
                  onChange={(e) =>
                    updateNodeConfig(selectedNode.id, 'sigma', parseFloat(e.target.value))
                  }
                  className="w-full sci-slider"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">60 Hz Hum</span>
                  <span className="font-mono text-amber-300">
                    {Number(selectedNode.config.hum60).toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.02}
                  value={Number(selectedNode.config.hum60)}
                  onChange={(e) =>
                    updateNodeConfig(selectedNode.id, 'hum60', parseFloat(e.target.value))
                  }
                  className="w-full sci-slider"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">HF Tone ({selectedNode.config.hfFreq} Hz)</span>
                  <span className="font-mono text-amber-300">
                    {Number(selectedNode.config.hfAmp).toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.02}
                  value={Number(selectedNode.config.hfAmp)}
                  onChange={(e) =>
                    updateNodeConfig(selectedNode.id, 'hfAmp', parseFloat(e.target.value))
                  }
                  className="w-full sci-slider"
                />
              </div>
            </div>
          )}

          {selectedNode.type === 'filter' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs text-slate-300 mb-1.5">Filter Type</label>
                <select
                  value={String(selectedNode.config.filterType)}
                  onChange={(e) => updateNodeConfig(selectedNode.id, 'filterType', e.target.value)}
                  className="w-full bg-[#07090E] border border-slate-700 rounded-md px-3 py-2 text-xs text-slate-100"
                >
                  <option value="lowpass">Low-Pass</option>
                  <option value="highpass">High-Pass</option>
                  <option value="bandpass">Band-Pass</option>
                  <option value="bandstop">Band-Stop (Notch)</option>
                </select>
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Cutoff Frequency</span>
                  <span className="font-mono text-cyan-300">{selectedNode.config.cutoffHz} Hz</span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={3600}
                  step={25}
                  value={Number(selectedNode.config.cutoffHz)}
                  onChange={(e) =>
                    updateNodeConfig(selectedNode.id, 'cutoffHz', parseInt(e.target.value, 10))
                  }
                  className="w-full sci-slider"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Q-Factor</span>
                  <span className="font-mono text-violet-300">
                    {Number(selectedNode.config.qFactor).toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.4}
                  max={6.0}
                  step={0.1}
                  value={Number(selectedNode.config.qFactor)}
                  onChange={(e) =>
                    updateNodeConfig(selectedNode.id, 'qFactor', parseFloat(e.target.value))
                  }
                  className="w-full sci-slider"
                />
              </div>
            </div>
          )}

          {selectedNode.type === 'quantizer' && (
            <div className="space-y-3">
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-300">ADC Resolution (Bit Depth)</span>
                <span className="font-mono text-violet-300">{selectedNode.config.bits} bits</span>
              </div>
              <input
                type="range"
                min={2}
                max={12}
                step={1}
                value={Number(selectedNode.config.bits)}
                onChange={(e) =>
                  updateNodeConfig(selectedNode.id, 'bits', parseInt(e.target.value, 10))
                }
                className="w-full sci-slider"
              />
              <p className="text-xs text-slate-400">
                Lower bit depth introduces quantization staircase distortion (~6.02·N + 1.76 dB theoretical SQNR).
              </p>
            </div>
          )}

          {selectedNode.type === 'gain' && (
            <div className="space-y-3">
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-300">Linear Gain Multiplier</span>
                <span className="font-mono text-cyan-300">
                  {Number(selectedNode.config.gain).toFixed(2)}×
                </span>
              </div>
              <input
                type="range"
                min={0.1}
                max={2.0}
                step={0.05}
                value={Number(selectedNode.config.gain)}
                onChange={(e) =>
                  updateNodeConfig(selectedNode.id, 'gain', parseFloat(e.target.value))
                }
                className="w-full sci-slider"
              />
            </div>
          )}

          {(selectedNode.type === 'fft' || selectedNode.type === 'output') && (
            <p className="text-xs text-slate-400 leading-relaxed">
              This diagnostic stage probes the pipeline at {sampleRate} Hz. Select earlier stages to compare intermediate waveforms against the final pipeline output.
            </p>
          )}
        </div>

        {/* Live Output Plots */}
        <div className="lg:col-span-8 space-y-6">
          <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5">
            <h3 className="text-sm font-semibold text-slate-100 mb-1">
              Stage Probe vs. Final Pipeline Output
            </h3>
            <p className="text-xs text-slate-400 mb-3">
              Inspecting "{pipelineExecution.inspectedLabel}" (dashed) against Final Output (cyan)
            </p>
            <SciChart
              type="line"
              labels={wavePlot.labels}
              xLabel="Time (ms)"
              yLabel="Amplitude"
              heightClass="h-56"
              datasets={[
                {
                  label: `Probe: ${pipelineExecution.inspectedLabel}`,
                  data: wavePlot.inspectedArr,
                  borderColor: 'rgba(139, 92, 246, 0.75)',
                  borderWidth: 1.5,
                  borderDash: [4, 3],
                  pointRadius: 0,
                },
                {
                  label: 'Final Output',
                  data: wavePlot.finalArr,
                  borderColor: '#06B6D4',
                  borderWidth: 2,
                  pointRadius: 0,
                },
              ]}
            />
          </div>

          <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-slate-100">
                Pipeline Output FFT Spectrum
              </h3>
              <span className="text-xs font-mono text-cyan-300">
                Peak {pipelineExecution.finalFft.dominantFrequency.toFixed(1)} Hz · THD {pipelineExecution.finalFft.thdPercent.toFixed(1)}%
              </span>
            </div>
            <SciChart
              type="bar"
              labels={specPlot.labels}
              xLabel="Frequency (Hz)"
              yLabel="Magnitude"
              heightClass="h-52"
              showLegend={false}
              datasets={[
                {
                  label: 'Output |X(f)|',
                  data: specPlot.vals,
                  backgroundColor: 'rgba(139, 92, 246, 0.7)',
                  borderColor: '#8B5CF6',
                  borderWidth: 1,
                },
              ]}
            />
          </div>
        </div>
      </div>

      <FeatureOverview
        whatIsIt="An end-to-end visual signal-processing pipeline connecting generation, noise, filtering, quantization, and FFT analysis."
        howItWorks="Each stage processes the live Float32Array buffer sequentially; reorder or bypass nodes and click any block to probe its intermediate waveform and RMS."
        mathUsed="Composition of Operators: y = (F_k ∘ … ∘ F_1)(x) · Bit Quantization SQNR"
        realLife="Mobile phone transmit/receive chains, studio DAW audio racks, and hearing-aid DSP chips."
      />
    </div>
  );
};
