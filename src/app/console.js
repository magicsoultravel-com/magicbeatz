/**
 * magicbeatz console — standalone AKAI MPK mini console (src/app/console.js).
 * Composition root: transport + pads + keys + grid + MIDI wiring.
 */
import { getAudioContext, ensureAudio } from '../audio/context.js';
import {
  clamp01,
  stepsPerBar, createEmptyPattern,
  DEFAULT_VELOCITY, STEPS_PER_BEAT,
  createChannel, resizePatternSteps,
} from '../sequencer/pattern.js';
import {
  duplicatePattern,
  MAX_ARRANGE_BARS, normalizeArrangeBars,
  ARRANGER_LANES,
} from '../sequencer/project.js';
import {
  MAX_CAPTURE_TRACKS, padPerformNotes, pruneEmptyNoteRows, restoreTake,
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
import { createSession } from './session.js';
import { createPlayback } from './playback.js';
import { createPads } from './pads.js';
import { createPadEditors } from './pad-editors.js';
import { S, imported } from './state.js';
import {
  octLabel, bankLabel, playBtn, stopBtn,
  bpmInput, swingInput, swingVal, sigSelect, barsSelect, captureBtn,
  recordModeSelect, projectNote, projectExportBtn, projectImportBtn, projectFileInput, padsEl, trackAddMenu,
  velInput, velVal, keyboardEl, keysInst, kitABtn, kitBBtn,
  keysCurveSel, keysRepeatBtn, repeatRateSel, keysArpBtn, arpModeSel, arpRateSel,
  arpOctavesSel, arpLatchInput, perfDrawerEl, perfStateEl, padEditorsEl,
  modeLiveBtn, modeSongBtn, launchBtn, launchHintEl,
  clipsEl, arrangeLenEl, arrangeLoopEl, arrangeAddBtn, arrangeDelBtn,
  arrangeClearBtn, arrangeLenMenu, arrangeBarsButtons, arrangeRulerEl,
  arrangePaintEl, gridPanelEl, patternNewBtn, patternDupBtn, patternRenBtn, patternDelBtn,
} from './dom.js';
import {
  loadKeysInstrumentPref, saveKeysInstrumentPref, loadKeysCurvePref,
  saveKeysCurvePref, saveKeysPerformPref, saveRecordModePref, RECORD_MODES,
} from './prefs.js';
import { mbzAsset, theory, chordCtx, proveAssets } from './assets.js';
import { resetMbzProject } from '../state/store.js';
import { DEFAULT_KEYS_INSTRUMENT } from '../state/settings.js';

const PITCH_LABELS = PITCH_ORDER;
function pitchOct(midi) { return pitchOctFromMidi(midi); }

const CLIP_COLORS = ['#ff5d5d', '#ffb84d', '#57e6a8', '#6aa8ff', '#c07bff', '#ff8ad8', '#4de1e8', '#9ae66e'];
const MAX_CLIP_PATTERNS = 16;
function clipColor(i) { return CLIP_COLORS[i % CLIP_COLORS.length]; }

// ---------- note repeat + arpeggiator ----------
const { renderKnobs, renderKnobPopoverValues, syncParamRegistry, paintKnobArc, applyKnobDrag } =
  createKnobsUi({ activePattern, syncControlsFromProject: (...x) => syncControlsFromProject(...x), syncFxStrip: (...x) => syncFxStrip(...x), persist, renderGrid: (...x) => renderGrid(...x) });
const { renderPadEditors } = createPadEditors({ renderPads: () => renderPads(), padLabel: (...x) => padLabel(...x), pitchOct, PITCH_LABELS, applyBankKit: (...x) => applyBankKit(...x) });

const metroUi = createMetronomeUi({ getBpm, renderGrid: (...x) => renderGrid(...x), updateVelocityUi: (...x) => updateVelocityUi(...x) });
const { renderMetronome, renderGridViewButton, scheduleMetronomeBeat, fireMetronomeClick, clearMetronomeLights, silencePendingClicks, startCountIn, cancelCountIn } = metroUi;
const playback = createPlayback({ fireMetronomeClick: (...x) => metroUi.fireMetronomeClick(...x), scheduleMetronomeBeat: (...x) => metroUi.scheduleMetronomeBeat(...x), startCountIn: () => metroUi.startCountIn(), cancelCountIn: () => metroUi.cancelCountIn(), clearMetronomeLights: () => metroUi.clearMetronomeLights(), setPlaying, setActivePattern: (...x) => setActivePattern(...x), renderSession: () => renderSession(), onTransportStopped: () => onTransportStopped(), renderGrid: () => renderGrid(), updateVelocityUi: () => updateVelocityUi(), setGridNotice: (...x) => setGridNotice(...x), uniqueTrackName: (...x) => uniqueTrackName(...x) });
const { transport, clearPlayheads, beginTake, endTake, updateUndoButton, startPlayback, ensureKeyRow, updateArrangePosition } = playback;
const projectFiles = createProjectFiles({ transport, onTransportStopped: (...x) => onTransportStopped(...x), cancelCountIn, setPlaying, updateUndoButton, setGridNotice: (...x) => setGridNotice(...x), refreshPatternViews: (...x) => refreshPatternViews(...x) });

const { syncStickUI, setStickX, setStickY, paintStick, syncFxStrip } = createStickFx({ syncControlsFromProject: (...x) => syncControlsFromProject(...x), paintKnobArc, renderKnobs, renderKnobPopoverValues });
const { auditionKey, refreshPerformClock, stopPerform, syncPerformControls, setPerformMode, releaseKey, renderKeyboard, clearKeyHighlight } = createPerformUi({});
const { padLabel, renderPadKits, renderPads, triggerPad, auditionPad, releasePadPerform, flashPad, applyBankKit } = createPads({ queuePattern: (...x) => queuePattern(...x), renderPadEditors, renderGrid: (...x) => renderGrid(...x), refreshPerformClock });
createMidiIn({ queuePattern: (...x) => queuePattern(...x), auditionPad, auditionKey, flashPad, releaseKey, releasePadPerform, renderPads, renderPadEditors, renderKnobs, syncStickUI, paintStick, setStickX, setStickY, syncControlsFromProject: (...x) => syncControlsFromProject(...x), syncFxStrip, paintKnobArc, renderKnobPopoverValues });
const { findChannel, trackName, setGridNotice, syncTrackRow, renderGrid } = createGrid({ renderGridViewButton, renderStepEditor: () => renderStepEditor(), openTrackEditor: (...args) => openTrackEditor(...args), updateVelocityUi: (...x) => updateVelocityUi(...x) });
const { renderStepEditor, openTrackEditor, updateVelocityUi, addTrack, uniqueTrackName } = createStepEditor({ findChannel, setGridNotice, syncTrackRow, renderGrid, refreshPatternViews: (...x) => refreshPatternViews(...x), syncParamRegistry, renderKnobs, paintKnobArc, trackName, ensureKeyRow });
const { setActivePattern, queuePattern, renderSession, onTransportStopped, setPlayMode, refreshPatternViews } = createSession({ transport, cancelCountIn, clearPlayheads, clearMetronomeLights, setPlaying, endTake, syncControlsFromProject: (...x) => syncControlsFromProject(...x), renderGrid: (...x) => renderGrid(...x), renderPads: (...x) => renderPads(...x), updateVelocityUi: (...x) => updateVelocityUi(...x), syncParamRegistry, renderKnobs, updateArrangePosition });



function setPlaying(playing) {
  playBtn.disabled = playing;
  stopBtn.disabled = !playing;
  updateProjectNote();
}

// Transport-bar + session controls wiring (play/stop, bpm/swing/sig/bars, click-away).
playBtn.addEventListener('click', () => {
  // Already rolling (or counting in) — the stop button owns that state.
  if (transport.isRunning()) return;
  startPlayback();
});
stopBtn.addEventListener('click', () => {
  onTransportStopped();
});
bpmInput.addEventListener('change', () => {
  try { getParam('bpm')?.set(getBpm()); } catch { S.project.bpm = getBpm(); persist(); }
  syncControlsFromProject();
  syncParamRegistry();
  syncFxStrip();
  syncDelayToBpm(S.project.bpm);
});
swingInput.addEventListener('input', () => {
  try { getParam('swing')?.set(clamp01(parseInt(swingInput.value, 10) / 100)); }
  catch { S.project.swing = clamp01(parseInt(swingInput.value, 10) / 100); persist(); }
  syncControlsFromProject();
  refreshKnobUIFromParams(S.knobMap, activePattern, paintKnobArc);
  renderKnobPopoverValues();
});
sigSelect.addEventListener('change', () => {
  const [a, b] = sigSelect.value.split('/').map(Number);
  S.project.timeSignature = [a || 4, b || 4];
  // Steps-per-bar changed: every clip's grid has to follow the new signature.
  for (const p of S.project.patterns) {
    p.timeSignature = S.project.timeSignature;
    resizePatternSteps(p, S.project.timeSignature);
  }
  persist();
  renderGrid();
  renderSession();
  renderMetronome();
  updateVelocityUi();
});
barsSelect.addEventListener('change', () => {
  const pat = activePattern();
  if (pat) {
    pat.bars = Math.min(4, Math.max(1, parseInt(barsSelect.value, 10) || 1));
    // Resize to the CLIP length, not the song timeline (song mode used to
    // stretch step arrays to the whole arrangement).
    const len = patternStepCount(pat);
    for (const ch of pat.channels) ch.steps = Array.from({ length: len }, (_, i) => ch.steps[i] || null);
  }
  persist();
  renderGrid();
  renderSession();
  updateVelocityUi();
});

/** Click-away for the + track menu and the per-row track editor. */
document.addEventListener('pointerdown', (e) => {
  if (trackAddMenu && !trackAddMenu.hidden && !e.target.closest?.('.mbz-track-add')) {
    trackAddMenu.hidden = true;
  }
  if (!S.trackPopoverId) return;
  if (e.target.closest?.('.mbz-track-pop')) return;
  if (e.target.closest?.('.mbz-ch-name')) return; // the name button toggles itself
  if (e.target.closest?.('.mbz-browser') || document.body.classList.contains('mbz-browser-open')) return;
  closeTrackPopover();
}, true);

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
  for (const holdId of [...S.performHolds.keys()]) clearKeyHighlight(holdId);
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

