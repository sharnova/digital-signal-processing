import React, { useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Boxes,
  Compass,
  Eye,
  Infinity as InfinityIcon,
  Layers,
  Sparkles,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import ramanujanPortrait from '../assets/images/ramanujan_historical_portrait_1797130207946.jpg';

type FormulaId = 'taxicab' | 'pi' | 'partitions';

interface TaxicabExample {
  total: number;
  pair1: [number, number];
  pair2: [number, number];
  note: string;
}

const TAXICAB_EXAMPLES: TaxicabExample[] = [
  {
    total: 1729,
    pair1: [1, 12],
    pair2: [9, 10],
    note: 'The famous Hardy–Ramanujan number — smallest of its kind.',
  },
  {
    total: 4104,
    pair1: [2, 16],
    pair2: [9, 15],
    note: 'Second positive number expressible as two cube sums.',
  },
  {
    total: 13832,
    pair1: [2, 24],
    pair2: [18, 20],
    note: 'Third number with two distinct cube-sum pairs.',
  },
];

function factorial(n: number): number {
  let out = 1;
  for (let i = 2; i <= n; i++) out *= i;
  return out;
}

/** Computes Ramanujan's 1914 1/pi series partial sum for K terms (k = 0..K-1). */
function computeRamanujanPi(numTerms: number): {
  estimate: number;
  exactDigits: number;
  errorAbs: number;
  termValues: Array<{ k: number; estimate: number }>;
} {
  const factor = (2 * Math.SQRT2) / 9801;
  let sum = 0;
  const termValues: Array<{ k: number; estimate: number }> = [];

  for (let k = 0; k < numTerms; k++) {
    const numer = factorial(4 * k) * (1103 + 26390 * k);
    const denom = Math.pow(factorial(k), 4) * Math.pow(396, 4 * k);
    sum += numer / denom;
    const est = 1 / (factor * sum);
    termValues.push({ k, estimate: est });
  }

  const estimate = termValues[termValues.length - 1]?.estimate ?? 0;
  const piRef = '3.141592653589793';
  const estStr = estimate.toFixed(15);
  let exactDigits = 0;
  for (let i = 0; i < Math.min(piRef.length, estStr.length); i++) {
    if (piRef[i] === '.') continue;
    if (piRef[i] === estStr[i]) exactDigits++;
    else break;
  }

  return {
    estimate,
    exactDigits,
    errorAbs: Math.abs(Math.PI - estimate),
    termValues,
  };
}

/** Generates all integer partitions of n in non-increasing order (for n <= 10). */
function generatePartitions(n: number): number[][] {
  const results: number[][] = [];
  const current: number[] = [];

  const backtrack = (remaining: number, maxVal: number) => {
    if (remaining === 0) {
      results.push([...current]);
      return;
    }
    for (let next = Math.min(remaining, maxVal); next >= 1; next--) {
      current.push(next);
      backtrack(remaining - next, next);
      current.pop();
    }
  };

  backtrack(n, n);
  return results;
}

const CONTRIBUTIONS = [
  {
    icon: InfinityIcon,
    title: 'Fast Infinite Series for π',
    text: 'Created super-fast series that reveal 8 new digits of π with every single term.',
  },
  {
    icon: Layers,
    title: 'Integer Partitions p(n)',
    text: 'Discovered hidden divisibility rules for counting how whole numbers split into sums.',
  },
  {
    icon: Boxes,
    title: 'Hardy–Ramanujan 1729',
    text: 'Spotted instantly that 1729 is the smallest sum of two cubes in two different ways.',
  },
  {
    icon: Compass,
    title: 'Mock Theta & Fractions',
    text: 'Filled notebooks with continued fractions and mock theta functions studied worldwide today.',
  },
];

const FORMULA_CARDS: Array<{
  id: FormulaId;
  title: string;
  formula: string;
  explanation: string;
}> = [
  {
    id: 'taxicab',
    title: 'Hardy–Ramanujan Number (1729)',
    formula: '1729 = 1³ + 12³ = 9³ + 10³',
    explanation:
      '1729 is the smallest positive number you can build by adding two cubes in two completely different ways.',
  },
  {
    id: 'pi',
    title: 'Ramanujan’s Series for π',
    formula: '1/π = (2√2 / 9801) · Σ [(4k)!(1103 + 26390k)] / [(k!)⁴ · 396⁴ᵏ]',
    explanation:
      'Just the very first term (k = 0) already gives 3.1415927 — matching π to 7 accurate digits immediately.',
  },
  {
    id: 'partitions',
    title: 'Ramanujan’s Partition Congruence',
    formula: 'p(5k + 4) ≡ 0 (mod 5)',
    explanation:
      'Count how many ways a number splits into sums. For 4, 9, 14, 19…, the total count is always divisible by 5.',
  },
];

export const RamanujanInspiration: React.FC = () => {
  const [activeFormula, setActiveFormula] = useState<FormulaId>('taxicab');
  const [taxicabIndex, setTaxicabIndex] = useState<number>(0);
  const [piTerms, setPiTerms] = useState<number>(1);
  const [partitionN, setPartitionN] = useState<number>(4);

  const explorerRef = useRef<HTMLDivElement | null>(null);

  const handleExploreFormula = (id: FormulaId) => {
    setActiveFormula(id);
    if (explorerRef.current) {
      explorerRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  const activeTaxicab = TAXICAB_EXAMPLES[taxicabIndex];
  const piResult = useMemo(() => computeRamanujanPi(piTerms), [piTerms]);
  const partitions = useMemo(() => generatePartitions(partitionN), [partitionN]);
  const isMod5Match = partitionN % 5 === 4;

  const piExactStr = '3.141592653589793';
  const piEstStr = piResult.estimate.toFixed(15);

  return (
    <div className="space-y-10">
      {/* Section Header */}
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        className="space-y-2 border-b border-cyan-500/15 pb-6"
      >
        <p className="text-sm font-mono text-cyan-300">
          Mathematical Inspiration · Pure Number Theory &amp; Wonder
        </p>
        <h2 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-white">
          Srinivasa Ramanujan
        </h2>
        <p className="text-base sm:text-lg text-slate-300 max-w-2xl leading-relaxed">
          A self-taught genius from India whose intuition revealed some of the most beautiful equations in pure mathematics.
        </p>
      </motion.div>

      {/* Portrait + Short Life & Journey Card */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.15 }}
        transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        className="rounded-2xl bg-[#0B1428] border border-cyan-500/20 overflow-hidden shadow-[0_14px_44px_-20px_rgba(6,182,212,0.28)]"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          {/* Historical Portrait */}
          <div className="lg:col-span-4 bg-[#060C1A] border-b lg:border-b-0 lg:border-r border-slate-800/80 relative overflow-hidden">
            <img
              src={ramanujanPortrait}
              alt="Historical portrait of mathematician Srinivasa Ramanujan"
              className="w-full h-80 sm:h-96 lg:h-full object-cover object-top"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[#060C1A] to-transparent" />
            <div className="absolute bottom-4 left-5 right-5 flex items-center justify-between text-xs font-mono text-slate-200">
              <span>Srinivasa Ramanujan</span>
              <span className="text-cyan-300">1887 – 1920</span>
            </div>
          </div>

          {/* Short Life & Journey */}
          <div className="lg:col-span-8 p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-7">
            <div className="space-y-4">
              <div className="inline-flex items-center gap-2 text-sm font-mono text-cyan-300">
                <BookOpen className="w-4 h-4" />
                <span>Life &amp; Mathematical Journey</span>
              </div>

              <h3 className="text-2xl sm:text-3xl font-bold text-white leading-snug">
                The Man Who Knew Infinity
              </h3>

              <p className="text-base sm:text-lg text-slate-200 leading-relaxed">
                Born in Erode, Tamil Nadu in 1887, Ramanujan taught himself advanced mathematics with little formal training. Filling notebooks with thousands of original identities, he sent his results to Cambridge mathematician G. H. Hardy and went on to transform pure number theory forever.
              </p>

              <blockquote className="rounded-xl bg-[#060C1A] border border-cyan-500/20 px-5 py-4 text-base italic text-cyan-200 leading-relaxed">
                “An equation for me has no meaning, unless it expresses a thought of God.”
              </blockquote>
            </div>

            {/* 3 Simple Milestone Facts */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-800/80">
              <div className="rounded-xl bg-[#060C1A] border border-slate-800 p-4">
                <span className="text-xs font-mono text-cyan-300 block">1887 · Origins</span>
                <span className="text-base font-semibold text-white mt-1 block">
                  Erode &amp; Kumbakonam
                </span>
              </div>
              <div className="rounded-xl bg-[#060C1A] border border-slate-800 p-4">
                <span className="text-xs font-mono text-cyan-300 block">1914 · Cambridge</span>
                <span className="text-base font-semibold text-white mt-1 block">
                  Fellow of Royal Society
                </span>
              </div>
              <div className="rounded-xl bg-[#060C1A] border border-slate-800 p-4">
                <span className="text-xs font-mono text-cyan-300 block">Legacy</span>
                <span className="text-base font-semibold text-white mt-1 block">
                  3,900+ Original Results
                </span>
              </div>
            </div>
          </div>
        </div>
      </motion.div>

      {/* Famous Mathematical Contributions */}
      <div className="space-y-5">
        <h3 className="text-2xl font-bold text-white">
          Famous Mathematical Contributions
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {CONTRIBUTIONS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-2xl bg-[#0B1428] border border-slate-800 p-6 cyan-card-glow space-y-3"
              >
                <div className="w-10 h-10 rounded-xl bg-cyan-500/12 border border-cyan-400/30 flex items-center justify-center text-cyan-300">
                  <Icon className="w-5 h-5" />
                </div>
                <h4 className="text-lg font-semibold text-white">{item.title}</h4>
                <p className="text-sm text-slate-300 leading-relaxed">{item.text}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Selected Formulas with Simple Explanations + Interactive Explore Buttons */}
      <div className="space-y-5">
        <div className="space-y-1">
          <h3 className="text-2xl font-bold text-white">
            Selected Formulas — Explore Visually
          </h3>
          <p className="text-base text-slate-300">
            Click <span className="text-cyan-300 font-medium">Explore Visually</span> on any formula to see how the numbers work step by step.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {FORMULA_CARDS.map((card) => {
            const isSelected = activeFormula === card.id;
            return (
              <div
                key={card.id}
                className={`rounded-2xl p-6 flex flex-col justify-between gap-5 border transition-all ${
                  isSelected
                    ? 'bg-[#0D1A33] border-cyan-400/65 shadow-[0_0_28px_-8px_rgba(34,211,238,0.4)]'
                    : 'bg-[#0B1428] border-slate-800 hover:border-cyan-500/40'
                }`}
              >
                <div className="space-y-3">
                  <h4 className="text-lg font-bold text-white">{card.title}</h4>
                  <div className="rounded-xl bg-[#060C1A] border border-slate-800 p-3.5 font-mono text-sm text-cyan-200 break-words leading-relaxed">
                    {card.formula}
                  </div>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    {card.explanation}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleExploreFormula(card.id)}
                  className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-xl transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-cyan-400 text-slate-950 cyan-btn-glow'
                      : 'bg-[#060C1A] text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/15'
                  }`}
                >
                  <Eye className="w-4 h-4" />
                  {isSelected ? 'Exploring Below' : 'Explore Visually'}
                </button>
              </div>
            );
          })}
        </div>

        {/* Interactive Visual Formula Explorer */}
        <div
          ref={explorerRef}
          className="rounded-2xl bg-[#0B1428] border border-cyan-500/30 p-6 sm:p-8 shadow-[0_14px_40px_-18px_rgba(6,182,212,0.28)]"
        >
          <AnimatePresence mode="wait">
            {/* 1. TAXICAB 1729 VISUAL EXPLORER */}
            {activeFormula === 'taxicab' && (
              <motion.div
                key="taxicab"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
                className="space-y-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-mono text-cyan-300">
                      Interactive Cube-Sum Visualizer
                    </p>
                    <h4 className="text-2xl font-bold text-white mt-0.5">
                      Two Different Cube Sums → Exact Same Total ({activeTaxicab.total})
                    </h4>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {TAXICAB_EXAMPLES.map((ex, idx) => (
                      <button
                        key={ex.total}
                        type="button"
                        onClick={() => setTaxicabIndex(idx)}
                        className={`px-4 py-2 text-sm font-mono font-semibold rounded-xl border transition-colors cursor-pointer ${
                          taxicabIndex === idx
                            ? 'bg-cyan-400 text-slate-950 border-cyan-300'
                            : 'bg-[#060C1A] text-slate-200 border-slate-700 hover:border-cyan-400/50'
                        }`}
                      >
                        {ex.total}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="text-base text-slate-300">{activeTaxicab.note}</p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {[
                    { label: 'Way 1', pair: activeTaxicab.pair1, color: 'bg-cyan-400', color2: 'bg-teal-400' },
                    { label: 'Way 2', pair: activeTaxicab.pair2, color: 'bg-sky-400', color2: 'bg-violet-400' },
                  ].map((way) => {
                    const c1 = way.pair[0] ** 3;
                    const c2 = way.pair[1] ** 3;
                    const pct1 = (c1 / activeTaxicab.total) * 100;
                    const pct2 = (c2 / activeTaxicab.total) * 100;
                    return (
                      <div
                        key={way.label}
                        className="rounded-xl bg-[#060C1A] border border-slate-800 p-5 space-y-4"
                      >
                        <div className="flex items-center justify-between font-mono">
                          <span className="text-sm text-cyan-300 font-semibold">{way.label}</span>
                          <span className="text-base text-white font-bold">
                            {way.pair[0]}³ + {way.pair[1]}³ = {activeTaxicab.total}
                          </span>
                        </div>

                        {/* Proportional Cube Volume Bar */}
                        <div className="h-7 w-full rounded-lg overflow-hidden bg-slate-900 border border-slate-800 flex">
                          <div
                            className={`${way.color} h-full transition-all duration-500`}
                            style={{ width: `${Math.max(4, pct1)}%` }}
                            title={`${way.pair[0]}³ = ${c1}`}
                          />
                          <div
                            className={`${way.color2} h-full transition-all duration-500`}
                            style={{ width: `${Math.max(4, pct2)}%` }}
                            title={`${way.pair[1]}³ = ${c2}`}
                          />
                        </div>

                        <div className="flex justify-between text-sm font-mono text-slate-300">
                          <span>
                            {way.pair[0]}³ = <strong className="text-white">{c1.toLocaleString()}</strong>
                          </span>
                          <span>
                            {way.pair[1]}³ = <strong className="text-white">{c2.toLocaleString()}</strong>
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </motion.div>
            )}

            {/* 2. RAMANUJAN PI SERIES CONVERGENCE EXPLORER */}
            {activeFormula === 'pi' && (
              <motion.div
                key="pi"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
                className="space-y-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-mono text-cyan-300">
                      Interactive Convergence Visualizer
                    </p>
                    <h4 className="text-2xl font-bold text-white mt-0.5">
                      Watch How Fast Ramanujan’s Series Reaches π
                    </h4>
                  </div>

                  <div className="flex items-center gap-2">
                    {[1, 2, 3].map((terms) => (
                      <button
                        key={terms}
                        type="button"
                        onClick={() => setPiTerms(terms)}
                        className={`px-4 py-2 text-sm font-mono font-semibold rounded-xl border transition-colors cursor-pointer ${
                          piTerms === terms
                            ? 'bg-cyan-400 text-slate-950 border-cyan-300'
                            : 'bg-[#060C1A] text-slate-200 border-slate-700 hover:border-cyan-400/50'
                        }`}
                      >
                        {terms} {terms === 1 ? 'Term' : 'Terms'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Digit-by-Digit Comparison Display */}
                <div className="rounded-xl bg-[#060C1A] border border-slate-800 p-5 space-y-4 font-mono">
                  <div className="space-y-1">
                    <span className="text-xs text-slate-400 block">
                      Ramanujan Estimate ({piTerms} {piTerms === 1 ? 'term' : 'terms'})
                    </span>
                    <div className="text-2xl sm:text-3xl font-bold tracking-wider break-all">
                      {piEstStr.split('').map((ch, idx) => {
                        const matches = ch === piExactStr[idx];
                        return (
                          <span
                            key={idx}
                            className={matches ? 'text-cyan-300' : 'text-amber-400'}
                          >
                            {ch}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1 pt-2 border-t border-slate-800/80">
                    <span className="text-xs text-slate-400 block">True π Reference</span>
                    <div className="text-lg sm:text-xl text-slate-300 tracking-wider break-all">
                      {piExactStr}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 font-mono">
                  <div className="rounded-xl bg-[#060C1A] border border-slate-800 p-4">
                    <span className="text-xs text-slate-400 block">Accurate Digits Matched</span>
                    <span className="text-2xl font-bold text-cyan-300 mt-1 block">
                      {piResult.exactDigits} / 16 digits
                    </span>
                  </div>
                  <div className="rounded-xl bg-[#060C1A] border border-slate-800 p-4">
                    <span className="text-xs text-slate-400 block">Absolute Error</span>
                    <span className="text-lg font-bold text-white mt-1.5 block">
                      {piResult.errorAbs === 0
                        ? '< 1 × 10⁻¹⁵'
                        : piResult.errorAbs.toExponential(2)}
                    </span>
                  </div>
                  <div className="rounded-xl bg-[#060C1A] border border-slate-800 p-4">
                    <span className="text-xs text-slate-400 block">Speed Gain</span>
                    <span className="text-sm font-semibold text-teal-300 mt-1.5 block">
                      +8 exact digits per term
                    </span>
                  </div>
                </div>
              </motion.div>
            )}

            {/* 3. INTEGER PARTITIONS FERRERS DOT VISUALIZER */}
            {activeFormula === 'partitions' && (
              <motion.div
                key="partitions"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
                className="space-y-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-mono text-cyan-300">
                      Interactive Partition Dot Visualizer
                    </p>
                    <h4 className="text-2xl font-bold text-white mt-0.5">
                      Splitting n = {partitionN} → p({partitionN}) = {partitions.length} Ways
                    </h4>
                  </div>

                  <div className="flex items-center gap-4 min-w-[220px]">
                    <span className="text-sm font-mono text-slate-300">n = {partitionN}</span>
                    <input
                      type="range"
                      min={1}
                      max={9}
                      step={1}
                      value={partitionN}
                      onChange={(e) => setPartitionN(parseInt(e.target.value, 10))}
                      className="flex-1 sci-slider"
                    />
                  </div>
                </div>

                {isMod5Match ? (
                  <div className="rounded-xl bg-cyan-500/12 border border-cyan-400/45 px-5 py-3.5 flex items-center gap-3 text-sm sm:text-base text-cyan-200">
                    <Sparkles className="w-5 h-5 text-cyan-300 shrink-0" />
                    <span>
                      <strong>Ramanujan Congruence Active!</strong> Because {partitionN} = 5k + 4, the total count{' '}
                      <span className="font-mono font-bold text-white">p({partitionN}) = {partitions.length}</span> is cleanly divisible by 5!
                    </span>
                  </div>
                ) : (
                  <p className="text-sm sm:text-base text-slate-300">
                    Slide to <strong className="text-cyan-300">n = 4</strong> or{' '}
                    <strong className="text-cyan-300">n = 9</strong> to see Ramanujan’s mod-5 rule make the total partition count a multiple of 5.
                  </p>
                )}

                {/* Visual Ferrers Dot Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                  {partitions.map((parts, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl bg-[#060C1A] border border-slate-800 p-3.5 space-y-2.5"
                    >
                      <div className="text-xs font-mono text-cyan-300 font-semibold">
                        {parts.join(' + ')}
                      </div>
                      <div className="space-y-1">
                        {parts.map((rowLen, rIdx) => (
                          <div key={rIdx} className="flex gap-1">
                            {Array.from({ length: rowLen }).map((_, dIdx) => (
                              <span
                                key={dIdx}
                                className="w-2 h-2 rounded-full bg-cyan-400/90"
                              />
                            ))}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};
