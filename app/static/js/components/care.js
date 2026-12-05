/* One-tap help for emergency and urgent results. Plain tel: and map links, so
   the app never asks for or stores a location. */
const MAPS = 'https://www.google.com/maps/search/?api=1&query=';

const link = (href, label, external = false) => (
  `<a class="care-link" href="${href}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`
);

export function careActions(triage) {
  if (!['emergency', 'urgent'].includes(triage?.level)) return '';
  const selfHarm = (triage.triggers || []).includes('thoughts of self-harm');
  const links = [];
  if (triage.level === 'emergency') {
    links.push(link('tel:112', 'Call 112'), link('tel:108', 'Ambulance 108 (India)'));
  }
  if (selfHarm) links.push(link('tel:14416', 'Tele-MANAS 14416 (India)'));
  const place = triage.level === 'emergency' ? 'emergency+hospital+near+me' : 'doctor+or+urgent+care+near+me';
  links.push(link(`${MAPS}${place}`, 'Find care nearby ↗', true));
  return `<div class="care-actions">${links.join('')}</div>`;
}
