import React from 'react';
import { motion } from 'motion/react';

export type SectionTopicTheme = 'voice' | 'waveform' | 'frequency' | 'ramanujan';

interface SectionVisualHeaderProps {
  badgeLabel: string;
  categoryLabel: string;
  headingId: string;
  title: string;
  description: string;
  topic: SectionTopicTheme;
  rightSlot?: React.ReactNode;
}

const TopicMiniIcon: React.FC<{ topic: SectionTopicTheme }> = ({ topic }) => {
  if (topic === 'voice') {
    return (
      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className="w-3.5 h-3.5 shrink-0">
        <rect x="7" y="2.5" width="6" height="9.5" rx="3" stroke="#55E6FF" strokeWidth="1.7" />
        <path d="M4.5 9.5A5.5 5.5 0 0 0 15.5 9.5M10 15v2.5M7.5 17.5h5" stroke="#55E6FF" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  if (topic === 'waveform') {
    return (
      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className="w-3.5 h-3.5 shrink-0">
        <path d="M2 10h2.5l2-5.5 3 11 2.5-8 2 4.5 1.5-2H18" stroke="#55E6FF" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (topic === 'frequency') {
    return (
      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className="w-3.5 h-3.5 shrink-0">
        <path d="M3 16V10M7.5 16V6M12 16V3.5M16.5 16V8.5" stroke="#C4B5FD" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 14" fill="none" aria-hidden="true" className="w-4 h-3 shrink-0">
      <path
        d="M6.5 2.5C3.8 2.5 2 4.4 2 7s1.8 4.5 4.5 4.5c2.7 0 4.3-2.5 5.5-4.5 1.2-2 2.8-4.5 5.5-4.5C20.2 2.5 22 4.4 22 7s-1.8 4.5-4.5 4.5c-2.7 0-4.3-2.5-5.5-4.5-1.2-2-2.8-4.5-5.5-4.5Z"
        stroke="#C4B5FD"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
};

/** Topic-specific animated glowing DSP emblem rendered beside each Section heading */
const TopicAnimatedEmblem: React.FC<{ topic: SectionTopicTheme }> = ({ topic }) => {
  if (topic === 'voice') {
    const heights = [38, 72, 95, 58, 86, 44, 68];
    return (
      <div
        aria-hidden="true"
        className="relative h-14 w-14 sm:h-16 sm:w-16 rounded-2xl border border-cyan-400/40 bg-[#030d26]/90 flex items-end justify-center gap-[3.5px] px-2.5 pb-3 shadow-[0_0_28px_-6px_rgba(85,230,255,0.65)] shrink-0 overflow-hidden"
      >
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(85,230,255,0.22),transparent_70%)]" />
        {heights.map((h, i) => (
          <span
            key={i}
            style={{
              height: `${Math.round((h / 100) * 32)}px`,
              animationDelay: `${i * 0.14}s`,
            }}
            className="w-[3.5px] rounded-full bg-gradient-to-t from-[#3B82F6] via-[#55E6FF] to-[#E0F9FF] animate-eq-bar shadow-[0_0_8px_rgba(85,230,255,0.85)]"
          />
        ))}
      </div>
    );
  }

  if (topic === 'waveform') {
    return (
      <div
        aria-hidden="true"
        className="relative h-14 w-14 sm:h-16 sm:w-16 rounded-2xl border border-sky-400/40 bg-[#030d26]/90 flex items-center justify-center shadow-[0_0_28px_-6px_rgba(56,189,248,0.65)] shrink-0 overflow-hidden"
      >
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(139,92,246,0.24),transparent_72%)]" />
        <svg viewBox="0 0 64 44" fill="none" className="w-12 h-9 relative z-10">
          <defs>
            <linearGradient id="wfBadgeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#3B82F6" />
              <stop offset="50%" stopColor="#55E6FF" />
              <stop offset="100%" stopColor="#C084FC" />
            </linearGradient>
          </defs>
          <motion.path
            d="M2 22 C8 22, 10 8, 16 8 C22 8, 22 36, 28 36 C34 36, 34 4, 40 4 C46 4, 46 38, 52 38 C56 38, 58 22, 62 22"
            stroke="url(#wfBadgeGrad)"
            strokeWidth="2.6"
            strokeLinecap="round"
            initial={{ pathLength: 0.25, opacity: 0.6 }}
            animate={{ pathLength: [0.35, 1, 0.35], opacity: [0.75, 1, 0.75] }}
            transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}
          />
          <line
            x1="2"
            y1="22"
            x2="62"
            y2="22"
            stroke="#55E6FF"
            strokeOpacity="0.28"
            strokeDasharray="3 3"
          />
        </svg>
      </div>
    );
  }

  if (topic === 'frequency') {
    const bars = [26, 48, 86, 62, 98, 72, 42, 64, 34];
    return (
      <div
        aria-hidden="true"
        className="relative h-14 w-14 sm:h-16 sm:w-16 rounded-2xl border border-violet-400/45 bg-[#040c26]/90 flex items-end justify-center gap-[2.5px] px-2 pb-3 shadow-[0_0_28px_-6px_rgba(167,139,250,0.65)] shrink-0 overflow-hidden"
      >
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(192,132,252,0.22),transparent_70%)]" />
        {bars.map((h, i) => (
          <span
            key={i}
            style={{
              height: `${Math.round((h / 100) * 34)}px`,
              animationDelay: `${i * 0.11}s`,
            }}
            className="w-[3px] rounded-t-full bg-gradient-to-t from-[#3B82F6] via-[#C084FC] to-[#55E6FF] animate-eq-bar"
          />
        ))}
      </div>
    );
  }

  // topic === 'ramanujan'
  return (
    <div
      aria-hidden="true"
      className="relative h-14 w-14 sm:h-16 sm:w-16 rounded-2xl border border-cyan-400/45 bg-[#030c26]/90 flex items-center justify-center shadow-[0_0_30px_-6px_rgba(85,230,255,0.65)] shrink-0 overflow-hidden"
    >
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(85,230,255,0.2),rgba(139,92,246,0.16)_60%,transparent_80%)]" />
      <svg
        viewBox="0 0 64 64"
        fill="none"
        className="w-12 h-12 relative z-10 animate-slow-spin"
      >
        <circle
          cx="32"
          cy="32"
          r="22"
          stroke="#55E6FF"
          strokeOpacity="0.6"
          strokeWidth="1.4"
          strokeDasharray="4 4"
        />
        <ellipse
          cx="32"
          cy="32"
          rx="22"
          ry="10"
          stroke="#C084FC"
          strokeWidth="1.6"
        />
        <ellipse
          cx="32"
          cy="32"
          rx="22"
          ry="10"
          stroke="#38BDF8"
          strokeWidth="1.6"
          transform="rotate(60 32 32)"
        />
        <ellipse
          cx="32"
          cy="32"
          rx="22"
          ry="10"
          stroke="#55E6FF"
          strokeWidth="1.6"
          transform="rotate(120 32 32)"
        />
        <circle cx="32" cy="32" r="3.5" fill="#E0F9FF" />
      </svg>
    </div>
  );
};

