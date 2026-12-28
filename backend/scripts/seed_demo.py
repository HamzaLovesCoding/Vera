"""Create SYNTHETIC demo personas with ~60 days of data.

    cd backend && python -m scripts.seed_demo

Everything created here is fake and flagged is_synthetic=True, and both UIs
label it "Synthetic demo data". Never present it as real patients.

Re-running deletes the previous synthetic accounts and recreates them. Real
(non-synthetic) accounts are never touched.

Built-in patterns, so the dashboard and insights have something to find:
- James:  more episodes on days after short sleep (< 6 h), and voices shift
          toward "commanding voice" in the last 3 weeks. Health + analysis on.
- Jordan: mostly "reading someone" at work; check-ins help a lot; busier last week.
- Sam:    evening voices, mostly "inside"; slowly improving over the 60 days.
- Taylor: steady for 6 weeks, then less sleep, fewer steps, more logged experiences and
          higher distress over the last 2 weeks, so "Changes from their usual" has something to show.
          We wrote that change into the data. It isn't based on a real person or a real relapse.
- Casey:  analysis and health OFF, and not yet connected to the clinician, so
          the invite-code flow can be shown live in the demo.

The demo passwords below are test values for this prototype only.
"""
from __future__ import annotations

import math
import random
from datetime import date, datetime, timedelta, timezone
from typing import Dict, List

import e2e_reference as e2e
import ml_mocks
from app.db import Base, SessionLocal, engine
from app.models import AccessGrant, AuditEvent, CheckIn, HealthDaily, JournalEntry, KeyEnvelope, User
from app.security import hash_password

DAYS = 60
# Picked from a search so each persona's built-in pattern shows in both the mock and the real insights service
# (and short sleep only for James). With ~60 days of data the real service's stricter test catches James's sleep
# pattern in only about two thirds of seeds, so changing this or the personas means re-checking the flags.
PERSONA_SEED = "v45"


def _local(day: date, hour: int, minute: int = 0) -> datetime:
    """A time in this computer's timezone, so "9 pm" looks like 9 pm in the demo. Converted to UTC here
    because SQLite drops the time zone and the app reads stored times as UTC."""
    return datetime(day.year, day.month, day.day, hour, minute).astimezone(timezone.utc)


CLINICIAN = {"email": "clinician@demo.vera.test", "name": "Dr. Riley Morgan (synthetic)", "password": "vera-demo-clinician"}
PATIENT_PASSWORD = "vera-demo-patient"

PERSONAS: List[Dict] = [
    {
        "key": "james", "seed": "alex", "name": "James (synthetic)", "analysis": True, "health": True, "connect": True,
        "rate": 0.3, "short_sleep_boost": 5.0, "sleep": (6.5, 1.4), "hours": (9, 23),
        "types": {"voice": 0.55, "misreading": 0.2, "vision": 0.15, "other": 0.1},
        "where": {"outside": 0.7, "inside": 0.2, "unsure": 0.1},
        "triggers": ["bus", "crowd", "alone", "coffee"], "checkin_rate": 0.75, "relief": 1.1, "trend": 0.0, "spike": False,
        # The real insights service counts any day with a reflection or check-in as an episode day, so the
        # short-sleep pattern only shows if ordinary days are mostly quiet, check-ins included.
        "quiet_checkin_rate": 0.15,
        "command_shift": True,
    },
    {
        "key": "jordan", "name": "Jordan (synthetic)", "analysis": True, "health": True, "connect": True,
        "rate": 0.5, "short_sleep_boost": 1.3, "sleep": (7.1, 0.9), "hours": (8, 19),
        "types": {"misreading": 0.6, "voice": 0.2, "vision": 0.05, "other": 0.15},
        "where": {"outside": 0.5, "inside": 0.2, "unsure": 0.3},
        "triggers": ["work", "meeting", "laugh"], "checkin_rate": 0.6, "relief": 1.8, "trend": 0.0, "spike": True,
    },
    {
        "key": "sam", "name": "Sam (synthetic)", "analysis": True, "health": True, "connect": True,
        "rate": 0.9, "short_sleep_boost": 1.4, "sleep": (7.0, 1.1), "hours": (18, 23),
        "types": {"voice": 0.75, "vision": 0.1, "misreading": 0.05, "other": 0.1},
        "where": {"inside": 0.65, "outside": 0.2, "unsure": 0.15},
        "triggers": ["night", "alone", "loud"], "checkin_rate": 0.7, "relief": 1.0, "trend": -0.6, "spike": False,
    },
    {
        "key": "casey", "name": "Casey (synthetic)", "analysis": False, "health": False, "connect": False,
        "rate": 0.35, "short_sleep_boost": 1.2, "sleep": (7.4, 0.8), "hours": (10, 21),
        "types": {"voice": 0.4, "misreading": 0.3, "vision": 0.1, "other": 0.2},
        "where": {"outside": 0.4, "inside": 0.4, "unsure": 0.2},
        "triggers": ["shop", "coffee"], "checkin_rate": 0.4, "relief": 1.2, "trend": 0.0, "spike": False,
    },
    # Last, so the shared coping stream gives the personas above the same data as before.
    {
        "key": "taylor", "name": "Taylor (synthetic)", "analysis": True, "health": True, "connect": True,
        "rate": 0.45, "short_sleep_boost": 1.2, "sleep": (7.6, 0.7), "hours": (9, 22),
        "types": {"voice": 0.6, "misreading": 0.2, "vision": 0.1, "other": 0.1},
        "where": {"outside": 0.5, "inside": 0.3, "unsure": 0.2},
        "triggers": ["alone", "crowd", "night"], "checkin_rate": 0.45, "relief": 1.2, "trend": 0.0, "spike": False,
        "change_last_days": 14,
    },
]

