import * as api from '../api.js';
import { loadSession } from '../session.js';
import { clear, el, formatDate, formatMoney, renderHeader } from '../ui.js';

renderHeader();

if (!loadSession()?.token) {
  location.href = '/login?next=/organizer';
}

const statusEl = document.querySelector('#status');
const listEl = document.querySelector('#my-events');

function renderEventItem(event) {
  const errEl = el('p', { role: 'alert', class: 'error', text: '' });
  const nameId = `tier-name-${event.id}`;
  const priceId = `tier-price-${event.id}`;
  const capId = `tier-cap-${event.id}`;

  const tierForm = el('form', { class: 'stack-form' }, [
    el('div', { class: 'field' }, [
      el('label', { for: nameId, text: 'Tier name' }),
      el('input', { id: nameId, name: 'name', type: 'text', required: true }),
    ]),
    el('div', { class: 'field' }, [
      el('label', { for: priceId, text: 'Price (₦)' }),
      el('input', {
        id: priceId,
        name: 'price',
        type: 'number',
        min: 0,
        step: '0.01',
        required: true,
      }),
    ]),
    el('div', { class: 'field' }, [
      el('label', { for: capId, text: 'Capacity' }),
      el('input', {
        id: capId,
        name: 'capacity',
        type: 'number',
        min: 1,
        required: true,
      }),
    ]),
    el('button', { type: 'submit', text: 'Add tier' }),
  ]);

  tierForm.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    const form = submitEvent.currentTarget;
    errEl.textContent = '';
    const data = new FormData(form);
    try {
      await api.addTier(event.id, {
        name: String(data.get('name')),
        priceCents: Math.round(Number(data.get('price')) * 100),
        capacity: Number(data.get('capacity')),
      });
      form?.reset();
      await load();
    } catch (err) {
      errEl.textContent = err.message;
    }
  });

  const published = event.status === 'published';
  const toggleBtn = el('button', {
    type: 'button',
    class: published ? '' : 'primary',
    text: published ? 'Unpublish' : 'Publish',
    onclick: async () => {
      errEl.textContent = '';
      try {
        await (published
          ? api.unpublishEvent(event.id)
          : api.publishEvent(event.id));
        await load();
      } catch (err) {
        errEl.textContent = err.message;
      }
    },
  });

  return el('li', { class: 'panel stack' }, [
    el('div', { class: 'row' }, [
      el('div', {}, [
        el('h2', { text: event.title }),
        el('p', {
          class: 'meta',
          text: `${event.city}${event.venue ? ` · ${event.venue}` : ''} · ${formatDate(event.startsAt)}`,
        }),
      ]),
      el('span', {
        class: `badge ${published ? 'badge-ok' : 'badge-warn'}`,
        text: event.status,
      }),
    ]),
    el(
      'ul',
      {},
      event.tiers.map((t) =>
        el('li', {
          text: `${t.name} · ${formatMoney(t.priceCents)} · ${t.sold}/${t.capacity} sold`,
        }),
      ),
    ),
    tierForm,
    el('div', {}, [toggleBtn]),
    errEl,
  ]);
}

async function load() {
  statusEl.textContent = 'Loading your events…';
  clear(listEl);
  try {
    const { events } = await api.listMyEvents();
    statusEl.textContent = events.length
      ? `${events.length} event(s)`
      : 'No events yet. Create one above.';
    listEl.append(...events.map(renderEventItem));
  } catch (err) {
    statusEl.textContent = `Could not load events: ${err.message}`;
  }
}

document
  .querySelector('#create-event-form')
  ?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const errorEl = document.querySelector('#create-error');
    if (errorEl) errorEl.textContent = '';
    const data = new FormData(form);
    try {
      await api.createEvent({
        title: String(data.get('title')),
        city: String(data.get('city')),
        venue: String(data.get('venue')),
        startsAt: new Date(String(data.get('startsAt'))).toISOString(),
      });
      form?.reset();
      await load();
    } catch (err) {
      if (errorEl) errorEl.textContent = err.message;
    }
  });

load();
