/** Stick engine (assignable X/Y with on-screen fallback) + FX strip sliders. */
import { S } from './state.js';
import {
  joyDot, joyReadout, joyBox, stickXSel, stickYSel, stickXSrcSel, stickYccInput,
  stickLearnBtn, stickSpringX, stickSpringY, stickXSlider, stickYSlider, stickHint,
  fxFilter, fxFilterVal, fxDelay, fxDelayVal, fxVerb, fxVerbVal, fxMaster, fxMasterVal,
} from './dom.js';
import { esc } from './esc.js';
import { ensureAudio } from '../audio/context.js';
import { setStickBendCents, setStickVibrato } from '../audio/voices.js';
import { getParam } from '../params/registry.js';
import { refreshKnobUIFromParams } from '../params/dispatch.js';
import { paramToNorm } from '../params/scale.js';
import { clamp01 } from '../sequencer/pattern.js';
import { saveStickMap, STICK_X_OPTIONS, STICK_Y_OPTIONS, STICK_X_SOURCES, BEND_RANGE_CENTS } from '../params/stick.js';
import { getLearnSlot, setLearnSlot } from '../pads/model.js';
import { activePattern } from './project-core.js';

export function createStickFx(deps) {
  const { syncControlsFromProject, paintKnobArc, renderKnobs, renderKnobPopoverValues } = deps;

// ---------- stick engine: assignable X/Y with on-screen fallback ----------
function applyStickXTarget(x) {
  const t = S.stickMap.xTarget || 'bend';
  if (t === 'off') return;
  if (t === 'bend') {
    try { setStickBendCents(x * BEND_RANGE_CENTS); } catch { /* pre-gesture */ }
    return;
  }
  const desc = getParam(t);
  if (!desc || desc.disabled) return;
  try {
    const n = t === 'filter' ? (x * 0.5 + 0.5) : Math.abs(x);
    desc.set(desc.fromNorm ? desc.fromNorm(Math.min(1, Math.max(0, n))) : n);
  } catch { /* ignore */ }
}

function applyStickYTarget(y) {
  const t = S.stickMap.yTarget || 'vibrato';
  if (t === 'off') return;
  if (t === 'vibrato') {
    try { setStickVibrato(y); } catch { /* pre-gesture */ }
    return;
  }
  const desc = getParam(t);
  if (!desc || desc.disabled) return;
  try {
    desc.set(desc.fromNorm ? desc.fromNorm(Math.min(1, Math.max(0, y))) : y);
  } catch { /* ignore */ }
}

function paintStick() {
  if (joyDot) {
    joyDot.style.left = `${(S.joyX * 0.5 + 0.5) * 100}%`;
    joyDot.style.top = `${(1 - S.joyY) * 100}%`;
  }
  if (joyReadout) joyReadout.textContent = `X ${S.joyX.toFixed(2)} Y ${S.joyY.toFixed(2)}`;
  if (stickXSlider && document.activeElement !== stickXSlider) {
    stickXSlider.value = String(Math.round(S.joyX * 100));
  }
  if (stickYSlider && document.activeElement !== stickYSlider) {
    stickYSlider.value = String(Math.round(S.joyY * 127));
  }
}

function setStickX(v, origin) {
  S.joyX = Math.min(1, Math.max(-1, Number(v) || 0));
  try { ensureAudio(); } catch { /* fallback still paints */ }
  applyStickXTarget(S.joyX);
  paintStick();
  syncControlsFromProject();
  syncFxStrip();
  refreshKnobUIFromParams(S.knobMap, activePattern(), paintKnobArc);
  if (origin === 'midi' && stickHint) stickHint.textContent = 'hw stick heard — targets applied.';
}

function setStickY(v, origin) {
  S.joyY = Math.min(1, Math.max(0, Number(v) || 0));
  try { ensureAudio(); } catch { /* fallback still paints */ }
  applyStickYTarget(S.joyY);
  paintStick();
  syncControlsFromProject();
  syncFxStrip();
  refreshKnobUIFromParams(S.knobMap, activePattern(), paintKnobArc);
  if (origin === 'midi' && stickHint) stickHint.textContent = 'hw stick heard — targets applied.';
}

function syncStickUI() {
  if (stickXSel) {
    stickXSel.innerHTML = STICK_X_OPTIONS
      .map((o) => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('');
    stickXSel.value = S.stickMap.xTarget;
  }
  if (stickYSel) {
    stickYSel.innerHTML = STICK_Y_OPTIONS
      .map((o) => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('');
    stickYSel.value = S.stickMap.yTarget;
  }
  if (stickXSrcSel) {
    stickXSrcSel.innerHTML = STICK_X_SOURCES
      .map((o) => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('');
    stickXSrcSel.value = S.stickMap.xSource;
  }
  if (stickYccInput && document.activeElement !== stickYccInput) {
    stickYccInput.value = String(S.stickMap.yCC & 0x7f);
  }
  if (stickSpringX) stickSpringX.checked = S.stickMap.springX !== false;
  if (stickSpringY) stickSpringY.checked = S.stickMap.springY !== false;
  const slot = getLearnSlot();
  if (stickLearnBtn) {
    stickLearnBtn.classList.toggle('is-learning', slot?.kind === 'stick-y');
    stickLearnBtn.textContent = slot?.kind === 'stick-y' ? '…wiggle' : 'learn';
  }
  paintStick();
}

if (stickXSel) stickXSel.addEventListener('change', () => {
  S.stickMap.xTarget = stickXSel.value;
  saveStickMap(S.stickMap);
  applyStickXTarget(S.joyX);
  syncFxStrip();
});
if (stickYSel) stickYSel.addEventListener('change', () => {
  S.stickMap.yTarget = stickYSel.value;
  saveStickMap(S.stickMap);
  applyStickYTarget(S.joyY);
  syncFxStrip();
});
if (stickXSrcSel) stickXSrcSel.addEventListener('change', () => {
  S.stickMap.xSource = stickXSrcSel.value;
  saveStickMap(S.stickMap);
  syncStickUI();
});
if (stickYccInput) stickYccInput.addEventListener('change', () => {
  S.stickMap.yCC = Math.min(127, Math.max(0, parseInt(stickYccInput.value, 10) || 0));
  saveStickMap(S.stickMap);
  syncStickUI();
});
if (stickLearnBtn) stickLearnBtn.addEventListener('click', () => {
  const slot = getLearnSlot();
  setLearnSlot(slot?.kind === 'stick-y' ? null : { kind: 'stick-y' });
  syncStickUI();
  renderKnobs();
});
if (stickSpringX) stickSpringX.addEventListener('change', () => {
  S.stickMap.springX = !!stickSpringX.checked;
  saveStickMap(S.stickMap);
});
if (stickSpringY) stickSpringY.addEventListener('change', () => {
  S.stickMap.springY = !!stickSpringY.checked;
  saveStickMap(S.stickMap);
});
if (stickXSlider) stickXSlider.addEventListener('input', () => {
  setStickX((parseInt(stickXSlider.value, 10) || 0) / 100, 'screen');
});
if (stickYSlider) stickYSlider.addEventListener('input', () => {
  setStickY((parseInt(stickYSlider.value, 10) || 0) / 127, 'screen');
});
if (stickXSlider) stickXSlider.addEventListener('change', () => {
  if (S.stickMap.springX !== false) setStickX(0, 'screen');
});
if (stickYSlider) stickYSlider.addEventListener('change', () => {
  if (S.stickMap.springY !== false) setStickY(0, 'screen');
});
if (joyBox) {
  let dragging = false;
  const stickFromEvent = (e) => {
    const r = joyBox.getBoundingClientRect();
    const nx = Math.min(1, Math.max(-1, ((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1));
    const ny = Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / Math.max(1, r.height)));
    setStickX(nx, 'screen');
    setStickY(ny, 'screen');
  };
  joyBox.addEventListener('pointerdown', (e) => {
    dragging = true;
    try { joyBox.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    stickFromEvent(e);
  });
  joyBox.addEventListener('pointermove', (e) => { if (dragging) stickFromEvent(e); });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    if (S.stickMap.springX !== false) setStickX(0, 'screen');
    if (S.stickMap.springY !== false) setStickY(0, 'screen');
    paintStick();
  };
  joyBox.addEventListener('pointerup', endDrag);
  joyBox.addEventListener('pointercancel', endDrag);
}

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
  if (!S.knobPopoverKnob) refreshKnobUIFromParams(S.knobMap, activePattern, paintKnobArc);
  else renderKnobPopoverValues();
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

/** Session controls: mode, launch pads, timeline length, pattern S.bank. */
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

// Timeline length: 16 / 32 / 64 dropdown on the position display.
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

const arrangeCanvasBars = () => Math.max(
  arrangeBarCount(),
  ...arrangerLanes.map((lane) => lane.slots.length),
);

// Keep the 16-bar fit in sync with panel/window resizes.
window.addEventListener('resize', updateArrangeSlotWidth);
if (window.ResizeObserver) {
  const arrangeScroller = arrangeEl?.closest('.mbz-arrange-scroll');
  if (arrangeScroller) new ResizeObserver(() => updateArrangeSlotWidth()).observe(arrangeScroller);
}

arrangeAddBtn?.addEventListener('click', () => {
  const len = arrangeCanvasBars();
  if (len >= MAX_ARRANGE_BARS) return;
  S.arrangerLanes = S.arrangerLanes.map((lane) => ({
    ...lane,
    slots: resizeSlotArray(lane.slots, len + 1),
  }));
  persist();
  renderArrange();
  restartSongLoop();
});
arrangeDelBtn?.addEventListener('click', () => {
  const len = arrangeCanvasBars();
  if (len <= 1 || arrangeContentBars() >= len) return;
  S.arrangerLanes = S.arrangerLanes.map((lane) => ({
    ...lane,
    slots: resizeSlotArray(lane.slots, len - 1),
  }));
  persist();
  renderArrange();
  restartSongLoop();
});
arrangeClearBtn?.addEventListener('click', () => {
  if (!S.arrangerLanes.some((lane) => lane.slots.some(Boolean))) return;
  S.arrangerLanes = S.arrangerLanes.map((lane) => ({
    ...lane,
    slots: lane.slots.map(() => ''),
  }));
  persist();
  renderArrange();
});
patternNewBtn?.addEventListener('click', addPattern);
patternDupBtn?.addEventListener('click', duplicateActivePattern);
patternRenBtn?.addEventListener('click', () => startRename(S.project.activePatternId));
patternDelBtn?.addEventListener('click', deleteActivePattern);

/** "+ track" menu (drum / instrument / chord). */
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


/** FX strip: sliders are views on the same params knobs write to. */
function syncFxStrip() {
  try {
    const f = getParam('filter');
    const d = getParam('delayMix');
    const r = getParam('reverbMix');
    const m = getParam('master');
    if (f && fxFilter) {
      const n = paramToNorm(f.get(), { min: 0, max: 1, curve: 'linear' }, f);
      fxFilter.value = String(Math.round(n * 100));
      if (fxFilterVal) fxFilterVal.textContent = f.format(f.get());
    }
    if (d && fxDelay) {
      fxDelay.value = String(Math.round(clamp01(d.get()) * 100));
      if (fxDelayVal) fxDelayVal.textContent = d.format(d.get());
    }
    if (r && fxVerb) {
      fxVerb.value = String(Math.round(clamp01(r.get()) * 100));
      if (fxVerbVal) fxVerbVal.textContent = r.format(r.get());
    }
    if (m && fxMaster) {
      const n = paramToNorm(m.get(), { min: 0, max: 1, curve: 'linear' }, m);
      fxMaster.value = String(Math.round(n * 100));
      if (fxMasterVal) fxMasterVal.textContent = m.format(m.get());
    }
  } catch { /* pre-gesture */ }
}
if (fxFilter) fxFilter.addEventListener('input', () => {
  try {
    const f = getParam('filter');
    if (f) f.set(f.fromNorm(clamp01(parseInt(fxFilter.value, 10) / 100)));
  } catch { /* ignore */ }
  syncFxStrip();
  refreshKnobUIFromParams(S.knobMap, activePattern, paintKnobArc);
  if (S.knobPopoverKnob) renderKnobPopoverValues();
});
if (fxDelay) fxDelay.addEventListener('input', () => {
  try { getParam('delayMix')?.set(clamp01(parseInt(fxDelay.value, 10) / 100)); } catch { /* ignore */ }
  syncFxStrip();
  refreshKnobUIFromParams(S.knobMap, activePattern, paintKnobArc);
  if (S.knobPopoverKnob) renderKnobPopoverValues();
});
if (fxVerb) fxVerb.addEventListener('input', () => {
  try { getParam('reverbMix')?.set(clamp01(parseInt(fxVerb.value, 10) / 100)); } catch { /* ignore */ }
  syncFxStrip();
  refreshKnobUIFromParams(S.knobMap, activePattern, paintKnobArc);
  if (S.knobPopoverKnob) renderKnobPopoverValues();
});
if (fxMaster) fxMaster.addEventListener('input', () => {
  try {
    const m = getParam('master');
    if (m) m.set(m.fromNorm(clamp01(parseInt(fxMaster.value, 10) / 100)));
  } catch { /* ignore */ }
  syncFxStrip();
  refreshKnobUIFromParams(S.knobMap, activePattern, paintKnobArc);
  if (S.knobPopoverKnob) renderKnobPopoverValues();
});
  return { syncStickUI, setStickX, setStickY, paintStick, syncFxStrip };
}
