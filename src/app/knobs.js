/** Knob strip UI: dials, assign popover, drag/wheel/keyboard turning.
 * Writes go through the param registry, the exact path MIDI CC uses. */
import { S } from './state.js';
import { knobsEl } from './dom.js';
import { esc } from './esc.js';
import { saveKnobMap, bindingFor, knobConflicts } from '../params/bindings.js';
import { refreshKnobUIFromParams } from '../params/dispatch.js';
import { resolveBinding } from '../params/coreParams.js';
import { listParamsByGroup, PARAM_GROUPS } from '../params/registry.js';
import { paramToNorm, normToParam } from '../params/scale.js';
import { setLearnSlot, getLearnSlot } from '../pads/model.js';
import { registerChannelGains } from '../params/coreParams.js';

export function createKnobsUi(deps) {
  const { activePattern, syncControlsFromProject, syncFxStrip, persist, renderGrid } = deps;
  let knobPopoverKnob = null; // knobId with open assign popover
  let knobUiNorm = {}; // knobId -> last norm for dial arcs

/** Last rendered 0..1 value for a knob (drag origin). */
function knobNorm(knobId) {
  return Math.min(1, Math.max(0, knobUiNorm[knobId] ?? 0));
}

/**
 * Mouse / touch / wheel / keyboard "turning" for one knob dial.
 *
 * Writes through applyKnobDrag() — the exact path MIDI CC uses (curve ->
 * binding window -> desc.set), so hardware and UI never drift. A click is
 * not an assign shortcut: assignment lives on the card's `assign` button.
 * Shift = fine, wheel = 3% per notch, arrows = 5%, Home/End = ends.
 */
function wireKnobDial(dial, knobId) {
  const FULL_TRAVEL_PX = 170; // vertical drag for a full 0..1 sweep
  let dragPointer = null;
  let dragStartY = 0;
  let dragStartNorm = 0;

  const apply = (norm) => applyKnobDrag(knobId, Math.min(1, Math.max(0, norm)));

  const endDrag = (e) => {
    if (dragPointer == null) return;
    if (e && e.pointerId != null && e.pointerId !== dragPointer) return;
    dragPointer = null;
    dial.classList.remove('is-dragging');
  };

  dial.addEventListener('pointerdown', (e) => {
    if (e.button) return; // left button / touch / pen only
    e.preventDefault();
    dragPointer = e.pointerId;
    dragStartY = e.clientY;
    dragStartNorm = knobNorm(knobId);
    dial.classList.add('is-dragging');
    // preventDefault() above suppresses focus, so claim it explicitly:
    // click a dial then use the arrow keys, same as a hardware knob.
    try { dial.focus({ preventScroll: true }); } catch { /* ignore */ }
    try { dial.setPointerCapture(e.pointerId); } catch { /* drag still works */ }
  });
  dial.addEventListener('pointermove', (e) => {
    if (dragPointer == null || e.pointerId !== dragPointer) return;
    e.preventDefault();
    const span = FULL_TRAVEL_PX * (e.shiftKey ? 4 : 1);
    apply(dragStartNorm + (dragStartY - e.clientY) / span);
  });
  dial.addEventListener('pointerup', endDrag);
  dial.addEventListener('pointercancel', endDrag);
  dial.addEventListener('lostpointercapture', endDrag);
  dial.addEventListener('wheel', (e) => {
    e.preventDefault();
    const step = e.shiftKey ? 0.01 : 0.03;
    apply(knobNorm(knobId) - Math.sign(e.deltaY) * step);
  }, { passive: false });
  dial.addEventListener('keydown', (e) => {
    const cur = knobNorm(knobId);
    const step = e.shiftKey ? 0.01 : 0.05;
    const next = {
      ArrowUp: cur + step, ArrowRight: cur + step,
      ArrowDown: cur - step, ArrowLeft: cur - step,
      PageUp: cur + 0.2, PageDown: cur - 0.2,
      Home: 0, End: 1,
    }[e.key];
    if (next == null) return;
    e.preventDefault();
    apply(next);
  });
}

function renderKnobs() {
  knobsEl.innerHTML = '';
  const conflicts = knobConflicts(S.knobMap);
  S.knobMap.knobs.forEach((knob) => {
    const binding = bindingFor(S.knobMap, knob.id);
    const resolved = binding?.paramId
      ? resolveBinding(binding, activePattern())
      : { desc: null, stale: false };
    const desc = resolved.desc;
    const stale = resolved.stale;
    const group = desc ? PARAM_GROUPS[desc.group] : PARAM_GROUPS.unmapped;
    const label = desc ? (desc.short || desc.label) : '—';
    let live = null;
    try { live = desc?.get(); } catch { live = null; }
    const valText = desc && live != null ? desc.format(live) : '—';
    let norm = 0;
    try { norm = desc && live != null ? paramToNorm(live, binding, desc) : 0; } catch { norm = 0; }
    knobUiNorm[knob.id] = norm;
    const warn = conflicts.get(knob.id);
    const wrap = document.createElement('div');
    wrap.className = `mbz-knob${stale ? ' is-stale' : ''}${!desc ? ' is-unmapped' : ''}`;
    wrap.style.setProperty('--knob-group', group?.color || '#8a8496');
    wrap.dataset.knob = knob.id;
    const dial = document.createElement('div');
    dial.className = 'mbz-knob-dial';
    dial.style.setProperty('--v', norm.toFixed(3));
    dial.title = `${knob.id} · CC ${knob.cc} · ${desc ? desc.label : 'unmapped'} · ${valText} — drag to turn`;
    dial.tabIndex = 0;
    dial.setAttribute('role', 'slider');
    dial.setAttribute('aria-label', `${knob.id} — ${desc ? desc.label : 'unmapped'}`);
    dial.setAttribute('aria-valuemin', '0');
    dial.setAttribute('aria-valuemax', '100');
    dial.setAttribute('aria-valuenow', String(Math.round(norm * 100)));
    dial.setAttribute('aria-valuetext', valText);
    wireKnobDial(dial, knob.id);
    wrap.appendChild(dial);
    const title = document.createElement('b');
    title.innerHTML = `<span class="mbz-knob-dot"></span>${esc(knob.id)}`;
    wrap.appendChild(title);
    const tgt = document.createElement('small');
    tgt.className = 'mbz-knob-target';
    tgt.textContent = label;
    wrap.appendChild(tgt);
    const valEl = document.createElement('small');
    valEl.className = 'mbz-knob-val';
    valEl.dataset.knobVal = '';
    valEl.textContent = valText;
    wrap.appendChild(valEl);
    const ccEl = document.createElement('small');
    ccEl.className = 'mbz-knob-cc';
    ccEl.textContent = `CC ${knob.cc}`;
    wrap.appendChild(ccEl);
    if (warn) {
      const w = document.createElement('small');
      w.className = 'mbz-knob-warn';
      w.textContent = '⚠';
      w.title = warn.join('; ');
      wrap.appendChild(w);
    }
    if (stale) {
      const s = document.createElement('small');
      s.className = 'mbz-knob-warn';
      s.textContent = 'stale';
      wrap.appendChild(s);
    }
    const assignBtn = document.createElement('button');
    assignBtn.type = 'button';
    assignBtn.className = 'mbz-knob-assign';
    assignBtn.textContent = knobPopoverKnob === knob.id ? 'close' : 'assign';
    assignBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (knobPopoverKnob === knob.id) closeKnobPopover();
      else openKnobPopover(knob.id);
    });
    wrap.appendChild(assignBtn);
    const slot = getLearnSlot();
    const armed = (slot?.kind === 'knob' || slot?.kind === 'knob-cc')
      && (slot.knobId === knob.id || slot.index === S.knobMap.knobs.indexOf(knob));
    const learnBtn = document.createElement('button');
    learnBtn.type = 'button';
    if (armed) learnBtn.classList.add('is-learning');
    learnBtn.textContent = armed ? '…wiggle' : 'learn';
    learnBtn.title = `MIDI learn: next CC binds to ${knob.id}`;
    learnBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (armed) { setLearnSlot(null); renderKnobs(); return; }
      setLearnSlot({ kind: 'knob-cc', knobId: knob.id });
      renderKnobs();
    });
    wrap.appendChild(learnBtn);
    knobsEl.appendChild(wrap);
  });
  if (knobPopoverKnob) renderKnobPopover();
}

