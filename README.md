# Task Hub Canada

Art Masterclass Canada operations hub, running inside GoHighLevel.

- `lib/schema.mjs` — GHL data model (objects, fields, contact links, default settings)
- `netlify/functions/setup.mjs` — creates the data model in the GHL sub-account set in `GHL_LOCATION_ID` (safe to re-run)

Environment variables (set in Netlify, never in code): `GHL_TOKEN`, `GHL_LOCATION_ID`, `SETUP_SECRET`.
