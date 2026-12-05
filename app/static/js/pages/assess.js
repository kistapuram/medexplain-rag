/* Consultation page: the conversation on the left, the summary on the right. */
import { $, $$, escapeHtml, plural, titleCase, uid } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { toast } from '../lib/toast.js';
import { canAnimate, gsap, EASE, growBars, staggerIn } from '../lib/motion.js';
import {
  LIMITS, bindCharCount, clearFieldError, initProfile, readProfile, shake,
  showServerFieldError, validateAge, validateImage, validateMessage,
} from '../forms.js';
import { triageBanner } from '../components/triage.js';
import { reliefPanel } from '../components/relief.js';
import { feedbackBar, followUpCard, bindExtras } from '../components/extras.js';
import { initDictation, speakButton } from '../components/voice.js';
import { candidateCard, citePill, emptyState, evidenceCard, proseHtml } from '../components/results.js';

const el = {
  thread: $('#thread'),
  composer: $('#composer'),
  composerRow: $('.composer-row'),
  message: $('#message'),
  send: $('#send'),
  imageInput: $('#image-input'),
  attachments: $('#attachments'),
  prompts: $('#prompts'),
  inspector: $('#inspector-body'),
  tabs: $('.tabs'),
  counter: $('#char-count'),
};

const state = { attachments: [], busy: false };

const ASSISTANT_AVATAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
const USER_AVATAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0114 0"/></svg>';

function scrollThread() {
  requestAnimationFrame(() => { el.thread.scrollTop = el.thread.scrollHeight; });
}

/* --- Attachments: picker, drag-and-drop, paste ---------------------------- */
function renderAttachments() {
  el.attachments.hidden = state.attachments.length === 0;
  el.attachments.innerHTML = state.attachments.map((item) => `
    <div class="attachment">
      <img src="${item.url}" alt="Preview of ${escapeHtml(item.file.name)}">
      <button type="button" data-remove="${item.id}" aria-label="Remove ${escapeHtml(item.file.name)}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </div>`).join('');
}

function addFiles(files) {
  for (const file of files) {
    if (state.attachments.length >= LIMITS.images) {
      toast(`Up to ${LIMITS.images} images per message.`, { type: 'error' });
      break;
    }
    const error = validateImage(file);
    if (error) { toast(error, { type: 'error' }); continue; }
    state.attachments.push({ file, url: URL.createObjectURL(file), id: uid() });
  }
  renderAttachments();
}

el.imageInput.addEventListener('change', (event) => {
  addFiles(event.target.files);
  event.target.value = '';
});

el.attachments.addEventListener('click', (event) => {
  const button = event.target.closest('[data-remove]');
  if (!button) return;
  const item = state.attachments.find((entry) => entry.id === button.dataset.remove);
  if (item) URL.revokeObjectURL(item.url);
  state.attachments = state.attachments.filter((entry) => entry.id !== button.dataset.remove);
  renderAttachments();
});

['dragenter', 'dragover'].forEach((type) => el.composer.addEventListener(type, (event) => {
  if (!event.dataTransfer?.types?.includes('Files')) return;
  event.preventDefault();
  el.composerRow.classList.add('is-dragover');
}));
['dragleave', 'drop'].forEach((type) => el.composer.addEventListener(type, (event) => {
  if (type === 'dragleave' && el.composer.contains(event.relatedTarget)) return;
  el.composerRow.classList.remove('is-dragover');
}));
el.composer.addEventListener('drop', (event) => {
  if (!event.dataTransfer?.files?.length) return;
  event.preventDefault();
  addFiles(event.dataTransfer.files);
});
el.message.addEventListener('paste', (event) => {
  const images = [...(event.clipboardData?.files || [])].filter((file) => file.type.startsWith('image/'));
  if (!images.length) return;
  event.preventDefault();
  addFiles(images);
});

/* --- Messages ------------------------------------------------------------ */
function addUserMessage(text, images) {
  const thumbs = images.length
    ? `<div class="msg-images">${images.map((image) => `<img src="${image.url}" alt="Attached image">`).join('')}</div>`
    : '';
  el.thread.insertAdjacentHTML('beforeend', `
    <article class="msg msg--user">
      <div class="msg-avatar" aria-hidden="true">${USER_AVATAR}</div>
      <div class="msg-body"><div class="bubble">${thumbs}${text ? `<p>${escapeHtml(text)}</p>` : ''}</div></div>
    </article>`);
  scrollThread();
}

