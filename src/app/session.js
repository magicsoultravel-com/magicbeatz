/** Session UI: clip launcher, Arranger timeline painting, live/song mode, transport-stop glue. */
import { S } from './state.js';
import {
  modeLiveBtn, modeSongBtn, launchBtn, launchHintEl, clipsEl, arrangeEl, arrangeLenEl,
  arrangeLoopEl, arrangeAddBtn, arrangeDelBtn, arrangeClearBtn, arrangeLenMenu,
  arrangeBarsButtons, arrangeRulerEl, arrangePosEl, arrangePaintEl, patternNewBtn,
  patternDupBtn, patternRenBtn, patternDelBtn,
} from './dom.js';
import { esc } from './esc.js';
import { ensureAudio } from '../audio/context.js';
import { flushPendingLoads } from '../audio/sampler.js';
import { activePattern, persist, arrangeBarCount, arrangeContentBars, updateProjectNote, resizeSlotArray } from './project-core.js';
import { createEmptyPattern } from '../sequencer/pattern.js';
import { duplicatePattern, MAX_ARRANGE_BARS, normalizeArrangeBars, ARRANGER_LANES } from '../sequencer/project.js';

const CLIP_COLORS = ['#ff5d5d', '#ffb84d', '#57e6a8', '#6aa8ff', '#c07bff', '#ff8ad8', '#4de1e8', '#9ae66e'];
const MAX_CLIP_PATTERNS = 16;
function clipColor(i) { return CLIP_COLORS[i % CLIP_COLORS.length]; }

export function createSession(deps) {
  const { transport, cancelCountIn, clearPlayheads, clearMetronomeLights, setPlaying, endTake, syncControlsFromProject, renderGrid, renderPads, updateVelocityUi, syncParamRegistry, renderKnobs, updateArrangePosition } = deps;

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
  if (open) syncArrangeLenMenu(Math.max(arrangeBarCount(), ...S.arrangerLanes.map((lane) => lane.slots.length)));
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
  const current = Math.max(arrangeBarCount(), ...S.arrangerLanes.map((lane) => lane.slots.length));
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

  modeLiveBtn?.addEventListener('click', () => setPlayMode('pattern'));
  modeSongBtn?.addEventListener('click', () => setPlayMode('song'));
  launchBtn?.addEventListener('click', () => {
    S.launchPads = !S.launchPads;
    renderSession();
    renderPads();
  });
  arrangeLoopEl?.addEventListener('change', () => {
    S.project.arrangeLoop = arrangeLoopEl.checked !== false;
    persist();
    renderSession();
  });
  arrangePosEl?.addEventListener('click', (e) => {
    e.stopPropagation();
    setArrangeLenMenuOpen(arrangeLenMenu?.hidden !== false);
  });
  arrangeBarsButtons.forEach((btn) => {
    btn.addEventListener('click', () => setArrangeBarCount(btn.dataset.arrangeBars));
  });
  document.addEventListener('pointerdown', (e) => {
    if (!arrangeLenMenu || arrangeLenMenu.hidden) return;
    if (arrangeLenMenu.contains(e.target) || arrangePosEl?.contains(e.target)) return;
    setArrangeLenMenuOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !arrangeLenMenu || arrangeLenMenu.hidden) return;
    setArrangeLenMenuOpen(false);
    arrangePosEl?.focus();
  });
  arrangeAddBtn?.addEventListener('click', () => {
    const len = Math.max(arrangeBarCount(), ...S.arrangerLanes.map((lane) => lane.slots.length));
    if (len >= MAX_ARRANGE_BARS) return;
    S.arrangerLanes = S.arrangerLanes.map((lane) => ({ ...lane, slots: resizeSlotArray(lane.slots, len + 1) }));
    persist();
    renderArrange();
    restartSongLoop();
  });
  arrangeDelBtn?.addEventListener('click', () => {
    const len = Math.max(arrangeBarCount(), ...S.arrangerLanes.map((lane) => lane.slots.length));
    if (len <= 1 || arrangeContentBars() >= len) return;
    S.arrangerLanes = S.arrangerLanes.map((lane) => ({ ...lane, slots: resizeSlotArray(lane.slots, len - 1) }));
    persist();
    renderArrange();
    restartSongLoop();
  });
  arrangeClearBtn?.addEventListener('click', () => {
    if (!S.arrangerLanes.some((lane) => lane.slots.some(Boolean))) return;
    S.arrangerLanes = S.arrangerLanes.map((lane) => ({ ...lane, slots: lane.slots.map(() => '') }));
    persist();
    renderArrange();
  });
  patternNewBtn?.addEventListener('click', addPattern);
  patternDupBtn?.addEventListener('click', duplicateActivePattern);
  patternRenBtn?.addEventListener('click', () => startRename(S.project.activePatternId));
  patternDelBtn?.addEventListener('click', deleteActivePattern);
  window.addEventListener('resize', updateArrangeSlotWidth);
  if (window.ResizeObserver) {
    const arrangeScroller = arrangeEl?.closest('.mbz-arrange-scroll');
    if (arrangeScroller) new ResizeObserver(() => updateArrangeSlotWidth()).observe(arrangeScroller);
  }
  return { setActivePattern, queuePattern, renderSession, onTransportStopped, setPlayMode, refreshPatternViews };
}
