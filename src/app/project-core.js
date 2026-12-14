/** Project core: active-pattern/bpm/beats accessors, arranger-lane projection + persist. */
import { S, imported } from './state.js';
import { projectNote, bpmInput } from './dom.js';
import { saveMbzProject } from '../state/store.js';
import {
  arrangementBars, arrangerLanesToSlots, arrangerSlotsToLanes, normalizeArrangeBars, getActivePattern,
} from '../sequencer/project.js';
import { stepsPerBar, totalSteps, beatsFromTimeSignature, clampBpm } from '../sequencer/pattern.js';

export function activePattern() { return getActivePattern(S.project); }
export function getBpm() { return clampBpm(parseInt(bpmInput.value, 10) || 120); }

// ---------- arrangement timeline (one slot = one bar) ----------
export function slotSteps() { return stepsPerBar(getBeats()); }
export function patternStepCount(pat) { return totalSteps(pat?.bars || 1, getBeats()); }
export function arrangeBarCount() {
  return arrangementBars(S.project);
}
function laneSlotsFromProject(length) {
  return arrangerLanesToSlots(S.project.arranger, length || arrangeBarCount());
}
export function reloadArrangerLanes() {
  S.arrangerLanes = laneSlotsFromProject(arrangeBarCount());
}

export function resizeSlotArray(slots, length) {
  return Array.from({ length }, (_, i) => slots?.[i] || '');
}

/** One past the last painted bar, ignoring trailing rests. */
export function arrangeContentBars() {
  return S.arrangerLanes.reduce((max, lane) => {
    let end = 0;
    lane.slots.forEach((value, index) => {
      if (value) end = index + 1;
    });
    return Math.max(max, end);
  }, 0);
}

export function persist() {
  const longest = S.arrangerLanes.reduce(
    (max, lane) => Math.max(max, lane.slots?.length || 0),
    0,
  );
  const bars = normalizeArrangeBars(longest || arrangeBarCount() || 1);
  S.arrangerLanes = S.arrangerLanes.map((lane) => ({
    ...lane,
    slots: resizeSlotArray(lane.slots, bars),
  }));
  S.project.arrangeBars = bars;
  S.project.arranger = arrangerSlotsToLanes(S.arrangerLanes);
  saveMbzProject(S.project);
  updateProjectNote();
}
export function updateProjectNote() {
  const pat = activePattern();
  const mode = S.project.playMode === 'song' ? 'song' : 'live';
  const queued = S.queuedPatternId
    ? ` → ${S.project.patterns.find((p) => p.id === S.queuedPatternId)?.name || '?'}`
    : '';
  projectNote.textContent = `project: magicbeatz-v6 bpm ${S.project.bpm} · ${mode} · ${pat?.name || '?'}${queued}${imported ? ' imported from suite' : ''}`;
}
export function getBeats() { return beatsFromTimeSignature(S.project.timeSignature); }
export function getBars() { return Math.min(4, Math.max(1, activePattern()?.bars || 1)); }
export function getTotalSteps() {
  if (S.project.playMode === 'song') {
    // Song mode: the explicit timeline is one long loop, including rests.
    return arrangeBarCount() * slotSteps();
  }
  return patternStepCount(activePattern());
}
