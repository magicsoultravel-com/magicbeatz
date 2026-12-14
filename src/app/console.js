/**
 * magicbeatz console — standalone AKAI MPK mini console (src/app/console.js).
 * Composition root: transport + pads + keys + grid + MIDI wiring.
 */
import { getAudioContext, ensureAudio } from '../audio/context.js';
import {
  clamp01,
  stepsPerBar, createEmptyPattern,
  DEFAULT_VELOCITY, STEPS_PER_BEAT,
  createChannel,
} from '../sequencer/pattern.js';
import {
  resolveArrangerStep, duplicatePattern,
  MAX_ARRANGE_BARS, normalizeArrangeBars,
  ARRANGER_LANES,
} from '../sequencer/project.js';
import { createStepTransport } from '../sequencer/transport.js';
import { beatInfoForStep } from '../sequencer/metronome.js';
import { playChannelHit } from '../audio/banks.js';
import {
  MAX_CAPTURE_TRACKS, applyCaptureHits, ensurePitchRow, expandChordPadHit, padPerformNotes,
  pruneEmptyNoteRows, restoreTake, secondsPerStep, snapshotTake, splitCaptureBuffer,
} from '../sequencer/notes.js';
import { playPercussionVoice, PERCUSSION_BANK } from '../audio/percussion.js';
import {
  playPitchedInstrument, playPitchedChord, playPitchedStep,
  startPitchedSustain, stopPitchedSustain, releaseStepGates,
} from '../audio/voices.js';
import { chordEntriesFor, chordLabel, chordNameOptions } from '../theory/chords.js';
import {
  savePadMap, applyCurve, PAD_ORDER, getLearnSlot, setLearnSlot,
  padCollisions, DEFAULT_KEYS_CHANNEL,
} from '../pads/model.js';
import { padFromNumpadCode } from '../pads/keymap.js';
import { connectMbzMidi } from '../midi/connection.js';
import { queryFirmwareVersion } from '../midi/firmware.js';
import {
  PITCH_ORDER, pitchOctFromMidi, pitchToMidi, midiFromBase,
  PC_NOTE_OFFSETS, midiRangeForKeys,
} from '../midi/notes.js';
import { setMasterLevel, peekMasterLevel } from '../audio/context.js';
import { getFxChain } from '../audio/fx.js';
import { registerCoreParams, syncDelayToBpm } from '../params/coreParams.js';
import { saveStickMap } from '../params/stick.js';
import { refreshKnobUIFromParams } from '../params/dispatch.js';
import { getParam } from '../params/registry.js';
import {
  resolveInstrument, instrumentLabel, drumVoiceLabel, DEFAULT_DRUM_KIT_ID,
} from '../audio/instruments.js';
import { resolveKitOr, defaultKitForBank } from '../audio/catalog.js';
import {
  ensureSample, onSamplerStatus, preloadDefaults, flushPendingLoads,
  sampleStatus, drumSampleId,
} from '../audio/sampler.js';
import { openSoundBrowser, openKitBrowser } from './sound-browser.js';
import { closeTrackPopover } from './track-popover.js';
import { esc } from './esc.js';
import { createKnobsUi } from './knobs.js';
import { activePattern, getBpm, getBeats, getBars, getTotalSteps, slotSteps, patternStepCount, arrangeBarCount, reloadArrangerLanes, arrangeContentBars, persist, updateProjectNote } from './project-core.js';
import { createProjectFiles } from './project-files.js';
import { createMetronomeUi } from './metronome-ui.js';
import { createStickFx } from './stick-fx.js';
import { createPerformUi } from './perform-ui.js';
import { createMidiIn, pushMidiLog } from './midi-in.js';
import { createGrid } from './grid.js';
import { createStepEditor } from './step-editor.js';
import { createPads } from './pads.js';
import { createPadEditors } from './pad-editors.js';
import { S, imported } from './state.js';
import {
  octLabel, bankLabel, playBtn, stopBtn,
  bpmInput, swingInput, swingVal, sigSelect, barsSelect, captureBtn,
  recordModeSelect, projectNote, projectExportBtn, projectImportBtn, projectFileInput, padsEl,
  gridEl, velInput, velVal, keyboardEl, keysInst, kitABtn, kitBBtn,
  keysCurveSel, keysRepeatBtn, repeatRateSel, keysArpBtn, arpModeSel, arpRateSel,
  arpOctavesSel, arpLatchInput, perfDrawerEl, perfStateEl, padEditorsEl,
  modeLiveBtn, modeSongBtn, launchBtn, launchHintEl,
  clipsEl, arrangeEl, arrangeLenEl, arrangeLoopEl, arrangeAddBtn, arrangeDelBtn,
  arrangeClearBtn, arrangeLenMenu, arrangeBarsButtons, arrangeRulerEl,
  arrangePosEl, arrangePaintEl, gridPanelEl, patternNewBtn, patternDupBtn, patternRenBtn, patternDelBtn,
} from './dom.js';
import {
  loadKeysInstrumentPref, saveKeysInstrumentPref, loadKeysCurvePref,
  saveKeysCurvePref, saveKeysPerformPref, saveRecordModePref,
} from './prefs.js';
import { mbzAsset, theory, chordCtx, proveAssets } from './assets.js';

