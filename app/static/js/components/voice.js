/* Dictation and read-aloud through the browser's own speech APIs. Controls only
   appear (or work) where the browser supports them. */
import { $ } from '../lib/dom.js';
import { toast } from '../lib/toast.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export function initDictation(button, field) {
  if (!button || !field || !Recognition) return;
  button.hidden = false;
  let active = null;

  button.addEventListener('click', () => {
    if (active) { active.stop(); return; }
    const recognition = new Recognition();
    recognition.lang = 'en-IN';
    recognition.interimResults = true;
    recognition.continuous = true;
    const before = field.value.trim();

    recognition.onresult = (event) => {
      const heard = [...event.results].map((result) => result[0].transcript).join(' ').trim();
      field.value = [before, heard].filter(Boolean).join(' ');
      field.dispatchEvent(new Event('input'));
    };
    recognition.onerror = (event) => {
      if (event.error === 'not-allowed') toast('Microphone access was blocked.', { type: 'error' });
      else if (event.error !== 'aborted') toast('Dictation stopped. Please try again.', { type: 'error' });
    };
    recognition.onend = () => {
      active = null;
      button.setAttribute('aria-pressed', 'false');
      field.focus();
    };

    active = recognition;
    button.setAttribute('aria-pressed', 'true');
    recognition.start();
    toast('Listening… press the microphone again to stop.');
  });

  // Sending the message ends the recording, so late results cannot refill the box.
  field.form?.addEventListener('submit', () => active?.abort());
}

export const speakButton = () => (
  'speechSynthesis' in window ? '<button class="tool-button" type="button" data-speak>🔊 Read aloud</button>' : ''
);

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-speak]');
  if (!button) return;
  const wasSpeaking = button.dataset.speaking === 'true';
  window.speechSynthesis.cancel();
  if (wasSpeaking) return;

  const message = button.closest('.msg');
  const text = [$('.triage-text strong', message), $('.bubble', message)]
    .map((node) => node?.innerText || '').join('. ').replace(/\[?kb-\d{3}\]?/g, '');
  const utterance = new SpeechSynthesisUtterance(text);
  const reset = () => { button.dataset.speaking = 'false'; button.textContent = '🔊 Read aloud'; };
  utterance.onend = reset;
  utterance.onerror = reset;
  button.dataset.speaking = 'true';
  button.textContent = '⏹ Stop';
  window.speechSynthesis.speak(utterance);
});
