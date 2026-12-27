# Vera: notes for coding agents

Vera is a wearable badge plus a phone app for people with schizophrenia-spectrum conditions. One press on the badge tells them calmly what its sensors actually picked up (speech nearby, a TV, their own voice, what's in view). Reflections build a private, end-to-end encrypted journal they can share with a clinician. Student prototype, not a medical device. All demo data is synthetic.

## Repo map

| Folder | What | Stack |
|---|---|---|
| `backend/` | API, encryption, the only code that calls ML (`ml_client.py`) | FastAPI, SQLAlchemy, Postgres (SQLite for dev/tests), Python 3.9+ |
| `mobile/` | Patient app, badge simulator, BLE client | Expo SDK 58 dev build, Expo Router, Zustand, iOS first. Has its own `AGENTS.md` |
| `dashboard/` | Clinician dashboard | Next.js, TypeScript, Tailwind. Has its own `AGENTS.md` |
| `docs/` | Contracts, privacy, decisions, demo script | |

Setup and demo accounts: [README.md](README.md).

## Working on ML or hardware?

Start with **[docs/INTEGRATION.md](docs/INTEGRATION.md)**. It describes what the software side does today, how data flows from badge to phone to backend to ML, how the app uses every ML field, and which files to change together. The ML and hardware design is yours to set. The current contracts ([docs/ML_CONTRACT.md](docs/ML_CONTRACT.md), [docs/BADGE_BLE_SPEC.md](docs/BADGE_BLE_SPEC.md)) are proposals the software was built against, with mocks standing in.

## Rules that apply everywhere

- **Never store or log** audio, images, transcripts or journal text on the server. See [docs/PRIVACY.md](docs/PRIVACY.md).
- **Report, don't judge.** Anything shown to patients describes what was detected and never says whether an experience was real or diagnoses. See [docs/LANGUAGE.md](docs/LANGUAGE.md).
- **Honest uncertainty.** "Unclear" and low confidence are valid answers. Never guess a threat level.
- Patient-facing strings in the app live in `mobile/src/copy/strings.ts`. `npm run check:copy` enforces that and the language rule.
- Significant design choices go in [docs/DECISIONS.md](docs/DECISIONS.md) with their tradeoff.

## Checks before calling a change done

- Backend: `cd backend && pytest`
- Mobile: `cd mobile && npm run typecheck && npm run check:copy && npm run check:extract && npm run check:badge && npm run check:health && npm run check:trends && npm run check:safety && npm run check:lock`
- Dashboard: `cd dashboard && npm run build`