function renderKnobPopover() {
  document.querySelector('.mbz-knob-pop')?.remove();
  const knobId = knobPopoverKnob;
  if (!knobId) return;
  const knob = S.knobMap.knobs.find((k) => k.id === knobId);
  const binding = bindingFor(S.knobMap, knobId);
  const card = knobsEl.querySelector(`[data-knob="${knobId}"]`);
  if (!knob || !binding || !card) return;
  const pop = document.createElement('div');
  pop.className = 'mbz-knob-pop';
  const curveOpts = ['linear', 'exp', 'step']
    .map((c) => `<option value="${c}"${binding.curve === c ? ' selected' : ''}>${c}</option>`).join('');
  const modeOpts = ['absolute', 'pickup', 'relative']
    .map((m) => `<option value="${m}"${knob.mode === m ? ' selected' : ''}>${m}</option>`).join('');
  pop.innerHTML = `<h4>${esc(knobId)} <span>CC ${knob.cc}</span></h4>`
    + `<label>controls<select data-p="param">${knobTargetOptions(binding.paramId)}</select></label>`
    + `<div class="mbz-knob-pop-grid">`
    + `<label>min<input data-p="min" type="number" min="0" max="1" step="0.01"></label>`
    + `<label>max<input data-p="max" type="number" min="0" max="1" step="0.01"></label>`
    + `<label>curve<select data-p="curve">${curveOpts}</select></label>`
    + `<label>mode<select data-p="mode">${modeOpts}</select></label>`
    + `</div><p class="mbz-knob-pop-val" data-p="liveval"></p>`
    + `<div class="mbz-knob-pop-row">`
    + `<button type="button" class="mbz-btn" data-p="midi">midi learn</button>`
    + `<button type="button" class="mbz-btn" data-p="clear">clear</button>`
    + `<button type="button" class="mbz-btn" data-p="done">done</button></div>`
    + `<p class="mbz-note">absolute = direct · pickup = no jumps · relative = endless</p>`;
  pop.querySelector('[data-p="min"]').value = String(binding.min ?? 0);
  pop.querySelector('[data-p="max"]').value = String(binding.max ?? 1);
  pop.querySelector('[data-p="param"]').addEventListener('change', (e) => {
    binding.paramId = e.target.value || null;
    saveKnobMap(S.knobMap);
    renderKnobs();
  });
  const bindNum = (key) => pop.querySelector(`[data-p="${key}"]`).addEventListener('change', (e) => {
    binding[key] = Math.min(1, Math.max(0, Number(e.target.value) || 0));
    saveKnobMap(S.knobMap);
    syncParamRegistry();
    renderKnobs();
  });
  bindNum('min');
  bindNum('max');
  pop.querySelector('[data-p="curve"]').addEventListener('change', (e) => {
    binding.curve = e.target.value;
    saveKnobMap(S.knobMap);
    renderKnobs();
  });
  pop.querySelector('[data-p="mode"]').addEventListener('change', (e) => {
    knob.mode = e.target.value;
    saveKnobMap(S.knobMap);
    renderKnobs();
  });
  pop.querySelector('[data-p="midi"]').addEventListener('click', () => {
    setLearnSlot({ kind: 'knob-cc', knobId });
    renderKnobs();
  });
  pop.querySelector('[data-p="clear"]').addEventListener('click', () => {
    binding.paramId = null;
    saveKnobMap(S.knobMap);
    renderKnobs();
  });
  pop.querySelector('[data-p="done"]').addEventListener('click', closeKnobPopover);
  card.appendChild(pop);
  renderKnobPopoverValues();
}

