/* Under each answer: "was this helpful?" and the follow-up questions. */
import { $, $$, escapeHtml, titleCase } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { toast } from '../lib/toast.js';
import { LIMITS } from '../forms.js';

export function feedbackBar(recordId, current = null) {
  if (!recordId) return '';
  const button = (value, label) => `
    <button class="tool-button" type="button" data-rate="${value}" aria-pressed="${current === value}">${label}</button>`;
  return `
    <div class="feedback" data-record="${escapeHtml(recordId)}" role="group" aria-label="Was this helpful?">
      <span>Helpful?</span>${button(true, '👍 Yes')}${button(false, '👎 No')}
    </div>`;
}

export function followUpCard(questions) {
  if (!questions?.length) return '';
  return `
    <section class="followup" aria-label="Follow-up questions">
      <p class="followup-title">Answer these to sharpen the result</p>
      ${questions.map((q) => `
        <div class="followup-row" data-symptom="${escapeHtml(q.symptom)}">
          <div>
            <span>${escapeHtml(titleCase(q.symptom))}?</span>
            <small>Typical of ${escapeHtml(q.conditions.join(', '))}</small>
          </div>
          <div class="followup-choice">
            <button class="tool-button" type="button" data-answer="yes" aria-pressed="false">Yes</button>
            <button class="tool-button" type="button" data-answer="no" aria-pressed="false">No</button>
          </div>
        </div>`).join('')}
      <button class="button button--primary button--sm" type="button" data-refine disabled>Update result</button>
    </section>`;
}

/* The original words plus the answers, in sentences the extractor understands.
   "However" closes any negation still open at the end of the earlier text. */
export function refinedMessage(original, yes, no) {
  const base = original.trim().replace(/[.!?\s]+$/, '');
  const parts = [base ? `${base}.` : ''];
  if (yes.length) parts.push(`However, I also have ${yes.join(', ')}.`);
  if (no.length) parts.push(`${yes.length ? 'I' : 'However, I'} do not have ${no.join(', ')}.`);
  return parts.filter(Boolean).join(' ');
}

export function bindExtras(root, onRefine) {
  root.addEventListener('click', async (event) => {
    const rate = event.target.closest('[data-rate]');
    if (rate) {
      const bar = rate.closest('[data-record]');
      try {
        await api(`/api/history/${bar.dataset.record}/feedback`, {
          method: 'PUT', json: { helpful: rate.dataset.rate === 'true' },
        });
        $$('[data-rate]', bar).forEach((b) => b.setAttribute('aria-pressed', String(b === rate)));
        toast('Thanks — your feedback was saved.', { type: 'success' });
      } catch (error) {
        toast(error.message, { type: 'error' });
      }
      return;
    }

    const answer = event.target.closest('[data-answer]');
    if (answer) {
      const row = answer.closest('.followup-row');
      const wasOn = answer.getAttribute('aria-pressed') === 'true';
      $$('[data-answer]', row).forEach((b) => b.setAttribute('aria-pressed', 'false'));
      answer.setAttribute('aria-pressed', String(!wasOn));
      const card = answer.closest('.followup');
      $('[data-refine]', card).disabled = !$('[data-answer][aria-pressed="true"]', card);
      return;
    }

    const refine = event.target.closest('[data-refine]');
    if (!refine || !onRefine) return;
    const card = refine.closest('.followup');
    const chosen = (value) => $$(`[data-answer="${value}"][aria-pressed="true"]`, card)
      .map((b) => b.closest('.followup-row').dataset.symptom);
    const message = refinedMessage(refine.closest('.msg').dataset.message || '', chosen('yes'), chosen('no'));
    if (message.length > LIMITS.message) {
      toast('This conversation is too long to refine. Start a new description.', { type: 'error' });
      return;
    }
    $$('button', card).forEach((b) => { b.disabled = true; });
    onRefine(message);
  });
}
