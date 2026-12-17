/** Pad-editor cards: per-pad target/voice/midi/curve editing + learn. */
import { S } from './state.js';
import { padEditorsEl } from './dom.js';
import { esc } from './esc.js';
import { chordNameOptions } from '../theory/chords.js';
import { theory } from './assets.js';
import { resolveKitOr, defaultKitForBank } from '../audio/catalog.js';
import { instrumentLabel, drumVoiceLabel, resolveInstrument } from '../audio/instruments.js';
import { savePadMap, padCollisions, setLearnSlot, DEFAULT_PAD_CHANNEL } from '../pads/model.js';
import { ensureSample } from '../audio/sampler.js';
import { openSoundBrowser, openKitBrowser } from './sound-browser.js';

export function createPadEditors(deps) {
  const { renderPads: renderPadsDep, padLabel, pitchOct, PITCH_LABELS, applyBankKit } = deps;
  const renderPads = () => renderPadsDep();

function padVoiceField(entry, bankId) {
  const chordOpts = chordNameOptions(theory.chordsJson, theory.chordsTheory);
  if (entry.target === 'drum') {
    const kit = resolveKitOr(S.padMap.kits?.[bankId] || defaultKitForBank(bankId));
    return `<label>drum voice<button type="button" class="mbz-sound-btn" data-f="voice" title="Choose a drum voice"><span>${esc(drumVoiceLabel(entry.voiceId || 'kick'))}</span></button></label>
            <label>kit<button type="button" class="mbz-sound-btn" data-f="kit" title="Choose this bank's drum kit"><span>${esc(kit.label)}</span></button></label>`;
  }
  if (entry.target === 'chord') {
    return `<label>instrument<button type="button" class="mbz-sound-btn" data-f="inst" title="Open the sound browser"><span>${esc(instrumentLabel(entry.instrumentId))}</span></button></label>
            <label>chord<select data-f="chord">${chordOpts.map((c) => `<option value="${esc(c)}"${c === (entry.chordName || 'C') ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>`;
  }
  return `<label>instrument<button type="button" class="mbz-sound-btn" data-f="inst" title="Open the sound browser"><span>${esc(instrumentLabel(entry.instrumentId))}</span></button></label>
          <label>pitch<select data-f="pitch">${PITCH_LABELS.map((p) => `<option value="${esc(p)}"${p === (entry.pitch || 'C') ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
          <label>octave<select data-f="oct">${[1,2,3,4,5].map((o) => `<option value="${o}"${o === (entry.octave ?? 4) ? ' selected' : ''}>${o}</option>`).join('')}</select></label>`;
}


function renderPadEditors() {
  padEditorsEl.innerHTML = '';
  for (const padNum of [1, 2, 3, 4, 5, 6, 7, 8]) {
    for (const b of ['A', 'B']) {
      const entry = S.padMap[b]?.[padNum];
      if (!entry) continue;
      const card = document.createElement('div');
      card.className = 'mbz-pad-editor';
      const ch1 = (entry.midiChannel ?? DEFAULT_PAD_CHANNEL) + 1;
      const clashes = padCollisions(S.padMap, b, padNum, entry.midiNote, entry.midiChannel ?? DEFAULT_PAD_CHANNEL);
      const pianoNote = (() => {
        try {
          const po = pitchOct(entry.midiNote);
          return `${po.pitch}${po.octave}`;
        } catch { return ''; }
      })();
      card.innerHTML = `<h3>${b}${padNum} · ${esc(padLabel(entry))}</h3>
        ${clashes.length ? `<p class="mbz-warn">⚠ conflict: same ch ${ch1} note ${entry.midiNote} as ${clashes.join(', ')} — last write wins</p>` : ''}
        ${pianoNote ? `<p class="mbz-note">also piano ${pianoNote} on miss — pad wins on match</p>` : ''}
        <div class="grid">
          <label>target<select data-f="target">
            <option value="drum"${entry.target === 'drum' ? ' selected' : ''}>drum</option>
            <option value="note"${entry.target === 'note' ? ' selected' : ''}>note</option>
            <option value="chord"${entry.target === 'chord' ? ' selected' : ''}>chord</option>
          </select></label>
          ${padVoiceField(entry, b)}
          <label>midi note<input data-f="midi" type="number" min="0" max="127" value="${entry.midiNote ?? ''}"></label>
          <label>channel (1–16)<input data-f="ch" type="number" min="1" max="16" value="${ch1}"></label>
          <label>curve<select data-f="curve">
            ${['linear', 'soft', 'hard', 'fixed'].map((c) => `<option value="${c}"${entry.curve === c ? ' selected' : ''}>${c}</option>`).join('')}
          </select></label>
        </div>`;
      card.querySelector('[data-f="target"]').addEventListener('change', (e) => {
        entry.target = e.target.value;
        if (entry.target === 'drum' && !entry.voiceId) entry.voiceId = 'kick';
        if (entry.target === 'note' && !entry.instrumentId) entry.instrumentId = 'grand';
        if (entry.target === 'chord' && !entry.instrumentId) entry.instrumentId = 'grand';
        if (entry.target === 'chord' && !entry.chordName) entry.chordName = 'C';
        savePadMap(S.padMap);
        renderPads();
        renderPadEditors();
      });
      card.querySelector('[data-f="voice"]')?.addEventListener('click', () => {
        openSoundBrowser({
          target: 'drum',
          kitId: S.padMap.kits?.[b] || defaultKitForBank(b),
          selectedId: entry.voiceId || 'kick',
          title: `${b}${padNum} drum voice`,
          onSelect(id) {
            entry.voiceId = id;
            savePadMap(S.padMap);
            renderPads();
            renderPadEditors();
          },
        });
      });
      card.querySelector('[data-f="kit"]')?.addEventListener('click', () => {
        openKitBrowser({
          selectedId: S.padMap.kits?.[b] || defaultKitForBank(b),
          title: `S.bank ${b} drum kit`,
          onSelect(kitId) {
            applyBankKit(b, kitId);
          },
        });
      });
      card.querySelector('[data-f="inst"]')?.addEventListener('click', () => {
        openSoundBrowser({
          target: entry.target === 'chord' ? 'chord' : 'note',
          selectedId: entry.instrumentId,
          title: `${b}${padNum} instrument`,
          onSelect(id) {
            entry.instrumentId = resolveInstrument(id).id;
            ensureSample(entry.instrumentId);
            savePadMap(S.padMap);
            renderPads();
            renderPadEditors();
          },
        });
      });
      const pitchSel = card.querySelector('[data-f="pitch"]');
      if (pitchSel) {
        pitchSel.addEventListener('change', (e) => {
          entry.pitch = e.target.value || 'C';
          savePadMap(S.padMap);
          renderPads();
        });
      }
      const octSel = card.querySelector('[data-f="oct"]');
      if (octSel) {
        octSel.addEventListener('change', (e) => {
          const n = parseInt(e.target.value, 10);
          if (!Number.isNaN(n)) entry.octave = n;
          savePadMap(S.padMap);
          renderPads();
        });
      }
      const chordSel = card.querySelector('[data-f="chord"]');
      if (chordSel) {
        chordSel.addEventListener('change', (e) => {
          entry.chordName = e.target.value || 'C';
          savePadMap(S.padMap);
          renderPads();
        });
      }
      card.querySelector('[data-f="midi"]').addEventListener('change', (e) => {
        const n = parseInt(e.target.value, 10);
        if (!Number.isNaN(n)) entry.midiNote = Math.min(127, Math.max(0, n));
        savePadMap(S.padMap);
        renderPads();
        renderPadEditors();
      });
      card.querySelector('[data-f="ch"]').addEventListener('change', (e) => {
        const c = parseInt(e.target.value, 10);
        if (!Number.isNaN(c)) entry.midiChannel = Math.min(15, Math.max(0, c - 1));
        savePadMap(S.padMap);
        renderPads();
        renderPadEditors();
      });
      card.querySelector('[data-f="curve"]').addEventListener('change', (e) => {
        entry.curve = e.target.value;
        savePadMap(S.padMap);
        renderPads();
      });
      const learnBtn = document.createElement('button');
      learnBtn.type = 'button';
      learnBtn.className = 'mbz-btn';
      learnBtn.textContent = 'learn midi note';
      learnBtn.addEventListener('click', () => setLearnSlot({ kind: 'pad', bank: b, pad: padNum }));
      card.appendChild(learnBtn);
      // Bulk-learn: tap 8 hardware pads in P1..P8 order, adopts each ch+note.
      if (padNum === 1) {
        const bulkBtn = document.createElement('button');
        bulkBtn.type = 'button';
        bulkBtn.className = 'mbz-btn';
        bulkBtn.textContent = `learn bank ${b} (tap P1–P8)`;
        bulkBtn.title = 'Tap 8 hardware pads in order P1..P8 — each adopts its channel + note';
        bulkBtn.addEventListener('click', () => setLearnSlot({ kind: 'pad-bulk', bank: b, pad: 1 }));
        card.appendChild(bulkBtn);
      }
      padEditorsEl.appendChild(card);
    }
  }
}

  return { renderPadEditors };
}