function openKnobPopover(knobId) {
  knobPopoverKnob = knobId;
  renderKnobs();
}
function closeKnobPopover() {
  knobPopoverKnob = null;
  renderKnobs();
}

function knobTargetOptions(selectedId) {
  const byGroup = listParamsByGroup();
  const order = ['transport', 'mix', 'synth'];
  let html = `<option value="">— unmapped —</option>`;
  for (const g of order) {
    const items = byGroup[g] || [];
    if (!items.length) continue;
    const label = PARAM_GROUPS[g]?.label || g;
    html += `<optgroup label="${esc(label)}">`;
    for (const d of items) {
      const sel = d.id === selectedId ? ' selected' : '';
      const dis = d.disabled ? ' disabled' : '';
      const soon = d.disabled ? ' (soon)' : '';
      html += `<option value="${esc(d.id)}"${sel}${dis}>${esc(d.label)}${soon}</option>`;
    }
    html += `</optgroup>`;
  }
  return html;
}

function renderKnobPopoverValues() {
  const pop = document.querySelector('.mbz-knob-pop');
  if (!pop || !knobPopoverKnob) return;
  const binding = bindingFor(S.knobMap, knobPopoverKnob);
  const el = pop.querySelector('[data-p="liveval"]');
  if (!el) return;
  const resolved = binding?.paramId
    ? resolveBinding(binding, activePattern())
    : { desc: null, stale: false };
  if (!resolved.desc) { el.textContent = 'unmapped — pick a target'; return; }
  let live = null;
  try { live = resolved.desc.get(); } catch { live = null; }
  const txt = live == null ? '—' : resolved.desc.format(live);
  el.textContent = `${resolved.desc.label}: ${txt}${resolved.stale ? ' · stale (pattern changed)' : ''}`;
}

