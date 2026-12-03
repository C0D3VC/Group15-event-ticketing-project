import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { checkInTicket, listEvents } from '../api/api.js';
import { formatDate } from '../lib/format.js';

export default function Staff() {
  const [events, setEvents] = useState([]);
  const [eventId, setEventId] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    listEvents({ limit: 100 })
      .then((data) => setEvents(data.events ?? []))
      .catch(() => {});
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!token.trim()) return;
    setBusy(true);
    setResult(null);
    setError(null);
    try {
      const admitted = await checkInTicket({ token: token.trim(), eventId: eventId || undefined });
      setResult(admitted);
      setToken('');
    } catch (err) {
      setError({ code: err.code, message: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack spacing={3} sx={{ maxWidth: 640 }}>
      <Typography variant="h4" component="h1">
        Door check-in
      </Typography>
      <Typography color="text.secondary">
        Scan or paste an attendee&apos;s signed QR ticket code to verify authenticity and admit them once.
      </Typography>

      <Paper variant="outlined" component="form" onSubmit={handleSubmit} sx={{ p: 3 }}>
        <Stack spacing={2.5}>
          <FormControl fullWidth>
            <InputLabel id="staff-event-label">Gate event (optional)</InputLabel>
            <Select
              labelId="staff-event-label"
              label="Gate event (optional)"
              value={eventId}
              onChange={(e) => setEventId(e.target.value)}
            >
              <MenuItem value="">All published events</MenuItem>
              {events.map((ev) => (
                <MenuItem key={ev.id} value={ev.id}>
                  {ev.title} ({ev.city})
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <TextField
            label="Signed QR ticket code"
            placeholder="tkt1...."
            value={token}
            onChange={(e) => setToken(e.target.value)}
            required
            multiline
            minRows={2}
          />

          <Button type="submit" variant="contained" size="large" disabled={busy || !token.trim()}>
            {busy ? 'Checking…' : 'Verify & Check in'}
          </Button>
        </Stack>
      </Paper>

      {result && (
        <Alert severity="success">
          <strong>Admitted!</strong> Booking <strong>{result.reference}</strong> — {result.quantity} × {result.tierName}{' '}
          for <strong>{result.event?.title}</strong> (checked in at {formatDate(result.checkedInAt)}).
        </Alert>
      )}

      {error && (
        <Alert severity="error">
          <strong>Rejected ({error.code}):</strong> {error.message}
        </Alert>
      )}
    </Stack>
  );
}
