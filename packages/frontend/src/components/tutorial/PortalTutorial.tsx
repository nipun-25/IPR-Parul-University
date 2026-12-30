'use client';

import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Compass, Play, RotateCcw, X } from 'lucide-react';
import { TUTORIAL_STEPS, TUTORIAL_STORAGE_KEY } from './tutorialSteps';

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface TutorialTriggerButtonProps {
  onClick: () => void;
}

export function TutorialTriggerButton({ onClick }: TutorialTriggerButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-tutorial="tutorial-trigger"
      className="inline-flex items-center gap-1.5 rounded-full border border-brand/30 bg-brand/5 px-3 py-1.5 text-xs font-extrabold uppercase tracking-wider text-brand transition hover:border-brand hover:bg-brand hover:text-white focus:outline-none focus:ring-2 focus:ring-brand/40"
      title="Start interactive portal tutorial"
    >
      <Play className="h-3.5 w-3.5 fill-current" />
      <span>Tutorial</span>
    </button>
  );
}

interface PortalTutorialProps {
  isOpen: boolean;
  onClose: () => void;
}

export function PortalTutorial({ isOpen, onClose }: PortalTutorialProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [completed, setCompleted] = useState(false);
  const [spotlight, setSpotlight] = useState<SpotlightRect | null>(null);
  const [cardPos, setCardPos] = useState<{ top: number; left: number; centered: boolean }>({
    top: 0,
    left: 0,
    centered: true
  });

  const totalSteps = TUTORIAL_STEPS.length;
  const currentStep = TUTORIAL_STEPS[stepIndex];

  const markCompleted = useCallback(() => {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(TUTORIAL_STORAGE_KEY, 'true');
      } catch {
        // Ignore storage errors in restricted contexts
      }
    }
  }, []);

  const handleClose = useCallback(() => {
    markCompleted();
    setCompleted(false);
    setStepIndex(0);
    onClose();
  }, [markCompleted, onClose]);

  const handleNext = useCallback(() => {
    if (stepIndex < totalSteps - 1) {
      setStepIndex((prev) => prev + 1);
    } else {
      markCompleted();
      setCompleted(true);
    }
  }, [markCompleted, stepIndex, totalSteps]);

  const handlePrev = useCallback(() => {
    if (completed) {
      setCompleted(false);
      setStepIndex(totalSteps - 1);
      return;
    }
    if (stepIndex > 0) {
      setStepIndex((prev) => prev - 1);
    }
  }, [completed, stepIndex, totalSteps]);

  const handleRestart = useCallback(() => {
    setCompleted(false);
    setStepIndex(0);
  }, []);

  // Keyboard navigation
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
      if (e.key === 'ArrowRight' && !completed) handleNext();
      if (e.key === 'ArrowLeft') handlePrev();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [completed, handleClose, handleNext, handlePrev, isOpen]);

  // Measure target element, scroll into view, and position floating card
  const updatePosition = useCallback(() => {
    if (!isOpen || completed || !currentStep || typeof window === 'undefined') {
      setSpotlight(null);
      return;
    }

    const el = document.querySelector(currentStep.selector) as HTMLElement | null;
    if (!el) {
      setSpotlight(null);
      setCardPos({ top: 0, left: 0, centered: true });
      return;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setSpotlight(null);
      setCardPos({ top: 0, left: 0, centered: true });
      return;
    }

    const padding = 8;
    const spot: SpotlightRect = {
      top: Math.max(4, rect.top - padding),
      left: Math.max(4, rect.left - padding),
      width: rect.width + padding * 2,
      height: rect.height + padding * 2
    };
    setSpotlight(spot);

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardWidth = Math.min(380, vw - 32);
    const cardHeight = 290;
    const gap = 16;

    // Mobile / narrow screens: center card cleanly
    if (vw < 640) {
      setCardPos({ top: 0, left: 0, centered: true });
      return;
    }

    // Prefer below, then above, then right, then left
    let top = spot.top + spot.height + gap;
    let left = Math.min(Math.max(16, spot.left), vw - cardWidth - 16);

    if (top + cardHeight > vh - 16) {
      const aboveTop = spot.top - cardHeight - gap;
      if (aboveTop >= 16) {
        top = aboveTop;
      } else {
        // Place to the right or left of the spotlight
        top = Math.min(Math.max(16, spot.top), vh - cardHeight - 16);
        if (spot.left + spot.width + gap + cardWidth <= vw - 16) {
          left = spot.left + spot.width + gap;
        } else if (spot.left - gap - cardWidth >= 16) {
          left = spot.left - gap - cardWidth;
        } else {
          setCardPos({ top: 0, left: 0, centered: true });
          return;
        }
      }
    }

    setCardPos({ top, left, centered: false });
  }, [completed, currentStep, isOpen]);

  useEffect(() => {
    if (!isOpen || completed || !currentStep || typeof window === 'undefined') return;
    const el = document.querySelector(currentStep.selector) as HTMLElement | null;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
    const timer = setTimeout(updatePosition, 220);
    return () => clearTimeout(timer);
  }, [completed, currentStep, isOpen, stepIndex, updatePosition]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [isOpen, updatePosition]);

  if (!isOpen) return null;

  const progressPercent = completed ? 100 : Math.round(((stepIndex + 1) / totalSteps) * 100);

  return (
    <div
      className="fixed inset-0 z-[100]"
      role="dialog"
      aria-modal="true"
      aria-label="Interactive Portal Tutorial"
      data-testid="portal-tutorial-overlay"
    >
      {/* Dark semi-transparent backdrop */}
      {spotlight ? (
        <div
          className="pointer-events-none fixed rounded-2xl transition-all duration-300 ease-out"
          style={{
            top: spotlight.top,
            left: spotlight.left,
            width: spotlight.width,
            height: spotlight.height,
            boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.72), 0 0 0 3px rgba(153, 27, 27, 0.9), 0 0 24px rgba(153, 27, 27, 0.45)'
          }}
        />
      ) : (
        <div className="fixed inset-0 bg-slate-900/75 backdrop-blur-[1px] transition-opacity duration-300" />
      )}

      {/* Clickable backdrop to prevent accidental clicks on underlying UI */}
      <div className="fixed inset-0" onClick={handleClose} aria-hidden="true" />

      {/* Floating Tutorial Card */}
      <div
        className={`fixed z-[101] w-[calc(100vw-2rem)] max-w-[380px] overflow-hidden rounded-[20px] bg-white shadow-2xl transition-all duration-300 ease-out ${
          cardPos.centered ? 'left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2' : ''
        }`}
        style={cardPos.centered ? undefined : { top: cardPos.top, left: cardPos.left }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Thin gradient top border */}
        <div className="h-1.5 w-full bg-gradient-to-r from-brand via-red-600 to-amber-500" />

        <div className="p-6">
          {/* Header row: Step indicator & Close button */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-brand">
              <Compass className="h-4 w-4" />
              <span>{completed ? 'TUTORIAL COMPLETE' : `STEP ${stepIndex + 1} OF ${totalSteps}`}</span>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close tutorial"
              className="rounded-lg p-1 text-gray-400 transition hover:bg-gray-100 hover:text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand/40"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Progress bar */}
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
            <div
              className="h-full rounded-full bg-brand transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          {completed ? (
            <div className="mt-5 space-y-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <h2 className="text-xl font-bold text-gray-900">You’re All Set!</h2>
              </div>
              <p className="text-sm leading-relaxed text-gray-600">
                You’ve completed the Parul University IPR Cell Portal walkthrough. You can restart this tutorial anytime using the <strong>Tutorial</strong> button in the top navigation bar.
              </p>
              <div className="flex items-center justify-between border-t border-gray-100 pt-4">
                <button
                  type="button"
                  onClick={handleRestart}
                  className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-gray-500 transition hover:text-brand"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Restart</span>
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-5 py-2.5 text-xs font-bold uppercase tracking-wider text-white shadow-sm transition hover:bg-brand/90"
                >
                  <span>Finish</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              <h2 className="text-xl font-bold leading-snug text-gray-900">{currentStep.title}</h2>
              <p className="text-sm leading-relaxed text-gray-600">{currentStep.description}</p>

              {currentStep.pathHint && (
                <div className="inline-block rounded-lg border border-brand/20 bg-brand/5 px-2.5 py-1 font-mono text-[11px] font-semibold text-brand">
                  PATH: {currentStep.pathHint}
                </div>
              )}

              <div className="flex items-center justify-between border-t border-gray-100 pt-4">
                <div className="flex items-center gap-3">
                  {stepIndex > 0 ? (
                    <button
                      type="button"
                      onClick={handlePrev}
                      className="inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wider text-gray-500 transition hover:text-gray-900"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      <span>Previous</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleClose}
                      className="text-xs font-bold uppercase tracking-wider text-gray-400 transition hover:text-gray-700"
                    >
                      Skip
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleNext}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-5 py-2.5 text-xs font-bold uppercase tracking-wider text-white shadow-sm transition hover:bg-brand/90"
                >
                  <span>{stepIndex === totalSteps - 1 ? 'Finish' : 'Next'}</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