/**
 * Register core + dynamic params, then paint knob arcs from live values.
 * Called on boot and whenever patterns/channels change.
 */
function syncParamRegistry() {
  registerChannelGains(activePattern(), { persist, renderGrid });
  refreshKnobUIFromParams(S.knobMap, activePattern, paintKnobArc);
}

/** Callback from dispatch: update dial arc + readout without re-render. */
function paintKnobArc(knobId, { norm, stale, waiting, unmapped } = {}) {
  if (typeof norm === 'number') knobUiNorm[knobId] = norm;
  const idx = S.knobMap.knobs.findIndex((k) => k.id === knobId);
  const card = knobsEl.children[idx];
  if (!card) return;
  const dial = card.querySelector('.mbz-knob-dial');
  const valEl = card.querySelector('[data-knob-val]');
  const binding = bindingFor(S.knobMap, knobId);
  const { desc } = binding?.paramId
    ? resolveBinding(binding, activePattern())
    : { desc: null };
  const n = typeof norm === 'number' ? norm : (knobUiNorm[knobId] ?? 0);
  if (dial) {
    dial.style.setProperty('--v', n.toFixed(3));
    dial.classList.toggle('is-waiting', !!waiting);
    dial.classList.toggle('is-stale', !!stale);
    dial.classList.toggle('is-unmapped', !!unmapped || !desc);
    dial.setAttribute('aria-valuenow', String(Math.round(n * 100)));
  }
  if (valEl) {
    if (!desc || unmapped) valEl.textContent = '—';
    else {
      const live = (() => { try { return desc.get(); } catch { return null; } })();
      valEl.textContent = live == null ? '—' : desc.format(live);
    }
    dial?.setAttribute('aria-valuetext', valEl.textContent);
  }
}

/** UI knob drag fallback: write through the same param path as MIDI. */
function applyKnobDrag(knobId, value01) {
  const binding = bindingFor(S.knobMap, knobId);
  if (!binding?.paramId) return;
  const { desc } = resolveBinding(binding, activePattern());
  if (!desc || desc.disabled) return;
  try { desc.set(normToParam(value01, binding, desc)); } catch { /* ignore */ }
  paintKnobArc(knobId, { norm: value01 });
  syncControlsFromProject();
  // A dragged/arrow-keyed knob is the same write path as MIDI, so the FX
  // strip sliders (views on the same params) have to follow it too.
  syncFxStrip();
  if (knobPopoverKnob) renderKnobPopoverValues();
}

  return { renderKnobs, renderKnobPopoverValues, syncParamRegistry, paintKnobArc, applyKnobDrag };
}
