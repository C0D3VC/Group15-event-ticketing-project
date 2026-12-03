import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  Paper,
  Radio,
  RadioGroup,
  Stack,
  Typography,
} from '@mui/material';
import { acceptWaitlistOffer, cancelBooking, pay, previewRefund } from '../api/api.js';
import { useCountdown } from '../hooks/useCountdown.js';
import { formatCountdown, formatDate, formatMoney } from '../lib/format.js';
import { renderQrSvgString } from '../lib/qr.js';

const STATUS_COLOR = {
  paid: 'success',
  checked_in: 'success',
  pending: 'warning',
  cancelled: 'default',
  refunded: 'info',
};

function WaitlistOfferRow({ entry, onAccepted }) {
  const seconds = useCountdown(entry.offerExpiresAt);
  const expired = seconds === 0;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleAccept() {
    setBusy(true);
    setError('');
    try {
      await acceptWaitlistOffer(entry.id);
      onAccepted();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Paper component="li" variant="outlined" sx={{ p: 2, borderColor: 'warning.main' }}>
      <Stack spacing={1.5}>
        <Stack direction="row" spacing={2} sx={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <Typography variant="h6" component="h3">
              {entry.event?.title ?? 'Event'}
            </Typography>
            <Typography color="text.secondary">
              {entry.quantity} × {entry.tierName} · {formatMoney((entry.priceCents ?? 0) * entry.quantity)}
            </Typography>
          </div>
          <Chip label={expired ? 'offer expired' : 'seat offered'} color={expired ? 'default' : 'warning'} size="small" />
        </Stack>

        {!expired ? (
          <Typography role="timer" color="warning.dark" sx={{ fontWeight: 600 }}>
            Accept within {formatCountdown(seconds)} to claim your seats
          </Typography>
        ) : (
          <Typography color="text.secondary">This offer has expired and passed to the next person in line.</Typography>
        )}

        {error && <Alert severity="error">{error}</Alert>}

        {!expired && (
          <Button variant="contained" onClick={handleAccept} disabled={busy} sx={{ alignSelf: 'flex-start' }}>
            {busy ? 'Accepting…' : 'Accept offer'}
          </Button>
        )}
      </Stack>
    </Paper>
  );
}

function PendingPayPanel({ booking, onPaid }) {
  const seconds = useCountdown(booking.holdUntil);
  const expired = seconds === 0;
  const [token, setToken] = useState('tok_success');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handlePay() {
    setBusy(true);
    setError('');
    try {
      await pay(booking.reference, token);
      onPaid();
    } catch (err) {
      setError(err.status === 402 ? 'Card declined. Choose another card or try again.' : err.message);
      setBusy(false);
    }
  }

  if (expired) {
    return <Typography variant="body2" color="error">Unpaid hold expired.</Typography>;
  }

  return (
    <Stack spacing={1} sx={{ mt: 1.5, pt: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
      <Typography variant="body2" role="timer" color="warning.dark">
        Hold expires in {formatCountdown(seconds)}
      </Typography>
      <FormControl>
        <RadioGroup row value={token} onChange={(e) => setToken(e.target.value)}>
          <FormControlLabel value="tok_success" control={<Radio size="small" />} label="Working card" />
          <FormControlLabel value="tok_declined" control={<Radio size="small" />} label="Declined card" />
        </RadioGroup>
      </FormControl>
      {error && <Alert severity="error">{error}</Alert>}
      <Button variant="contained" size="small" onClick={handlePay} disabled={busy} sx={{ alignSelf: 'flex-start' }}>
        {busy ? 'Paying…' : `Pay ${formatMoney(booking.amountCents)}`}
      </Button>
    </Stack>
  );
}

export default function MyTickets() {
  const { bookings, waitlist, status, error, refresh } = useMyBookings();
  const [cancelModal, setCancelModal] = useState(null); // { booking, preview, busy, error }
  const [actionError, setActionError] = useState('');

  async function openCancelDialog(booking) {
    setActionError('');
    try {
      const preview = await previewRefund(booking.reference);
      setCancelModal({ booking, preview, busy: false, error: '' });
    } catch (err) {
      setActionError(err.message);
    }
  }

  async function confirmCancel() {
    if (!cancelModal) return;
    setCancelModal((prev) => ({ ...prev, busy: true, error: '' }));
    try {
      await cancelBooking(cancelModal.booking.reference);
      setCancelModal(null);
      refresh();
    } catch (err) {
      setCancelModal((prev) => ({ ...prev, busy: false, error: err.message }));
    }
  }

  const activeWaitlist = waitlist.filter((w) => w.status === 'waiting' || w.status === 'offered');

  return (
    <Stack spacing={3}>
      <Typography variant="h4" component="h1">
        My tickets
      </Typography>

      {actionError && <Alert severity="error">{actionError}</Alert>}
      {status === 'loading' && <Typography role="status">Loading your tickets…</Typography>}
      {status === 'error' && <Alert severity="error">Could not load your tickets. {error}</Alert>}
      {status === 'empty' && (
        <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
          <Typography role="status">You have no tickets or waitlist requests yet.</Typography>
          <Button component={RouterLink} to="/" variant="contained">
            Find an event
          </Button>
        </Stack>
      )}

      {status === 'ready' && activeWaitlist.length > 0 && (
        <Stack spacing={2}>
          <Typography variant="h5" component="h2">
            Waitlist
          </Typography>
          <Stack component="ul" spacing={2} sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {activeWaitlist.map((entry) =>
              entry.status === 'offered' ? (
                <WaitlistOfferRow key={entry.id} entry={entry} onAccepted={refresh} />
              ) : (
                <Paper key={entry.id} component="li" variant="outlined" sx={{ p: 2 }}>
                  <Stack direction="row" spacing={2} sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <Typography variant="h6" component="h3">
                        {entry.event?.title ?? 'Event'}
                      </Typography>
                      <Typography color="text.secondary">
                        {entry.quantity} × {entry.tierName} · Position #{entry.position ?? 1} in line
                      </Typography>
                    </div>
                    <Chip label="waiting" size="small" />
                  </Stack>
                </Paper>
              ),
            )}
          </Stack>
        </Stack>
      )}

      {status === 'ready' && bookings.length > 0 && (
        <Stack component="ul" spacing={2} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {bookings.map((b) => {
            const canCancel = b.status === 'pending' || b.status === 'paid';
            return (
              <Paper key={b.reference} component="li" variant="outlined" sx={{ p: 2 }}>
                <Stack direction="row" spacing={2} sx={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <Typography variant="h6" component="h2">
                      {b.event?.title}
                    </Typography>
                    <Typography color="text.secondary">
                      {b.event?.venue}, {b.event?.city} · {b.event && formatDate(b.event.startsAt)}
                    </Typography>
                    <Typography sx={{ mt: 1 }}>
                      {b.quantity} × {b.tierName} · {formatMoney(b.amountCents)}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      Reference <strong>{b.reference}</strong>
                    </Typography>
                    {typeof b.refundCents === 'number' && (b.status === 'refunded' || b.status === 'cancelled') && (
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                        Refunded: <strong>{formatMoney(b.refundCents)}</strong>
                      </Typography>
                    )}
                    {b.checkedInAt && (
                      <Typography variant="body2" color="success.main" sx={{ mt: 0.5 }}>
                        Checked in at {formatDate(b.checkedInAt)}
                      </Typography>
                    )}
                    {b.ticketToken && (b.status === 'paid' || b.status === 'checked_in') && (
                      <Stack spacing={1} sx={{ mt: 2, p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1, maxWidth: 360 }}>
                        <img
                          src={`data:image/svg+xml;utf8,${encodeURIComponent(renderQrSvgString(b.ticketToken))}`}
                          alt={`QR ticket for booking ${b.reference}`}
                          width={160}
                          height={160}
                        />
                        <Typography variant="caption" color="text.secondary" sx={{ wordBreak: 'break-all', fontFamily: 'monospace' }}>
                          {b.ticketToken}
                        </Typography>
                      </Stack>
                    )}
                  </div>
                  <Stack spacing={1} sx={{ alignItems: 'flex-end' }}>
                    <Chip label={b.status} color={STATUS_COLOR[b.status] ?? 'default'} size="small" />
                    {canCancel && (
                      <Button size="small" color="error" variant="outlined" onClick={() => openCancelDialog(b)}>
                        Cancel
                      </Button>
                    )}
                  </Stack>
                </Stack>

                {b.status === 'pending' && b.holdUntil && <PendingPayPanel booking={b} onPaid={refresh} />}
              </Paper>
            );
          })}
        </Stack>
      )}

      <Dialog open={Boolean(cancelModal)} onClose={() => !cancelModal?.busy && setCancelModal(null)}>
        <DialogTitle>Confirm cancellation</DialogTitle>
        <DialogContent>
          {cancelModal && (
            <Stack spacing={1.5} sx={{ pt: 0.5 }}>
              <Typography>
                Cancel booking <strong>{cancelModal.booking.reference}</strong> for{' '}
                <strong>{cancelModal.booking.event?.title}</strong>?
              </Typography>
              {cancelModal.preview.status === 'paid' ? (
                <Alert severity={cancelModal.preview.refundCents > 0 ? 'info' : 'warning'}>
                  Refund amount: <strong>{formatMoney(cancelModal.preview.refundCents)}</strong> (
                  {cancelModal.preview.refundPercent}% of {formatMoney(cancelModal.preview.amountCents)} under the
                  cancellation policy).
                </Alert>
              ) : (
                <Alert severity="info">This booking is unpaid. Your held seats will be released immediately.</Alert>
              )}
              {cancelModal.error && <Alert severity="error">{cancelModal.error}</Alert>}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelModal(null)} disabled={cancelModal?.busy}>
            Keep booking
          </Button>
          <Button color="error" variant="contained" onClick={confirmCancel} disabled={cancelModal?.busy}>
            {cancelModal?.busy ? 'Cancelling…' : 'Confirm cancel'}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
