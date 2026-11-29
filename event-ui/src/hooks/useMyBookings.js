import { useCallback, useEffect, useState } from 'react';
import { listMyBookings, listMyWaitlist } from '../api/api.js';

export function useMyBookings() {
  const [state, setState] = useState({
    bookings: [],
    waitlist: [],
    status: 'loading',
    error: '',
  });

  const refresh = useCallback(() => {
    setState((prev) => ({ ...prev, status: prev.status === 'ready' ? 'ready' : 'loading', error: '' }));
    return Promise.all([listMyBookings(), listMyWaitlist()])
      .then(([{ bookings }, { entries }]) => {
        const hasAny = bookings.length > 0 || entries.length > 0;
        setState({ bookings, waitlist: entries, status: hasAny ? 'ready' : 'empty', error: '' });
      })
      .catch((err) => {
        setState({ bookings: [], waitlist: [], status: 'error', error: err.message });
      });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { ...state, refresh };
}