function addPendingMessage() {
  const id = `pending-${uid()}`;
  el.thread.insertAdjacentHTML('beforeend', `
    <article class="msg msg--assistant" id="${id}">
      <div class="msg-avatar" aria-hidden="true">${ASSISTANT_AVATAR}</div>
      <div class="msg-body">
        <div class="bubble"><div class="typing" role="status" aria-label="Working"><span></span><span></span><span></span></div></div>
        <div class="msg-meta">Reviewing your symptoms…</div>
      </div>
    </article>`);
  scrollThread();
  return document.getElementById(id);
}

function resolvePending(node, data, text) {
  node.dataset.message = text;
  const count = data.analysis?.symptoms?.length || 0;
  const reliefCount = data.relief?.options?.length || 0;
  const meta = [
    `${plural(count, 'symptom')} noted`,
    plural(data.evidence?.length || 0, 'reference'),
  ];
  if (reliefCount) meta.push(plural(reliefCount, 'care option'));

  const body = $('.msg-body', node);
  body.innerHTML = `
    ${triageBanner(data.triage)}
    <div class="bubble">${proseHtml(data.response, { citations: true })}</div>
    <div class="msg-meta">${meta.map(escapeHtml).join('<span class="dot"></span>')}</div>
    <div class="msg-tools">${speakButton()}${feedbackBar(data.record_id)}</div>
    ${followUpCard(data.follow_ups)}`;
  staggerIn(body.children, { stagger: 0.08 });
  scrollThread();
}

function failPending(node, message) {
  $('.msg-body', node).innerHTML = `
    <div class="triage triage--emergency" role="alert">
      <div class="triage-text"><strong>That did not go through</strong><span>${escapeHtml(message)}</span></div>
    </div>
    <div class="msg-meta">Nothing was saved · you can try again</div>`;
}

/* --- Inspector panels ----------------------------------------------------- */
function renderReasoning(data) {
  const { explanation, analysis, image } = data;
  const parts = [];

  if (analysis.symptoms.length || analysis.denied.length) {
    parts.push(`
      <div class="section-label"><span>What you told us</span></div>
      <div class="card">
        <div class="tags p-3">
          ${analysis.symptoms.map((s) => `<span class="tag tag--match" title="${escapeHtml(s.quote || s.symptom)}">${escapeHtml(s.symptom)}${s.severity ? ` · ${escapeHtml(s.severity)}` : ''}</span>`).join('')}
          ${analysis.denied.map((s) => `<span class="tag tag--denied">${escapeHtml(s)}</span>`).join('')}
          ${(image?.findings || []).map((f) => `<span class="tag tag--image">${escapeHtml(f)}</span>`).join('')}
        </div>
        ${analysis.duration ? `<div class="note mx-3 mb-3">Duration mentioned: <b>${escapeHtml(analysis.duration)}</b></div>` : ''}
      </div>`);
  }

  if (explanation.candidates?.length) {
    parts.push(`<div class="section-label"><span>Possible conditions</span><span>${explanation.candidates.length}</span></div>`);
    parts.push(explanation.candidates.map(candidateCard).join(''));
    parts.push('<p class="note">A match shows how closely your symptoms fit a typical picture. It is not a diagnosis.</p>');
  } else {
    parts.push(emptyState('We could not suggest a condition', 'Try describing your symptoms in more detail.'));
  }

  if (explanation.red_flags?.length) {
    parts.push(`
      <div class="section-label"><span>Warning signs matched</span></div>
      <div class="card p-3">
        <div class="tags p-0">
          ${explanation.red_flags.map((f) => `<span class="tag tag--denied no-underline">${escapeHtml(f.flag)}</span>`).join('')}
        </div>
        <p class="chain-sub mt-2">From: ${explanation.red_flags.map((f) => escapeHtml(f.source_title)).join(', ')}</p>
      </div>`);
  }
  return parts.join('');
}

