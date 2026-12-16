import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

export interface FeatureOverviewProps {
  whatIsIt: string;
  howItWorks: string;
  mathUsed: string;
  realLife: string;
  demoHeading?: string;
}

export const FeatureOverview: React.FC<FeatureOverviewProps> = ({
  whatIsIt,
  howItWorks,
  mathUsed,
  realLife,
  demoHeading = 'Interactive Demonstration',
}) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-[#0D1119] border border-slate-800/90 overflow-hidden">
        <div className="px-5 py-3 flex items-center justify-between border-b border-slate-800/70">
          <span className="text-xs font-mono text-teal-300">
            Math Guide & Real-Life Notes
          </span>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
          >
            {expanded ? (
              <>
                <span>Hide Notes</span>
                <ChevronUp className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                <span>Show Notes</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>

        {expanded && (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-800/70">
            <div className="p-4 space-y-1.5">
              <div className="text-xs font-semibold text-cyan-300">
                What is it?
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                {whatIsIt}
              </p>
            </div>
            <div className="p-4 space-y-1.5">
              <div className="text-xs font-semibold text-teal-300">
                How does it work?
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                {howItWorks}
              </p>
            </div>
            <div className="p-4 space-y-1.5">
              <div className="text-xs font-semibold text-cyan-300">
                Mathematics Used
              </div>
              <p className="text-xs text-slate-300 leading-relaxed font-mono">
                {mathUsed}
              </p>
            </div>
            <div className="p-4 space-y-1.5">
              <div className="text-xs font-semibold text-teal-300">
                Where Used in Real Life
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                {realLife}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
