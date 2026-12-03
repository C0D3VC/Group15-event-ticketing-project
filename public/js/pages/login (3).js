import * as api from '../api.js';
import { saveSession } from '../session.js';
import { renderHeader } from '../ui.js';

renderHeader();

const nextParam = new URLSearchParams(location.search).get('next');

function redirectAfterAuth(user) {
  if (nextParam && nextParam.startsWith('/')) {
    location.href = nextParam;
    return;
  }
  if (user.role === 'organizer') location.href = '/organizer';
  else if (user.role === 'staff') location.href = '/checkin';
  else location.href = '/';
}

document.querySelector('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const errorEl = document.querySelector('#login-error');
  errorEl.textContent = '';
  const data = new FormData(event.currentTarget);
  try {
    const session = await api.login({
      email: String(data.get('email')),
      password: String(data.get('password')),
    });
    saveSession(session);
    redirectAfterAuth(session.user);
  } catch (err) {
    errorEl.textContent = err.message;
  }
});

document.querySelector('#signup-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const errorEl = document.querySelector('#signup-error');
  errorEl.textContent = '';
  const data = new FormData(event.currentTarget);
  try {
    const session = await api.signup({
      name: String(data.get('name')),
      email: String(data.get('email')),
      password: String(data.get('password')),
      role: String(data.get('role')),
    });
    saveSession(session);
    redirectAfterAuth(session.user);
  } catch (err) {
    errorEl.textContent = err.message;
  }
});
