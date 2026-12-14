/** Hardware MIDI input routing: learn slots, pad hits, keys, knobs, stick CC/bend. */
import { S } from './state.js';
import { midiPill, midiMonitorEl } from './dom.js';
import { connectMbzMidi } from '../midi/connection.js';
import { pitchOctFromMidi } from '../midi/notes.js';
import { savePadMap, getLearnSlot, setLearnSlot, findPadByNote, DEFAULT_PAD_CHANNEL } from '../pads/model.js';
import { saveKnobMap } from '../params/bindings.js';
import { saveStickMap } from '../params/stick.js';
import { dispatchCC } from '../params/dispatch.js';
import { activePattern } from './project-core.js';

function pitchOct(midi) { return pitchOctFromMidi(midi); }

/** Last raw MIDI messages (newest first, max 5) for the monitor row. */
export const midiLog = [];
export function pushMidiLog(text) {
  midiLog.unshift(text);
  if (midiLog.length > 5) midiLog.pop();
  if (midiMonitorEl) midiMonitorEl.textContent = `midi: ${midiLog.join(' · ')}`;
}

export function createMidiIn(deps) {
  const { queuePattern, auditionPad, auditionKey, flashPad, releaseKey, releasePadPerform, renderPads, renderPadEditors, renderKnobs, syncStickUI, paintStick, setStickX, setStickY, syncControlsFromProject, syncFxStrip, paintKnobArc, renderKnobPopoverValues } = deps;

function onMidiNoteOn(note, velocity, channel) {
  pushMidiLog(`ch ${(channel ?? 0) + 1} note ${note} vel ${Math.round(velocity * 127)}`);
  // Learn taps RAW midi first (DeepSeek: never learn from the routed stream).
  const slot = getLearnSlot();
  if (slot?.kind === 'pad-bulk') {
    const entry = S.padMap[slot.bank]?.[slot.pad];
    if (entry) {
      entry.midiNote = note;
      if (channel != null) entry.midiChannel = channel;
      savePadMap(S.padMap);
    }
    if (slot.pad >= 8) {
      setLearnSlot(null);
    } else {
      setLearnSlot({ kind: 'pad-bulk', bank: slot.bank, pad: slot.pad + 1 });
    }
    renderPads();
    renderPadEditors();
    return;
  }
  if (slot?.kind === 'pad') {
    const entry = S.padMap[slot.bank]?.[slot.pad];
    if (entry) {
      entry.midiNote = note;
      if (channel != null) entry.midiChannel = channel;
      savePadMap(S.padMap);
    }
    setLearnSlot(null);
    renderPads();
    renderPadEditors();
    return;
  }
  // Route by (channel, note) membership in the ACTIVE S.bank — not channel role.
  const hit = findPadByNote(S.padMap, S.bank, note, channel);
  if (hit) {
    // Launch mode: hardware pads P1–P8 trigger the clip bank, never audition.
    if (S.launchPads) {
      const pat = S.project.patterns[hit.padNum - 1];
      if (pat) queuePattern(pat.id);
      flashPad(hit.padNum);
      return;
    }
    auditionPad(S.bank, hit.padNum, velocity);
    return;
  }
  // Miss: chromatic piano (any non-pad note plays keys — pads never steal).
  const { pitch, octave } = pitchOct(note);
  auditionKey(pitch, octave, `midi:${note}`, velocity);
  // Drift hint: pad expects a different channel than what arrived.
  if (channel != null) {
    for (const b of ['A', 'B']) {
      for (const [padNum, entry] of Object.entries(S.padMap[b] || {})) {
        if (entry?.midiNote === note && (entry?.midiChannel ?? DEFAULT_PAD_CHANNEL) !== channel) {
          midiPill.textContent = `MIDI: pad ${b}${padNum} expects Ch ${(entry.midiChannel ?? 9) + 1}, got Ch ${channel + 1} — relearn?`;
          midiPill.dataset.kind = 'none';
          return;
        }
      }
    }
  }
}

function onMidiNoteOff(note) {
  releaseKey(`midi:${note}`);
  // Hardware pad note-off releases the repeat/arp hold for that pad, if any.
  for (const b of ['A', 'B']) {
    for (const [padNum, entry] of Object.entries(S.padMap[b] || {})) {
      if (entry?.midiNote !== note) continue;
      releasePadPerform(b, Number(padNum));
    }
  }
}

function onMidiCC(cc, value, channel) {
  pushMidiLog(`cc ${cc} val ${value}`);
  const slot = getLearnSlot();
  // Split Learn: knob-cc (which physical knob am I?) vs knob-param (not used here).
  if (slot?.kind === 'knob' || slot?.kind === 'knob-cc') {
    const knobId = slot.knobId ?? S.knobMap.knobs[slot.index]?.id;
    const knob = S.knobMap.knobs.find((k) => k.id === knobId);
    if (knob) {
      knob.cc = cc & 0x7f;
      if (channel != null) knob.channel = null; // Any channel by default; strict in popover
      saveKnobMap(S.knobMap);
    }
    setLearnSlot(null);
    renderKnobs();
    syncStickUI();
    return;
  }
  // Stick Y learn: next CC binds stick Y (swallowed, not applied).
  if (slot?.kind === 'stick-y') {
    S.stickMap.yCC = cc & 0x7f;
    if (S.stickMap.xCC === S.stickMap.yCC && S.stickMap.xSource === 'cc') {
      S.stickMap.xCC = (S.stickMap.yCC + 16) & 0x7f; // keep X/Y apart
    }
    saveStickMap(S.stickMap);
    setLearnSlot(null);
    syncStickUI();
    pushMidiLog(`stick Y ← cc ${S.stickMap.yCC}`);
    return;
  }
  // Stick X-CC learn (for Editor-remapped sticks sending X as CC).
  if (slot?.kind === 'stick-x') {
    S.stickMap.xCC = cc & 0x7f;
    S.stickMap.xSource = 'cc';
    saveStickMap(S.stickMap);
    setLearnSlot(null);
    syncStickUI();
    pushMidiLog(`stick X ← cc ${S.stickMap.xCC}`);
    return;
  }
  const ccNum = cc & 0x7f;
  // Stick Y (mod): handled here even with no knob bound to that CC.
  if (ccNum === (S.stickMap.yCC & 0x7f)) {
    setStickY(value / 127, 'midi');
  }
  // Stick X via CC (Editor-remapped sticks): bipolar around 64.
  if ((S.stickMap.xSource === 'cc' || S.stickMap.xSource === 'auto') && ccNum === (S.stickMap.xCC & 0x7f)) {
    const v = Math.min(1, Math.max(-1, (value - 64) / 63));
    if (S.stickMap.xSource === 'cc' || Math.abs(value - 64) > 2) setStickX(v, 'midi');
  }
  // Channel-aware: knob with channel:null accepts any; strict knobs filter.
  const hits = S.knobMap.knobs.filter((k) => k.cc === (cc & 0x7f)
    && (k.channel == null || channel == null || k.channel === channel));
  if (!hits.length) {
    // Fallback: legacy index lookup during migration window
    syncControlsFromProject();
    syncFxStrip();
    return;
  }
  dispatchCC({
    cc: cc & 0x7f, value, map: S.knobMap,
    getPattern: activePattern,
    onKnobUI: paintKnobArc,
  });
  // Keep transport inputs + FX strip in sync (they are views on the same params)
  syncControlsFromProject();
  syncFxStrip();
  if (S.knobPopoverKnob) renderKnobPopoverValues();
}

function onMidiBend(value) {
  pushMidiLog(`bend ${Math.round(value * 8192)}`);
  if (S.stickMap.xSource === 'cc') { paintStick(); return; } // X comes from CC, ignore bend
  setStickX(Math.min(1, Math.max(-1, value)), 'midi');
}

function updateMidiStatus(status) {
  const labels = {
    unsupported: 'MIDI n/a', denied: 'MIDI denied', none: 'MIDI: none',
    ready: status.deviceName ? `MIDI: ${status.deviceName}` : 'MIDI: ready',
  };
  midiPill.textContent = labels[status.kind] || 'MIDI…';
  midiPill.dataset.kind = status.kind;
}

  connectMbzMidi({ onNoteOn: onMidiNoteOn, onNoteOff: onMidiNoteOff, onCC: onMidiCC, onPitchBend: onMidiBend, onStatus: updateMidiStatus });
  return {};
}
