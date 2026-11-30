import * as api from '../api.js';
import { loadSession } from '../session.js';
import { el, formatDate, renderHeader } from '../ui.js';

renderHeader();

if (!loadSession()?.token) {
  location.href = '/login?next=/checkin';
}

const selectEl = document.querySelector('#event-select');
const okEl = document.querySelector('#checkin-ok');
const errEl = document.querySelector('#checkin-error');

api
  .listEvents({ limit: 100 })
  .then(({ events }) => {
    selectEl.append(...events.map((ev) => el('option', { value: ev.id, text: `${ev.title} (${ev.city})` })));
  })
  .catch(() => {});

document.querySelector('#checkin-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  okEl.textContent = '';
  errEl.textContent = '';
  const data = new FormData(event.currentTarget);
  const token = String(data.get('token')).trim();
  const eventId = String(data.get('eventId') || '');
  try {
    const res = await api.checkInTicket({ token, eventId: eventId || undefined });
    okEl.textContent = `Admitted! Booking ${res.reference} (${res.quantity} × ${res.tierName} for ${res.event?.title ?? 'Event'}) checked in at ${formatDate(res.checkedInAt)}.`;
    event.currentTarget.querySelector('#ticket-token').value = '';
  } catch (err) {
    errEl.textContent = `Rejected (${err.code}): ${err.message}`;
  }
});
