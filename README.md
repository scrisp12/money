# money
Change flow: `git pull` -> branch -> edit -> `npm run dev` -> commit -> merge to `main` (auto-deploys).

- Database changes: add a new file in `migrations/`. Never edit one that has already run.
- Never commit data or secrets (see `.gitignore`). Local secrets go in `.dev.vars`.
- Data import scripts run from the project root: `python3 scripts/migrate.py`, `python3 scripts/presets.py`.
