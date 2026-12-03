# Group15 premium black-and-gold UI redesign

This redesign updates the frontend currently served by the Node.js application from the root `public/` directory. It intentionally leaves the API routes, authentication/session handling, repository implementations, PostgreSQL connection, database schemas, booking logic, QR generation, and server-side authorization unchanged.

## Design direction

- Premium black, warm ivory, muted stone, and champagne-gold palette.
- Manrope display typography and DM Sans interface typography.
- Responsive navigation, editorial homepage hero, event discovery/filter panel, event cards, account screens, attendee ticket view, organizer studio, and staff check-in screen.
- Existing DOM IDs, form names, route paths, and JavaScript page modules are preserved so the existing frontend behavior continues to call the same API.

## Important architecture note

Render serves `public/index.html` and the other files in `public/` through `src/http/app.js`. The separate `event-ui/` Vite project is not the frontend currently served by the deployed Node server. This redesign therefore targets `public/`, which is what visitors see at the Render URL.

## Deploy

1. Replace the matching files in your GitHub project with the files in this archive, preserving folder paths.
2. Run `npm test` locally.
3. Commit and push the changes to the branch Render deploys.
4. Deploy the latest commit on Render.

No new environment variables or database migrations are required for this visual redesign.
