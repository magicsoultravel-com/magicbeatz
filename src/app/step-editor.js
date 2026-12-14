/** Step inspector (mini keyboard + column tools) and track CRUD + track-popover glue. */
import { S } from './state.js';
import { stepEditorEl, gridPanelEl, velInput, velVal, trackAddBtn, trackAddMenu } from './dom.js';
import { activePattern, persist, patternStepCount } from './project-core.js';
import { chordEntriesFor, chordLabel, chordNameOptions } from '../theory/chords.js';
import { theory, chordCtx } from './assets.js';
import { instrumentLabel, resolveInstrument, DEFAULT_DRUM_KIT_ID } from '../audio/instruments.js';
import { ensureAudio, getAudioContext } from '../audio/context.js';
import { ensureSample, ensureDrumKit, flushPendingLoads } from '../audio/sampler.js';
import { playPitchedInstrument, playPitchedChord } from '../audio/voices.js';
import { playPercussionVoice, PERCUSSION_BANK } from '../audio/percussion.js';
import { openSoundBrowser, openKitBrowser } from './sound-browser.js';
import { openTrackPopover, refreshTrackPopover } from './track-popover.js';
import { createChannel, defaultInstrumentForType, clamp01, DEFAULT_VELOCITY, serializeChannel, resizePatternSteps } from '../sequencer/pattern.js';
import { duplicatePattern } from '../sequencer/project.js';
import { columnNotes, pitchLabel, midiNote, channelMidi, MAX_CAPTURE_TRACKS, rowMatchesNote, captureColumnSnapshot, pasteColumnSnapshot } from '../sequencer/notes.js';
import { defaultKitForBank } from '../audio/catalog.js';
import { refreshKnobUIFromParams } from '../params/dispatch.js';