function renderMap(data) {
  const chains = data.explanation.symptom_map || [];
  if (!chains.length) {
    return emptyState('No symptoms mapped', 'Each symptom you mention will be listed here with the conditions it relates to.');
  }
  return `
    <div class="section-label"><span>Your symptoms</span><span>${chains.length}</span></div>
    ${chains.map((chain) => `
      <div class="chain ${chain.unresolved ? 'chain--unresolved' : ''}">
        <div class="chain-rail"></div>
        <div class="chain-step">
          <p class="eyebrow">Symptom${chain.origin === 'image' ? ' · from photo' : ''}</p>
          <p class="chain-value">${escapeHtml(titleCase(chain.symptom))}</p>
        </div>
        <div class="chain-step">
          <p class="eyebrow">References</p>
          ${chain.evidence.length
            ? chain.evidence.map((e) => `<p class="chain-sub">${citePill(e.id)} ${escapeHtml(e.title)}</p>`).join('')
            : '<p class="chain-sub">No reference mentions this symptom.</p>'}
        </div>
        <div class="chain-step">
          <p class="eyebrow">Related to</p>
          ${chain.conditions.length
            ? `<div class="chain-conditions">${chain.conditions.map((c) => `<span class="tag tag--match">${escapeHtml(c.condition)}</span>`).join('')}</div>`
            : '<p class="chain-sub">Not linked to a suggested condition.</p>'}
        </div>
      </div>`).join('')}`;
}

function renderEvidence(data) {
  const documents = data.evidence || [];
  const imageBlocks = (data.image?.reports || []).map((report) => `
    <div class="image-report">
      <h4>Photo review${report.filename ? ` · ${escapeHtml(report.filename)}` : ''}</h4>
      <p>${escapeHtml(report.description || report.error || 'No description available.')}</p>
      ${report.findings?.length ? `<div class="tags p-0">${report.findings.map((f) => `<span class="tag tag--image">${escapeHtml(f)}</span>`).join('')}</div>` : ''}
      ${report.concerns?.length ? `<p class="chain-sub">Noted: ${report.concerns.map(escapeHtml).join('; ')}</p>` : ''}
      ${report.limitations ? `<p class="chain-sub"><em>${escapeHtml(report.limitations)}</em></p>` : ''}
    </div>`).join('');

  if (!documents.length) {
    return imageBlocks + emptyState('No references found', 'We found nothing close enough to what you described.');
  }

  return `
    ${imageBlocks}
    <div class="section-label"><span>Health references</span><span>${documents.length}</span></div>
    ${documents.map((document) => evidenceCard(document, { anchor: true })).join('')}
    <p class="note"><a href="/knowledge">Browse the health library →</a></p>`;
}

/* --- Tabs ----------------------------------------------------------------- */
const thumb = $('.tab-thumb', el.tabs);

function moveThumb(instant = false) {
  const active = $('.tab.is-active', el.tabs);
  if (!thumb || !active || !gsap) return;
  el.tabs.classList.add('has-thumb');
  gsap.to(thumb, {
    x: active.offsetLeft - thumb.offsetLeft, width: active.offsetWidth,
    duration: instant || !canAnimate ? 0 : 0.36, ease: EASE.out, overwrite: true,
  });
}

function panelFor(name) {
  return $(`.panel[data-panel="${name}"]`, el.inspector);
}

function activatePanel(name, { animate = true } = {}) {
  $$('.tab', el.tabs).forEach((tab) => {
    const active = tab.dataset.panel === name;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  $$('.panel', el.inspector).forEach((panel) => {
    const active = panel.dataset.panel === name;
    panel.classList.toggle('is-active', active);
    panel.hidden = !active;
  });
  moveThumb();
  if (animate) {
    const panel = panelFor(name);
    staggerIn(panel.children, { duration: 0.38, stagger: 0.04 });
    growBars(panel);
  }
  el.inspector.scrollTop = 0;
}

$$('.tab', el.tabs).forEach((tab) => tab.addEventListener('click', () => activatePanel(tab.dataset.panel)));

// Arrow keys move between tabs, as the tablist pattern expects.
el.tabs.addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const tabs = $$('.tab', el.tabs);
  const index = tabs.indexOf(document.activeElement);
  if (index < 0) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0
    : event.key === 'End' ? tabs.length - 1
    : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  tabs[next].focus();
  activatePanel(tabs[next].dataset.panel);
});

function setTabCount(name, count) {
  const tab = $(`.tab[data-panel="${name}"]`, el.tabs);
  if (!tab) return;
  $('.tab-count', tab)?.remove();
  if (count) tab.insertAdjacentHTML('beforeend', `<span class="tab-count">${count}</span>`);
}

