import * as api from '../api.js';
import { el, clear, formatMoney, formatDate, renderHeader } from '../ui.js';

renderHeader();

const form = document.querySelector('#filters');
const list = document.querySelector('#events');
const status = document.querySelector('#status');
const citySelect = document.querySelector('#city');

function readFilters() {
  const data = new FormData(form);
  const maxNaira = data.get('maxPrice');
  return {
    q: data.get('q'),
    city: data.get('city'),
    sort: data.get('sort'),
    maxPriceCents: maxNaira === '' ? undefined : Math.round(Number(maxNaira) * 100),
  };
}

function card(event) {
  const minPrice =
    event.minPriceCents !== undefined
      ? event.minPriceCents
      : event.tiers?.length
        ? Math.min(...event.tiers.map((t) => t.priceCents))
        : null;
  const left =
    event.seatsLeft !== undefined
      ? event.seatsLeft
      : (event.tiers ?? []).reduce((sum, t) => sum + t.seatsLeft, 0);

  return el('li', { class: 'card event-card' }, [
    el('h2', {}, [el('a', { href: `/event?id=${encodeURIComponent(event.id)}`, text: event.title })]),
    el('p', { class: 'meta', text: `${event.city}${event.venue ? ` · ${event.venue}` : ''}` }),
    el('p', { class: 'meta', text: formatDate(event.startsAt) }),
    minPrice !== null && el('p', { class: 'price', text: `From ${formatMoney(minPrice)}` }),
    left === 0
      ? el('p', { class: 'badge badge-soldout', text: 'Sold out' })
      : el('p', { class: 'meta', text: `${left} seats left` }),
  ]);
}

async function load() {
  status.textContent = 'Loading events…';
  clear(list);
  try {
    const { events, total } = await api.listEvents(readFilters());
    if (events.length === 0) {
      status.textContent = 'No events match. Try changing the filters.';
      return;
    }
    status.textContent =
      total !== undefined && total > events.length
        ? `Showing ${events.length} of ${total} event(s)`
        : `${events.length} event(s) found`;
    list.append(...events.map(card));
  } catch (error) {
    status.textContent = `Could not load events: ${error.message}`;
  }
}

async function fillCities() {
  try {
    const { events } = await api.listEvents({ limit: 100 });
    const cities = [...new Set(events.map((e) => e.city))].sort();
    citySelect.append(...cities.map((city) => el('option', { value: city, text: city })));
  } catch {
    // handled in load()
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  load();
});
for (const id of ['city', 'sort']) {
  document.querySelector(`#${id}`).addEventListener('change', load);
}

await fillCities();
load();
