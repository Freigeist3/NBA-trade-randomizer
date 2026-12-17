# NBA Trade Randomizer

Picks two random NBA teams (with a spinning logo wheel), generates a trade between them and gives you a 1080x1350 PNG card for Instagram.

- **Balanced mode:** both sides get similar value, a 5-star player never goes for a 1-star player.
- Crazy mode (value balance loosened, cap rules kept) still exists in `js/engine.js` but is hidden from the UI for now.
- Every trade is valid for both teams: cap, aprons, salary matching and roster limits (2026-27 numbers, see `RULES` in `js/engine.js`).

## Setup
1. Settings → Pages → Source: `Deploy from a branch`, Branch: `main` / `(root)`.
2. Actions → **Update data** → Run workflow (fetches the first data set, then refreshes itself daily).
3. Site: `https://<username>.github.io/<repo-name>/`

## Structure
- `index.html`, `css/`, `js/app.js` – the site
- `js/engine.js` – rule checks and trade generator
- `js/value.js` – player value formula (65% stats + 35% salary; salary only when stats are missing)
- `scripts/fetch_data.mjs` – pulls data from ESPN, writes `data/league.json` and `assets/`
- `overrides.json` – manual player value corrections
- `tests/engine.test.mjs` – tests the engine on sample data (`node tests/engine.test.mjs`)

## Known simplifications
Players whose salary cannot be found on ESPN or Basketball-Reference (mostly two-way players and new draftees) are left out of trades and payroll. No picks, cash or trade exceptions. Payroll is the sum of roster salaries (no dead money or cap holds). Trade restrictions on newly signed players only apply when ESPN provides a `tradeRestriction` field. Values are estimates; fix a player that looks wrong with `overrides.json`.
