/** Keys performance UI: note repeat + arpeggiator clock, key audition/sustain, mini keyboard. */
import { S } from './state.js';
import { keyboardEl, octLabel, keysRepeatBtn, keysArpBtn, repeatRateSel, arpModeSel, arpRateSel, arpOctavesSel, arpLatchInput, perfDrawerEl, perfStateEl } from './dom.js';
import { ensureAudio, getAudioContext } from '../audio/context.js';
import { flushPendingLoads } from '../audio/sampler.js';
import { playPitchedStep, startPitchedSustain, stopPitchedSustain, releaseStepGates } from '../audio/voices.js';
import { applyCurve } from '../pads/model.js';
import { ARP_GATE, REPEAT_GATE, buildArpSequence, createPerformClock, performStatusLabel, rateSeconds } from '../keys/perform.js';
import { midiRangeForKeys, pitchOctFromMidi } from '../midi/notes.js';
import { saveKeysPerformPref } from './prefs.js';
import { getBpm } from './project-core.js';

function pitchOct(midi) { return pitchOctFromMidi(midi); }

export function createPerformUi(deps) {
  const { setPerformMode: _unused } = deps || {};
  const performClock = createPerformClock({
    getBpm: () => getBpm(),
    getRateId: () => (S.keysPerform.arp.enabled ? S.keysPerform.arp.rate : S.keysPerform.repeat.rate),
    onStep: (when) => performStep(when),
  });

function auditionKey(pitch, octave, holdId, velocity) {
  if (!S.audition) return;
  if (S.heldKeys.has(holdId) || S.performHolds.has(holdId)) return;
  ensureAudio();
  flushPendingLoads();
  const inst = S.keysInstrumentId;
  const vel = applyCurve(velocity ?? 0.85, S.keysCurve);
  const btn = keyboardEl.querySelector(`.mbz-key[data-pitch="${pitch}"][data-octave="${octave}"]`);
  btn?.classList.add('is-down');
  if (S.keysPerform.repeat.enabled || S.keysPerform.arp.enabled) {
    // Latch accumulates the chord as it is pressed; the first press after all
    // keys were released starts a new chord.
    if (S.keysPerform.arp.enabled && S.keysPerform.arp.latch) {
      if (S.performHolds.size === 0) S.latchedArpNotes = [];
      if (!S.latchedArpNotes.some((n) => n.pitch === pitch && n.octave === octave)) {
        S.latchedArpNotes.push({ pitch, octave, velocity: vel });
      }
    }
    S.performHolds.set(holdId, {
      pitch, octave, velocity: vel, instrumentId: inst, source: 'key', order: S.performOrder,
    });
    S.performOrder += 1;
    refreshPerformClock();
    return;
  }
  if (S.capturing) S.recordBuffer.push({ kind: 'key', pitch, octave, instrumentId: inst, t: getAudioContext().currentTime, velocity: vel });
  const sustain = startPitchedSustain(inst, pitch, octave, vel);
  S.heldKeys.set(holdId, sustain || null);
  if (!sustain) {
    // Still loading (or a one-shot): track briefly so pointerup can clear the
    // highlight, then drop so rapid re-taps are never blocked.
    window.setTimeout(() => {
      if (S.heldKeys.get(holdId) === null) {
        S.heldKeys.delete(holdId);
        btn?.classList.remove('is-down');
      }
    }, 160);
  }
}

// ---------- note repeat + arpeggiator helpers ----------
function performHeldNotes() {
  return [...S.performHolds.values()].sort((a, b) => a.order - b.order);
}

/** Arp chord: physically held keys win, latch keeps the last chord alive. */
function activeArpNotes() {
  const held = performHeldNotes();
  return held.length ? held : S.latchedArpNotes;
}

function arpSequence(notes) {
  const key = [
    S.keysPerform.arp.mode,
    S.keysPerform.arp.octaves,
    notes.map((n) => `${n.pitch}${n.octave}`).join(','),
  ].join('|');
  if (S.arpCache.key !== key) {
    S.arpCache = {
      key,
      seq: buildArpSequence(notes, { mode: S.keysPerform.arp.mode, octaves: S.keysPerform.arp.octaves }),
    };
    S.performIndex = 0;
  }
  return S.arpCache.seq;
}

function flashPerformKey(note, gateSec) {
  const btn = keyboardEl.querySelector(`.mbz-key[data-pitch="${note.pitch}"][data-octave="${note.octave}"]`);
  if (!btn) return;
  btn.classList.add('is-arp');
  window.setTimeout(() => btn.classList.remove('is-arp'), Math.max(70, Math.round(gateSec * 1000)));
}

function firePerformNote(note, when, gateSec) {
  const velocity = note.velocity ?? 0.85;
  // Each perform note carries its own instrument, so a chord pad seeded into
  // the arp records to (and sounds with) that pad's sound, not the keys sound.
  const instrumentId = note.instrumentId || S.keysInstrumentId;
  if (S.capturing) {
    S.recordBuffer.push({
      kind: 'key', pitch: note.pitch, octave: note.octave,
      instrumentId, t: when, velocity,
    });
  }
  playPitchedStep(instrumentId, note.pitch, note.octave, when, velocity, gateSec);
  flashPerformKey(note, gateSec);
}

function performStep(when) {
  if (!S.audition) return;
  const arpOn = S.keysPerform.arp.enabled;
  if (!arpOn && !S.keysPerform.repeat.enabled) {
    stopPerform({ clearLatch: false });
    return;
  }
  const notes = arpOn ? activeArpNotes() : performHeldNotes();
  if (!notes.length) {
    stopPerform({ clearLatch: false });
    return;
  }
  const stepSec = rateSeconds(arpOn ? S.keysPerform.arp.rate : S.keysPerform.repeat.rate, getBpm());
  if (arpOn) {
    const seq = arpSequence(notes);
    if (!seq.length) return;
    const note = seq[S.performIndex % seq.length];
    S.performIndex = (S.performIndex + 1) % seq.length;
    firePerformNote(note, when, stepSec * ARP_GATE);
    return;
  }
  const gateSec = stepSec * REPEAT_GATE;
  for (const note of notes) firePerformNote(note, when, gateSec);
}
function stopPerform({ clearLatch = true } = {}) {
  performClock.stop();
  S.performIndex = 0;
  S.arpCache = { key: '', seq: [] };
  if (clearLatch) S.latchedArpNotes = [];
}

function refreshPerformClock() {
  if (!S.audition || (!S.keysPerform.repeat.enabled && !S.keysPerform.arp.enabled)) {
    stopPerform({ clearLatch: false });
    return;
  }
  const notes = S.keysPerform.arp.enabled ? activeArpNotes() : performHeldNotes();
  if (!notes.length) {
    stopPerform({ clearLatch: false });
    return;
  }
  if (!performClock.isRunning()) performClock.start();
}

/** Turning both toggles off keeps held keys sounding as normal sustains. */
function flushPerformHoldsToSustain() {
  if (!S.performHolds.size) return;
  // Pads are momentary triggers, not sustains: converting a pad hold into a
  // sustain would leave a note stuck with nothing to release it.
  const holds = [...S.performHolds].filter(([, note]) => note.source !== 'pad');
  S.performHolds.clear();
  if (!holds.length) return;
  // A pending step gate must not release the held note we are about to start.
  releaseStepGates();
  if (!S.audition) return;
  ensureAudio();
  for (const [holdId, note] of holds) {
    const sustain = startPitchedSustain(
      note.instrumentId || S.keysInstrumentId, note.pitch, note.octave, note.velocity,
    );
    S.heldKeys.set(holdId, sustain || null);
  }
}

/**
 * Reflect prefs in the drawer. `revealActive` opens the drawer at boot so a
 * restored repeat/arp setting is visible instead of hidden behind a summary.
 */
function syncPerformControls({ revealActive = false } = {}) {
  const active = S.keysPerform.repeat.enabled || S.keysPerform.arp.enabled;
  if (keysRepeatBtn) {
    keysRepeatBtn.classList.toggle('is-on', S.keysPerform.repeat.enabled);
    keysRepeatBtn.setAttribute('aria-pressed', String(S.keysPerform.repeat.enabled));
  }
  if (keysArpBtn) {
    keysArpBtn.classList.toggle('is-on', S.keysPerform.arp.enabled);
    keysArpBtn.setAttribute('aria-pressed', String(S.keysPerform.arp.enabled));
  }
  if (repeatRateSel) repeatRateSel.value = S.keysPerform.repeat.rate;
  if (arpModeSel) arpModeSel.value = S.keysPerform.arp.mode;
  if (arpRateSel) arpRateSel.value = S.keysPerform.arp.rate;
  if (arpOctavesSel) arpOctavesSel.value = String(S.keysPerform.arp.octaves);
  if (arpLatchInput) arpLatchInput.checked = S.keysPerform.arp.latch;
  if (perfStateEl) perfStateEl.textContent = performStatusLabel(S.keysPerform);
  if (perfDrawerEl) {
    perfDrawerEl.classList.toggle('is-active', active);
    if (revealActive && active) perfDrawerEl.open = true;
  }
}

/** Repeat and arp are mutually exclusive: enabling one disables the other. */
function setPerformMode({ repeat, arp }) {
  if (repeat != null) {
    S.keysPerform.repeat.enabled = !!repeat;
    if (repeat) S.keysPerform.arp.enabled = false;
  }
  if (arp != null) {
    S.keysPerform.arp.enabled = !!arp;
    if (arp) S.keysPerform.repeat.enabled = false;
  }
  saveKeysPerformPref(S.keysPerform);
  syncPerformControls();
  if (!S.keysPerform.arp.enabled) S.latchedArpNotes = [];
  S.performIndex = 0;
  S.arpCache = { key: '', seq: [] };
  if (!S.keysPerform.repeat.enabled && !S.keysPerform.arp.enabled) {
    flushPerformHoldsToSustain();
    stopPerform({ clearLatch: false });
    return;
  }
  refreshPerformClock();
}

function clearKeyHighlight(holdId) {
  if (typeof holdId !== 'string') return;
  let pitch = null;
  let oct = null;
  if (holdId.startsWith('pc:') || holdId.startsWith('ptr:')) {
    const rest = holdId.slice(holdId.startsWith('pc:') ? 3 : 4);
    const pipe = rest.lastIndexOf('|');
    pitch = rest.slice(0, pipe);
    oct = rest.slice(pipe + 1);
  } else if (holdId.startsWith('midi:')) {
    const midi = parseInt(holdId.slice(5), 10);
    if (!Number.isNaN(midi)) {
      const po = pitchOct(midi);
      pitch = po.pitch;
      oct = String(po.octave);
    }
  }
  if (pitch != null) {
    keyboardEl.querySelector(`.mbz-key[data-pitch="${pitch}"][data-octave="${oct}"]`)?.classList.remove('is-down');
  }
}

function releaseKey(holdId) {
  if (S.performHolds.has(holdId)) {
    // Latch already holds the full chord, so the run keeps going on its own.
    S.performHolds.delete(holdId);
    clearKeyHighlight(holdId);
    refreshPerformClock();
    return;
  }
  const sk = S.heldKeys.get(holdId);
  if (sk) {
    try { stopPitchedSustain(sk); } catch { /* ignore */ }
  }
  S.heldKeys.delete(holdId);
  clearKeyHighlight(holdId);
}

/** Shared pointer press/release with capture — same path for keys + pads. */
function wirePressRelease(btn, holdId, onPress) {
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { btn.setPointerCapture(e.pointerId); } catch { /* no-capture fallback below */ }
    onPress();
  });
  const release = () => releaseKey(holdId);
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
  btn.addEventListener('lostpointercapture', release);
  // Fallback only: if capture failed, leaving the element releases.
  btn.addEventListener('pointerleave', (e) => {
    if (!btn.hasPointerCapture?.(e.pointerId)) release();
  });
}