TRIGGER_PHRASES = {
    "bus": "I was on the bus",
    "crowd": "it was really busy and crowded",
    "alone": "I was home by myself",
    "coffee": "I'd had two coffees",
    "work": "I was at work",
    "meeting": "it was during a team meeting at the office",
    "laugh": "people nearby were laughing",
    "night": "it was late at night",
    "loud": "the neighbours had loud music on",
    "shop": "I was in the shop",
}

VOICE = [
    "I heard someone say my name, quiet but clear.",
    "There was a voice commenting on what I was doing.",
    "I heard whispering that sounded like it was about me.",
    "A voice kept repeating the same couple of words.",
]
# Used for James's theme shift. Kept free of risk language on purpose.
COMMANDING = [
    "A voice kept telling me to leave the room.",
    "The voice told me to stop talking to people.",
    "It was telling me to go home right now.",
]
MISREAD = [
    "Two people were talking and I was sure it was about me.",
    "Someone looked over and I thought they were angry with me.",
    "A coworker laughed and I took it the wrong way at first.",
]
VISION = [
    "I thought I saw someone standing in the corner, then it was the coat stand.",
    "I saw a shadow move past the doorway.",
    "For a second I saw a figure by the window.",
]
OTHER = [
    "Felt on edge most of the afternoon but nothing specific happened.",
    "Pretty calm day overall, just wanted to log it.",
    "Had a good chat with my sister, felt okay.",
]
WHERE = {
    "outside": "It sounded like it was outside my head.",
    "inside": "It felt more inside my head this time.",
    "unsure": "I couldn't tell if it was inside or outside.",
}
COPING = [
    "I did the breathing exercise and it eased off.",
    "I checked with the badge and that helped me settle.",
    "Music helped a bit.",
    "I went for a short walk.",
    "",
]
CHECKIN_SOURCES = ["none", "none", "none", "tv", "person_nearby", "next_room", "phone_speaker", "user", "unknown"]


def _pick(rng: random.Random, weights: Dict[str, float]) -> str:
    return rng.choices(list(weights), weights=list(weights.values()), k=1)[0]


def _poisson(rng: random.Random, lam: float) -> int:
    l, k, p = math.exp(-lam), 0, 1.0
    while True:
        p *= rng.random()
        if p <= l:
            return k
        k += 1


# Coping ideas the coach suggested over the last 4 weeks (the coach is newer than the journal). Built-in
# pattern for the dashboard's "What helped": slow breathing and humming help most, postponing least.
COPING_HELP = {"breathe_more": 0.75, "hum": 0.7, "grounding": 0.55, "music": 0.5, "postpone": 0.3}


def _coping_features(hour: int, people_nearby: bool, others_talking: bool) -> List[float]:
    # Same order and time buckets as the ML service's coach (reality_check/coach/context.py).
    bucket = "morning" if 5 <= hour < 12 else "afternoon" if 12 <= hour < 18 else "evening" if 18 <= hour < 23 else "night"
    return [1.0, float(bucket == "morning"), float(bucket == "evening"), float(bucket == "night"), 0.0, 0.0,
            float(people_nearby), float(others_talking), 0.0]