const PITCH_LABELS = PITCH_ORDER;
function pitchOct(midi) { return pitchOctFromMidi(midi); }

const CLIP_COLORS = ['#ff5d5d', '#ffb84d', '#57e6a8', '#6aa8ff', '#c07bff', '#ff8ad8', '#4de1e8', '#9ae66e'];
const MAX_CLIP_PATTERNS = 16;
function clipColor(i) { return CLIP_COLORS[i % CLIP_COLORS.length]; }

// ---------- note repeat + arpeggiator ----------
const { renderKnobs, renderKnobPopoverValues, syncParamRegistry, paintKnobArc, applyKnobDrag } =
  createKnobsUi({ activePattern, syncControlsFromProject, syncFxStrip, persist, renderGrid });
const { renderPadEditors } = createPadEditors({ renderPads: () => renderPads(), padLabel, pitchOct, PITCH_LABELS });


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

const metroUi = createMetronomeUi({ getBpm, renderGrid, updateVelocityUi });
const { renderMetronome, renderGridViewButton, scheduleMetronomeBeat, fireMetronomeClick, clearMetronomeLights, silencePendingClicks, startCountIn, cancelCountIn } = metroUi;
const projectFiles = createProjectFiles({ transport, onTransportStopped, cancelCountIn, setPlaying, updateUndoButton, setGridNotice, refreshPatternViews });

const { syncStickUI, setStickX, setStickY, paintStick, syncFxStrip } = createStickFx({ syncControlsFromProject, paintKnobArc, renderKnobs, renderKnobPopoverValues });
const { auditionKey, refreshPerformClock, stopPerform, syncPerformControls, setPerformMode, releaseKey, renderKeyboard } = createPerformUi({});
const { padLabel, renderPadKits, renderPads, triggerPad, auditionPad, releasePadPerform } = createPads({ queuePattern, renderPadEditors, renderGrid, refreshPerformClock });
createMidiIn({ queuePattern, auditionPad, auditionKey, flashPad, releaseKey, releasePadPerform, renderPads, renderPadEditors, renderKnobs, syncStickUI, paintStick, setStickX, setStickY, syncControlsFromProject, syncFxStrip, paintKnobArc, renderKnobPopoverValues });
const { findChannel, trackName, setGridNotice, syncTrackRow, renderGrid } = createGrid({ renderGridViewButton, renderStepEditor: () => renderStepEditor(), openTrackEditor: (...args) => openTrackEditor(...args), updateVelocityUi });
const { renderStepEditor, openTrackEditor, updateVelocityUi, addTrack } = createStepEditor({ findChannel, setGridNotice, syncTrackRow, renderGrid, refreshPatternViews, syncParamRegistry, renderKnobs, paintKnobArc });
function setPlaying(playing) {
  playBtn.disabled = playing;
  stopBtn.disabled = !playing;
  updateProjectNote();
}

// ---------- metronome + count-in ----------

// ---------- grid view (steps ⇄ staff) ----------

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

function patternIsSounding(patternId) {
  if (S.project.playMode === 'song' && S.playbackUiActive) {
    return S.songPlayingPatternIds.has(patternId);
  }
  return S.project.activePatternId === patternId;
}

function syncSessionButtons() {
  if (modeLiveBtn) {
    const live = S.project.playMode !== 'song';
    modeLiveBtn.classList.toggle('is-active', live);
    modeSongBtn.classList.toggle('is-active', !live);
    modeLiveBtn.setAttribute('aria-pressed', String(live));
    modeSongBtn.setAttribute('aria-pressed', String(!live));
  }
  if (launchBtn) {
    launchBtn.classList.toggle('is-active', S.launchPads);
    launchBtn.setAttribute('aria-pressed', String(S.launchPads));
    launchBtn.title = S.launchPads
      ? 'Launch mode ON — pads P1–P8 queue clips (click to restore S.audition)'
      : 'Launch mode — pads P1–P8 queue clips instead of auditioning';
  }
  if (launchHintEl) launchHintEl.textContent = S.launchPads ? ' · clips ▶' : '';
  if (arrangeLoopEl) arrangeLoopEl.checked = S.project.arrangeLoop !== false;
}

/** Unified pattern switch (dropdown, clips, keys, pads). */
function setActivePattern(patternId, opts = {}) {
  if (!S.project.patterns.some((p) => p.id === patternId)) return;
  if (!opts.keepQueue) S.queuedPatternId = null;
  if (S.project.activePatternId !== patternId) {
    S.project.activePatternId = patternId;
    S.selectedCell = null;
    S.trackPopoverId = null;
  }
  persist();
  syncControlsFromProject();
  renderGrid();
  renderSession();
  updateVelocityUi();
  syncParamRegistry();
  renderKnobs();
}

/**
 * Launcher entry point: click / key 1–8 / pad.
 * Live + running → quantized queue (next bar). Otherwise picks the edit
 * pattern immediately (song mode has no queue — clips act like the dropdown).
 */
function queuePattern(patternId) {
  if (!S.project.patterns.some((p) => p.id === patternId)) return;
  ensureAudio();
  flushPendingLoads();
  if (S.project.playMode !== 'pattern' || !transport.isRunning()) {
    setActivePattern(patternId);
    return;
  }
  if (patternId === S.project.activePatternId) {
    if (S.queuedPatternId && S.queuedPatternId !== patternId) {
      S.queuedPatternId = null;
      renderSession();
    }
    return;
  }
  S.queuedPatternId = S.queuedPatternId === patternId ? null : patternId; // toggle
  renderSession();
}

