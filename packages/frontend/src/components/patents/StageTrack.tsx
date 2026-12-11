import React from 'react';
import { Check } from 'lucide-react';
import { PATENT_STAGE_LABELS, PATENT_WORKFLOW_STAGES, TERMINAL_PATENT_STAGES, isPatentStage, type PatentStage } from '@ipr/shared/stages';

/** The 7 workflow stages with the current one highlighted; closed cases say so. */
export function StageTrack({ stage, testId = 'stage-track' }: { stage: string; testId?: string }) {
  const closed = isPatentStage(stage) && TERMINAL_PATENT_STAGES.includes(stage) && stage !== 'GRANTED';
  const idx = (PATENT_WORKFLOW_STAGES as readonly string[]).indexOf(stage);
  return (
    <ol className="grid grid-cols-[repeat(auto-fit,minmax(5rem,1fr))] gap-1.5" data-testid={testId}>
      {PATENT_WORKFLOW_STAGES.map((s, i) => {
        const done = idx >= 0 && (i < idx || (s === 'GRANTED' && stage === 'GRANTED'));
        const current = i === idx && stage !== 'GRANTED';
        return (
          <li
            key={s}
            aria-current={current ? 'step' : undefined}
            className={`rounded-xl border px-2 py-2 text-center text-[11px] font-semibold ${current ? 'border-rose-500 bg-rose-50 text-rose-800' : done ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-canvas-line bg-white text-gray-400'}`}
          >
            {done && <Check className="w-3 h-3 inline mr-0.5" />}
            {PATENT_STAGE_LABELS[s].split(' (')[0]}
          </li>
        );
      })}
      {closed && (
        <li className="col-span-full mt-1 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-800">
          Case closed as {PATENT_STAGE_LABELS[stage as PatentStage]}
        </li>
      )}
    </ol>
  );
}
