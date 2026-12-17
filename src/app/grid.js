/** Step-grid UI: interactive rows, staff view, ruler, cell drag-and-drop. */
import { S } from './state.js';
import { gridEl, gridTitleEl, stepEditorEl } from './dom.js';
import { activePattern, persist, patternStepCount, getBeats } from './project-core.js';
import { esc } from './esc.js';
import { buildStaffGroups, layoutStaffGroup, staffRangeLabel, STAFF_COL_PITCH } from '../sequencer/staff.js';
import { instrumentLabel } from '../audio/instruments.js';
import { chordEntriesFor, chordLabel } from '../theory/chords.js';
import { chordCtx, theory } from './assets.js';
import { closeTrackPopover, refreshTrackPopover } from './track-popover.js';
import { DEFAULT_VELOCITY, STEPS_PER_BEAT } from '../sequencer/pattern.js';
import { pitchLabel, moveStep, moveColumn, columnNotes } from '../sequencer/notes.js';

export function createGrid(deps) {
  const { renderGridViewButton, renderStepEditor, openTrackEditor, updateVelocityUi } = deps;

function findChannel(id) {
  return activePattern()?.channels.find((c) => c.id === id) || null;
}

function trackName(ch) {
  return ch.name || ch.voiceId || ch.instrumentId || ch.type || 'track';
}

/** Transient line appended to the grid header (capture notices, tidy counts). */
function gridTitleText(pat) {
  const tracks = `${pat.channels.length} track${pat.channels.length === 1 ? '' : 's'}`;
  const view = S.gridView === 'staff' ? ' · staff view' : '';
  const base = `${pat.name} · ${pat.bars}b · ${tracks}${view}`;
  return S.gridNotice ? `${base} · ${S.gridNotice}` : base;
}
function setGridNotice(text = '', ms = 4000) {
  S.gridNotice = text;
  if (S.gridNoticeTimer) {
    window.clearTimeout(S.gridNoticeTimer);
    S.gridNoticeTimer = 0;
  }
  const pat = activePattern();
  if (gridTitleEl && pat) gridTitleEl.textContent = gridTitleText(pat);
  if (text) S.gridNoticeTimer = window.setTimeout(() => setGridNotice(''), ms);
}

/** Keep a row's name / mute / solo controls in sync without rerendering. */
function syncTrackRow(ch) {
  if (!ch) return;
  const row = gridEl.querySelector(`.mbz-ch-row[data-channel-id="${CSS.escape(ch.id)}"]`);
  if (!row) return;
  const name = row.querySelector('.mbz-ch-name');
  if (name) {
    paintTrackName(name, ch);
    name.classList.toggle('is-open', S.trackPopoverId === ch.id);
    name.setAttribute('aria-expanded', String(S.trackPopoverId === ch.id));
  }
  const mute = row.querySelector('[data-flag="mute"]');
  if (mute) {
    mute.classList.toggle('is-on', !!ch.mute);
    mute.setAttribute('aria-pressed', String(!!ch.mute));
    mute.title = ch.mute ? 'muted — click to unmute' : 'mute this track';
  }
  const solo = row.querySelector('[data-flag="solo"]');
  if (solo) {
    solo.classList.toggle('is-on', !!ch.solo);
    solo.setAttribute('aria-pressed', String(!!ch.solo));
    solo.title = ch.solo ? 'soloed — click to unsolo' : 'solo this track';
  }
}

function renderGrid() {
  const pat = activePattern();
  closeTrackPopover({ notify: false });
  gridEl.innerHTML = '';
  renderGridViewButton();
  if (!pat) return;
  const n = patternStepCount(pat);
  gridEl.style.setProperty('--steps', String(n));
  if (gridTitleEl) {
    gridTitleEl.textContent = gridTitleText(pat);
  }
  gridEl.appendChild(renderRulerRow(pat, n));
  if (S.gridView === 'staff') {
    renderStaffGrid(pat, n);
    return;
  }
  renderStepGrid(pat, n);
}

/** Interactive step rows: one row per channel (the original grid). */
function renderStepGrid(pat, n) {
  let popoverAnchor = null;
  let popoverIndex = -1;
  pat.channels.forEach((ch, chIndex) => {
    if (ch.steps.length !== n) {
      ch.steps = Array.from({ length: n }, (_, k) => ch.steps[k] || null);
    }
    const row = document.createElement('div');
    row.className = `mbz-ch-row${ch.type === 'note' ? ' is-pitch' : ''}`;
    row.dataset.channelId = ch.id;
    row.style.setProperty('--steps', String(n));
    if (ch.type === 'note') row.style.setProperty('--row-hue', String(rowHue(ch)));

    const head = document.createElement('div');
    head.className = 'mbz-ch-head';

    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'mbz-ch-name';
    paintTrackName(name, ch);
    name.classList.toggle('is-open', S.trackPopoverId === ch.id);
    name.setAttribute('aria-haspopup', 'dialog');
    name.setAttribute('aria-controls', `mbz-track-pop-${ch.id}`);
    name.setAttribute('aria-expanded', String(S.trackPopoverId === ch.id));
    name.addEventListener('click', () => {
      S.trackPopoverId = S.trackPopoverId === ch.id ? null : ch.id;
      renderGrid();
    });
    head.appendChild(name);

    const mute = document.createElement('button');
    mute.type = 'button';
    mute.className = `mbz-ch-flag${ch.mute ? ' is-on' : ''}`;
    mute.dataset.flag = 'mute';
    mute.textContent = 'M';
    mute.title = ch.mute ? 'muted — click to unmute' : 'mute this track';
    mute.setAttribute('aria-pressed', String(!!ch.mute));
    mute.addEventListener('click', (e) => {
      e.stopPropagation();
      ch.mute = !ch.mute;
      mute.classList.toggle('is-on', !!ch.mute);
      mute.setAttribute('aria-pressed', String(!!ch.mute));
      mute.title = ch.mute ? 'muted — click to unmute' : 'mute this track';
      persist();
      if (S.trackPopoverId === ch.id) refreshTrackPopover();
    });
    head.appendChild(mute);

    const solo = document.createElement('button');
    solo.type = 'button';
    solo.className = `mbz-ch-flag is-solo${ch.solo ? ' is-on' : ''}`;
    solo.dataset.flag = 'solo';
    solo.textContent = 'S';
    solo.title = ch.solo ? 'soloed — click to unsolo' : 'solo this track';
    solo.setAttribute('aria-pressed', String(!!ch.solo));
    solo.addEventListener('click', (e) => {
      e.stopPropagation();
      ch.solo = !ch.solo;
      solo.classList.toggle('is-on', !!ch.solo);
      solo.setAttribute('aria-pressed', String(!!ch.solo));
      solo.title = ch.solo ? 'soloed — click to unsolo' : 'solo this track';
      persist();
      if (S.trackPopoverId === ch.id) refreshTrackPopover();
    });
    head.appendChild(solo);

    if (S.trackPopoverId === ch.id) {
      popoverAnchor = name;
      popoverIndex = chIndex;
    }

    row.appendChild(head);
    for (let i = 0; i < n; i += 1) {
      const step = ch.steps[i];
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = `mbz-cell${step ? ' is-on' : ''}${S.selectedCell?.channelId === ch.id && S.selectedCell?.stepIndex === i ? ' is-playhead' : ''}`;
      cell.dataset.step = String(i);
      const stepName = ch.type === 'note'
        ? `${trackName(ch)} (${pitchLabel(ch.pitch, ch.octave ?? 4)}) step ${i + 1}`
        : `${trackName(ch)} step ${i + 1}`;
      cell.title = step ? `${stepName} · click to select · drag to move` : `${stepName} · click to add`;
      if (step) cell.addEventListener('pointerdown', (e) => startDrag(e, 'cell', i, cell, ch.id));
      cell.addEventListener('click', () => {
        if (S.suppressCellClick) return;
        const idx = i;
        if (ch.steps[idx]) {
          if (S.selectedCell?.channelId === ch.id && S.selectedCell?.stepIndex === idx) {
            ch.steps[idx] = null;
            S.selectedCell = null;
          } else {
            S.selectedCell = { channelId: ch.id, stepIndex: idx };
          }
        } else {
          ch.steps[idx] = { velocity: DEFAULT_VELOCITY };
          S.selectedCell = { channelId: ch.id, stepIndex: idx };
        }
        persist();
        renderGrid();
        updateVelocityUi();
      });
      row.appendChild(cell);
    }
    gridEl.appendChild(row);
  });
  if (popoverAnchor && popoverIndex >= 0) {
    openTrackEditor(pat.channels[popoverIndex], popoverIndex, popoverAnchor, pat.channels.length);
  } else if (S.trackPopoverId) {
    S.trackPopoverId = null;
  }
  renderStepEditor();
}

/**
 * Read-only staff view: one staff per instrument, pitch rows merged, empty
 * instruments dropped. The sheet carries no controls — only the passive
 * playhead highlight that schedulePlayhead() paints on .mbz-staff-step.
 */
function renderStaffGrid(pat, n) {
  const groups = buildStaffGroups(pat, {
    stepCount: n,
    instrumentLabel: (id) => (id ? instrumentLabel(id) : 'instrument'),
    resolveChordNotes: (ch) => chordEntriesFor(ch, chordCtx()),
  });
  // The step inspector edits individual pitch rows, which this view merges away.
  if (stepEditorEl) {
    stepEditorEl.hidden = true;
    stepEditorEl.textContent = '';
  }
  if (!groups.length) {
    const empty = document.createElement('p');
    empty.className = 'mbz-staff-empty';
    empty.textContent = 'no notes in this clip yet — switch back to grid to program them';
    gridEl.appendChild(empty);
    return;
  }
  const beatSteps = Math.max(1, STEPS_PER_BEAT);
  const barSteps = beatSteps * Math.max(1, getBeats());
  for (const group of groups) {
    const layout = layoutStaffGroup(group);
    if (!layout) continue;
    const row = document.createElement('div');
    row.className = `mbz-staff-row is-${group.kind}`;
    row.dataset.groupKey = group.key;
    row.style.setProperty('--steps', String(n));
    row.style.setProperty('--staff-h', `${layout.height}px`);
    if (group.kind !== 'percussion') {
      row.style.setProperty('--row-hue', String(rowHue({
        instrumentId: group.instrumentId,
        voiceId: group.voiceId,
        type: group.kind,
      })));
    }

    const head = document.createElement('div');
    head.className = 'mbz-staff-head';
    const name = document.createElement('span');
    name.className = 'mbz-staff-name';
    name.textContent = group.label;
    name.title = group.channelIds.length > 1
      ? `${group.label} · ${group.channelIds.length} pitch rows merged`
      : group.label;
    head.appendChild(name);
    const range = staffRangeLabel(group);
    if (range) {
      const pill = document.createElement('span');
      pill.className = 'mbz-staff-range';
      pill.textContent = range;
      head.appendChild(pill);
    }
    row.appendChild(head);

    const sheet = document.createElement('div');
    sheet.className = 'mbz-staff-sheet';
    sheet.setAttribute('role', 'img');
    sheet.setAttribute('aria-label', `${group.label} staff${range ? `, ${range}` : ''}`);

    // Beat / bar rules first so they sit behind the ink.
    for (let i = 0; i < n; i += beatSteps) {
      const tick = document.createElement('i');
      tick.className = `mbz-staff-tick${i % barSteps === 0 ? ' is-bar' : ''}`;
      tick.style.left = `${i * STAFF_COL_PITCH}px`;
      sheet.appendChild(tick);
    }
    // Passive playhead columns (painted by schedulePlayhead, never clicked).
    for (let i = 0; i < n; i += 1) {
      const col = document.createElement('i');
      col.className = 'mbz-staff-step';
      col.dataset.step = String(i);
      col.style.left = `${i * STAFF_COL_PITCH}px`;
      sheet.appendChild(col);
    }
    for (const line of layout.lines) {
      const el = document.createElement('i');
      el.className = 'mbz-staff-line';
      el.style.top = `${line.y}px`;
      sheet.appendChild(el);
    }
    for (const ledger of layout.ledgers) {
      const el = document.createElement('i');
      el.className = 'mbz-staff-ledger';
      el.style.top = `${ledger.y}px`;
      el.style.left = `${ledger.x}px`;
      sheet.appendChild(el);
    }
    for (const note of layout.notes) {
      const glyph = document.createElement('span');
      glyph.className = `mbz-staff-note${note.accidental ? ' has-accidental' : ''}`;
      glyph.style.left = `${note.x}px`;
      glyph.style.top = `${note.y}px`;
      glyph.style.opacity = String((0.55 + 0.45 * note.velocity).toFixed(2));
      glyph.title = group.kind === 'percussion'
        ? `${group.label} · step ${note.step + 1}`
        : `${pitchLabel(note.pitch, note.octave ?? 4)} · step ${note.step + 1}`;
      if (note.accidental) {
        const acc = document.createElement('b');
        acc.className = 'mbz-staff-acc';
        acc.textContent = note.accidental === '#' ? '♯' : '♭';
        glyph.appendChild(acc);
      }
      sheet.appendChild(glyph);
    }

    row.appendChild(sheet);
    gridEl.appendChild(row);
  }
}

/** Hue per instrument so a dozen pitch rows stay readable. */
const ROW_HUES = [8, 30, 48, 88, 132, 160, 190, 212, 240, 268, 292, 322];
function rowHue(ch) {
  const key = `${ch.instrumentId || ''}|${ch.voiceId || ''}|${ch.type || ''}`;
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) % 9973;
  return ROW_HUES[hash % ROW_HUES.length];
}