function startRename(patternId) {
  if (!S.project.patterns.some((p) => p.id === patternId)) return;
  S.renamePatternId = patternId;
  renderClips();
}

function commitRename(patternId, value) {
  const wasOpen = S.renamePatternId !== null;
  S.renamePatternId = null;
  const p = S.project.patterns.find((pp) => pp.id === patternId);
  const name = String(value ?? '').trim().slice(0, 24);
  if (wasOpen && p && name) {
    p.name = name;
    persist();
  }
  renderClips();
}

function renderClips() {
  if (!clipsEl) return;
  clipsEl.innerHTML = '';
  S.project.patterns.forEach((p, i) => {
    const live = S.project.playMode !== 'song';
    if (p.id === S.renamePatternId) {
      const wrap = document.createElement('span');
      wrap.className = 'mbz-clip is-editing';
      wrap.style.setProperty('--clip', clipColor(i));
      const input = document.createElement('input');
      input.value = p.name;
      input.maxLength = 24;
      input.setAttribute('aria-label', `Rename ${p.name}`);
      let committed = false;
      const done = (save) => {
        if (committed) return;
        committed = true;
        if (save) commitRename(p.id, input.value);
        else { S.renamePatternId = null; renderClips(); }
      };
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') done(true);
        else if (e.key === 'Escape') done(false);
      });
      input.addEventListener('pointerdown', (e) => e.stopPropagation());
      input.addEventListener('click', (e) => e.stopPropagation());
      input.addEventListener('blur', () => done(true));
      wrap.appendChild(input);
      clipsEl.appendChild(wrap);
      window.setTimeout(() => { input.focus(); input.select(); }, 0);
      return;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mbz-clip';
    btn.dataset.patternId = p.id;
    btn.style.setProperty('--clip', clipColor(i));
    if (patternIsSounding(p.id)) btn.classList.add('is-playing');
    if (p.id === S.queuedPatternId) btn.classList.add('is-queued');
    if (p.id === S.project.activePatternId) btn.classList.add('is-edit');
    const key = i < 8 ? `<kbd>${i + 1}</kbd>` : '';
    const pad = i < 8 && S.launchPads && live ? `<span class="mbz-clip-pad">P${i + 1}</span>` : '';
    const nm = document.createElement('span');
    nm.className = 'mbz-clip-name';
    nm.textContent = p.name;
    btn.appendChild(nm);
    const meta = document.createElement('small');
    meta.innerHTML = `${esc(p.bars)}b ${key}${pad}`;
    btn.appendChild(meta);
    const badge = p.id === S.queuedPatternId
      ? '⏳'
      : (S.playbackUiActive && transport.isRunning() && patternIsSounding(p.id) ? '▶' : '');
    if (badge) {
      const badgeEl = document.createElement('span');
      badgeEl.className = 'mbz-clip-badge';
      badgeEl.textContent = badge;
      btn.appendChild(badgeEl);
    }
    btn.title = live
      ? `${p.name} · click queues at the next bar · key ${i + 1} · double-click renames`
      : `${p.name} · song mode: click selects the edit pattern`;
    btn.addEventListener('click', () => queuePattern(p.id));
    btn.addEventListener('dblclick', () => startRename(p.id));
    clipsEl.appendChild(btn);
  });
}

function shortPatternLabel(name) {
  const s = String(name || '').trim();
  return s.length > 7 ? `${s.slice(0, 7)}…` : s;
}

function slotCellClasses(index, id) {
  return [
    'mbz-slot',
    id ? 'is-filled' : '',
    id && id === S.project.activePatternId ? 'is-edit' : '',
  ].filter(Boolean).join(' ');
}

/** Generic layer label: layers are whole-Grid slots, never tracks. */
function layerLabelText(laneIndex) {
  return `Layer ${laneIndex + 1}`;
}

/** Paint one Arranger layer cell without re-rendering the whole matrix. */
function paintLaneSlotCell(cell, laneIndex, index) {
  const lane = S.arrangerLanes[laneIndex];
  const id = lane?.slots[index] || '';
  const p = id ? S.project.patterns.find((x) => x.id === id) : null;
  const bar = index + 1;
  const layerName = layerLabelText(laneIndex);
  cell.className = slotCellClasses(index, id);
  cell.dataset.slot = String(index);
  cell.dataset.lane = String(laneIndex);
  if (p) {
    const isTarget = id === S.project.activePatternId;
    const activeName = activePattern()?.name || '?';
    cell.style.setProperty('--clip', clipColor(S.project.patterns.indexOf(p)));
    cell.textContent = shortPatternLabel(p.name);
    cell.title = isTarget
      ? `${layerName} · bar ${bar} · ${p.name} · click = rest`
      : `${layerName} · bar ${bar} · ${p.name} · click = paint ${activeName}`;
    cell.setAttribute(
      'aria-label',
      isTarget
        ? `${layerName}, bar ${bar}, ${p.name}, click to clear`
        : `${layerName}, bar ${bar}, ${p.name}, click to replace with ${activeName}`,
    );
  } else {
    const activeName = activePattern()?.name || '?';
    cell.style.removeProperty('--clip');
    cell.textContent = '';
    cell.title = `${layerName} · bar ${bar} · rest · click = paint ${activeName}`;
    cell.setAttribute(
      'aria-label',
      `${layerName}, bar ${bar}, rest, click to paint ${activeName}`,
    );
  }
}
function renderArrangeRuler(len) {
  if (!arrangeRulerEl) return;
  arrangeRulerEl.style.setProperty('--slots', String(len));
  arrangeRulerEl.innerHTML = '';
  for (let bar = 0; bar < len; bar += 1) {
    const label = document.createElement('span');
    label.textContent = String(bar + 1);
    arrangeRulerEl.appendChild(label);
  }
}

