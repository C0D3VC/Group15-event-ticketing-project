import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert,
  Button,
  Chip,
  FormControl,
  FormControlLabel,
  FormLabel,
  Paper,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { createBooking, joinWaitlist } from '../api/api.js';
import { formatMoney } from '../lib/format.js';

export default function TicketForm({ event, onBooked }) {
  const defaultTier = event.tiers.find((t) => t.seatsLeft > 0) ?? event.tiers[0];
  const [tierId, setTierId] = useState(defaultTier?.id ?? '');
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [waitlistJoined, setWaitlistJoined] = useState(null);

  if (event.tiers.length === 0) {
    return <Alert severity="info">Tickets have not been released for this event yet.</Alert>;
  }

  const tier = event.tiers.find((t) => t.id === tierId) ?? event.tiers[0];
  const soldOut = tier.seatsLeft === 0;
  const max = soldOut ? 10 : Math.min(10, tier.seatsLeft);
  const invalid = !Number.isInteger(quantity) || quantity < 1 || quantity > max;
  const totalCents = invalid ? 0 : tier.priceCents * quantity;

  async function handleSubmit(e) {
    e.preventDefault();
    if (invalid) return;
    setBusy(true);
    setError('');
    setWaitlistJoined(null);
    try {
      if (soldOut) {
        const entry = await joinWaitlist({ tierId: tier.id, quantity });
        setWaitlistJoined(entry);
      } else {
        onBooked(await createBooking({ tierId: tier.id, quantity }));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Paper variant="outlined" component="form" onSubmit={handleSubmit} sx={{ p: 3, maxWidth: 560 }}>
      <Stack spacing={3}>
        <FormControl>
          <FormLabel id="tier-label">Ticket type</FormLabel>
          <RadioGroup
            aria-labelledby="tier-label"
            value={tier.id}
            onChange={(e) => {
              setTierId(e.target.value);
              setQuantity(1);
              setError('');
              setWaitlistJoined(null);
            }}
          >
            {event.tiers.map((t) => (
              <FormControlLabel
                key={t.id}
                value={t.id}
                control={<Radio />}
                label={
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <span>
                      {t.name} · {formatMoney(t.priceCents)} · {t.seatsLeft === 0 ? 'Sold out' : `${t.seatsLeft} left`}
                    </span>
                    {t.seatsLeft === 0 && <Chip label="Sold out" size="small" color="warning" variant="outlined" />}
                  </Stack>
                }
              />
            ))}
          </RadioGroup>
        </FormControl>

        <TextField
          label="Quantity"
          type="number"
          value={quantity}
          onChange={(e) => setQuantity(Number(e.target.value))}
          error={invalid}
          helperText={`Choose 1 to ${max}`}
          slotProps={{ htmlInput: { min: 1, max } }}
          sx={{ maxWidth: 200 }}
        />

        <Typography variant="h6" aria-live="polite">
          {soldOut ? `Waitlist request (${quantity} × ${formatMoney(tier.priceCents)})` : `Total: ${formatMoney(totalCents)}`}
        </Typography>

        {soldOut && !waitlistJoined && (
          <Alert severity="info">
            This tier is sold out. Join the waitlist and you will be offered seats in line order if any free up.
          </Alert>
        )}

        {waitlistJoined && (
          <Alert
            severity="success"
            action={
              <Button color="inherit" size="small" component={RouterLink} to="/tickets">
                My tickets
              </Button>
            }
          >
            Added to the waitlist for {tier.name} (position #{waitlistJoined.position}).
          </Alert>
        )}

        {error && <Alert severity="error">{error}</Alert>}

        <Button
          type="submit"
          variant={soldOut ? 'outlined' : 'contained'}
          size="large"
          disabled={invalid || busy || Boolean(waitlistJoined)}
        >
          {busy ? 'Submitting…' : soldOut ? 'Join waitlist' : 'Book tickets'}
        </Button>
      </Stack>
    </Paper>
  );
}
