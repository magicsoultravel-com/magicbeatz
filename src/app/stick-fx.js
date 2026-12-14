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
