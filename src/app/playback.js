/** Playback engine: step transport wiring, playhead painting, song-step, capture/take commit. */
import { S } from './state.js';
import { gridEl, arrangeEl, arrangePosEl, captureBtn } from './dom.js';
import { createStepTransport } from '../sequencer/transport.js';
import { beatInfoForStep } from '../sequencer/metronome.js';
import { playChannelHit } from '../audio/banks.js';
import { chordCtx } from './assets.js';
import { ensureAudio, getAudioContext } from '../audio/context.js';
import { getFxChain } from '../audio/fx.js';
import { flushPendingLoads } from '../audio/sampler.js';
import { getBpm as _getBpm, getBeats, getBars, getTotalSteps, slotSteps, arrangeBarCount, activePattern, persist, patternStepCount } from './project-core.js';
import { clamp01, stepsPerBar, createChannel } from '../sequencer/pattern.js';
import { resolveArrangerStep } from '../sequencer/project.js';
import { MAX_CAPTURE_TRACKS, applyCaptureHits, ensurePitchRow, expandChordPadHit, secondsPerStep, snapshotTake, splitCaptureBuffer } from '../sequencer/notes.js';
import { chordEntriesFor } from '../theory/chords.js';
import { drumVoiceLabel, instrumentLabel, DEFAULT_DRUM_KIT_ID } from '../audio/instruments.js';
import { defaultKitForBank } from '../audio/catalog.js';