/**
 * Row label = optional pitch pill + name. One row per pitch means "C4" has to
 * be the loudest thing in the head, otherwise twelve identical names are noise.
 */
function paintTrackName(el, ch) {
  const pill = ch.type === 'note' ? pitchLabel(ch.pitch, ch.octave ?? 4) : '';
  const label = trackName(ch);
  el.textContent = '';
  if (pill) {
    const note = document.createElement('b');
    note.className = 'mbz-ch-pitch';
    note.textContent = pill;
    el.appendChild(note);
    if (label && label !== pill) {
      const rest = document.createElement('span');
      rest.className = 'mbz-ch-label';
      rest.textContent = label;
      el.appendChild(rest);
    }
    el.title = `${pill} · ${label} · click to edit this track`;
  } else {
    el.textContent = label;
    el.title = `${label} · click to edit this track`;
  }
}

/** Beat numbers with the chord each column spells, above every row. */
function renderRulerRow(pat, n) {
  const row = document.createElement('div');
  row.className = 'mbz-ch-row is-ruler';
  row.style.setProperty('--steps', String(n));
  const head = document.createElement('div');
  head.className = 'mbz-ch-head mbz-ruler-head';
  head.textContent = 'beat · chord';
  row.appendChild(head);
  const beats = Math.max(1, getBeats());
  const perBar = beats * STEPS_PER_BEAT;
  for (let i = 0; i < n; i += 1) {
    const notes = columnNotes(pat, i, chordCtx());
    const label = notes.length > 1 ? chordLabel(notes, theory.chordsTheory) : '';
    const cell = document.createElement('div');
    cell.className = 'mbz-ruler-cell';
    cell.dataset.step = String(i);
    if (label) {
      cell.classList.add('is-chord');
      cell.textContent = label;
      cell.title = `${label} · ${notes.map((x) => pitchLabel(x.pitch, x.octave)).join(' ')}`;
    } else if (i % STEPS_PER_BEAT === 0) {
      cell.classList.add('is-beat');
      cell.textContent = String(Math.floor((i % perBar) / STEPS_PER_BEAT) + 1);
      cell.title = `beat ${Math.floor((i % perBar) / STEPS_PER_BEAT) + 1}`;
    }
    cell.title = `${cell.title ? `${cell.title} · ` : ''}drag to move this column`;
    cell.addEventListener('pointerdown', (e) => startDrag(e, 'column', i, cell, ''));
    row.appendChild(cell);
  }
  return row;
}