/** Eight-row Arranger matrix. Each row is an independent whole-Grid layer. */
function renderArrangerLanes(len) {
  for (let laneIndex = 0; laneIndex < ARRANGER_LANES; laneIndex += 1) {
    const row = document.createElement('div');
    row.className = 'mbz-arranger-lane';
    row.dataset.lane = String(laneIndex);

    const label = document.createElement('div');
    label.className = 'mbz-lane-label';
    const name = document.createElement('span');
    name.className = 'mbz-lane-name';
    name.textContent = layerLabelText(laneIndex);
    label.appendChild(name);
    label.title = `${layerLabelText(laneIndex)} · plays whole Grids`;
    row.appendChild(label);

    const slotsEl = document.createElement('div');
    slotsEl.className = 'mbz-lane-slots';
    slotsEl.style.setProperty('--slots', String(len));
    slotsEl.setAttribute('role', 'grid');
    slotsEl.setAttribute('aria-label', layerLabelText(laneIndex));
    for (let i = 0; i < len; i += 1) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'mbz-slot';
      cell.dataset.slot = String(i);
      cell.dataset.lane = String(laneIndex);
      paintLaneSlotCell(cell, laneIndex, i);
      cell.addEventListener('click', (e) => {
        if (e.detail !== 0) return;
        paintLaneSlot(laneIndex, i, { toggle: true });
      });
      cell.addEventListener('pointerdown', (e) => startArrangePaint(e, i, laneIndex));
      cell.addEventListener('pointerenter', () => extendArrangePaint(i, laneIndex));
      slotsEl.appendChild(cell);
    }
    row.appendChild(slotsEl);
    arrangeEl.appendChild(row);
  }
}

function renderArrange() {
  if (!arrangeEl) return;
  const laneLength = S.arrangerLanes.reduce((max, lane) => Math.max(max, lane.slots?.length || 0), 0);
  const len = Math.max(
    1,
    Math.min(MAX_ARRANGE_BARS, Math.max(arrangeBarCount(), laneLength || 0)),
  );
  arrangeEl.style.setProperty('--slots', String(len));
  arrangeEl.innerHTML = '';

  renderArrangerLanes(len);
  renderArrangeRuler(len);
  updateArrangeSlotWidth();

  if (arrangeLenEl) arrangeLenEl.textContent = `${len} bar${len === 1 ? '' : 's'}`;
  if (arrangePaintEl) {
    arrangePaintEl.textContent = `paint: ${activePattern()?.name || '?'} into any layer`;
  }
  if (arrangePosEl && !arrangeEl.classList.contains('has-playhead')) {
    updateArrangePosition(`bar — / ${len}`);
  }
  if (arrangeAddBtn) arrangeAddBtn.disabled = len >= MAX_ARRANGE_BARS;
  if (arrangeDelBtn) arrangeDelBtn.disabled = len <= 1 || arrangeContentBars() >= len;
  if (arrangeClearBtn) {
    arrangeClearBtn.disabled = !S.arrangerLanes.some((lane) => lane.slots.some(Boolean));
  }
  syncArrangeLenMenu(len);
}

/**
 * Fixed slot width: 16 bars always fit the visible lane, and longer canvases
 * scroll instead of squeezing tiles to unreadable widths.
 */
function updateArrangeSlotWidth() {
  if (!arrangeEl) return;
  const scroller = arrangeEl.closest('.mbz-arrange-scroll');
  if (!scroller) return;
  const style = getComputedStyle(arrangeEl);
  const labelWidth = parseFloat(style.getPropertyValue('--lane-label-w')) || 104;
  const labelGap = parseFloat(style.getPropertyValue('--lane-gap')) || 6;
  const gap = parseFloat(style.getPropertyValue('--bar-gap')) || 3;
  // scroller.clientWidth includes its 6px padding on each side.
  const visible = Math.max(0, scroller.clientWidth - 12 - labelWidth - labelGap);
  const slotWidth = Math.max(24, Math.floor((visible - gap * 15) / 16));
  // The ruler is a sibling of the slot grid, so publish the width on the panel.
  const panel = arrangeEl.closest('.mbz-arrange') || scroller;
  panel.style.setProperty('--slot-w', `${slotWidth}px`);
}

/** Reflect the current canvas length and disable options that would cut music. */
function syncArrangeLenMenu(len) {
  const contentBars = arrangeContentBars();
  arrangeBarsButtons.forEach((btn) => {
    const bars = parseInt(btn.dataset.arrangeBars, 10);
    const active = bars === len;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', String(active));
    btn.disabled = !Number.isFinite(bars) || bars < contentBars;
  });
}

