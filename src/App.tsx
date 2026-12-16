import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Headphones,
  Home,
  Infinity as InfinityIcon,
  Menu,
  Mic,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import ramanujanPortrait from './assets/images/ramanujan_cinematic_blue_portrait_1797255869252.jpg';
import { RamanujanWave3D } from './components/RamanujanWave3D';
import { RamanujanSignalPanel } from './components/RamanujanSignalPanel';
import {
  VoiceRecordingSection,
  type SelectedAudioPayload,
} from './components/VoiceRecordingSection';
import { WaveformVisualizationSection } from './components/WaveformVisualizationSection';
import { FrequencySpectrogramSection } from './components/FrequencySpectrogramSection';
import { RamanujanSumsSection } from './components/RamanujanSumsSection';

type SlideIndex = 0 | 1 | 2 | 3 | 4;

interface SlideMeta {
  index: SlideIndex;
  id: string;
  shortLabel: string;
  title: string;
  icon: 'home' | 'voice' | 'waveform' | 'frequency' | 'ramanujan';
}

const SLIDES: SlideMeta[] = [
  {
    index: 0,
    id: 'home',
    shortLabel: 'Home',
    title: 'SIGNALVERSE Home',
    icon: 'home',
  },
  {
    index: 1,
    id: 'voice-recording',
    shortLabel: 'Voice',
    title: 'Voice Recording & Upload',
    icon: 'voice',
  },
  {
    index: 2,
    id: 'waveform-visualization',
    shortLabel: 'Waveform',
    title: 'Waveform Visualization',
    icon: 'waveform',
  },
  {
    index: 3,
    id: 'frequency-spectrogram',
    shortLabel: 'Frequency',
    title: 'Frequency & Spectrogram',
    icon: 'frequency',
  },
  {
    index: 4,
    id: 'ramanujan-sums',
    shortLabel: 'Ramanujan',
    title: 'Ramanujan Sums & Patterns',
    icon: 'ramanujan',
  },
];

const SlideNavIcon: React.FC<{
  kind: SlideMeta['icon'];
  className?: string;
}> = ({ kind, className = 'w-4 h-4' }) => {
  if (kind === 'home') return <Home className={className} />;
  if (kind === 'voice') return <Mic className={className} />;
  if (kind === 'waveform') return <Activity className={className} />;
  if (kind === 'frequency') return <BarChart3 className={className} />;
  return <InfinityIcon className={className} />;
};

const SLIDE_VARIANTS = {
  enter: (direction: number) => ({
    x: direction > 0 ? 72 : -72,
    opacity: 0,
    scale: 0.99,
  }),
  center: {
    x: 0,
    opacity: 1,
    scale: 1,
  },
  exit: (direction: number) => ({
    x: direction > 0 ? -72 : 72,
    opacity: 0,
    scale: 0.99,
  }),
};

const FEATURE_CARDS: Array<{
  id: string;
  number: string;
  title: string;
  subtitle: string;
  visual: 'mic' | 'waveform' | 'spectrogram' | 'infinity';
}> = [
  {
    id: 'voice-recording',
    number: '01.',
    title: 'Voice Recording & Upload',
    subtitle: 'Record or upload audio.',
    visual: 'mic',
  },
  {
    id: 'waveform-visualization',
    number: '02.',
    title: 'Waveform Visualization',
    subtitle: 'Explore sound waves.',
    visual: 'waveform',
  },
  {
    id: 'frequency-spectrogram',
    number: '03.',
    title: 'Frequency & Spectrogram Analysis',
    subtitle: 'See the hidden frequencies.',
    visual: 'spectrogram',
  },
  {
    id: 'ramanujan-sums',
    number: '04.',
    title: 'Ramanujan Sums & Pattern Detection',
    subtitle: 'Find repeating patterns.',
    visual: 'infinity',
  },
];

/** Subtle cosmic stardust specks matching the night-sky exhibition canvas */
const STAR_SPECKS: Array<{
  top: string;
  left: string;
  size: number;
  opacity: number;
  gold?: boolean;
}> = [
  { top: '8%', left: '14%', size: 2, opacity: 0.55 },
  { top: '12%', left: '34%', size: 2.5, opacity: 0.7, gold: true },
  { top: '9%', left: '61%', size: 2, opacity: 0.5 },
  { top: '14%', left: '78%', size: 2.5, opacity: 0.65 },
  { top: '22%', left: '46%', size: 1.8, opacity: 0.45 },
  { top: '27%', left: '88%', size: 2, opacity: 0.55, gold: true },
  { top: '34%', left: '6%', size: 2, opacity: 0.45 },
  { top: '44%', left: '39%', size: 2.5, opacity: 0.6, gold: true },
  { top: '49%', left: '66%', size: 2, opacity: 0.5 },
  { top: '18%', left: '24%', size: 1.5, opacity: 0.4 },
  { top: '29%', left: '72%', size: 1.8, opacity: 0.5 },
  { top: '57%', left: '92%', size: 2.2, opacity: 0.55 },
];