export const SectionVisualHeader: React.FC<SectionVisualHeaderProps> = ({
  badgeLabel,
  categoryLabel,
  headingId,
  title,
  description,
  topic,
  rightSlot,
}) => {
  const isVioletPrimary = topic === 'frequency' || topic === 'ramanujan';

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
      className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 mb-7 sm:mb-9"
    >
      <div className="flex items-start gap-4 sm:gap-5 max-w-3xl">
        <TopicAnimatedEmblem topic={topic} />

        <div className="min-w-0 flex-1">
          {/* Highlighted Visual Topic Badge + Category Eyebrow */}
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 mb-2">
            <span
              className={`inline-flex items-center gap-2 px-3 py-1 rounded-full font-mono text-[11px] sm:text-xs font-bold tracking-[0.16em] uppercase border ${
                isVioletPrimary
                  ? 'border-violet-400/55 bg-violet-500/15 text-[#E9D5FF] shadow-[0_0_18px_-4px_rgba(167,139,250,0.75)]'
                  : 'border-cyan-400/55 bg-cyan-500/15 text-[#55E6FF] shadow-[0_0_18px_-4px_rgba(85,230,255,0.75)]'
              }`}
            >
              <TopicMiniIcon topic={topic} />
              {badgeLabel}
            </span>

            <span className="font-mono text-xs sm:text-[13px] font-medium tracking-[0.14em] uppercase text-[#B9EFFF]">
              {categoryLabel}
            </span>
          </div>

          {/* Animated Luminous Gradient Heading */}
          <h2
            id={headingId}
            className={`font-cinzel text-3xl sm:text-4xl lg:text-[44px] font-bold tracking-[0.05em] leading-[1.12] text-balance ${
              isVioletPrimary
                ? 'section-heading-animated-violet'
                : 'section-heading-animated'
            }`}
          >
            {title}
          </h2>

          {/* Animated Glowing Signal Underline Sweep */}
          <div
            aria-hidden="true"
            className="relative mt-2.5 h-[2.5px] w-full max-w-[340px] rounded-full bg-blue-950/80 overflow-hidden"
          >
            <div className="absolute inset-0 bg-gradient-to-r from-[#3B82F6]/60 via-[#55E6FF]/75 to-[#C084FC]/60 opacity-65" />
            <div className="absolute inset-y-0 w-1/3 rounded-full bg-gradient-to-r from-transparent via-[#FFFFFF] to-transparent section-signal-sweep" />
          </div>

          <p className="mt-3 text-sm sm:text-[15.5px] text-[#CBD5E1] leading-relaxed max-w-2xl">
            {description}
          </p>
        </div>
      </div>

      {rightSlot && (
        <div className="flex flex-wrap items-center gap-3 self-start lg:self-end shrink-0">
          {rightSlot}
        </div>
      )}
    </motion.div>
  );
};
