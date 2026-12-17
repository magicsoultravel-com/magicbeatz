/** Pads UI: bank kit buttons, pad grid, hit audition + repeat/arp seeding. */
import { S } from './state.js';
import { padsEl, bankLabel, kitABtn, kitBBtn } from './dom.js';
import { esc } from './esc.js';
import { ensureAudio, getAudioContext } from '../audio/context.js';
import { flushPendingLoads, sampleStatus, drumSampleId } from '../audio/sampler.js';
import { playPercussionVoice } from '../audio/percussion.js';
import { playPitchedInstrument, playPitchedChord } from '../audio/voices.js';
import { chordEntriesFor } from '../theory/chords.js';
import { chordCtx } from './assets.js';
import { activePattern, persist } from './project-core.js';
import { instrumentLabel, drumVoiceLabel } from '../audio/instruments.js';
import { resolveKitOr, defaultKitForBank } from '../audio/catalog.js';
import { savePadMap, applyCurve, PAD_ORDER, DEFAULT_PAD_CHANNEL } from '../pads/model.js';
import { padPerformNotes } from '../sequencer/notes.js';
import { clamp01 } from '../sequencer/pattern.js';
import { openKitBrowser } from './sound-browser.js';

export function createPads(deps) {
  const { queuePattern, renderPadEditors, renderGrid, refreshPerformClock } = deps;

function padLabel(entry) {
  if (!entry) return '—';
  if (entry.target === 'drum') return drumVoiceLabel(entry.voiceId || 'kick');
  if (entry.target === 'note') return `${entry.pitch || 'C'}${entry.octave ?? 4} · ${instrumentLabel(entry.instrumentId)}`;
  return `${entry.chordName || 'C'} · ${instrumentLabel(entry.instrumentId)}`;
}

/** Paint the two bank-kit buttons and their live sample status. */
function renderPadKits() {
  for (const [bankId, btn] of [['A', kitABtn], ['B', kitBBtn]]) {
    if (!btn) continue;
    const kit = resolveKitOr(S.padMap.kits?.[bankId] || defaultKitForBank(bankId));
    const state = sampleStatus(drumSampleId(kit.id)).state;
    btn.innerHTML = `<span>${bankId} · ${esc(kit.label)}</span><i class="mbz-sound-dot" data-state="${esc(state)}"></i>`;
    btn.title = `Bank ${bankId} kit: ${kit.label} (${kit.machine}) — click to change`;
  }
}

function applyBankKit(bankId, kitId) {
  const previous = S.padMap.kits?.[bankId];
  S.padMap.kits = { ...(S.padMap.kits || {}), [bankId]: kitId };
  // Move tracks that were using the bank's previous kit; custom track kits stay.
  for (const ch of activePattern()?.channels || []) {
    if (ch.type === 'percussion' && (!ch.kitId || ch.kitId === previous)) ch.kitId = kitId;
  }
  savePadMap(S.padMap);
  persist();
  renderPadKits();
  renderPads();
  renderPadEditors();
  renderGrid();
}

function chooseBankKit(bankId) {
  const current = S.padMap.kits?.[bankId] || defaultKitForBank(bankId);
  openKitBrowser({
    selectedId: current,
    title: `bank ${bankId} drum kit`,
    onSelect(kitId) {
      applyBankKit(bankId, kitId);
    },
  });
}

/**
 * One pad press, shared by pointer input, hardware MIDI and the computer numpad
 * (Numpad 1–8). Launch mode queues clips; otherwise the active bank auditions.
 */
function triggerPad(padNum) {
  if (S.launchPads) {
    const pat = S.project.patterns[padNum - 1];
    if (pat) queuePattern(pat.id);
    flashPad(padNum);
    return;
  }
  auditionPad(S.bank, padNum, 0.9);
}

function renderPads() {
  bankLabel.textContent = S.bank;
  padsEl.innerHTML = '';
  for (const padNum of PAD_ORDER) {
    const entry = S.padMap[S.bank]?.[padNum];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mbz-pad';
    btn.dataset.pad = String(padNum);
    const ch = (entry?.midiChannel ?? DEFAULT_PAD_CHANNEL) + 1;
    btn.innerHTML = `<b>P${padNum}</b><small>${esc(S.launchPads ? padLaunchLabel(padNum) : padLabel(entry))}</small><small>ch ${ch} · note ${entry?.midiNote ?? '—'} · ${esc(entry?.curve || 'linear')}</small>`;
    // Pointer capture, same release path as keys (stuck-key fix covers pads too)
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      triggerPad(padNum);
    });
    // A pad feeding repeat/arp holds until release, exactly like a key.
    const releasePad = () => releasePadPerform(S.bank, padNum);
    btn.addEventListener('pointerup', releasePad);
    btn.addEventListener('pointercancel', releasePad);
    btn.addEventListener('lostpointercapture', releasePad);
    padsEl.appendChild(btn);
  }
}