export function createPlayback(deps) {
  const { fireMetronomeClick, scheduleMetronomeBeat, startCountIn, cancelCountIn, clearMetronomeLights, setPlaying, setActivePattern, renderSession, onTransportStopped, renderGrid, updateVelocityUi, setGridNotice, uniqueTrackName } = deps;
  const getBpm = _getBpm;

function clearPlayheadMarks() {
  gridEl
    .querySelectorAll('.mbz-cell.is-playhead, .mbz-staff-step.is-playhead')
    .forEach((c) => c.classList.remove('is-playhead'));
}

/** Both views tag their columns with data-step, so one selector paints both. */
function playheadMarks(step) {
  return gridEl.querySelectorAll(
    `.mbz-cell[data-step="${step}"], .mbz-staff-step[data-step="${step}"]`,
  );
}

function schedulePlayhead(when, localStep) {
  const delay = Math.max(0, (when - getAudioContext().currentTime) * 1000 - 8);
  window.setTimeout(() => {
    if (!S.playbackUiActive) return;
    clearPlayheadMarks();
    playheadMarks(localStep).forEach((c) => c.classList.add('is-playhead'));
  }, delay);
}

function updateArrangePosition(text) {
  if (arrangePosEl) arrangePosEl.textContent = text;
}

/** Keep the active bar visible while the playhead travels across the timeline. */
function ensureArrangeSlotVisible(cell) {
  const scroller = arrangeEl?.closest('.mbz-arrange-scroll');
  if (!scroller || !cell) return;
  const cellRect = cell.getBoundingClientRect();
  const viewRect = scroller.getBoundingClientRect();
  const pad = 24;
  if (cellRect.left < viewRect.left + pad) {
    scroller.scrollLeft -= viewRect.left + pad - cellRect.left;
  } else if (cellRect.right > viewRect.right - pad) {
    scroller.scrollLeft += cellRect.right - viewRect.right + pad;
  }
}

/** Timeline playhead: highlight the sounding bar and advance within it every step. */
function scheduleArrangePlayhead(when, slotIndex, stepInSlot = 0) {
  const delay = Math.max(0, (when - getAudioContext().currentTime) * 1000 - 8);
  window.setTimeout(() => {
    if (!S.playbackUiActive || S.project.playMode !== 'song') return;
    arrangeEl?.querySelectorAll('.mbz-slot.is-playhead').forEach((c) => c.classList.remove('is-playhead'));
    const cells = arrangeEl
      ? [...arrangeEl.querySelectorAll(`.mbz-slot[data-slot="${slotIndex}"]`)]
      : [];
    if (!cells.length) {
      arrangeEl?.classList.remove('has-playhead');
      return;
    }
    cells.forEach((cell) => cell.classList.add('is-playhead'));
    const cell = cells[0];
    arrangeEl.classList.add('has-playhead');
    // Move through the bar on each transport step (16ths at 4/4).
    const steps = slotSteps();
    const fraction = steps > 1 ? Math.min(1, stepInSlot / steps) : 0;
    const lane = cell.closest('.mbz-arranger-lane');
    const style = getComputedStyle(arrangeEl);
    const labelWidth = lane
      ? (parseFloat(style.getPropertyValue('--lane-label-w')) || 104)
        + (parseFloat(style.getPropertyValue('--lane-gap')) || 6)
      : 0;
    arrangeEl.style.setProperty(
      '--playhead-x',
      `${labelWidth + cell.offsetLeft + cell.offsetWidth * fraction}px`,
    );
    const bar = slotIndex + 1;
    updateArrangePosition(`bar ${bar} / ${arrangeBarCount()}`);
    ensureArrangeSlotVisible(cell);
  }, delay);
}

function clearPlayheads() {
  clearPlayheadMarks();
  arrangeEl?.querySelectorAll('.mbz-slot.is-playhead').forEach((c) => c.classList.remove('is-playhead'));
  arrangeEl?.classList.remove('has-playhead');
  arrangeEl?.style.removeProperty('--playhead-x');
  updateArrangePosition(`bar — / ${arrangeBarCount()}`);
}

/** Schedule a grid playhead clear (used when the sounding pattern ≠ edit view). */
function scheduleGridClear(when) {
  const delay = Math.max(0, (when - getAudioContext().currentTime) * 1000 - 8);
  window.setTimeout(() => {
    if (!S.playbackUiActive) return;
    clearPlayheadMarks();
  }, delay);
}

/** Song end with loop off: let the final step sound, then park the UI. */
function scheduleSongEnd(when) {
  const delay = Math.max(0, (when - getAudioContext().currentTime) * 1000 + 60);
  window.setTimeout(() => {
    if (S.project.playMode !== 'song' || S.project.arrangeLoop !== false) return;
    if (transport.isRunning()) return; // still looping (mode flipped mid-bar)
    onTransportStopped();
  }, delay);
}

function playPatternChannels(pat, idx, when) {
  for (const ch of pat.channels) {
    if (ch.mute) continue;
    const anySolo = pat.channels.some((c) => c.solo);
    if (anySolo && !ch.solo) continue;
    const step = ch.steps[idx];
    if (!step) continue;
    playChannelHit(ch, when, step.velocity, chordCtx());
  }
}

function setSoundingPatterns(ids) {
  const next = new Set(ids);
  const same = next.size === S.songPlayingPatternIds.size
    && [...next].every((id) => S.songPlayingPatternIds.has(id));
  if (same) return;
  S.songPlayingPatternIds = next;
  renderSession();
}

/** Song mode: the arrangement timeline owns the loop; layers pick the voices. */
function onSongStep(stepIndex, total, when) {
  const totalBars = arrangeBarCount();
  const barSteps = slotSteps();
  const barIndex = Math.floor(stepIndex / barSteps);
  const stepInBar = stepIndex % barSteps;

  const resolvedLanes = resolveArrangerStep(S.project, stepIndex, totalBars);
  scheduleArrangePlayhead(when, barIndex, stepInBar);

  // Every active layer plays its entire Grid; layers mix and nothing is
  // deduplicated. Mute/solo stay scoped inside each Grid.
  const sounding = [];
  let activeLane = null;
  for (const resolved of resolvedLanes) {
    if (!resolved) continue;
    if (!activeLane && resolved.pattern.id === S.project.activePatternId) activeLane = resolved;
    sounding.push(resolved.pattern.id);
    playPatternChannels(resolved.pattern, resolved.localStep, when);
  }
  setSoundingPatterns(sounding);
  if (activeLane) schedulePlayhead(when, activeLane.localStep);
  else scheduleGridClear(when);
  if (!S.project.arrangeLoop && stepIndex >= total - 1) scheduleSongEnd(when);
}

const transport = createStepTransport({
  getBpm,
  getBeatsPerMeasure: getBeats,
  getBars,
  getTotalSteps,
  getLoop: () => S.project.playMode !== 'song' || S.project.arrangeLoop !== false,
  getSwing: () => clamp01(S.project.swing),
  onStep(stepIndex, _total, when) {
    if (stepIndex === 0) {
      // Pattern mode: commit the pass that just ended and re-anchor the take on
      // this downbeat, so the grid fills in while the loop keeps running. Hits
      // the perform clock already scheduled for this pass stay buffered
      // (splitCaptureBuffer cuts at `when`). Song mode keeps one frozen origin:
      // its slots have mixed lengths, so per-pass folding would be wrong.
      if (S.capturing && S.project.playMode !== 'song') {
        commitCapture({ until: when, pass: true });
        S.captureOrigin = when;
      }
      S.loopOriginTime = when;
    }
    // Metronome: one click + one light per beat, accent on beat 1 of the bar.
    const beat = beatInfoForStep(stepIndex, getBeats());
    if (beat.isBeat) {
      if (S.metronomePrefs.enabled) fireMetronomeClick(when, beat.isAccent);
      scheduleMetronomeBeat(when, beat.beatIndex);
    }
    if (S.project.playMode === 'song') {
      onSongStep(stepIndex, _total, when);
      return;
    }
    // Live mode: consume a queued clip at the next bar boundary so the
    // new pattern restarts cleanly on its step 0.
    let idx = stepIndex;
    if (S.queuedPatternId && stepIndex % Math.max(1, stepsPerBar(getBeats())) === 0) {
      if (S.project.patterns.some((p) => p.id === S.queuedPatternId)
        && S.queuedPatternId !== S.project.activePatternId) {
        setActivePattern(S.queuedPatternId);
        if (idx !== 0) {
          transport.setStep(0);
          idx = 0;
        }
      }
      S.queuedPatternId = null;
      renderSession();
    }
    const pat = activePattern();
    if (!pat) return;
    schedulePlayhead(when, idx);
    playPatternChannels(pat, idx, when);
  },
});

/**
 * Arm the recorder: one-level undo snapshot, fresh buffer, pass counter.
 * `origin` is the downbeat the first pass will quantize against.
 */
function beginTake(origin) {
  S.capturing = true;
  S.recordBuffer = [];
  S.capturePass = 0;
  S.captureNotes = 0;
  S.lastTake = null;
  S.captureOrigin = Number(origin) || 0;
  S.takeSnapshot = snapshotTake(activePattern()) || null;
  captureBtn?.classList.add('is-on');
  updateUndoButton();
}

/** Disarm the recorder: flush the pass in flight, keep the snapshot for undo. */
function endTake() {
  if (!S.capturing) return;
  commitCapture();
  S.capturing = false;
  S.recordBuffer = [];
  captureBtn?.classList.remove('is-on');
  // A take that wrote nothing has nothing to undo.
  if (!S.capturePass) S.takeSnapshot = null;
  updateUndoButton();
}

/** Enable the grid's `undo take` button while a take can still be rolled back. */
function updateUndoButton() {
  const btn = document.querySelector('[data-grid-undo]');
  if (!btn) return;
  const pat = activePattern();
  const usable = !!S.takeSnapshot && !!pat
    && (!S.takeSnapshot.patternId || S.takeSnapshot.patternId === pat.id);
  btn.disabled = !usable;
  const detail = S.lastTake?.written
    ? ` — last take: ${S.lastTake.written} note${S.lastTake.written === 1 ? '' : 's'}`
      + ` over ${S.lastTake.pass} pass${S.lastTake.pass === 1 ? '' : 'es'}`
    : '';
  btn.title = usable ? `Roll back the last take${detail}` : 'Roll back the last take';
}

/** Shared ▶ / ⏺ start path: count-in, then playback on the exact downbeat. */
function startPlayback({ record = false } = {}) {
  ensureAudio();
  // First guaranteed gesture: build the FX chain now so the first knob
  // sweep has no mid-play master-bus rewire hiccup.
  try { getFxChain(); } catch { /* offline */ }
  flushPendingLoads();
  if (record) {
    beginTake(0); // real origin arrives with the count-in downbeat below
    captureBtn?.classList.add('is-on');
  }
  S.playbackUiActive = true;
  const downbeat = startCountIn();
  // Captured hits quantize from the count-in's downbeat, not from the press.
  if (record) {
    S.loopOriginTime = downbeat;
    S.captureOrigin = downbeat;
  }
  if (!transport.start(downbeat)) {
    cancelCountIn();
    S.playbackUiActive = false;
    return false;
  }
  S.songPlayingPatternIds = new Set();
  if (S.project.playMode === 'song') clearPlayheads();
  setPlaying(true);
  renderSession();
  return true;
}

/** Drum row for a captured pad hit: the row for this voice, or a fresh one. */
function ensureDrumRow(pat, hit, len) {
  const voiceId = hit.entry?.voiceId || 'kick';
  const kitId = S.padMap.kits?.[hit.bank] || defaultKitForBank(hit.bank) || DEFAULT_DRUM_KIT_ID;
  const existing = pat.channels.find((c) => c.type === 'percussion' && c.voiceId === voiceId);
  if (existing) {
    existing.kitId = kitId;
    return { channel: existing, created: false, blocked: false };
  }
  if (pat.channels.length >= MAX_CAPTURE_TRACKS) {
    return { channel: null, created: false, blocked: true };
  }
  const channel = createChannel({
    type: 'percussion',
    voiceId,
    kitId,
    name: uniqueTrackName(pat, 'percussion', drumVoiceLabel(voiceId)),
    steps: Array.from({ length: len }, () => null),
  });
  pat.channels.push(channel);
  return { channel, created: true, blocked: false };
}

/** Note row for a captured hit: one row per instrument + pitch + octave. */
function ensureKeyRow(pat, note, len) {
  return ensurePitchRow(pat, note, {
    len,
    name: uniqueTrackName(pat, 'note', instrumentLabel(note.instrumentId)),
  });
}

/**
 * Write one pass of the take into the active clip.
 *
 * Keys, note pads and chord pads land on their own pitch row — created on
 * demand — so a played chord shows up as one column of lit rows instead of
 * being dropped or retriggered on a single fixed-pitch row. In `overdub` mode
 * only the steps this pass touches are rewritten, so passes layer onto each
 * other; in `replace` mode the instrument rows this pass played are cleared
 * first, so replaying a bar fixes what you re-play.
 *
 * `until` is the next pass boundary: recording over a looping clip calls this
 * every time the loop wraps, which commits the hits of the pass that just ended
 * and keeps the ones the perform clock already scheduled for the next one.
 */
function commitCapture({ until = Infinity, pass = false } = {}) {
  const split = splitCaptureBuffer(S.recordBuffer, until);
  S.recordBuffer = split.pending;
  if (!split.ready.length) return;
  const ready = split.ready;
  const pat = activePattern();
  if (!pat) {
    S.recordBuffer = [];
    return;
  }
  const len = Math.max(1, patternStepCount(pat));
  const res = applyCaptureHits(pat, ready, {
    originTime: S.captureOrigin,
    stepSeconds: secondsPerStep(getBpm()),
    stepCount: len,
    mode: S.recordMode,
    ensureDrum: (hit, steps) => ensureDrumRow(pat, hit, steps),
    ensureKey: (note, steps) => ensureKeyRow(pat, note, steps),
    expandPad: (hit) => expandChordPadHit(hit, chordEntriesFor(hit.entry || {}, chordCtx())),
  });
  S.capturePass += 1;
  S.captureNotes += res.written;
  S.lastTake = { patternId: pat.id, written: res.written, pass: S.capturePass };
  if (res.blocked) {
    setGridNotice(`capture: ${MAX_CAPTURE_TRACKS}-track cap · extra notes ignored`);
  } else if (pass) {
    // Mid-take progress: the grid fills in as the loop wraps.
    setGridNotice(`capture: pass ${S.capturePass} · ${res.written} note${res.written === 1 ? '' : 's'}`, 2000);
  } else if (S.capturePass > 1) {
    setGridNotice(`capture: ${S.captureNotes} notes over ${S.capturePass} passes`);
  } else if (S.recordMode === 'replace' && res.cleared) {
    setGridNotice(`capture: ${res.written} note${res.written === 1 ? '' : 's'} · replaced ${res.cleared}`);
  } else if (res.created) {
    setGridNotice(`capture: +${res.created} row${res.created === 1 ? '' : 's'}`);
  }
  flushCaptureUi();
}

/** Repaint the grid after a capture pass, at most once per frame. */
function flushCaptureUi() {
  if (S.captureUiTimer) return;
  S.captureUiTimer = window.setTimeout(() => {
    S.captureUiTimer = 0;
    persist();
    renderGrid();
    updateVelocityUi();
    updateUndoButton();
  }, 0);
}

  return { transport, clearPlayheads, beginTake, endTake, updateUndoButton, startPlayback, commitCapture, ensureDrumRow, ensureKeyRow, updateArrangePosition };
}
