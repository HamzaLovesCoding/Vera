# The language rule

Clinicians we consulted were clear: the goal is reducing distress, not arguing with the experience. Vera reports **what the sensors detected**. It never judges whether an experience was real, and it never diagnoses.

| Say | Don't say |
|---|---|
| "The mic didn't pick up any speech nearby." | "There was no voice." / "That wasn't real." |
| "This sounded like a TV news presenter." | "You were imagining it." |
| "Vera isn't sure about this one." | (Guessing to sound helpful) |
| "Unclear. Vera can't tell what this meant." | "It was probably nothing." |
| "If you feel unsafe, you can text your trusted contact or call 988." | "You're having a crisis." / any diagnosis |

Rules:
1. Describe the **sensor**, not the person: "the mic picked up", "the camera noticed".
2. When unsure, **say so**. "Unclear" and "Not sure" are real answers. Never fill a gap with a guess.
3. Quote speech **exactly**. Don't paraphrase what someone said.
4. No clinical labels in anything the patient sees: no "hallucination", "delusion", "psychosis", "paranoid", "symptom".
5. Calm and plain. Short sentences. No exclamation marks, no alarm words, no red except on the support screen.

## Where it's enforced

- **All patient-app text lives in one file:** `mobile/src/copy/strings.ts`. Review that file to review every word the app says.
- **`npm run check:copy`** (in `mobile/`) fails if any source file contains a banned phrase, or if a screen has hard-coded text outside the strings file.
- **ML output is checked too.** `backend/ml_client.py` runs every model-written sentence (neutral readings, scene descriptions, insight flags) through the same banned list and swaps in a neutral fallback if it fails. `test_every_mock_obeys_the_language_rule` and `test_language_guard_replaces_judging_text` cover this.
- Clinician-facing text is in `dashboard/src/lib/copy.ts`.

Contractions match straight and curly apostrophes. Banned patterns (keep these three in sync: `ml_client.py`, `mobile/scripts/check-copy.mjs`, this file):

`not real`, `isn't real`, `wasn't real`, `aren't real`, `weren't real`, `imagin*`, `hallucinat*`, `delusion*`, `psychotic`, `psychosis`, `paranoi*`, `crazy`, `in your head`, `made it up`, `symptom*`

"In your head" is banned, but "inside your head" is allowed, because the patient is *asked* whether a voice seemed inside or outside their head. That's their own description, not Vera's judgement.