function renderInspector(data) {
  const panels = {
    reasoning: renderReasoning(data),
    relief: reliefPanel(data.relief),
    map: renderMap(data),
    evidence: renderEvidence(data),
  };
  for (const [name, html] of Object.entries(panels)) panelFor(name).innerHTML = html;

  setTabCount('reasoning', data.explanation?.candidates?.length);
  setTabCount('relief', data.relief?.options?.length);
  setTabCount('evidence', data.evidence?.length);

  activatePanel('reasoning');
}

function showInspectorLoading() {
  panelFor('reasoning').innerHTML = `
    <div class="skeleton h-14"></div><div class="skeleton h-36"></div><div class="skeleton h-36"></div>`;
  activatePanel('reasoning', { animate: false });
}

/* Citation pills jump to the Evidence tab and flash the document. */
document.addEventListener('click', (event) => {
  const cite = event.target.closest('[data-cite]');
  if (!cite) return;
  activatePanel('evidence');
  const card = document.getElementById(`doc-${cite.dataset.cite}`);
  if (!card) {
    toast('That reference is listed in the health library.');
    return;
  }
  card.scrollIntoView({ block: 'center', behavior: 'smooth' });
  card.classList.remove('card--flash');
  void card.offsetWidth;
  card.classList.add('card--flash');
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const cite = event.target.closest?.('[data-cite]');
  if (cite) { event.preventDefault(); cite.click(); }
});

/* --- Submission ----------------------------------------------------------- */
function setBusy(busy) {
  state.busy = busy;
  el.send.disabled = busy;
  el.message.disabled = busy;
  el.composer.setAttribute('aria-busy', String(busy));
}

async function submit(text) {
  const images = [...state.attachments];
  const profile = readProfile();
  addUserMessage(text, images);

  el.message.value = '';
  el.message.style.height = 'auto';
  el.message.dispatchEvent(new Event('input'));
  state.attachments = [];
  renderAttachments();
  el.prompts.hidden = true;

  const pending = addPendingMessage();
  const previousReasoning = panelFor('reasoning').innerHTML;
  showInspectorLoading();
  setBusy(true);

  try {
    let request;
    if (images.length) {
      const form = new FormData();
      form.append('message', text);
      for (const [key, value] of Object.entries(profile)) {
        form.append(key, value === true ? '1' : (value || ''));
      }
      images.forEach((item) => form.append('images', item.file, item.file.name));
      request = { method: 'POST', form };
    } else {
      request = { method: 'POST', json: { message: text, profile, source: 'chat' } };
    }

    const data = await api('/api/chat', request);
    resolvePending(pending, data, text);
    renderInspector(data);
  } catch (error) {
    failPending(pending, error.message);
    panelFor('reasoning').innerHTML = previousReasoning;
    showServerFieldError(error);
    toast(error.message, { type: 'error' });
    el.message.value = text; // do not make them retype it
    el.message.dispatchEvent(new Event('input'));
  } finally {
    setBusy(false);
    images.forEach((item) => URL.revokeObjectURL(item.url));
    el.message.focus();
  }
}

el.composer.addEventListener('submit', (event) => {
  event.preventDefault();
  if (state.busy) return;

  const text = el.message.value.trim();
  const problem = (!text && !state.attachments.length)
    ? 'Describe what you are feeling, or attach an image.'
    : validateMessage(text) || validateAge($('#age')?.value);

  if (problem) {
    shake(el.composerRow);
    toast(problem, { type: 'error' });
    if (validateAge($('#age')?.value)) $('#profile')?.setAttribute('open', '');
    else el.message.focus();
    return;
  }
  clearFieldError($('#age'));
  submit(text);
});

el.message.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    el.composer.requestSubmit();
  }
});

el.message.addEventListener('input', () => {
  el.message.style.height = 'auto';
  el.message.style.height = `${Math.min(el.message.scrollHeight, 160)}px`;
});

el.prompts.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  el.message.value = button.textContent.trim();
  el.message.focus();
  el.message.dispatchEvent(new Event('input'));
});

bindExtras(el.thread, (message) => { if (!state.busy) submit(message); });
initDictation($('#mic'), el.message);

/* --- Boot ----------------------------------------------------------------- */
initProfile();
bindCharCount(el.message, el.counter, LIMITS.message);
activatePanel('reasoning', { animate: false });
moveThumb(true);
window.addEventListener('resize', () => moveThumb(true));
document.fonts?.ready.then(() => moveThumb(true));
if (window.matchMedia('(min-width: 961px)').matches) el.message.focus();
