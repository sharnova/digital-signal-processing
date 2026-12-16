import React, { useEffect, useState } from 'react';
import { Send, Sparkles, RotateCcw } from 'lucide-react';
import type { TutorContextSnapshot } from '../dsp/types';
import { FeatureOverview } from './FeatureOverview';

interface AIMathTutorProps {
  contextSnapshot: TutorContextSnapshot;
  queuedPrompt: string | null;
  onConsumeQueuedPrompt: () => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

const STARTER_QUESTIONS = [
  'Walk me step by step through my Signal Studio equation and give a real-life example.',
  'How do Fourier transforms let Wi-Fi routers and music equalizers separate signals?',
  'Explain Nyquist aliasing step by step with my current frequency and sample rate.',
  'How do noise-cancelling headphones use trigonometry and SNR math to remove noise?',
];

export const AIMathTutor: React.FC<AIMathTutorProps> = ({
  contextSnapshot,
  queuedPrompt,
  onConsumeQueuedPrompt,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Welcome to the FOURIERIX AI Math Tutor. I can read your live Signal Studio, Fourier, Filter, and Signal Doctor parameters in real time. Ask any question about the equations, graphs, or audio results you are seeing.',
    },
  ]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sendQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || isLoading) return;

    setErrorMsg(null);
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setIsLoading(true);

    try {
      const response = await fetch('/api/tutor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: trimmed,
          history: nextHistory.slice(-6).map((m) => ({
            role: m.role,
            content: m.content,
          })),
          context: contextSnapshot,
        }),
      });

      const data = (await response.json()) as { answer?: string; error?: string };
      if (!response.ok || !data.answer) {
        throw new Error(data.error || `Tutor request failed (${response.status})`);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: data.answer!,
        },
      ]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to reach AI Math Tutor.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (queuedPrompt) {
      void sendQuestion(queuedPrompt);
      onConsumeQueuedPrompt();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedPrompt]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div>
          <p className="text-xs font-mono text-violet-400 tracking-wide">
            07 · Context-Aware Step-by-Step Mathematical Explanations
          </p>
          <h2 className="text-2xl font-semibold text-slate-50 mt-1">
            Math AI
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Ask beginner-friendly or rigorous questions about Fourier transforms, trigonometry, convolution, sampling, and SNR—explained step by step with practical real-life examples.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setErrorMsg(null);
            setMessages((prev) => prev.slice(0, 1));
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-300 bg-slate-900 border border-slate-700 rounded-lg hover:border-slate-600 cursor-pointer self-start lg:self-auto"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset Conversation
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Live Telemetry Context + Suggested Prompts */}
        <div className="lg:col-span-4 space-y-4">
          <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4 space-y-3">
            <div className="text-xs font-mono text-cyan-400">
              Live Lab Telemetry Attached
            </div>
            <div className="space-y-2 text-xs font-mono">
              <div className="flex justify-between">
                <span className="text-slate-400">Waveform</span>
                <span className="text-slate-100">{contextSnapshot.signalParams.waveform}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Frequency f₀</span>
                <span className="text-slate-100">{contextSnapshot.signalParams.frequency} Hz</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Sampling Rate fₛ</span>
                <span className="text-slate-100">{contextSnapshot.signalParams.sampleRate} Hz</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Nyquist Status</span>
                <span
                  className={
                    contextSnapshot.isAliased ? 'text-amber-300' : 'text-emerald-300'
                  }
                >
                  {contextSnapshot.isAliased
                    ? `Aliased (${contextSnapshot.aliasFreqHz.toFixed(1)} Hz)`
                    : 'Nominal'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Active Filter</span>
                <span className="text-slate-100">
                  {contextSnapshot.filterParams.type} @ {contextSnapshot.filterParams.cutoffHz} Hz
                </span>
              </div>
              {contextSnapshot.doctorSummary && (
                <div className="flex justify-between">
                  <span className="text-slate-400">Doctor ΔSNR</span>
                  <span className="text-cyan-300">
                    {contextSnapshot.doctorSummary.snrGainDb >= 0 ? '+' : ''}
                    {contextSnapshot.doctorSummary.snrGainDb.toFixed(2)} dB
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-[#0D1119] border border-slate-800 p-4 space-y-2.5">
            <div className="text-xs font-medium text-slate-300">
              Quick Concept Prompts
            </div>
            <div className="space-y-2">
              {STARTER_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={isLoading}
                  onClick={() => void sendQuestion(q)}
                  className="w-full text-left text-xs text-slate-300 bg-[#07090E] border border-slate-800 hover:border-violet-500/50 rounded-lg p-3 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Chat Panel */}
        <div className="lg:col-span-8 rounded-xl bg-[#0D1119] border border-slate-800 flex flex-col h-[540px]">
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'bg-cyan-500/15 border border-cyan-500/35 text-slate-100'
                      : 'bg-[#07090E] border border-slate-800 text-slate-200'
                  }`}
                >
                  {m.role === 'assistant' && (
                    <div className="flex items-center gap-1.5 text-[11px] font-mono text-violet-300 mb-1.5">
                      <Sparkles className="w-3 h-3" />
                      AI Math Tutor
                    </div>
                  )}
                  {m.content}
                </div>
              </div>
            ))}

            {isLoading && (
              <div className="flex justify-start">
                <div className="rounded-xl px-4 py-3 text-xs font-mono bg-[#07090E] border border-slate-800 text-slate-400">
                  Deriving mathematical explanation…
                </div>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="mx-5 mb-2 rounded-lg border border-rose-500/40 bg-rose-950/30 px-3.5 py-2 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="p-4 border-t border-slate-800 flex items-center gap-3"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about Fourier peaks, aliasing, filter cutoffs, or SNR…"
              className="flex-1 bg-[#07090E] border border-slate-700 rounded-lg px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
            />
            <button
              type="submit"
              disabled={isLoading || !input.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium bg-cyan-500 text-slate-950 rounded-lg hover:bg-cyan-400 disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Ask Tutor
            </button>
          </form>
        </div>
      </div>

      <FeatureOverview
        whatIsIt="An interactive Gemini-powered mathematics tutor that reads your live waveform, filter, and SNR measurements."
        howItWorks="Sends your live DSP parameters to our server-side Gemini model to generate step-by-step equation breakdowns and real-world analogies."
        mathUsed="Trigonometry · Calculus · Fourier Analysis · Probability SNR · Z-Transform"
        realLife="Translating complex textbook DSP equations into mobile phone, Wi-Fi, camera, and medical monitor examples."
      />
    </div>
  );
};