// ---------- grid drag: move one hit, or a whole chord column ----------
const DRAG_THRESHOLD = 4;

/** The click that follows a drop must not also toggle the cell. */
function suppressNextClick() {
  S.suppressCellClick = true;
  window.setTimeout(() => { S.suppressCellClick = false; }, 0);
}

function clearDragMarks() {
  gridEl.querySelectorAll('.is-dragging, .is-drop').forEach((el) => {
    el.classList.remove('is-dragging');
    el.classList.remove('is-drop');
  });
}

function startDrag(e, kind, from, element, channelId) {
  if (e.button !== 0) return;
  clearDragMarks();
  S.dragState = {
    kind, from, element, channelId,
    x: e.clientX, y: e.clientY,
    moved: false, stepIndex: from, hover: null,
  };
  document.addEventListener('pointermove', onDragMove);
  document.addEventListener('pointerup', onDragUp);
  document.addEventListener('pointercancel', onDragCancel);
}

function dragTargetAt(x, y, state) {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  if (state.kind === 'column') {
    const ruler = el.closest('.mbz-ruler-cell');
    return ruler ? Number(ruler.dataset.step) : null;
  }
  const cell = el.closest('.mbz-cell');
  if (!cell) return null;
  const row = cell.closest('.mbz-ch-row');
  if (!row || row.dataset.channelId !== state.channelId) return null;
  return Number(cell.dataset.step);
}