function renderKeyboard() {
  keyboardEl.innerHTML = '';
  const { start, end } = midiRangeForKeys(S.baseOct);
  octLabel.textContent = `C${S.baseOct}–C${S.baseOct + 2}`;
  for (let midi = start; midi <= end; midi += 1) {
    const { pitch, octave } = pitchOct(midi);
    const isBlack = pitch.includes('#');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `mbz-key ${isBlack ? 'black' : 'white'}`;
    btn.dataset.pitch = pitch;
    btn.dataset.octave = String(octave);
    btn.textContent = isBlack ? '#' : `${pitch}${octave}`;
    btn.title = `${pitch}${octave} · MIDI ${midi}`;
    const holdId = `ptr:${pitch}|${octave}`;
    wirePressRelease(btn, holdId, () => auditionKey(pitch, octave, holdId, 0.85));
    keyboardEl.appendChild(btn);
  }
  // Re-apply held performance keys after a re-render (octave shift while holding).
  for (const note of S.performHolds.values()) {
    keyboardEl
      .querySelector(`.mbz-key[data-pitch="${note.pitch}"][data-octave="${note.octave}"]`)
      ?.classList.add('is-down');
  }
}

  return { auditionKey, refreshPerformClock, stopPerform, syncPerformControls, setPerformMode, releaseKey, renderKeyboard, performStep, clearKeyHighlight };
}