def _seed_coping(crng: random.Random, at: datetime, src: str) -> Dict:
    hour = at.astimezone().hour
    options = [k for k in COPING_HELP if k != "postpone" or 7 <= hour < 22]
    strategy = crng.choice(options)
    tried = crng.random() < 0.75
    rating = None
    if tried:
        u, p = crng.random(), COPING_HELP[strategy]
        rating = "helped" if u < p - 0.15 else "a_little" if u < p + 0.15 else "no"
    return {
        "strategy": strategy,
        "x": _coping_features(hour, src == "person_nearby", src not in ("none", "user")),
        "propensity": round(1 / len(options), 3),
        "hour": hour,
        "tried": tried,
        "rating": rating,
    }


def _clamp(x: float) -> int:
    return max(1, min(5, int(round(x))))


def _reflection(rng: random.Random, persona: Dict, kind: str, short_sleep: bool, progress: float = 0.0) -> str:
    body = rng.choice({"voice": VOICE, "misreading": MISREAD, "vision": VISION, "other": OTHER}[kind])
    if kind == "voice" and persona.get("command_shift") and progress > 0.62 and rng.random() < 0.7:
        body = rng.choice(COMMANDING)
    trig = rng.sample(persona["triggers"], k=min(len(persona["triggers"]), rng.choice([0, 1, 1, 2])))
    context = ", and ".join(TRIGGER_PHRASES[t] for t in trig)
    parts = [f"{context[0].upper()}{context[1:]}." if context else "", body]
    if kind == "voice":
        parts.append(WHERE[_pick(rng, persona["where"])])
    if short_sleep and rng.random() < 0.8:
        parts.append("I didn't sleep much last night.")
    parts.append(rng.choice(COPING))
    return " ".join(p for p in parts if p)


def _wipe_synthetic(db) -> None:
    for u in db.query(User).filter_by(is_synthetic=True).all():
        db.delete(u)
    db.commit()


def _make_user(db, email: str, name: str, role: str, password: str, persona: Dict = None):
    ident = e2e.new_identity()
    u = User(
        email=email,
        password_hash=hash_password(password),
        role=role,
        display_name=name,
        is_synthetic=True,
        **e2e.wrap_identity(ident, password),
    )
    if persona:
        u.analysis_enabled = persona["analysis"]
        u.health_sharing_enabled = persona["health"]
        u.journal_key_version = 1
    db.add(u)
    db.flush()
    return u, ident


