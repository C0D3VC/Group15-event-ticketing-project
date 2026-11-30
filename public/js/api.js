// Build 7 + Build 8: the single file in public/ that calls fetch().
// Sends Authorization: Bearer <token> when logged in and unwraps API errors.

import { clearSession, loadSession } from './session.js';

const HOLD_SECONDS = 10 * 60;

async function request(path, { method = 'GET', body } = {}) {
  const session = loadSession();
  const token = session?.token;
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';

  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    // handled below
  }

  if (!response.ok) {
    const { code = 'ERROR', message = 'Something went wrong' } = data?.error ?? {};
    if (response.status === 401 && code === 'UNAUTHENTICATED' && token) {
      clearSession();
    }
    throw Object.assign(new Error(message), { status: response.status, code, details: data?.error });
  }
  return data;
}

function withHold(booking) {
  if (!booking) return booking;
  if (booking.holdUntil || booking.status !== 'pending') return booking;
  const created = new Date(booking.createdAt ?? Date.now()).getTime();
  return { ...booking, holdUntil: new Date(created + HOLD_SECONDS * 1000).toISOString() };
}

export function signup({ name, email, password, role }) {
  return request('/api/auth/signup', { method: 'POST', body: { name, email, password, role } });
}

export function login({ email, password }) {
  return request('/api/auth/login', { method: 'POST', body: { email, password } });
}

export function me() {
  return request('/api/auth/me');
}

export function listEvents({ q = '', city = '', maxPriceCents, onlyAvailable = false, sort = 'date', limit = 50, offset = 0 } = {}) {
  const params = new URLSearchParams();
  if (q && q.trim()) params.set('q', q.trim());
  if (city) params.set('city', city);
  if (Number.isFinite(maxPriceCents)) params.set('maxPriceCents', String(maxPriceCents));
  if (onlyAvailable) params.set('onlyAvailable', 'true');
  params.set('sort', sort);
  params.set('limit', String(limit));
  params.set('offset', String(offset));
  return request(`/api/events?${params}`);
}

export function getEvent(id) {
  return request(`/api/events/${encodeURIComponent(id)}`);
}

export function listMyEvents() {
  return request('/api/my/events');
}

export function createEvent({ title, city, venue, startsAt }) {
  return request('/api/events', { method: 'POST', body: { title, city, venue, startsAt } });
}

export function addTier(eventId, { name, priceCents, capacity }) {
  return request(`/api/events/${encodeURIComponent(eventId)}/tiers`, {
    method: 'POST',
    body: { name, priceCents, capacity },
  });
}

export function publishEvent(eventId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/publish`, { method: 'POST' });
}

export function unpublishEvent(eventId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/unpublish`, { method: 'POST' });
}

export async function createBooking({ tierId, quantity }) {
  return withHold(await request('/api/bookings', { method: 'POST', body: { tierId, quantity } }));
}

export async function pay(reference, paymentToken) {
  return withHold(
    await request(`/api/bookings/${encodeURIComponent(reference)}/pay`, {
      method: 'POST',
      body: { paymentToken },
    }),
  );
}

export function listMyBookings() {
  return request('/api/bookings');
}

export function previewRefund(reference) {
  return request(`/api/bookings/${encodeURIComponent(reference)}/refund`);
}

export function cancelBooking(reference) {
  return request(`/api/bookings/${encodeURIComponent(reference)}/cancel`, { method: 'POST' });
}

export function joinWaitlist({ tierId, quantity = 1 }) {
  return request('/api/waitlist', { method: 'POST', body: { tierId, quantity } });
}

export function listMyWaitlist() {
  return request('/api/waitlist');
}

export async function acceptWaitlistOffer(id) {
  const result = await request(`/api/waitlist/${encodeURIComponent(id)}/accept`, { method: 'POST' });
  return { ...result, booking: withHold(result.booking) };
}

export function checkInTicket({ token, eventId }) {
  return request('/api/checkin', {
    method: 'POST',
    body: { token, ...(eventId ? { eventId } : {}) },
  });
}