/** Pad button label while launch mode maps P1–P8 onto the clip bank. */
function padLaunchLabel(padNum) {
  const pat = S.project.patterns[padNum - 1];
  return pat ? `▶ ${pat.name}` : '—';
}

function flashPad(padNum) {
  const btn = padsEl.querySelector(`.mbz-pad[data-pad="${padNum}"]`);
  if (!btn) return;
  btn.classList.add('is-hit');
  window.setTimeout(() => btn.classList.remove('is-hit'), 120);
}

/**
 * Route a pad into note repeat / the arpeggiator. Note and chord pads behave
 * like held keys, so a chord pad can seed the arp; drum pads never do.
 * Returns true when the perform clock took the hit over.
 */
function holdPadPerform(bankId, padNum, entry, velocity) {
  if (!S.keysPerform.repeat.enabled && !S.keysPerform.arp.enabled) return false;
  if (entry.target === 'drum') return false;
  const notes = padPerformNotes(entry, entry.target === 'chord' ? chordEntriesFor(entry, chordCtx()) : []);
  if (!notes.length) return false;
  const holdId = `pad:${bankId}:${padNum}`;
  if (S.keysPerform.arp.enabled && S.keysPerform.arp.latch) {
    if (S.performHolds.size === 0) S.latchedArpNotes = [];
    for (const note of notes) {
      if (S.latchedArpNotes.some((n) => n.pitch === note.pitch && n.octave === note.octave)) continue;
      S.latchedArpNotes.push({ ...note, velocity });
    }
  }
  for (const note of notes) {
    S.performHolds.set(`${holdId}:${note.pitch}${note.octave}`, {
      pitch: note.pitch,
      octave: note.octave,
      velocity,
      instrumentId: note.instrumentId,
      source: 'pad',
      order: S.performOrder,
    });
    S.performOrder += 1;
  }
  refreshPerformClock();
  return true;
}

/** Drop every perform note a pad is holding (pointerup / cancel / note-off). */
function releasePadPerform(bankId, padNum) {
  const prefix = `pad:${bankId}:${padNum}:`;
  let removed = 0;
  for (const holdId of [...S.performHolds.keys()]) {
    if (!holdId.startsWith(prefix)) continue;
    S.performHolds.delete(holdId);
    removed += 1;
  }
  if (removed) refreshPerformClock();
}

function auditionPad(bankId, padNum, velocity = 0.85) {
  if (!S.audition) return;
  ensureAudio();
  flushPendingLoads();
  const entry = S.padMap[bankId]?.[padNum];
  if (!entry) return;
  const vel = applyCurve(velocity, entry.curve) * clamp01(entry.gain ?? 0.9);
  // Repeat/arp on: the perform clock owns the hit, so the pad is not recorded
  // or played twice — the clock's own triggers land as one pitch row per note.
  if (holdPadPerform(bankId, padNum, entry, vel)) {
    flashPad(padNum);
    return;
  }
  if (S.capturing) S.recordBuffer.push({ kind: 'pad', bank: bankId, pad: padNum, entry: { ...entry }, t: getAudioContext().currentTime, velocity: vel });
  if (entry.target === 'drum') {
    const kitId = S.padMap.kits?.[bankId] || defaultKitForBank(bankId);
    playPercussionVoice(kitId, entry.voiceId || 'kick', undefined, vel);
  } else if (entry.target === 'chord') {
    const entries = chordEntriesFor(entry, chordCtx());
    if (entries.length) playPitchedChord(entry.instrumentId || 'keys-pluck', entries, undefined, vel);
    else playPitchedInstrument(entry.instrumentId || 'piano', entry.pitch || 'C', entry.octave ?? 4, undefined, vel);
  } else {
    playPitchedInstrument(entry.instrumentId || 'piano', entry.pitch || 'C', entry.octave ?? 4, undefined, vel);
  }
  flashPad(padNum);
}

  kitABtn?.addEventListener('click', () => chooseBankKit('A'));
  kitBBtn?.addEventListener('click', () => chooseBankKit('B'));
  return { padLabel, renderPadKits, renderPads, triggerPad, auditionPad, releasePadPerform, flashPad, applyBankKit };
}