export function createStepEditor(deps) {
  const { findChannel, setGridNotice, syncTrackRow, renderGrid, refreshPatternViews, syncParamRegistry, renderKnobs, paintKnobArc } = deps;

function stepToolButton(label, title, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mbz-btn mbz-step-btn';
  btn.textContent = label;
  btn.title = title;
  btn.addEventListener('click', onClick);
  return btn;
}

/**
 * Step inspector: the selected column's notes on a two-octave keyboard plus
 * octave / copy / paste / clear tools. Toggling a key writes the same per-pitch
 * rows that recording writes, so both paths produce identical data.
 */
function renderStepEditor() {
  if (!stepEditorEl) return;
  const pat = activePattern();
  const stepIndex = S.selectedCell ? S.selectedCell.stepIndex : null;
  if (!pat || stepIndex == null) {
    stepEditorEl.hidden = true;
    stepEditorEl.textContent = '';
    S.editorColumnKey = '';
    return;
  }
  stepEditorEl.hidden = false;
  stepEditorEl.textContent = '';
  const len = Math.max(1, patternStepCount(pat));
  const notes = columnNotes(pat, stepIndex, chordCtx());
  const label = notes.length > 1 ? chordLabel(notes, theory.chordsTheory) : '';
  const row = findChannel(S.selectedCell.channelId);
  const pitched = row && (row.type === 'note' || row.type === 'chord') ? row.instrumentId : '';
  const instrumentId = pitched || notes[0]?.instrumentId || S.keysInstrumentId;
  const columnKey = `${pat.id}:${stepIndex}`;
  if (columnKey !== S.editorColumnKey) {
    S.editorColumnKey = columnKey;
    const low = notes.length ? Math.min(...notes.map((n) => n.octave ?? 4)) : 3;
    S.editorBaseOct = Math.max(0, Math.min(6, low));
  }

  const head = document.createElement('div');
  head.className = 'mbz-step-head';
  const title = document.createElement('strong');
  title.className = 'mbz-step-title';
  title.textContent = `step ${stepIndex + 1}/${len}`;
  head.appendChild(title);
  const badge = document.createElement('span');
  badge.className = `mbz-step-chord${label ? ' is-on' : ''}`;
  badge.textContent = label || (notes.length ? '—' : 'empty');
  badge.title = notes.length
    ? notes.map((n) => pitchLabel(n.pitch, n.octave)).join(' ')
    : 'no notes in this step';
  head.appendChild(badge);
  const info = document.createElement('span');
  info.className = 'mbz-step-info';
  info.textContent = `${instrumentLabel(instrumentId)} · ${notes.length} note${notes.length === 1 ? '' : 's'}`;
  head.appendChild(info);

  stepEditorEl.appendChild(head);
  stepEditorEl.appendChild(renderStepTools(stepIndex, notes));
  stepEditorEl.appendChild(renderStepKeyboard(stepIndex, instrumentId, notes));
}

function renderStepTools(stepIndex, notes) {
  const tools = document.createElement('div');
  tools.className = 'mbz-step-tools';
  tools.appendChild(stepToolButton('◀', 'previous step', () => walkStep(-1)));
  tools.appendChild(stepToolButton('▶', 'next step', () => walkStep(1)));
  tools.appendChild(stepToolButton('−8ve', 'drop this column an octave', () => transposeColumn(stepIndex, -12)));
  tools.appendChild(stepToolButton('+8ve', 'lift this column an octave', () => transposeColumn(stepIndex, 12)));
  tools.appendChild(stepToolButton('copy', 'copy this column', () => copyColumn(stepIndex)));
  const pasteBtn = stepToolButton(
    'paste',
    S.stepClipboard.length ? `paste ${S.stepClipboard.length} note(s) here` : 'copy a column first',
    () => pasteColumn(stepIndex),
  );
  pasteBtn.disabled = !S.stepClipboard.length;
  tools.appendChild(pasteBtn);
  tools.appendChild(stepToolButton('clear', 'clear this column', () => clearColumn(stepIndex)));
  if (!notes.length) {
    const hint = document.createElement('span');
    hint.className = 'mbz-step-hint';
    hint.textContent = 'click a key to write this step';
    tools.appendChild(hint);
  }
  return tools;
}

/** Two octaves from the framed base: white/black keys reuse the keys styling. */
function renderStepKeyboard(stepIndex, instrumentId, notes) {
  const kb = document.createElement('div');
  kb.className = 'mbz-keyboard mbz-kb-mini';
  const lit = new Set(notes.map((n) => pitchLabel(n.pitch, n.octave)));
  for (let i = 0; i <= 24; i += 1) {
    const { pitch, octave } = midiNote((S.editorBaseOct + 1) * 12 + i);
    const black = pitch.includes('#');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `mbz-key ${black ? 'black' : 'white'}${lit.has(pitchLabel(pitch, octave)) ? ' is-in-step' : ''}`;
    btn.dataset.pitch = pitch;
    btn.dataset.octave = String(octave);
    btn.textContent = black ? '#' : pitch;
    btn.title = `${pitchLabel(pitch, octave)} · click to toggle in step ${stepIndex + 1}`;
    btn.addEventListener('click', () => toggleColumnNote(stepIndex, instrumentId, pitch, octave));
    kb.appendChild(btn);
  }
  return kb;
}

/** Park the selection on another step of the same row. */
function walkStep(delta) {
  if (!S.selectedCell) return;
  const pat = activePattern();
  const n = Math.max(1, patternStepCount(pat));
  const next = (((S.selectedCell.stepIndex + delta) % n) + n) % n;
  S.selectedCell = { ...S.selectedCell, stepIndex: next };
  renderGrid();
  updateVelocityUi();
}

function columnVelocity(stepIndex) {
  const ch = S.selectedCell ? findChannel(S.selectedCell.channelId) : null;
  return clamp01(ch?.steps?.[stepIndex]?.velocity ?? DEFAULT_VELOCITY);
}

function auditionStepNote(instrumentId, pitch, octave) {
  if (!S.audition || !instrumentId) return;
  ensureAudio();
  flushPendingLoads();
  const instrument = resolveInstrument(instrumentId);
  const when = () => getAudioContext().currentTime + 0.02;
  const play = () => playPitchedInstrument(instrument.id, pitch, octave, when(), 0.85);
  if (instrument.engine !== 'sample') {
    play();
    return;
  }
  ensureSample(instrument.id)
    .then((inst) => {
      if (inst) play();
    })
    .catch(() => {});
}

/** Toggle one pitch in the selected column, through the same rows as capture. */
function toggleColumnNote(stepIndex, instrumentId, pitch, octave) {
  const pat = activePattern();
  if (!pat || !instrumentId) return;
  const len = Math.max(1, patternStepCount(pat));
  const note = { instrumentId, pitch, octave };
  const existing = pat.channels.find((ch) => rowMatchesNote(ch, note));
  if (existing?.steps?.[stepIndex]) {
    existing.steps[stepIndex] = null;
    persist();
    renderGrid();
    updateVelocityUi();
    return;
  }
  const res = ensureKeyRow(pat, note, len);
  if (res.blocked) {
    setGridNotice(`row cap (${MAX_CAPTURE_TRACKS}) reached — delete a track first`);
    return;
  }
  res.channel.steps[stepIndex] = { velocity: columnVelocity(stepIndex) };
  auditionStepNote(instrumentId, pitch, octave);
  if (res.created) refreshPatternViews();
  else {
    persist();
    renderGrid();
  }
  updateVelocityUi();
}

function copyColumn(stepIndex) {
  const pat = activePattern();
  if (!pat) return;
  S.stepClipboard = captureColumnSnapshot(pat, stepIndex);
  setGridNotice(S.stepClipboard.length
    ? `copied ${S.stepClipboard.length} note${S.stepClipboard.length === 1 ? '' : 's'} from step ${stepIndex + 1}`
    : 'nothing to copy in that step');
  renderStepEditor();
}

function pasteColumn(stepIndex) {
  const pat = activePattern();
  if (!pat || !S.stepClipboard.length) return;
  const len = Math.max(1, patternStepCount(pat));
  const written = pasteColumnSnapshot(pat, stepIndex, S.stepClipboard, { len });
  refreshPatternViews();
  setGridNotice(`pasted ${written} note${written === 1 ? '' : 's'} into step ${stepIndex + 1}`);
}

function clearColumn(stepIndex) {
  const pat = activePattern();
  if (!pat) return;
  let cleared = 0;
  for (const ch of pat.channels) {
    if (!ch.steps?.[stepIndex]) continue;
    ch.steps[stepIndex] = null;
    cleared += 1;
  }
  if (!cleared) return;
  S.selectedCell = null;
  persist();
  renderGrid();
  updateVelocityUi();
}

/** Shift every pitch row's hit in this column by `semis`, reusing rows. */
function transposeColumn(stepIndex, semis) {
  const pat = activePattern();
  if (!pat) return;
  const len = Math.max(1, patternStepCount(pat));
  const moves = [];
  for (const ch of pat.channels) {
    if (ch.type !== 'note' || !ch.steps?.[stepIndex]) continue;
    const target = midiNote((channelMidi(ch) ?? 60) + semis);
    if (!target) continue;
    moves.push({ ch, target, velocity: ch.steps[stepIndex].velocity });
  }
  if (!moves.length) return;
  for (const move of moves) move.ch.steps[stepIndex] = null;
  let created = 0;
  for (const move of moves) {
    const res = ensureKeyRow(pat, { instrumentId: move.ch.instrumentId, ...move.target }, len);
    if (!res.channel) continue;
    if (res.created) created += 1;
    res.channel.steps[stepIndex] = { velocity: clamp01(move.velocity ?? DEFAULT_VELOCITY) };
  }
  // Rows this move emptied are noise now: drop them so +12 then −12 is a no-op
  // instead of leaving a trail of empty octaves behind.
  const emptied = new Set();
  for (const move of moves) {
    if (move.ch.steps.some(Boolean)) continue;
    const index = pat.channels.indexOf(move.ch);
    if (index < 0) continue;
    pat.channels.splice(index, 1);
    emptied.add(move.ch.id);
  }
  if (S.selectedCell && emptied.has(S.selectedCell.channelId)) S.selectedCell = null;
  S.editorColumnKey = ''; // re-frame the mini keyboard on the new register
  refreshPatternViews();
  setGridNotice(`column ${semis > 0 ? '+' : ''}${semis} st${created ? ` · +${created} row${created === 1 ? '' : 's'}` : ''}`);
}

/** Open the full anchored track inspector for one channel row. */
function openTrackEditor(ch, index, anchor, total) {
  const pat = activePattern();
  if (!pat || !ch || !anchor) return;
  openTrackPopover({
    channel: ch,
    index,
    total: total ?? pat.channels.length,
    patternName: pat.name,
    anchor,
    host: gridPanelEl || document.body,
    chordNames: chordNameOptions(theory.chordsJson, theory.chordsTheory),
    scaleKeys: Object.keys(theory.scalesJson || {}),
    onChange: handleTrackChange,
    onBrowseSound: browseTrackSound,
    onBrowseKit: browseTrackKit,
    onAudition: auditionTrack,
    onMove: (delta) => moveTrack(ch.id, delta),
    onDuplicate: () => duplicateTrack(ch.id),
    onClearSteps: () => clearTrackSteps(ch.id),
    onDelete: () => deleteTrack(ch.id),
    onClose: () => {
      if (S.trackPopoverId !== ch.id) return;
      S.trackPopoverId = null;
      syncTrackRow(ch);
    },
  });
}

/** Persist inspector edits and keep the matching row in sync. */
function handleTrackChange(ch, opts = {}) {
  persist();
  syncTrackRow(ch);
  if (opts.gain) refreshKnobUIFromParams(S.knobMap, activePattern, paintKnobArc);
  if (opts.name || opts.type) {
    syncParamRegistry();
    renderKnobs();
  }
}

/** Focus a control in the (possibly rebuilt) inspector after a sound pick. */
function focusTrackPopoverControl(selector) {
  const el = document.querySelector(`.mbz-track-pop ${selector}`);
  if (!el) return false;
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

function browseTrackSound({ channel: ch, target }) {
  if (!ch) return;
  if (target === 'drum') {
    openSoundBrowser({
      target: 'drum',
      kitId: ch.kitId || DEFAULT_DRUM_KIT_ID,
      selectedId: ch.voiceId || 'kick',
      title: 'track drum voice',
      onSelect(id) {
        ch.voiceId = id;
        persist();
        syncTrackRow(ch);
        if (!ch.name) {
          syncParamRegistry();
          renderKnobs();
        }
        refreshTrackPopover({ focusSelector: '[data-tp="voice-open"]' });
      },
      returnFocus: () => focusTrackPopoverControl('[data-tp="voice-open"]'),
    });
    return;
  }
  openSoundBrowser({
    target,
    selectedId: ch.instrumentId,
    title: target === 'chord' ? 'track chord instrument' : 'track instrument',
    onSelect(id) {
      ch.instrumentId = resolveInstrument(id).id;
      persist();
      syncTrackRow(ch);
      refreshTrackPopover({ focusSelector: '[data-tp="inst-open"]' });
    },
    returnFocus: () => focusTrackPopoverControl('[data-tp="inst-open"]'),
  });
}

function browseTrackKit(ch) {
  if (!ch) return;
  openKitBrowser({
    selectedId: ch.kitId || DEFAULT_DRUM_KIT_ID,
    title: 'track drum kit',
    onSelect(kitId) {
      ch.kitId = kitId;
      persist();
      syncTrackRow(ch);
      refreshTrackPopover({ focusSelector: '[data-tp="kit-open"]' });
    },
    returnFocus: () => focusTrackPopoverControl('[data-tp="kit-open"]'),
  });
}

/** Preview the exact sound this track will play. */
function auditionTrack(ch) {
  if (!ch) return;
  ensureAudio();
  flushPendingLoads();
  const when = () => getAudioContext().currentTime + 0.03;
  if (ch.type === 'percussion') {
    const kitId = ch.kitId || DEFAULT_DRUM_KIT_ID;
    ensureDrumKit(kitId)
      .then((inst) => {
        if (inst) playPercussionVoice(kitId, ch.voiceId || 'kick', when(), 0.9);
      })
      .catch(() => {});
    return;
  }
  const instrument = resolveInstrument(ch.instrumentId);
  const instrumentId = instrument.id;
  const play = () => {
    if (ch.type === 'chord') {
      const entries = chordEntriesFor(ch, chordCtx());
      if (entries.length) playPitchedChord(instrumentId, entries, when(), 0.85);
      else playPitchedInstrument(instrumentId, ch.pitch || 'C', ch.octave ?? 4, when(), 0.85);
    } else {
      playPitchedInstrument(instrumentId, ch.pitch || 'C', ch.octave ?? 4, when(), 0.85);
    }
  };
  if (instrument.engine !== 'sample') {
    play();
    return;
  }
  ensureSample(instrumentId)
    .then((inst) => {
      if (inst) play();
    })
    .catch(() => {});
}

function clearTrackSteps(channelId) {
  const ch = findChannel(channelId);
  if (!ch) return;
  ch.steps = ch.steps.map(() => null);
  if (S.selectedCell?.channelId === channelId) S.selectedCell = null;
  persist();
  renderGrid();
  updateVelocityUi();
}

/** Append a track to the active clip and open its editor. */
function addTrack(kind = 'note') {
  const pat = activePattern();
  if (!pat) return;
  const type = kind === 'percussion' || kind === 'chord' ? kind : 'note';
  const ch = createChannel({
    type,
    name: uniqueTrackName(pat, type),
    instrumentId: type === 'percussion' ? '' : defaultInstrumentForType(type),
    voiceId: type === 'percussion' ? PERCUSSION_BANK?.voices?.[0]?.id || 'kick' : '',
    kitId: type === 'percussion' ? (S.padMap.kits?.[S.bank] || defaultKitForBank(S.bank)) : '',
    chordName: type === 'chord' ? 'C' : '',
    steps: Array.from({ length: patternStepCount(pat) }, () => null),
  });
  pat.channels.push(ch);
  S.selectedCell = null;
  S.trackPopoverId = ch.id;
  refreshPatternViews();
}

function uniqueTrackName(pat, type, base = '') {
  const root = (base || (type === 'percussion' ? 'drum' : type === 'chord' ? 'chords' : 'instrument'))
    .slice(0, 24);
  const taken = new Set(pat.channels.map((c) => c.name));
  if (!taken.has(root)) return root;
  let n = 2;
  while (taken.has(`${root} ${n}`)) n += 1;
  return `${root} ${n}`;
}

function moveTrack(channelId, delta) {
  const pat = activePattern();
  if (!pat) return;
  const idx = pat.channels.findIndex((c) => c.id === channelId);
  const next = idx + delta;
  if (idx < 0 || next < 0 || next >= pat.channels.length) return;
  const [ch] = pat.channels.splice(idx, 1);
  pat.channels.splice(next, 0, ch);
  persist();
  syncParamRegistry();
  renderKnobs();
  renderGrid();
}

function duplicateTrack(channelId) {
  const pat = activePattern();
  if (!pat) return;
  const idx = pat.channels.findIndex((c) => c.id === channelId);
  if (idx < 0) return;
  const src = pat.channels[idx];
  const copy = createChannel({
    ...serializeChannel(src),
    id: undefined,
    name: `${trackName(src)} copy`.slice(0, 24),
  });
  pat.channels.splice(idx + 1, 0, copy);
  S.trackPopoverId = copy.id;
  refreshPatternViews();
}

function deleteTrack(channelId) {
  const pat = activePattern();
  if (!pat || pat.channels.length <= 1) return;
  const idx = pat.channels.findIndex((c) => c.id === channelId);
  if (idx < 0) return;
  pat.channels.splice(idx, 1);
  if (S.selectedCell?.channelId === channelId) S.selectedCell = null;
  S.trackPopoverId = null;
  refreshPatternViews();
}

function updateVelocityUi() {
  if (!S.selectedCell) {
    velInput.disabled = true;
    velVal.textContent = '—';
    return;
  }
  const ch = findChannel(S.selectedCell.channelId);
  const step = ch?.steps[S.selectedCell.stepIndex];
  if (!step) {
    velInput.disabled = true;
    velVal.textContent = '—';
    return;
  }
  velInput.disabled = false;
  velInput.value = String(Math.round(step.velocity * 100));
  velVal.textContent = `${Math.round(step.velocity * 100)}%`;
}

// ---------- session: clip launcher + arrangement timeline ----------

/** Whether a clip is sounding in the current transport context. */
  trackAddBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!trackAddMenu) return;
    trackAddMenu.hidden = !trackAddMenu.hidden;
  });
  trackAddMenu?.querySelectorAll('[data-track-kind]').forEach((btn) => {
    btn.addEventListener('click', () => {
      addTrack(btn.dataset.trackKind);
      if (trackAddMenu) trackAddMenu.hidden = true;
    });
  });
  return { renderStepEditor, openTrackEditor, updateVelocityUi, addTrack };
}