def seed() -> None:
    crng = random.Random(20261205)  # its own stream, so adding coping didn't move the other seeded patterns
    Base.metadata.create_all(engine)
    db = SessionLocal()
    _wipe_synthetic(db)

    clinician, clin_ident = _make_user(db, CLINICIAN["email"], CLINICIAN["name"], "clinician", CLINICIAN["password"])
    today = date.today()
    now = datetime.now(timezone.utc)

    for persona in PERSONAS:
        # One stream per persona, so tuning one persona's numbers doesn't reshuffle the others' patterns.
        # James was called Alex; keeping that seed keeps the same data and flags.
        rng = random.Random(f"{PERSONA_SEED}-{persona.get('seed', persona['key'])}")
        email = f"{persona['key']}@demo.vera.test"
        patient, ident = _make_user(db, email, persona["name"], "patient", PATIENT_PASSWORD, persona)
        jk = e2e.new_journal_key()
        db.add(KeyEnvelope(patient_id=patient.id, recipient_id=patient.id, key_version=1, sealed_key=e2e.seal_key(jk, ident.public_key)))

        if persona["connect"]:
            approved = now - timedelta(days=DAYS + 2)
            db.add(AccessGrant(patient_id=patient.id, clinician_id=clinician.id, status="active", created_at=approved, approved_at=approved))
            db.add(KeyEnvelope(patient_id=patient.id, recipient_id=clinician.id, key_version=1, sealed_key=e2e.seal_key(jk, clin_ident.public_key)))
            db.add(AuditEvent(patient_id=patient.id, clinician_id=clinician.id, clinician_name=clinician.display_name, action="access_approved", resource="access", at=approved))
            for back in (45, 31, 17, 3):
                at = now - timedelta(days=back, hours=rng.randint(1, 6))
                for res in ("summary", "insights", "reflections"):
                    db.add(AuditEvent(patient_id=patient.id, clinician_id=clinician.id, clinician_name=clinician.display_name, action="viewed", resource=res, at=at))

        for i in range(DAYS, -1, -1):
            day = today - timedelta(days=i)
            changed = 0 < i <= persona.get("change_last_days", 0)
            sleep = max(3.0, min(10.0, rng.gauss(*persona["sleep"]) - (1.6 if changed else 0)))
            short = sleep < 6
            if persona["health"]:
                db.add(
                    HealthDaily(
                        patient_id=patient.id,
                        day=day,
                        is_synthetic=True,
                        metrics={
                            "sleep_hours": round(sleep, 2),
                            "resting_hr": round(rng.gauss(64 + (5 if short else 0), 3)),
                            "hrv_ms": round(rng.gauss(48 - (9 if short else 0), 6)),
                            "steps": max(300, int(rng.gauss(6500 - (1500 if short else 0) - (2000 if changed else 0), 2200))),
                            # As the phone sends it, so evening entries match the right day's sleep.
                            "utc_offset_min": int(_local(day, 12).astimezone().utcoffset().total_seconds() // 60),
                        },
                    )
                )

            progress = (DAYS - i) / DAYS  # 0 -> 1 across the window
            lam = persona["rate"] * (persona["short_sleep_boost"] if short else 1.0) * (1 + persona["trend"] * progress)
            if persona["spike"] and i < 7:
                lam *= 2.2
            if changed:
                lam *= 3
            n = _poisson(rng, max(lam, 0.05))

            for _ in range(n):
                kind = _pick(rng, persona["types"])
                text = _reflection(rng, persona, kind, short, progress)
                ex = ml_mocks.extract_journal(text)
                at = _local(day, rng.randint(*persona["hours"]), rng.randint(0, 59))
                if at > now:
                    at = now - timedelta(minutes=rng.randint(5, 120))
                distress = _clamp(rng.gauss(3.0 + (0.8 if short else 0) + (1.0 if changed else 0) - 0.8 * max(0, -persona["trend"]) * progress, 0.8))
                if kind == "other":
                    distress = min(distress, 2)
                fields = {
                    "type": kind,
                    "theme": ex.theme,
                    "distress": distress,
                    "triggers": ex.triggers,
                    "risk_flag": False,
                    "perceived_location": _pick(rng, persona["where"]) if kind == "voice" else None,
                    "extracted_by": "ml",
                }
                # Keep the "where" in the text and the field consistent.
                if kind == "voice":
                    for loc, sentence in WHERE.items():
                        if sentence in text:
                            fields["perceived_location"] = loc
                blob = e2e.encrypt_text(text, jk, patient.id, "entry", 1)
                db.add(
                    JournalEntry(
                        patient_id=patient.id, occurred_at=at, created_at=at, updated_at=at, fields=fields,
                        e2e_ciphertext=blob["ciphertext"], e2e_nonce=blob["nonce"], e2e_key_version=1, is_synthetic=True,
                    )
                )

            checkin_p = persona.get("quiet_checkin_rate", persona["checkin_rate"]) if n == 0 else persona["checkin_rate"] * (1 + 0.3 * n)
            if rng.random() < min(0.95, checkin_p):
                before = _clamp(rng.gauss(3.3 + (0.5 if short else 0), 0.9))
                after = _clamp(before - max(0.0, rng.gauss(persona["relief"], 0.7)))
                src = rng.choice(CHECKIN_SOURCES)
                at = _local(day, rng.randint(*persona["hours"]), rng.randint(0, 59))
                if at > now:
                    at = now - timedelta(minutes=rng.randint(5, 120))
                c = CheckIn(
                    patient_id=patient.id,
                    created_at=at,
                    is_synthetic=True,
                    data={
                        "distress_before": before,
                        "distress_after": after,
                        "speech_detected": src != "none",
                        "source_label": src,
                        "own_voice": src == "user",
                        "threat": None if src == "none" else ("unclear" if src == "unknown" else "none"),
                        "vision_confident": rng.random() > 0.2,
                        "grounding_completed": rng.random() < 0.55,
                    },
                )
                if at >= now - timedelta(days=28):
                    cp = _seed_coping(crng, at, src)
                    c.data = {**c.data, "coping": cp, "breathing_completed": cp["tried"] and cp["strategy"] == "breathe_more"}
                if src not in ("none", "unknown") and rng.random() < 0.15:
                    words = ml_mocks.analyze_audio({"tv": "tv", "person_nearby": "person_lunch", "next_room": "next_room", "phone_speaker": "phone_speaker", "user": "own_voice"}[src]).transcript
                    blob = e2e.encrypt_text(words, jk, patient.id, "checkin", 1)
                    c.e2e_ciphertext, c.e2e_nonce, c.e2e_key_version = blob["ciphertext"], blob["nonce"], 1
                db.add(c)
        db.commit()
        print(f"  {persona['name']:<22} {email}")

    db.close()
    print(f"\nClinician: {CLINICIAN['email']} / {CLINICIAN['password']}")
    print(f"Patients:  <name>@demo.vera.test / {PATIENT_PASSWORD}")
    print("All of this is SYNTHETIC demo data.")


if __name__ == "__main__":
    print("Seeding synthetic demo data…")
    seed()