function setArrangeLenMenuOpen(open) {
  if (!arrangeLenMenu || !arrangePosEl) return;
  if (open) syncArrangeLenMenu(Math.max(arrangeBarCount(), ...arrangerLanes.map((lane) => lane.slots.length)));
  arrangeLenMenu.hidden = !open;
  arrangePosEl.setAttribute('aria-expanded', String(open));
}

/** Song length changed: restart the loop so playback begins at bar 1 again. */
function restartSongLoop() {
  if (S.project.playMode === 'song' && transport.isRunning()) {
    transport.stop();
    transport.start();
  }
}

/** Grow or shrink the canvas to 16 / 32 / 64 bars without changing tile size. */
function setArrangeBarCount(value) {
  const next = normalizeArrangeBars(value);
  const current = Math.max(arrangeBarCount(), ...arrangerLanes.map((lane) => lane.slots.length));
  setArrangeLenMenuOpen(false);
  if (next === current) return;
  if (next < arrangeContentBars()) return;
  S.arrangerLanes = S.arrangerLanes.map((lane) => ({
    ...lane,
    slots: resizeSlotArray(lane.slots, next),
  }));
  persist();
  renderArrange();
  restartSongLoop();
}

function paintLaneSlotValue(laneIndex, index, value) {
  const lane = S.arrangerLanes[laneIndex];
  if (!lane || index < 0 || index >= lane.slots.length) return;
  if ((lane.slots[index] || '') === value) return;
  lane.slots[index] = value;
  const cell = arrangeEl?.querySelector(`.mbz-slot[data-lane="${laneIndex}"][data-slot="${index}"]`);
  if (cell) paintLaneSlotCell(cell, laneIndex, index);
}

function paintLaneSlot(laneIndex, index, { toggle = false } = {}) {
  const lane = S.arrangerLanes[laneIndex];
  if (!lane || index < 0 || index >= lane.slots.length) return;
  const target = S.project.activePatternId;
  const current = lane.slots[index] || '';
  paintLaneSlotValue(laneIndex, index, toggle && current === target ? '' : target);
  persist();
  renderArrange();
}


