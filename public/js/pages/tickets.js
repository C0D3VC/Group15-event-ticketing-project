import * as api from '../api.js';
import { createQrSvgElement } from '../qr.js';
import { loadSession } from '../session.js';
import { clear, el, formatCountdown, formatDate, formatMoney, renderHeader } from '../ui.js';

renderHeader();

if (!loadSession()?.token) {
  location.href = '/login?next=/tickets';
}

const statusEl = document.querySelector('#status');
const errorEl = document.querySelector('#error');
const waitlistSection = document.querySelector('#waitlist-section');
const bookingsList = document.querySelector('#bookings');
const timers = [];

function stopTimers() {
  while (timers.length) clearInterval(timers.pop());
}

function renderWaitlistOffer(entry) {
  const countdownEl = el('p', { role: 'timer', class: 'warning', text: '' });
  const acceptBtn = el('button', { type: 'button', class: 'primary', text: 'Accept offer' });
  const errEl = el('p', { role: 'alert', class: 'error', text: '' });

  const deadline = new Date(entry.offerExpiresAt).getTime();
  function updateCountdown() {
    const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    if (left <= 0) {
      countdownEl.textContent = 'Offer expired';
      acceptBtn.disabled = true;
    } else {
      countdownEl.textContent = `Seat held for ${formatCountdown(left)}`;
    }
  }
  updateCountdown();
  timers.push(setInterval(updateCountdown, 1000));

  acceptBtn.addEventListener('click', async () => {
    acceptBtn.disabled = true;
    errEl.textContent = '';
    try {
      await api.acceptWaitlistOffer(entry.id);
      await load();
    } catch (err) {
      errEl.textContent = err.message;
      acceptBtn.disabled = false;
    }
  });

  return el('div', { class: 'panel stack' }, [
    el('h3', { text: `${entry.event?.title ?? 'Event'} — Seat offered!` }),
    el('p', { text: `${entry.quantity} × ${entry.tierName}` }),
    countdownEl,
    acceptBtn,
    errEl,
  ]);
}

function renderBookingItem(booking) {
  const confirmBox = el('div', { class: 'stack' });
  const canCancel = booking.status === 'pending' || booking.status === 'paid';

  const cancelBtn = canCancel
    ? el('button', {
        type: 'button',
        text: 'Cancel booking',
        onclick: async () => {
          errorEl.textContent = '';
          try {
            const preview = await api.previewRefund(booking.reference);
            clear(confirmBox);
            const summary =
              preview.status === 'paid'
                ? `Refund amount: ${formatMoney(preview.refundCents)} (${preview.refundPercent}% of ${formatMoney(preview.amountCents)})`
                : 'Unpaid booking — held seats will be released immediately.';
            confirmBox.append(
              el('p', { class: 'warning', text: summary }),
              el('div', { class: 'tier-form' }, [
                el('button', {
                  type: 'button',
                  class: 'danger',
                  text: 'Confirm cancellation',
                  onclick: async () => {
                    try {
                      await api.cancelBooking(booking.reference);
                      await load();
                    } catch (err) {
                      errorEl.textContent = err.message;
                    }
                  },
                }),
                el('button', {
                  type: 'button',
                  text: 'Keep booking',
                  onclick: () => clear(confirmBox),
                }),
              ]),
            );
          } catch (err) {
            errorEl.textContent = err.message;
          }
        },
      })
    : null;

  return el('li', { class: 'panel stack', 'data-reference': booking.reference }, [
    el('div', { class: 'row' }, [
      el('div', {}, [
        el('h2', { text: booking.event?.title ?? 'Event' }),
        booking.event && el('p', { class: 'meta', text: `${booking.event.city} · ${formatDate(booking.event.startsAt)}` }),
        el('p', { class: 'price', text: `${booking.quantity} × ${booking.tierName} · ${formatMoney(booking.amountCents)}` }),
        el('p', { class: 'meta', text: `Reference: ${booking.reference}` }),
        typeof booking.refundCents === 'number' &&
          el('p', { class: 'meta', text: `Refunded: ${formatMoney(booking.refundCents)}` }),
      ]),
      el('span', { class: 'badge badge-ok', text: booking.status }),
    ]),
    booking.ticketToken &&
      (booking.status === 'paid' || booking.status === 'checked_in') &&
      el('div', { class: 'qr-box' }, [
        createQrSvgElement(booking.ticketToken),
        el('span', { class: 'code-text', text: booking.ticketToken }),
      ]),
    cancelBtn && el('div', {}, [cancelBtn]),
    confirmBox,
  ]);
}

async function load() {
  stopTimers();
  statusEl.textContent = 'Loading your tickets…';
  errorEl.textContent = '';
  clear(waitlistSection);
  clear(bookingsList);
  try {
    const [{ bookings }, { entries }] = await Promise.all([api.listMyBookings(), api.listMyWaitlist()]);
    const activeWaitlist = entries.filter((e) => e.status === 'waiting' || e.status === 'offered');

    if (activeWaitlist.length > 0) {
      waitlistSection.append(
        el('h2', { text: 'Waitlist' }),
        ...activeWaitlist.map((entry) =>
          entry.status === 'offered'
            ? renderWaitlistOffer(entry)
            : el('div', { class: 'panel' }, [
                el('strong', { text: entry.event?.title ?? 'Event' }),
                el('p', { class: 'meta', text: `${entry.quantity} × ${entry.tierName} · Position #${entry.position ?? 1}` }),
              ]),
        ),
      );
    }

    if (bookings.length === 0 && activeWaitlist.length === 0) {
      statusEl.textContent = 'You have no tickets yet.';
      return;
    }

    statusEl.textContent = `${bookings.length} booking(s)`;
    bookingsList.append(...bookings.map(renderBookingItem));
  } catch (err) {
    statusEl.textContent = '';
    errorEl.textContent = err.message;
  }
}

load();