function dropTargetEl(state, stepIndex) {
  if (stepIndex == null) return null;
  if (state.kind === 'column') {
    return gridEl.querySelector(`.mbz-ruler-cell[data-step="${stepIndex}"]`);
  }
  const id = CSS.escape(state.channelId);
  return gridEl.querySelector(`.mbz-ch-row[data-channel-id="${id}"] .mbz-cell[data-step="${stepIndex}"]`);
}

function onDragMove(e) {
  const state = S.dragState;
  if (!state) return;
  if (!state.moved) {
    const far = Math.abs(e.clientX - state.x) >= DRAG_THRESHOLD
      || Math.abs(e.clientY - state.y) >= DRAG_THRESHOLD;
    if (!far) return;
    state.moved = true;
    document.body.classList.add('mbz-dragging');
    state.element?.classList.add('is-dragging');
  }
  const target = dragTargetAt(e.clientX, e.clientY, state);
  if (target !== state.hover) {
    clearDragMarks();
    state.element?.classList.add('is-dragging');
    state.hover = target;
    dropTargetEl(state, target)?.classList.add('is-drop');
  }
  state.stepIndex = target ?? state.from;
  e.preventDefault();
}

function endDrag(commit) {
  const state = S.dragState;
  S.dragState = null;
  document.removeEventListener('pointermove', onDragMove);
  document.removeEventListener('pointerup', onDragUp);
  document.removeEventListener('pointercancel', onDragCancel);
  document.body.classList.remove('mbz-dragging');
  clearDragMarks();
  if (!state?.moved) return false;
  if (!commit) return true; // Escape / drop outside simply cancels the take
  const pat = activePattern();
  if (!pat || state.stepIndex == null) return true;
  const changed = state.kind === 'column'
    ? moveColumn(pat, state.from, state.stepIndex)
    : moveStep(
      pat,
      { channelId: state.channelId, stepIndex: state.from },
      { channelId: state.channelId, stepIndex: state.stepIndex },
    );
  if (changed) {
    S.selectedCell = state.kind === 'column'
      ? null
      : { channelId: state.channelId, stepIndex: state.stepIndex };
    persist();
    renderGrid();
    updateVelocityUi();
  }
  return true;
}

function onDragUp() {
  if (endDrag(true)) suppressNextClick();
}

function onDragCancel() {
  endDrag(false);
}

// ---------- mini-keyboard step editor (under the grid) ----------

  return { findChannel, trackName, setGridNotice, syncTrackRow, renderGrid };
}