function startArrangePaint(e, index, laneIndex) {
  if (e.button !== 0) return;
  const lane = S.arrangerLanes[laneIndex];
  if (!lane || index < 0 || index >= lane.slots.length) return;
  e.preventDefault();
  const target = S.project.activePatternId;
  const value = (lane.slots[index] || '') === target ? '' : target;
  const key = `${laneIndex}:${index}`;
  S.arrangePaint = { value, laneIndex, visited: new Set([key]) };
  paintLaneSlotValue(laneIndex, index, value);
  arrangeEl?.classList.add('is-painting');

  const scroller = arrangeEl?.closest('.mbz-arrange-scroll');
  // Dragging against an edge scrolls the timeline while continuing the paint.
  const trackPaint = (ev) => {
    if (!S.arrangePaint) return;
    if (scroller) {
      const rect = scroller.getBoundingClientRect();
      const pad = 24;
      if (ev.clientX < rect.left + pad) scroller.scrollLeft -= 18;
      else if (ev.clientX > rect.right - pad) scroller.scrollLeft += 18;
    }
    const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('.mbz-slot');
    if (hit && arrangeEl?.contains(hit)) {
      const hitLane = Number(hit.dataset.lane);
      if (hitLane !== S.arrangePaint.laneIndex) return;
      const index = Number(hit.dataset.slot);
      if (Number.isFinite(index)) extendArrangePaint(index, hitLane);
    }
  };

  const end = () => {
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('pointermove', trackPaint);
    arrangeEl?.classList.remove('is-painting');
    if (!S.arrangePaint) return;
    S.arrangePaint = null;
    persist();
    renderArrange();
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('pointermove', trackPaint);
}

function extendArrangePaint(index, laneIndex) {
  if (!S.arrangePaint) return;
  if (laneIndex !== S.arrangePaint.laneIndex) return;
  const key = `${laneIndex}:${index}`;
  if (S.arrangePaint.visited.has(key)) return;
  const lane = S.arrangerLanes[laneIndex];
  if (!lane || index < 0 || index >= lane.slots.length) return;
  S.arrangePaint.visited.add(key);
  paintLaneSlotValue(laneIndex, index, S.arrangePaint.value);
}

function renderSession() {
  syncSessionButtons();
  renderClips();
  renderArrange();
  updateProjectNote();
}

/** Shared stop path: stop button + song end with loop off. */
function onTransportStopped() {
  cancelCountIn();
  transport.stop();
  S.playbackUiActive = false;
  S.queuedPatternId = null;
  S.songPlayingPatternIds = new Set();
  clearPlayheads();
  clearMetronomeLights();
  // Stopping always ends the take: flush whatever was captured, then disarm.
  if (S.capturing) endTake();
  setPlaying(false);
  renderSession();
}

function setPlayMode(mode) {
  const next = mode === 'song' ? 'song' : 'pattern';
  if (S.project.playMode === next) return;
  S.project.playMode = next;
  S.queuedPatternId = null;
  S.songPlayingPatternIds = new Set();
  clearPlayheads();
  persist();
  renderSession();
  if (transport.isRunning()) {
    // Restart so the new loop (pattern or full timeline) begins at step 0.
    transport.stop();
    transport.start();
  }
}

function refreshPatternViews() {
  persist();
  syncControlsFromProject();
  renderGrid();
  renderSession();
  updateVelocityUi();
  syncParamRegistry();
  renderKnobs();
}

function addPattern() {
  if (S.project.patterns.length >= MAX_CLIP_PATTERNS) return;
  const pat = createEmptyPattern({
    name: `Pattern ${S.project.patterns.length + 1}`,
    bars: 1,
    timeSignature: S.project.timeSignature,
  });
  S.project.patterns.push(pat);
  S.project.activePatternId = pat.id;
  S.selectedCell = null;
  S.trackPopoverId = null;
  refreshPatternViews();
  startRename(pat.id);
}

function duplicateActivePattern() {
  const src = activePattern();
  if (!src || S.project.patterns.length >= MAX_CLIP_PATTERNS) return;
  const copy = duplicatePattern(src, `${src.name} copy`);
  const idx = S.project.patterns.findIndex((p) => p.id === src.id);
  S.project.patterns.splice(idx + 1, 0, copy);
  S.project.activePatternId = copy.id;
  S.selectedCell = null;
  S.trackPopoverId = null;
  refreshPatternViews();
  startRename(copy.id);
}

function deleteActivePattern() {
  if (S.project.patterns.length <= 1) return;
  const id = S.project.activePatternId;
  S.project.patterns = S.project.patterns.filter((p) => p.id !== id);
  S.project.activePatternId = S.project.patterns[0].id;
  if (S.queuedPatternId === id) S.queuedPatternId = null;
  S.arrangerLanes = S.arrangerLanes.map((lane) => ({
    ...lane,
    slots: lane.slots.map((s) => (s === id ? '' : s)),
  }));
  S.selectedCell = null;
  S.trackPopoverId = null;
  refreshPatternViews();
}

velInput.addEventListener('input', () => {
  if (!S.selectedCell) return;
  const ch = findChannel(S.selectedCell.channelId);
  const step = ch?.steps[S.selectedCell.stepIndex];
  if (!step) return;
  step.velocity = clamp01(parseInt(velInput.value, 10) / 100);
  velVal.textContent = `${velInput.value}%`;
  persist();
});

document.querySelector('[data-oct-down]').addEventListener('click', () => {
  S.baseOct = Math.max(1, S.baseOct - 1);
  renderKeyboard();
});
document.querySelector('[data-oct-up]').addEventListener('click', () => {
  S.baseOct = Math.min(5, S.baseOct + 1);
  renderKeyboard();
});
document.querySelector('[data-bank-a]').addEventListener('click', () => {
  S.bank = 'A';
  document.querySelector('[data-bank-a]').classList.add('is-active');
  document.querySelector('[data-bank-b]').classList.remove('is-active');
  renderPads();
});
document.querySelector('[data-bank-b]').addEventListener('click', () => {
  S.bank = 'B';
  document.querySelector('[data-bank-b]').classList.add('is-active');
  document.querySelector('[data-bank-a]').classList.remove('is-active');
  renderPads();
});
document.querySelector('[data-audition]').addEventListener('click', (e) => {
  S.audition = !S.audition;
  e.currentTarget.classList.toggle('is-on', S.audition);
  if (S.audition) refreshPerformClock();
  else stopPerform();
});
captureBtn.addEventListener('click', () => {
  if (S.capturing) {
    // Commit the take; the transport keeps rolling.
    endTake();
    return;
  }
  // Arming from a standstill starts playback with the same one-bar count-in,
  // so the first captured hit lands on the downbeat of bar 1.
  if (!transport.isRunning()) {
    startPlayback({ record: true });
    return;
  }
  // Keep the origin handed over by the running loop (`onStep(0)`) instead of
  // stamping "now": a mid-play take then quantizes to the grid it hears.
  const armOrigin = S.loopOriginTime || ensureAudio().currentTime;
  S.loopOriginTime = armOrigin;
  beginTake(armOrigin);
});
recordModeSelect?.addEventListener('change', () => {
  const next = RECORD_MODES.includes(recordModeSelect.value) ? recordModeSelect.value : 'overdub';
  S.recordMode = next;
  saveRecordModePref(next);
  recordModeSelect.value = next;
  setGridNotice(next === 'replace'
    ? 'rec: replace — each pass rewrites the notes it re-plays'
    : 'rec: overdub — passes layer up');
});
document.querySelector('[data-grid-undo]').addEventListener('click', () => {
  const pat = activePattern();
  // A take still armed is closed first, so undo rolls back the whole take.
  if (S.capturing) endTake();
  const snap = S.takeSnapshot;
  if (!pat || !snap) {
    setGridNotice('undo take: nothing to roll back');
    return;
  }
  const res = restoreTake(pat, snap);
  if (!res.restored) {
    setGridNotice('undo take: nothing to roll back');
    return;
  }
  S.takeSnapshot = null;
  S.lastTake = null;
  S.capturePass = 0;
  S.captureNotes = 0;
  S.selectedCell = null;
  refreshPatternViews();
  updateUndoButton();
  setGridNotice(
    `undo take: rolled back${res.removed ? ` · dropped ${res.removed} row${res.removed === 1 ? '' : 's'}` : ''}`,
  );
});
document.querySelector('[data-grid-clear]').addEventListener('click', () => {
  const pat = activePattern();
  if (!pat) return;
  for (const ch of pat.channels) ch.steps = ch.steps.map(() => null);
  S.selectedCell = null;
  persist();
  renderGrid();
  updateVelocityUi();
});
document.querySelector('[data-grid-tidy]').addEventListener('click', () => {
  const pat = activePattern();
  if (!pat) return;
  const before = pat.channels.length;
  const removed = pruneEmptyNoteRows(pat);
  if (!removed) {
    setGridNotice('tidy: nothing to remove');
    return;
  }
  S.selectedCell = null;
  refreshPatternViews();
  setGridNotice(`tidy: removed ${removed} empty row${removed === 1 ? '' : 's'} (${before} → ${pat.channels.length})`);
});
document.querySelector('[data-grid-reset]').addEventListener('click', () => {
  S.project = resetMbzProject();
  S.queuedPatternId = null;
  S.songPlayingPatternIds = new Set();
  S.renamePatternId = null;
  S.trackPopoverId = null;
  S.arrangePaint = null;
  S.launchPads = false;
  reloadArrangerLanes();
  persist();
  syncControlsFromProject();
  renderGrid();
  renderSession();
  renderPads();
  updateVelocityUi();
});
// Whole-S.project export/import: all Grids + Arranger in one JSON file.
projectExportBtn?.addEventListener('click', exportProjectFile);
projectImportBtn?.addEventListener('click', () => projectFileInput?.click());
projectFileInput?.addEventListener('change', async () => {
  const [file] = projectFileInput.files || [];
  // Reset first so picking the same file twice still fires `change`.
  projectFileInput.value = '';
  await importProjectFile(file);
});
keysCurveSel.addEventListener('change', () => {
  S.keysCurve = keysCurveSel.value;
  saveKeysCurvePref(S.keysCurve);
});

// Note repeat + arpeggiator controls (prefs persist across reloads).
keysRepeatBtn?.addEventListener('click', () => setPerformMode({ repeat: !S.keysPerform.repeat.enabled }));
keysArpBtn?.addEventListener('click', () => setPerformMode({ arp: !S.keysPerform.arp.enabled }));
repeatRateSel?.addEventListener('change', () => {
  S.keysPerform.repeat.rate = repeatRateSel.value;
  saveKeysPerformPref(S.keysPerform);
});
arpRateSel?.addEventListener('change', () => {
  S.keysPerform.arp.rate = arpRateSel.value;
  saveKeysPerformPref(S.keysPerform);
});
arpModeSel?.addEventListener('change', () => {
  S.keysPerform.arp.mode = arpModeSel.value;
  S.arpCache = { key: '', seq: [] };
  S.performIndex = 0;
  saveKeysPerformPref(S.keysPerform);
});
arpOctavesSel?.addEventListener('change', () => {
  S.keysPerform.arp.octaves = Math.min(3, Math.max(1, parseInt(arpOctavesSel.value, 10) || 1));
  S.arpCache = { key: '', seq: [] };
  S.performIndex = 0;
  saveKeysPerformPref(S.keysPerform);
});
arpLatchInput?.addEventListener('change', () => {
  S.keysPerform.arp.latch = arpLatchInput.checked;
  if (!S.keysPerform.arp.latch) S.latchedArpNotes = [];
  saveKeysPerformPref(S.keysPerform);
  refreshPerformClock();
});

// Never leave performance notes running when the tab loses focus.
window.addEventListener('blur', () => {
  S.heldNumpadPads.clear();
  if (!S.performHolds.size && !S.latchedArpNotes.length) return;
  for (const holdId of [...performHolds.keys()]) clearKeyHighlight(holdId);
  S.performHolds.clear();
  S.heldPc.clear();
  stopPerform();
});

// Computer keyboard: Numpad 1–8 short-circuit the pads (active S.bank, same path
// as clicking one — launch mode queues clips); digits 1–8 queue clips from the
// pattern S.bank (no clash with A–\ note keys); A = C at the visible base.
function isTypingTarget(target) {
  if (!target || !(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return !!target.isContentEditable;
}
window.addEventListener('keydown', (e) => {
  // Pad shortcuts first: with NumLock off the numpad sends End / Arrow / Home,
  // so preventDefault() here is what keeps the page from scrolling. `code` is
  // physical, so the same keys work with NumLock on or off.
  const padNum = padFromNumpadCode(e.code);
  if (padNum != null) {
    // Text fields (and anything that already handled the key, e.g. a focused
    // knob dial using Home/End/arrows) win over the pad shortcut.
    if (e.defaultPrevented || isTypingTarget(e.target)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    if (e.repeat || S.heldNumpadPads.has(padNum)) return;
    S.heldNumpadPads.set(padNum, S.bank);
    triggerPad(padNum);
    return;
  }
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  if (isTypingTarget(e.target)) return;
  const digit = /^Digit([1-8])$/.exec(e.code);
  if (digit) {
    e.preventDefault();
    const pat = S.project.patterns[Number(digit[1]) - 1];
    if (pat) queuePattern(pat.id);
    return;
  }
  const offset = PC_NOTE_OFFSETS[e.code];
  if (offset == null) return;
  e.preventDefault();
  if (S.heldPc.has(e.code)) return;
  S.heldPc.add(e.code);
  const { pitch, octave } = pitchOct(midiFromBase(S.baseOct, offset));
  auditionKey(pitch, octave, `pc:${pitch}|${octave}`, 0.85);
});
window.addEventListener('keyup', (e) => {
  // Release on the S.bank the pad was pressed on, even if the S.bank changed since.
  const padNum = padFromNumpadCode(e.code);
  if (padNum != null && S.heldNumpadPads.has(padNum)) {
    const pressBank = S.heldNumpadPads.get(padNum);
    S.heldNumpadPads.delete(padNum);
    releasePadPerform(pressBank, padNum);
    return;
  }
  if (!S.heldPc.has(e.code)) return;
  S.heldPc.delete(e.code);
  const offset = PC_NOTE_OFFSETS[e.code];
  if (offset == null) return;
  const { pitch, octave } = pitchOct(midiFromBase(S.baseOct, offset));
  releaseKey(`pc:${pitch}|${octave}`);
});

function syncControlsFromProject() {
  bpmInput.value = String(S.project.bpm);
  swingInput.value = String(Math.round(clamp01(S.project.swing) * 100));
  swingVal.textContent = `${Math.round(clamp01(S.project.swing) * 100)}%`;
  sigSelect.value = `${S.project.timeSignature[0]}/${S.project.timeSignature[1]}`;
  barsSelect.value = String(getBars());
  if (recordModeSelect) recordModeSelect.value = S.recordMode;
  renderMetronome();
  renderKeysInstrumentButton();
  updateProjectNote();
}

/** Paint the keys sound button + live sample state. */
function renderKeysInstrumentButton() {
  const resolved = resolveInstrument(S.keysInstrumentId || DEFAULT_KEYS_INSTRUMENT);
  S.keysInstrumentId = resolved.id;
  const span = keysInst?.querySelector('span');
  const dot = keysInst?.querySelector('.mbz-sound-dot');
  const state = sampleStatus(resolved.id).state;
  if (span) span.textContent = resolved.label;
  if (dot) dot.dataset.state = state;
  if (keysInst) {
    keysInst.dataset.state = state;
    keysInst.title = `${resolved.label} · ${resolved.category} — click for the sound browser`;
  }
}

function setKeysInstrument(id) {
  const resolved = resolveInstrument(id);
  S.keysInstrumentId = resolved.id;
  saveKeysInstrumentPref(S.keysInstrumentId);
  renderKeysInstrumentButton();
  ensureSample(S.keysInstrumentId).then(renderKeysInstrumentButton);
}



// Firmware check (top-right): lazy SysEx inquiry, read-only query.
const fwBtn = document.querySelector('[data-fw-check]');
const fwPill = document.querySelector('[data-fw-status]');
const FW_ERROR_LABELS = {
  'sysex-blocked': 'fw: sysex blocked (Chrome + HTTPS)',
  'no-outputs': 'fw: no MIDI outputs',
  'no-reply': 'fw: no reply — MPK selected?',
  'send-failed': 'fw: send failed',
  denied: 'fw: MIDI denied',
  unsupported: 'fw: MIDI n/a',
};
if (fwBtn) {
  fwBtn.addEventListener('click', async () => {
    if (!fwPill) return;
    fwBtn.disabled = true;
    fwPill.textContent = 'fw: asking…';
    fwPill.dataset.kind = 'none';
    try {
      const info = await queryFirmwareVersion();
      fwPill.textContent = `fw ${info.version}`;
      fwPill.title = `firmware ${info.version} · raw ${info.raw}`;
      fwPill.dataset.kind = 'ready';
    } catch (err) {
      const label = FW_ERROR_LABELS[err?.message] || 'fw: failed';
      fwPill.textContent = label;
      fwPill.title = label;
      fwPill.dataset.kind = 'denied';
    } finally {
      fwBtn.disabled = false;
    }
  });
}

// Restore persisted keys instrument/curve prefs before first render.
const prefInst = loadKeysInstrumentPref();
if (prefInst) S.keysInstrumentId = resolveInstrument(prefInst).id;
const prefCurve = loadKeysCurvePref();
if (prefCurve) { S.keysCurve = prefCurve; keysCurveSel.value = prefCurve; }
syncPerformControls({ revealActive: true });

syncControlsFromProject();
renderGrid();
renderSession();
renderKeyboard();
renderPads();
renderPadKits();
// Approach B boot: static params first, then dynamics, then knobs.
registerCoreParams({
  getProject: () => S.project,
  syncTransportUI: syncControlsFromProject,
  persist,
  setMasterLevel,
  peekMasterLevel,
});
syncParamRegistry();
syncFxStrip();
syncDelayToBpm(S.project.bpm);
renderKnobs();
renderPadEditors();
syncStickUI();
updateVelocityUi();
proveAssets();
// Keys preload is gesture-gated (autoplay policy) — preloadDefaults marks
// the selected instrument pending until first Play/pad/key tap, then
// flushPendingLoads() fires it.
onSamplerStatus(() => {
  renderKeysInstrumentButton();
  renderPadKits();
});
preloadDefaults(S.keysInstrumentId);
keysInst?.addEventListener('click', () => {
  openSoundBrowser({
    target: 'note',
    selectedId: S.keysInstrumentId,
    title: 'keys instrument',
    onSelect: setKeysInstrument,
  });
});
if (imported) projectNote.textContent += ' · imported suite beats';