/** Golden Infinity-Style Emblem matching the top-left logo and Card 04 */
const GoldenInfinityEmblem: React.FC<{ className?: string }> = ({
  className = 'h-7 w-12',
}) => (
  <svg
    viewBox="0 0 68 32"
    fill="none"
    aria-hidden="true"
    className={`shrink-0 drop-shadow-[0_0_14px_rgba(247,204,104,0.62)] ${className}`}
  >
    <defs>
      <linearGradient id="goldInfMain" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#FFF8D8" />
        <stop offset="38%" stopColor="#F6CC6B" />
        <stop offset="72%" stopColor="#D3962E" />
        <stop offset="100%" stopColor="#FFE69D" />
      </linearGradient>
    </defs>
    <path
      d="M18.5 6.5C11.2 6.5 5.5 10.75 5.5 16C5.5 21.25 11.2 25.5 18.5 25.5C25.8 25.5 30.2 19.6 34 16C37.8 12.4 42.2 6.5 49.5 6.5C56.8 6.5 62.5 10.75 62.5 16C62.5 21.25 56.8 25.5 49.5 25.5C42.2 25.5 37.8 19.6 34 16C30.2 12.4 25.8 6.5 18.5 6.5Z"
      stroke="url(#goldInfMain)"
      strokeWidth="3.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Golden Comet Arc + Radiant 4-Point Star Flare curving over RAMANUJAN */
const GoldenCometArc: React.FC = () => (
  <svg
    viewBox="0 0 560 150"
    fill="none"
    aria-hidden="true"
    className="pointer-events-none absolute -top-12 sm:-top-16 left-1/2 -translate-x-1/2 w-[112%] max-w-[600px] h-auto select-none overflow-visible"
  >
    <defs>
      <linearGradient id="cometArcGrad" x1="0%" y1="100%" x2="100%" y2="20%">
        <stop offset="0%" stopColor="#F5C453" stopOpacity="0" />
        <stop offset="38%" stopColor="#F5C453" stopOpacity="0.45" />
        <stop offset="82%" stopColor="#FFE8A3" stopOpacity="0.92" />
        <stop offset="100%" stopColor="#FFFDF2" stopOpacity="0.2" />
      </linearGradient>
      <radialGradient id="starFlareGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#FFFDF2" stopOpacity="1" />
        <stop offset="30%" stopColor="#FFD873" stopOpacity="0.88" />
        <stop offset="70%" stopColor="#F59E0B" stopOpacity="0.24" />
        <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
      </radialGradient>
    </defs>

    {/* Delicate curved orbital gold trajectory */}
    <path
      d="M 92 108 C 190 42, 378 8, 434 52 C 454 68, 444 96, 424 114"
      stroke="url(#cometArcGrad)"
      strokeWidth="1.75"
      strokeLinecap="round"
    />

    {/* Radiant Starburst Flare over the right side of RAMANUJAN */}
    <g transform="translate(442 64)">
      <circle r="30" fill="url(#starFlareGlow)" />
      {/* 4-Point Star Rays */}
      <path
        d="M 0 -22 L 2.2 -2.2 L 26 0 L 2.2 2.2 L 0 22 L -2.2 2.2 L -26 0 L -2.2 -2.2 Z"
        fill="#FFF7D4"
        opacity="0.95"
      />
      <circle r="4.2" fill="#FFFFFF" />
    </g>
  </svg>
);

/** Glowing feature card icons matching the exact 4 reference card illustrations */
const FeatureCardGraphic: React.FC<{
  visual: 'mic' | 'waveform' | 'spectrogram' | 'infinity';
}> = ({ visual }) => {
  if (visual === 'mic') {
    return (
      <svg
        viewBox="0 0 44 52"
        fill="none"
        aria-hidden="true"
        className="w-10 h-11 drop-shadow-[0_0_14px_rgba(56,189,248,0.88)]"
      >
        <rect
          x="14"
          y="4"
          width="16"
          height="26"
          rx="8"
          stroke="#67E8F9"
          strokeWidth="2.4"
          fill="rgba(56,189,248,0.14)"
        />
        <path
          d="M9 22C9 29.2 14.8 35 22 35C29.2 35 35 29.2 35 22"
          stroke="#38BDF8"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <line
          x1="22"
          y1="35"
          x2="22"
          y2="45"
          stroke="#38BDF8"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <line
          x1="15"
          y1="45"
          x2="29"
          y2="45"
          stroke="#67E8F9"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (visual === 'waveform') {
    const heights = [10, 18, 14, 28, 42, 24, 34, 16, 22, 10];
    return (
      <svg
        viewBox="0 0 72 48"
        fill="none"
        aria-hidden="true"
        className="w-[68px] h-11 drop-shadow-[0_0_12px_rgba(56,189,248,0.88)]"
      >
        {heights.map((h, i) => (
          <rect
            key={i}
            x={4 + i * 6.6}
            y={(48 - h) / 2}
            width="3.2"
            height={h}
            rx="1.6"
            fill={i === 4 || i === 6 ? '#E0F2FE' : '#38BDF8'}
          />
        ))}
      </svg>
    );
  }

  if (visual === 'spectrogram') {
    const bars = [
      22, 34, 18, 28, 14, 32, 38, 24, 18, 30, 16, 26, 20, 34, 26, 14, 28, 36,
      20, 15,
    ];
    return (
      <svg
        viewBox="0 0 88 46"
        fill="none"
        aria-hidden="true"
        className="w-[82px] h-11 drop-shadow-[0_0_12px_rgba(168,85,247,0.75)]"
      >
        <defs>
          <linearGradient id="specBarGrad" x1="0%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#F59E0B" />
            <stop offset="35%" stopColor="#EC4899" />
            <stop offset="72%" stopColor="#8B5CF6" />
            <stop offset="100%" stopColor="#38BDF8" />
          </linearGradient>
        </defs>
        {bars.map((h, i) => (
          <rect
            key={i}
            x={2 + i * 4.2}
            y={44 - h}
            width="2.4"
            height={h}
            rx="1"
            fill="url(#specBarGrad)"
            opacity={0.78 + (i % 3) * 0.08}
          />
        ))}
        <line
          x1="1"
          y1="44"
          x2="86"
          y2="44"
          stroke="#F59E0B"
          strokeOpacity="0.6"
          strokeWidth="1.2"
        />
      </svg>
    );
  }

  return <GoldenInfinityEmblem className="h-9 w-16" />;
};

/** Bottom-left ethereal sapphire-lit South Indian temple gopuram silhouette */
const TempleGopuramSilhouette: React.FC = () => (
  <svg
    viewBox="0 0 220 260"
    fill="none"
    aria-hidden="true"
    className="pointer-events-none select-none w-[170px] sm:w-[210px] lg:w-[235px] h-auto opacity-75"
  >
    <defs>
      <linearGradient id="templeBlue" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#93C5FD" stopOpacity="0.9" />
        <stop offset="45%" stopColor="#3B82F6" stopOpacity="0.58" />
        <stop offset="100%" stopColor="#091332" stopOpacity="0.12" />
      </linearGradient>
    </defs>
    {/* Kalasam Crown */}
    <path
      d="M78 24 L82 14 L86 24 M94 22 L98 10 L102 22 M110 24 L114 14 L118 24"
      stroke="#BAE6FD"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    <path
      d="M72 34 C72 24, 124 24, 124 34 L126 42 L70 42 Z"
      fill="url(#templeBlue)"
      stroke="#93C5FD"
      strokeOpacity="0.6"
    />
    {/* Tiered Gopuram Stories */}
    {[
      { y: 44, x: 64, w: 68, h: 18 },
      { y: 64, x: 58, w: 80, h: 20 },
      { y: 86, x: 51, w: 94, h: 22 },
      { y: 110, x: 44, w: 108, h: 24 },
      { y: 136, x: 36, w: 124, h: 26 },
      { y: 164, x: 26, w: 144, h: 28 },
    ].map((tier, idx) => (
      <g key={idx}>
        <rect
          x={tier.x}
          y={tier.y}
          width={tier.w}
          height={tier.h}
          rx="1.5"
          fill="url(#templeBlue)"
          stroke="#60A5FA"
          strokeOpacity="0.45"
          strokeWidth="0.9"
        />
        {/* Carved Miniature Shrine Niches */}
        {Array.from({ length: 5 + idx }).map((_, n) => {
          const step = tier.w / (5 + idx + 1);
          return (
            <rect
              key={n}
              x={tier.x + step * (n + 0.65)}
              y={tier.y + 4}
              width="4.5"
              height={tier.h - 7}
              rx="1"
              fill="#030715"
              fillOpacity="0.62"
            />
          );
        })}
      </g>
    ))}
    {/* Grand Entrance Base & Courtyard Wall */}
    <rect
      x="10"
      y="194"
      width="186"
      height="56"
      fill="url(#templeBlue)"
      stroke="#60A5FA"
      strokeOpacity="0.35"
    />
    <rect x="82" y="206" width="32" height="44" fill="#020510" fillOpacity="0.82" />
    {/* Pillared Mandapam Extension on Right */}
    <rect
      x="156"
      y="206"
      width="56"
      height="44"
      fill="url(#templeBlue)"
      fillOpacity="0.45"
    />
  </svg>
);

/** Bottom-right glowing electric-blue wireframe geodesic orb */
const WireframeCosmicSphere: React.FC = () => (
  <svg
    viewBox="0 0 240 240"
    fill="none"
    aria-hidden="true"
    className="pointer-events-none select-none w-[190px] sm:w-[240px] lg:w-[270px] h-auto opacity-70 drop-shadow-[0_0_24px_rgba(56,189,248,0.48)]"
  >
    <circle
      cx="135"
      cy="135"
      r="102"
      stroke="#38BDF8"
      strokeOpacity="0.42"
      strokeWidth="1.2"
    />
    <ellipse
      cx="135"
      cy="135"
      rx="102"
      ry="42"
      stroke="#60A5FA"
      strokeOpacity="0.35"
      strokeWidth="1"
      transform="rotate(-18 135 135)"
    />
    <ellipse
      cx="135"
      cy="135"
      rx="102"
      ry="68"
      stroke="#818CF8"
      strokeOpacity="0.3"
      strokeWidth="1"
      transform="rotate(24 135 135)"
    />
    <ellipse
      cx="135"
      cy="135"
      rx="58"
      ry="102"
      stroke="#38BDF8"
      strokeOpacity="0.34"
      strokeWidth="1"
      transform="rotate(-14 135 135)"
    />
    <ellipse
      cx="135"
      cy="135"
      rx="26"
      ry="102"
      stroke="#93C5FD"
      strokeOpacity="0.32"
      strokeWidth="1"
      transform="rotate(10 135 135)"
    />
    {/* Glowing Lattice Nodes */}
    {[
      [74, 88],
      [112, 54],
      [158, 66],
      [94, 132],
      [148, 114],
      [182, 148],
      [118, 174],
      [70, 152],
    ].map(([cx, cy], idx) => (
      <circle
        key={idx}
        cx={cx}
        cy={cy}
        r={idx % 3 === 0 ? 2.8 : 2}
        fill="#BAE6FD"
        opacity="0.85"
      />
    ))}
  </svg>
);

export default function App() {
  const [slideState, setSlideState] = useState<{
    index: SlideIndex;
    direction: 1 | -1;
  }>({ index: 0, direction: 1 });
  const [activeCardIndex, setActiveCardIndex] = useState<number>(3);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedAudioForWaveform, setSelectedAudioForWaveform] =
    useState<SelectedAudioPayload | null>(null);
  const ownedAudioUrlRef = useRef<string | null>(null);

  const currentSlideIndex = slideState.index;

  const pauseAllAudio = useCallback(() => {
    document.querySelectorAll('audio').forEach((node) => {
      if (!node.paused) {
        node.pause();
      }
    });
  }, []);

  const goToSlide = useCallback(
    (target: SlideIndex) => {
      setMobileMenuOpen(false);
      pauseAllAudio();
      setSlideState((prev) => {
        if (prev.index === target) return prev;
        return {
          index: target,
          direction: target > prev.index ? 1 : -1,
        };
      });
      if (target >= 1 && target <= 4) {
        setActiveCardIndex(target - 1);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [pauseAllAudio]
  );

  const goNextSlide = useCallback(() => {
    setSlideState((prev) => {
      if (prev.index >= 4) return prev;
      pauseAllAudio();
      const next = (prev.index + 1) as SlideIndex;
      setActiveCardIndex(next - 1);
      window.scrollTo({ top: 0, behavior: 'auto' });
      return { index: next, direction: 1 };
    });
  }, [pauseAllAudio]);

  const goPrevSlide = useCallback(() => {
    setSlideState((prev) => {
      if (prev.index <= 0) return prev;
      pauseAllAudio();
      const next = (prev.index - 1) as SlideIndex;
      if (next >= 1) setActiveCardIndex(next - 1);
      window.scrollTo({ top: 0, behavior: 'auto' });
      return { index: next, direction: -1 };
    });
  }, [pauseAllAudio]);

  // Keyboard Left / Right arrow slide navigation (ignored while typing or adjusting range sliders)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.key === 'ArrowRight') {
        goNextSlide();
      } else if (e.key === 'ArrowLeft') {
        goPrevSlide();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goNextSlide, goPrevSlide]);

  // Safely manage blob URL revocation across all 5 slides
  const handleAudioChange = useCallback((next: SelectedAudioPayload | null) => {
    if (ownedAudioUrlRef.current && ownedAudioUrlRef.current !== next?.url) {
      URL.revokeObjectURL(ownedAudioUrlRef.current);
    }
    ownedAudioUrlRef.current = next?.url ?? null;
    setSelectedAudioForWaveform(next);
  }, []);

  useEffect(() => {
    return () => {
      if (ownedAudioUrlRef.current) {
        URL.revokeObjectURL(ownedAudioUrlRef.current);
        ownedAudioUrlRef.current = null;
      }
    };
  }, []);

  const handleAnalyzeAudio = (audio: SelectedAudioPayload) => {
    handleAudioChange(audio);
    goToSlide(2);
  };

  const handleResetAnalyzedAudio = () => {
    handleAudioChange(null);
  };

  return (
    <div className="relative min-h-screen bg-[#020510] text-slate-100 overflow-x-clip">
      {/* =====================================================================
          COSMIC BACKGROUND ATMOSPHERE, STARDUST & SIDE ARCHITECTURAL MOTIFS
         ===================================================================== */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      >
        {/* Deep Midnight Navy & Black Base */}
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_95%_70%_at_50%_20%,rgba(16,38,94,0.44)_0%,rgba(4,10,28,0.9)_55%,#02040b_100%)]" />
        {/* Electric Blue Backlight Behind Ramanujan Portrait (Left) */}
        <div className="absolute top-[10%] left-[4%] w-[44vw] h-[54vh] rounded-full bg-[radial-gradient(circle,rgba(37,99,235,0.34)_0%,rgba(56,189,248,0.12)_42%,transparent_72%)]" />
        {/* Electric Blue & Violet Glow Behind Equations & Wave (Right) */}
        <div className="absolute top-[18%] right-[-6%] w-[46vw] h-[56vh] rounded-full bg-[radial-gradient(circle,rgba(124,58,237,0.22)_0%,rgba(37,99,235,0.16)_44%,transparent_74%)]" />
        {/* Subtle Warm Gold Aura Behind Center RAMANUJAN Heading */}
        <div className="absolute top-[16%] left-1/2 -translate-x-1/2 w-[560px] h-[250px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(246,204,104,0.13)_0%,transparent_70%)]" />

        {/* Crisp Glowing Chalk-Blue Mathematical Formulas Floating in Upper-Left Background */}
        <div className="hidden sm:block absolute top-[9%] left-[2%] max-w-[330px] space-y-2.5 font-editorial italic text-[13px] xl:text-[14px] text-sky-200/[0.34] drop-shadow-[0_0_10px_rgba(56,189,248,0.42)] -rotate-3 select-none">
          <p>
            ∫<sub>0</sub>
            <sup>∞</sup> cos(tx) / cosh(πx) dx = 1 / (2 cosh(t/2))
          </p>
          <p className="pl-5">
            1 + 1/(1·3) + 1/(1·3·5) + … = √(πe/2) erf(1/√2)
          </p>
          <p>
            c<sub>q</sub>(n) = ∑ μ(q/d) · d &nbsp;&nbsp; p(5n+4) ≡ 0 (mod 5)
          </p>
          <p className="pl-3">
            1/π = (2√2/9801) ∑ (4k)!(1103+26390k)/(k!)<sup>4</sup>396
            <sup>4k</sup>
          </p>
        </div>

        {/* Cosmic Stardust Specks */}
        {STAR_SPECKS.map((star, idx) => (
          <span
            key={idx}
            style={{
              top: star.top,
              left: star.left,
              width: `${star.size}px`,
              height: `${star.size}px`,
              opacity: star.opacity,
            }}
            className={`absolute rounded-full ${
              star.gold
                ? 'bg-amber-200 shadow-[0_0_8px_rgba(251,191,36,0.9)]'
                : 'bg-sky-200 shadow-[0_0_8px_rgba(56,189,248,0.85)]'
            }`}
          />
        ))}
      </div>

      {/* =====================================================================
          PERSISTENT TOP SLIDE NAVIGATION HEADER
         ===================================================================== */}
      <header className="sticky top-0 z-50 w-full shrink-0 border-b border-blue-400/15 bg-[#020510]/80 backdrop-blur-md">
        <div className="max-w-[1440px] mx-auto px-5 sm:px-8 lg:px-12 h-[62px] xl:h-[68px] flex items-center justify-between gap-4">
          {/* Left: Golden Infinity Logo + RAMANUJAN Text */}
          <a
            href="#home"
            onClick={(e) => {
              e.preventDefault();
              goToSlide(0);
            }}
            className="inline-flex items-center gap-3 whitespace-nowrap shrink-0"
          >
            <GoldenInfinityEmblem className="h-6 w-11 sm:h-7 sm:w-12" />
            <span className="font-cinzel text-base sm:text-[19px] font-medium tracking-[0.2em] text-slate-100">
              RAMANUJAN
            </span>
          </a>

          {/* Center: Visual Icon Navigation Bar (Home, Voice, Waveform, Frequency, Ramanujan) */}
          <nav
            aria-label="Primary Navigation"
            className="hidden md:flex items-center gap-4 lg:gap-7 text-[13.5px] font-medium"
          >
            {SLIDES.map((slide) => {
              const isActive = currentSlideIndex === slide.index;
              return (
                <a
                  key={slide.id}
                  href={`#${slide.id}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    goToSlide(slide.index);
                  }}
                  className={`relative inline-flex items-center gap-2 py-2 transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'text-[#55E6FF] font-semibold'
                      : 'text-slate-300/90 hover:text-white'
                  }`}
                >
                  <SlideNavIcon
                    kind={slide.icon}
                    className={`w-4 h-4 ${
                      isActive
                        ? 'text-[#55E6FF] drop-shadow-[0_0_8px_rgba(85,230,255,0.85)]'
                        : 'text-[#8999B0]'
                    }`}
                  />
                  <span>{slide.shortLabel}</span>
                  <span
                    aria-hidden="true"
                    className={`absolute -left-2 -right-2 -bottom-0.5 h-[2.5px] rounded-full transition-opacity duration-200 ${
                      isActive
                        ? 'opacity-100 bg-gradient-to-r from-[#3B82F6] via-[#55E6FF] to-[#C084FC] shadow-[0_0_12px_rgba(85,230,255,0.95)]'
                        : 'opacity-0'
                    }`}
                  />
                </a>
              );
            })}
          </nav>

          {/* Right: Golden Outlined "Explore ->" Pill Button + Mobile Toggle */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                currentSlideIndex < 4 ? goNextSlide() : goToSlide(1)
              }
              className="hidden sm:inline-flex items-center gap-2 px-5 py-2 rounded-full text-sm font-medium btn-gold-outline-pill whitespace-nowrap cursor-pointer"
            >
              <span aria-hidden="true">🧭</span>
              <span>Explore</span>
              <ArrowRight className="w-3.5 h-3.5 text-[#f6d37c]" />
            </button>

            <button
              type="button"
              aria-label={mobileMenuOpen ? 'Close navigation' : 'Open navigation'}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="md:hidden inline-flex items-center justify-center h-11 w-11 rounded-full border border-cyan-400/40 bg-[#071026]/90 text-[#55E6FF] hover:border-cyan-200 transition-colors cursor-pointer"
            >
              {mobileMenuOpen ? (
                <X className="w-5 h-5" />
              ) : (
                <Menu className="w-5 h-5" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Menu Drawer */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.nav
              aria-label="Mobile Navigation"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="md:hidden border-y border-cyan-400/20 bg-[#04091b]/95 px-5 py-4 space-y-1.5"
            >
              {SLIDES.map((slide) => {
                const isActive = currentSlideIndex === slide.index;
                return (
                  <a
                    key={slide.id}
                    href={`#${slide.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      goToSlide(slide.index);
                    }}
                    className={`flex items-center justify-between min-h-[44px] px-4 py-2 rounded-xl text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-cyan-500/15 text-[#FFFFFF] border border-cyan-400/45'
                        : 'text-slate-300 hover:bg-blue-950/60'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <SlideNavIcon
                        kind={slide.icon}
                        className={`w-4 h-4 ${
                          isActive ? 'text-[#55E6FF]' : 'text-[#8999B0]'
                        }`}
                      />
                      <span>{slide.title}</span>
                    </span>
                    {isActive && (
                      <span className="h-2 w-2 rounded-full bg-[#55E6FF] shadow-[0_0_8px_rgba(85,230,255,0.9)]" />
                    )}
                  </a>
                );
              })}
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() =>
                    currentSlideIndex < 4 ? goNextSlide() : goToSlide(1)
                  }
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full text-sm font-medium btn-gold-outline-pill cursor-pointer"
                >
                  <span aria-hidden="true">🧭</span>
                  <span>Explore</span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#f6d37c]" />
                </button>
              </div>
            </motion.nav>
          )}
        </AnimatePresence>
      </header>

      {/* =====================================================================
          SLIDE DECK VIEWPORT (HORIZONTAL SLIDE TRANSITIONS — ZERO VERTICAL JUMP)
         ===================================================================== */}
      <div className="relative z-10 w-full min-h-[calc(100dvh-68px)] overflow-x-clip">
        <AnimatePresence mode="wait" custom={slideState.direction}>
          {currentSlideIndex === 0 && (
            <motion.div
              key="slide-home"
              custom={slideState.direction}
              variants={SLIDE_VARIANTS}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.38, ease: [0.16, 1, 0.3, 1] }}
              className="relative min-h-[calc(100dvh-68px)] lg:h-[calc(100dvh-68px)] lg:min-h-[600px] lg:overflow-hidden flex flex-col justify-between"
            >
              {/* Bottom-Left Subtle Sapphire Temple Gopuram Silhouette (Homepage Corner) */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute bottom-0 left-0 z-0 opacity-60 sm:opacity-80"
              >
                <TempleGopuramSilhouette />
              </div>

              {/* Bottom-Right Glowing Wireframe Geodesic Sphere (Homepage Corner) */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-8 -right-8 z-0 opacity-65 sm:opacity-85"
              >
                <WireframeCosmicSphere />
              </div>

              {/* MAIN HOMEPAGE STAGE */}
              <main
                id="top"
                className="relative z-10 flex-1 min-h-0 flex flex-col justify-between"
              >
                {/* UPPER 3-COLUMN EXHIBITION HERO */}
                <section className="relative w-full max-w-[1440px] mx-auto px-5 sm:px-8 lg:px-12 pt-1 lg:pt-2 flex-1 min-h-0 flex items-center">
                  <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-4 items-center">
                    {/* LEFT SECTION: Quote Beside Large Cobalt-Blue Ramanujan Portrait */}
                    <motion.div
                      id="ramanujan-left-section"
                      initial={{ opacity: 0, x: -16 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
                      className="lg:col-span-4 relative flex items-center justify-center lg:justify-start order-2 lg:order-1"
                    >
                      <blockquote className="relative z-20 w-[138px] sm:w-[152px] shrink-0 self-center mt-8 lg:mt-10 pr-2 text-left">
                        <p className="font-editorial italic text-[14px] sm:text-[16px] leading-[1.32] text-slate-100/92 drop-shadow-[0_2px_10px_rgba(0,0,0,0.95)]">
                          “An equation means nothing to me unless it expresses a thought of God.”
                        </p>
                        <footer className="mt-2 font-editorial italic text-[12px] sm:text-[13px] text-sky-200/85">
                          — S. Ramanujan
                        </footer>
                      </blockquote>

                      <div className="relative -ml-8 sm:-ml-10 flex-1 max-w-[295px] sm:max-w-[340px] lg:max-w-[365px] aspect-[3/4] max-h-[39vh] xl:max-h-[44vh] flex items-end justify-center">
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute -inset-8 rounded-full bg-[radial-gradient(ellipse_at_50%_46%,rgba(59,130,246,0.48)_0%,rgba(37,99,235,0.2)_44%,transparent_70%)]"
                        />
                        <img
                          src={ramanujanPortrait}
                          alt="Cinematic blue-lit portrait of Srinivasa Ramanujan"
                          referrerPolicy="no-referrer"
                          className="relative z-10 w-full h-full object-cover object-top ramanujan-cobalt-portrait select-none"
                        />
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 bottom-0 h-[34%] z-20 bg-gradient-to-t from-[#020510] via-[#020510]/55 to-transparent"
                        />
                      </div>
                    </motion.div>

                    {/* CENTER HERO SECTION: Golden Arc, RAMANUJAN Title, Subtitle & 2 Pills */}
                    <motion.div
                      initial={{ opacity: 0, y: 14 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: 0.55,
                        delay: 0.05,
                        ease: [0.16, 1, 0.3, 1],
                      }}
                      className="lg:col-span-5 relative z-30 flex flex-col items-center text-center pt-2 lg:pt-4 order-1 lg:order-2"
                    >
                      <div className="relative w-full flex flex-col items-center">
                        <GoldenCometArc />
                        <h1 className="relative z-10 font-cinzel text-4xl sm:text-5xl lg:text-[56px] xl:text-[68px] font-medium tracking-[0.1em] leading-[1.02] gold-heading-text select-none">
                          RAMANUJAN
                        </h1>
                      </div>

                      <p className="mt-1.5 font-editorial text-lg sm:text-xl lg:text-[22px] xl:text-[26px] font-medium tracking-wide leading-snug">
                        <span className="text-white">The Mathematics Behind </span>
                        <span className="gold-subtitle-text">Hidden Signal Patterns</span>
                      </p>

                      <p className="mt-2 text-xs sm:text-sm xl:text-[15px] text-slate-200/90 leading-relaxed max-w-[400px]">
                        Discover how Ramanujan&apos;s mathematical ideas inspire modern signal analysis.
                      </p>

                      <div className="mt-4 xl:mt-5 flex flex-col sm:flex-row items-center justify-center gap-3.5 w-full sm:w-auto">
                        <button
                          type="button"
                          onClick={() => goToSlide(4)}
                          className="w-full sm:w-auto min-h-[42px] xl:min-h-[46px] inline-flex items-center justify-center gap-2.5 px-6 xl:px-7 py-2 rounded-full text-sm font-semibold btn-gold-pill whitespace-nowrap cursor-pointer"
                        >
                          <span>Explore the Mathematics</span>
                          <ArrowRight className="w-4 h-4 text-slate-950" />
                        </button>

                        <button
                          type="button"
                          onClick={() => goToSlide(1)}
                          className="w-full sm:w-auto min-h-[42px] xl:min-h-[46px] inline-flex items-center justify-center gap-2.5 px-6 xl:px-7 py-2 rounded-full text-sm font-medium btn-blue-pill whitespace-nowrap cursor-pointer"
                        >
                          <span>Enter Audio Lab</span>
                          <Headphones className="w-4 h-4 text-sky-300" />
                        </button>
                      </div>
                    </motion.div>

                    {/* RIGHT SECTION: Floating Ramanujan Sum Equations & Blue Bars */}
                    <motion.div
                      id="ramanujan-right-section"
                      initial={{ opacity: 0, x: 16 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{
                        duration: 0.6,
                        delay: 0.08,
                        ease: [0.16, 1, 0.3, 1],
                      }}
                      className="lg:col-span-3 relative z-20 order-3"
                    >
                      <RamanujanSignalPanel activeMode={activeCardIndex} />
                    </motion.div>
                  </div>
                </section>

                {/* FULL-WIDTH ANIMATED THREE.JS 3D SOUND WAVE */}
                <section
                  aria-label="Animated 3D glowing sound-wave ribbon"
                  className="relative w-full shrink-0 h-[175px] sm:h-[205px] lg:h-[215px] xl:h-[240px] -mt-14 sm:-mt-16 lg:-mt-[80px] -mb-12 sm:-mb-14 lg:-mb-[64px] z-20 pointer-events-none"
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-[165px] bg-[radial-gradient(ellipse_80%_55%_at_50%_50%,rgba(37,99,235,0.36)_0%,rgba(139,92,246,0.22)_48%,rgba(85,230,255,0.12)_68%,transparent_84%)]"
                  />
                  <RamanujanWave3D harmonicMode={activeCardIndex} />
                </section>

                {/* FOUR HORIZONTAL GLASSMORPHISM SLIDE CARDS (CLICK SLIDES DIRECTLY!) */}
                <section
                  id="feature-cards-section"
                  aria-label="Featured mathematical audio modules"
                  className="relative z-30 w-full shrink-0 max-w-[1260px] mx-auto px-5 sm:px-8 pt-1 pb-2.5 xl:pb-4"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 lg:gap-4 xl:gap-5">
                    {FEATURE_CARDS.map((card, index) => {
                      const isSelected = activeCardIndex === index;
                      const targetSlide = (index + 1) as SlideIndex;
                      return (
                        <motion.button
                          key={card.id}
                          type="button"
                          data-active={isSelected}
                          onMouseEnter={() => setActiveCardIndex(index)}
                          onClick={() => goToSlide(targetSlide)}
                          initial={{ opacity: 0, y: 16 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{
                            duration: 0.42,
                            delay: 0.1 + index * 0.05,
                            ease: [0.16, 1, 0.3, 1],
                          }}
                          className="ref-glass-card text-left rounded-2xl px-4 py-3.5 xl:p-5 min-h-[126px] xl:min-h-[144px] flex flex-col justify-between cursor-pointer group"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <FeatureCardGraphic visual={card.visual} />
                          </div>

                          <div className="mt-2.5 flex items-end justify-between gap-2">
                            <div className="space-y-0.5">
                              <h2 className="text-[14px] xl:text-[15.5px] font-semibold text-white leading-snug group-hover:text-[#55E6FF] transition-colors">
                                {card.title}
                              </h2>
                              <p className="text-[11.5px] xl:text-xs text-[#B8C4D6] leading-snug">
                                {card.subtitle}
                              </p>
                            </div>

                            <span
                              aria-hidden="true"
                              className="shrink-0 h-7 w-7 rounded-full border border-cyan-400/35 bg-blue-950/60 flex items-center justify-center text-[#55E6FF] group-hover:border-[#55E6FF] group-hover:text-white group-hover:translate-x-0.5 transition-all"
                            >
                              <ArrowRight className="w-3.5 h-3.5" />
                            </span>
                          </div>
                        </motion.button>
                      );
                    })}
                  </div>
                </section>

                {/* BOTTOM EXPLORE TRIGGER */}
                <footer className="relative z-20 w-full shrink-0 max-w-[1040px] mx-auto px-5 sm:px-8 pt-1 pb-3.5 xl:pb-5">
                  <div className="flex items-center justify-center gap-5">
                    <div className="flex-1 h-px bg-gradient-to-r from-transparent via-blue-400/35 to-cyan-300/45" />

                    <button
                      type="button"
                      onClick={() => goToSlide(1)}
                      className="group inline-flex items-center gap-2.5 py-0.5 cursor-pointer whitespace-nowrap"
                    >
                      <span className="text-xs sm:text-sm font-medium tracking-wide text-[#B9EFFF] group-hover:text-white transition-colors">
                        Explore Voice Studio
                      </span>
                      <span className="h-8 w-8 rounded-full border border-cyan-300/60 bg-[#050c22]/85 flex items-center justify-center shadow-[0_0_20px_-3px_rgba(85,230,255,0.7)] group-hover:border-[#C084FC] group-hover:translate-x-0.5 transition-all">
                        <ArrowRight className="w-3.5 h-3.5 text-[#55E6FF]" />
                      </span>
                    </button>

                    <div className="flex-1 h-px bg-gradient-to-l from-transparent via-blue-400/35 to-cyan-300/45" />
                  </div>
                </footer>
              </main>
            </motion.div>
          )}

          {currentSlideIndex === 1 && (
            <motion.div
              key="slide-voice"
              custom={slideState.direction}
              variants={SLIDE_VARIANTS}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.36, ease: [0.16, 1, 0.3, 1] }}
              className="w-full"
            >
              <VoiceRecordingSection
                selectedAudio={selectedAudioForWaveform}
                onBackToTop={() => goToSlide(0)}
                onAnalyzeAudio={handleAnalyzeAudio}
                onResetAudio={handleResetAnalyzedAudio}
                onAudioChange={handleAudioChange}
              />
            </motion.div>
          )}

          {currentSlideIndex === 2 && (
            <motion.div
              key="slide-waveform"
              custom={slideState.direction}
              variants={SLIDE_VARIANTS}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.36, ease: [0.16, 1, 0.3, 1] }}
              className="w-full"
            >
              <WaveformVisualizationSection
                audio={selectedAudioForWaveform}
                onGoToSection1={() => goToSlide(1)}
              />
            </motion.div>
          )}

          {currentSlideIndex === 3 && (
            <motion.div
              key="slide-frequency"
              custom={slideState.direction}
              variants={SLIDE_VARIANTS}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.36, ease: [0.16, 1, 0.3, 1] }}
              className="w-full"
            >
              <FrequencySpectrogramSection
                audio={selectedAudioForWaveform}
                onGoToSection1={() => goToSlide(1)}
              />
            </motion.div>
          )}

          {currentSlideIndex === 4 && (
            <motion.div
              key="slide-ramanujan"
              custom={slideState.direction}
              variants={SLIDE_VARIANTS}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.36, ease: [0.16, 1, 0.3, 1] }}
              className="w-full"
            >
              <RamanujanSumsSection
                audio={selectedAudioForWaveform}
                onGoToSection1={() => goToSlide(1)}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* =====================================================================
          FLOATING SLIDE DECK CONTROLLER (Slides 01–04: Instant Prev / Next Slide)
         ===================================================================== */}
      {currentSlideIndex > 0 && (
        <nav
          aria-label="Slide Deck Controls"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-24px)] max-w-[660px]"
        >
          <div className="flex items-center justify-between gap-2 sm:gap-3 rounded-full border border-cyan-400/35 bg-[#03091f]/90 backdrop-blur-xl px-2.5 sm:px-3.5 py-2 shadow-[0_18px_46px_-10px_rgba(0,0,0,0.95),0_0_26px_-8px_rgba(85,230,255,0.45)]">
            <button
              type="button"
              onClick={goPrevSlide}
              className="inline-flex items-center gap-1.5 h-9 px-3 sm:px-4 rounded-full text-xs sm:text-sm font-medium text-[#B9EFFF] bg-[#071535]/90 border border-blue-400/30 hover:border-[#55E6FF] hover:text-white transition-all cursor-pointer whitespace-nowrap"
            >
              <ChevronLeft className="w-4 h-4 text-[#55E6FF]" />
              <span className="hidden sm:inline">
                {SLIDES[currentSlideIndex - 1].shortLabel}
              </span>
              <span className="sm:hidden">Prev</span>
            </button>

            <div className="flex items-center gap-1.5 sm:gap-2">
              {SLIDES.map((s) => {
                const isActive = currentSlideIndex === s.index;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => goToSlide(s.index)}
                    title={s.title}
                    aria-label={`Go to ${s.title}`}
                    aria-current={isActive ? 'step' : undefined}
                    className={`h-9 inline-flex items-center justify-center gap-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                      isActive
                        ? 'px-3.5 bg-gradient-to-r from-[#2563EB] via-[#55E6FF] to-[#A78BFA] text-[#020510] shadow-[0_0_16px_rgba(85,230,255,0.8)]'
                        : 'w-9 bg-[#07132f]/80 text-[#B8C4D6] border border-blue-400/20 hover:border-cyan-400/50 hover:text-white'
                    }`}
                  >
                    <SlideNavIcon
                      kind={s.icon}
                      className={`w-4 h-4 ${
                        isActive ? 'text-[#020510]' : 'text-[#55E6FF]'
                      }`}
                    />
                    {isActive && (
                      <span className="hidden md:inline">{s.shortLabel}</span>
                    )}
                  </button>
                );
              })}
            </div>

            {currentSlideIndex < 4 ? (
              <button
                type="button"
                onClick={goNextSlide}
                className="inline-flex items-center gap-1.5 h-9 px-3 sm:px-4 rounded-full text-xs sm:text-sm font-semibold text-[#FFFFFF] bg-gradient-to-r from-[#1D4ED8]/90 via-[#0284C7]/90 to-[#7C3AED]/90 border border-cyan-300/55 shadow-[0_0_18px_-4px_rgba(85,230,255,0.75)] hover:brightness-110 transition-all cursor-pointer whitespace-nowrap"
              >
                <span className="hidden sm:inline">
                  {SLIDES[currentSlideIndex + 1].shortLabel}
                </span>
                <span className="sm:hidden">Next</span>
                <ChevronRight className="w-4 h-4 text-[#E0F9FF]" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => goToSlide(0)}
                className="inline-flex items-center gap-1.5 h-9 px-3 sm:px-4 rounded-full text-xs sm:text-sm font-semibold text-[#FFFFFF] bg-[#071535]/90 border border-violet-400/45 hover:border-[#C084FC] transition-all cursor-pointer whitespace-nowrap"
              >
                <span>Home</span>
                <ChevronRight className="w-4 h-4 text-[#C4B5FD]" />
              </button>
            )}
          </div>
        </nav>
      )}
    </div>
  );
}
