"""Synthetic demo data for Vera.  ALL OF IT IS MADE UP ("Synthetic demo data").

Run from the backend folder (after `alembic upgrade head`):

    python -m seed            # create the demo accounts (does nothing if they already exist)
    python -m seed --reset    # delete every synthetic account and create them again
    python -m seed --token maya.demo@vera.example   # print a bearer token to try routes in /docs

It creates 4 synthetic patients and 2 synthetic clinicians with about 60 days of check-ins,
reflections, distress ratings, triggers, themes and health days, with these patterns built in:

* Maya:   episodes and distress rise on days after short sleep (< 6 h); resting heart rate is higher.
* Jordan: triggers cluster around crowded places (stores, the train, the market).
* Sam:    has analysis turned OFF (the dashboard's insights panel shows that state).
* Alex:   Dr. Chen had access, viewed data, then Alex revoked it (audit log + "access refused"
          show), and Alex's journal key was rotated to version 2 afterwards.
* For everyone: the grounding exercise lowers distress afterwards.

It acts exactly like the real apps: every account gets an X25519 keypair and a journal key
(PyNaCl = libsodium), keys are derived from the demo password with the same Argon2id
parameters the apps use, reflection text is end-to-end encrypted with secretbox, journal keys
are sealed to the patient and to each linked clinician, and all writes go through the real API
(in-process, no server needed). Afterwards timestamps are moved into the past so the 60 days
look lived-in.

The demo keys are derived from public labels so a reseed recreates identical keys. They are
NOT secret, which is fine for synthetic accounts and never acceptable for real ones.
Phone numbers are fictional (+1-202-555-01xx). Nothing is ever texted or called.
"""

from __future__ import annotations

import argparse
import math
import random
import sys
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent))

DEMO_PASSWORD = "vera-demo-2026"
SEED_LABEL = "vera-seed-v1"
EMAIL_DOMAIN = "vera.example"  # a reserved domain: no real inbox exists
BANNED = ["not real", "isn't real", "wasn't real", "aren't real", "imagin", "hallucinat", "delusion", "psychotic",
          "crazy", "nothing there", "no one said", "nobody said", "you're fine", "calm down", "diagnos"]


# =============================================================================================
# Who
# =============================================================================================

@dataclass(frozen=True)
class Clinician:
    key: str
    name: str

    @property
    def email(self) -> str:
        return f"{self.key}.demo@{EMAIL_DOMAIN}"


@dataclass(frozen=True, eq=False)  # compared/hashed by identity (it holds dicts)
class Patient:
    key: str
    name: str
    friend: str
    contact: tuple[str, str, str]  # name, phone (fictional), preset message
    analysis: bool
    save_transcripts: bool
    short_sleep_rate: float
    rate_rested: float  # episodes per day after a rested night
    rate_short: float  # episodes per day after a short night
    hours: tuple[tuple[float, float, int], ...]  # (from hour, to hour, weight) when episodes happen
    checkin_weights: dict[str, int]
    reflection_types: dict[str, int]
    triggers: dict[str, float]  # chance each trigger is mentioned in a reflection
    crowded_day_rate: float = 0.0  # Jordan: days spent in crowded places
    recent_trend: float = 1.0  # multiplier for the last 14 days
    resting_hr: float = 62.0
    hrv: float = 45.0
    steps: int = 6500
    grounding_rate: float = 0.6

    @property
    def email(self) -> str:
        return f"{self.key}.demo@{EMAIL_DOMAIN}"


RIVERA = Clinician("rivera", "Dr. Lena Rivera (synthetic)")
CHEN = Clinician("chen", "Dr. Owen Chen (synthetic)")
CLINICIANS = (RIVERA, CHEN)

MAYA = Patient(
    key="maya", name="Maya Okafor (synthetic)", friend="Ada",
    contact=("Ada Okafor (synthetic, sister)", "+12025550101", "Hi, it's Maya. Could you call me when you get a moment?"),
    analysis=True, save_transcripts=True, short_sleep_rate=0.33, rate_rested=0.9, rate_short=2.7,
    hours=((8, 16, 3), (16, 23.5, 7)),
    checkin_weights={"tv_weather": 4, "tv_tense": 2, "next_room": 3, "next_room_unclear": 2, "phone_speaker": 2,
                     "quiet_room": 3, "own_voice": 1, "radio": 1, "low_light": 1, "unclear_speech": 1},
    reflection_types={"voice": 5, "misreading": 2, "vision": 1, "other": 2},
    triggers={"short sleep": 0.05, "caffeine": 0.2, "work stress": 0.25, "loud noise": 0.1},
    resting_hr=63, hrv=46, steps=6200,
)
JORDAN = Patient(
    key="jordan", name="Jordan Reyes (synthetic)", friend="Robin",
    contact=("Robin Reyes (synthetic, brother)", "+12025550102", "Hey, it's Jordan. Can you give me a call?"),
    analysis=True, save_transcripts=False, short_sleep_rate=0.15, rate_rested=0.8, rate_short=1.3,
    hours=((7.5, 9.5, 4), (11.5, 14, 2), (16.5, 19.5, 5), (19.5, 22.5, 2)),
    checkin_weights={"person_other": 4, "person_lunch": 2, "person_tense": 1, "tv_weather": 2, "quiet_room": 2,
                     "next_room": 1, "models_disagree": 1, "blurry": 1, "radio": 1},
    reflection_types={"misreading": 4, "voice": 3, "vision": 1, "other": 2},
    triggers={"crowded places": 0.25, "public transit": 0.2, "loud noise": 0.15, "work stress": 0.15, "caffeine": 0.05},
    crowded_day_rate=0.4, resting_hr=58, hrv=55, steps=8800,
)
SAM = Patient(
    key="sam", name="Sam Lindqvist (synthetic)", friend="Jo",
    contact=("Jo Lindqvist (synthetic, partner)", "+12025550103", "It's Sam. I'd like to talk, can you call?"),
    analysis=False, save_transcripts=False, short_sleep_rate=0.2, rate_rested=1.1, rate_short=1.7,
    hours=((9, 13, 2), (13, 18, 3), (18, 23, 4)),
    checkin_weights={"quiet_room": 4, "own_voice": 2, "tv_weather": 2, "radio": 2, "next_room": 1, "phone_speaker": 1},
    reflection_types={"other": 4, "voice": 2, "vision": 1, "misreading": 1},
    triggers={"family stress": 0.3, "social media": 0.3, "being alone at night": 0.2, "skipped medication": 0.05},
    resting_hr=66, hrv=38, steps=5100,
)
ALEX = Patient(
    key="alex", name="Alex Moreau (synthetic)", friend="Kai",
    contact=("Kai Moreau (synthetic, friend)", "+12025550104", "Hi, it's Alex. Could you call me back?"),
    analysis=True, save_transcripts=False, short_sleep_rate=0.2, rate_rested=1.1, rate_short=1.8,
    hours=((10, 17, 2), (17, 21, 3), (21, 24, 4)),
    checkin_weights={"next_room": 2, "phone_speaker": 2, "tv_tense": 1, "quiet_room": 3, "low_light": 1,
                     "person_other": 1, "models_disagree": 1},
    reflection_types={"vision": 3, "voice": 3, "misreading": 2, "other": 2},
    triggers={"being alone at night": 0.35, "conflict": 0.25, "walking alone at night": 0.2, "social media": 0.1},
    recent_trend=0.55, resting_hr=61, hrv=50, steps=7000,
)
PATIENTS = (MAYA, JORDAN, SAM, ALEX)
ALL_EMAILS = tuple(x.email for x in (*PATIENTS, *CLINICIANS))

# Story (days before today). Each visit = the clinician opening the patient in the dashboard.
LINKS = [  # (patient, clinician, requested day, approved day)
    (ALEX, CHEN, -53, -52),
    (MAYA, RIVERA, -48, -48),
    (ALEX, RIVERA, -45, -44),
    (JORDAN, RIVERA, -41, -40),
    (SAM, CHEN, -36, -35),
]
VISITS = {
    (MAYA, RIVERA): [-46, -39, -33, -26, -19, -12, -5, -1],
    (JORDAN, RIVERA): [-38, -31, -24, -17, -10, -3],
    (ALEX, RIVERA): [-42, -34, -26, -18, -9, -2],
    (SAM, CHEN): [-33, -26, -19, -12, -4],
    (ALEX, CHEN): [-47, -40, -33, -26, -19],
}
ALEX_REVOKES_CHEN_DAY = -12  # then rotates the journal key to v2
CHEN_REFUSED_DAY = -11  # Dr. Chen opens Alex again and is refused
MAYA_PENDING_CHEN_DAY = -1  # Dr. Chen asks Maya for access; Maya hasn't answered yet
MAYA_RISK_DAY = -20


# =============================================================================================
# Words (first person, synthetic). They follow the language rule like every UI string.
# =============================================================================================

WHERE = ["at the bus stop", "in the grocery store", "at work", "in the hallway", "on the train", "at home",
         "in the parking lot", "at the pharmacy"]
CROWDED_WHERE = ["in the packed grocery store", "on the crowded train", "at the busy market", "in the mall",
                 "at the station at rush hour", "in a full waiting room"]
OPENINGS = {
    "voice": ["I heard what sounded like someone saying my name {where}.",
              "There was muttering that seemed to come through the wall.",
              "A voice {where} sounded like it was talking to me.",
              "I woke up to what sounded like whispering.",
              "It sounded like someone called out to me {where}."],
    "vision": ["I noticed a shape at the edge of my vision {where}.",
               "It looked like someone was standing {where}, but I couldn't make them out.",
               "Out of the corner of my eye something moved {where}.",
               "I kept seeing a figure by the window after dark."],
    "misreading": ["I felt sure the people next to me {where} were talking about me.",
                   "Someone laughed right after I walked in {where} and I thought it was about me.",
                   "It felt like people {where} were staring at me.",
                   "I thought a message from a coworker meant they were upset with me."],
    "other": ["A steady day overall.", "I felt tense this afternoon without anything specific happening.",
              "Long day and I'm tired.", "Quiet evening at home.", "Mixed day, some good moments."],
}
TRIGGER_LINES = {
    "crowded places": "It was really crowded.",
    "public transit": "The train was packed.",
    "loud noise": "It was very loud around me.",
    "short sleep": "I only slept about {hours} hours last night.",
    "caffeine": "I had a lot of coffee today.",
    "work stress": "Work was stressful.",
    "family stress": "Things were tense with family.",
    "social media": "I spent a long time scrolling on my phone.",
    "being alone at night": "I was home alone late.",
    "walking alone at night": "I was walking home alone after dark.",
    "conflict": "I had an argument earlier.",
    "skipped medication": "I missed my evening dose.",
}
COPING = ["I pressed the badge to check what it picked up, and that helped me settle.",
          "I did the 5-4-3-2-1 grounding exercise and felt steadier after a few minutes.",
          "I texted {friend} and we talked for a bit.",
          "I put on music and made tea.",
          "I wrote it down here and went for a short walk.",
          "I took some slow breaths and it eased."]
THEMES = {
    "voice": ["hearing my name", "voices through the wall", "being talked to", "whispering at night"],
    "vision": ["shapes at the edge of vision", "someone in the room", "being followed"],
    "misreading": ["being talked about", "being watched", "people laughing"],
    "other": ["steady day", "everyday stress", "tiredness"],
}
RISK_TEXT = ("Rough night. For a while I felt like I don't want to be here anymore. I called {friend} and we "
             "talked until it eased. I want to bring this up at my next appointment.")


def _language_check() -> None:
    texts = [*WHERE, *CROWDED_WHERE, *TRIGGER_LINES.values(), *COPING, RISK_TEXT,
             *(t for v in OPENINGS.values() for t in v), *(t for v in THEMES.values() for t in v),
             *(p.name for p in PATIENTS), *(c.name for c in CLINICIANS), *(p.contact[2] for p in PATIENTS)]
    for t in texts:
        low = t.lower().replace("’", "'")
        hit = [b for b in BANNED if b in low]
        if hit:
            raise AssertionError(f"seed text breaks the language rule ({hit}): {t}")


# =============================================================================================
# What happened (generated deterministically, relative to today)
# =============================================================================================

@dataclass
class Plan:
    health: list[dict] = field(default_factory=list)
    checkins: list[tuple[datetime, dict, str | None]] = field(default_factory=list)  # (when, body, transcript)
    reflections: list[tuple[datetime, dict, str]] = field(default_factory=list)  # (when, body, text)


def _poisson(rng: random.Random, lam: float) -> int:
    limit, k, prod = math.exp(-lam), 0, 1.0
    while True:
        prod *= rng.random()
        if prod <= limit:
            return k
        k += 1


def _when(rng: random.Random, day: date, zone: ZoneInfo, hours) -> datetime:
    start, end, _ = rng.choices(hours, weights=[h[2] for h in hours], k=1)[0]
    minutes = rng.uniform(start * 60, min(end * 60, 24 * 60 - 1))
    return datetime.combine(day, time.min, tzinfo=zone) + timedelta(minutes=minutes)


def _text(rng: random.Random, p: Patient, entry_type: str, triggers: list[str], sleep_minutes: int | None) -> str:
    where = rng.choice(CROWDED_WHERE if "crowded places" in triggers else WHERE)
    parts = [rng.choice(OPENINGS[entry_type]).format(where=where)]
    for t in triggers:
        parts.append(TRIGGER_LINES[t].format(hours=round((sleep_minutes or 300) / 60)))
    parts.append(rng.choice(COPING).format(friend=p.friend))
    return " ".join(parts)


def _theme(rng: random.Random, entry_type: str, triggers: list[str]) -> str:
    if "crowded places" in triggers and rng.random() < 0.7:
        return "crowds"
    if "short sleep" in triggers and entry_type == "other":
        return "sleep"
    return rng.choice(THEMES[entry_type])


def make_plan(p: Patient, days: list[date], zone: ZoneInfo, now: datetime) -> Plan:
    import ml_client  # mock tables = the shapes the app gets back from /checkins/analyze

    rng = random.Random(f"{SEED_LABEL}:{p.key}")
    plan = Plan()
    for i, day in enumerate(days):
        short = rng.random() < p.short_sleep_rate
        crowded = rng.random() < p.crowded_day_rate
        sleep = rng.randint(245, 345) if short else rng.randint(385, 505)
        no_watch = rng.random() < 0.04
        plan.health.append({
            "date": day.isoformat(),
            "sleep_minutes": None if no_watch else sleep,
            "resting_hr": None if no_watch else round(p.resting_hr + (5.5 if short else 0) + rng.uniform(-2, 2), 1),
            "hrv_ms": None if no_watch else round(p.hrv - (9 if short else 0) + rng.uniform(-4, 4), 1),
            "steps": rng.randint(int(p.steps * 0.6), int(p.steps * 1.3)) + (3500 if crowded else 0),
        })
        rate = (p.rate_short if short else p.rate_rested) * (2.4 if crowded else 1.0)
        if len(days) - i <= 14:
            rate *= p.recent_trend
        for _ in range(_poisson(rng, rate)):
            at = _when(rng, day, zone, p.hours)
            if at > now - timedelta(minutes=20):
                continue
            base = min(5, max(1, rng.choice([2, 3, 3, 4]) + (1 if short else 0) + (1 if crowded else 0)))
            if rng.random() < 0.65:  # a badge check-in
                scenario = rng.choices(list(p.checkin_weights), weights=list(p.checkin_weights.values()), k=1)[0]
                if crowded and p.crowded_day_rate and rng.random() < 0.6:
                    scenario = rng.choice(["person_other", "person_lunch", "person_tense"])
                s = ml_client.CHECKIN_SCENARIOS[scenario]
                audio = ml_client.AUDIO_MOCKS[s["audio"]]
                ctx = ml_client.CONTEXT_MOCKS.get(s["audio"]) if audio["speech_detected"] and not audio["own_voice"] else None
                photo = rng.random() < 0.5 or scenario in ("low_light", "models_disagree", "blurry")
                vision = ml_client.VISION_MOCKS[s["vision"]] if photo else None
                grounded = rng.random() < p.grounding_rate
                after = max(1, base - (rng.choice([1, 1, 2, 2, 3]) if grounded else rng.choice([0, 0, 1])))
                conf = audio["confidence"] + rng.uniform(-0.03, 0.03)
                body = {
                    "started_at": at.isoformat(), "source": rng.choices(["badge", "app", "simulator"], [80, 15, 5])[0],
                    "distress_before": base, "distress_after": None if rng.random() < 0.08 else after,
                    "speech_detected": audio["speech_detected"], "source_label": audio["source_label"],
                    "own_voice": audio["own_voice"], "threat": ctx["threat"] if ctx else None,
                    "directed_at_user": ctx["directed_at_user"] if ctx else None,
                    "audio_confidence": round(min(0.99, max(0.05, conf)), 2),
                    "vision_confidence": vision["confidence"] if vision else None,
                    "vision_models_agree": vision["models_agree"] if vision else None,
                    "grounding_completed": grounded,
                }
                transcript = audio["transcript"] if (p.save_transcripts and ctx) else None
                plan.checkins.append((at, body, transcript))
                if rng.random() > 0.35:
                    continue
                at = at + timedelta(minutes=rng.randint(10, 80))  # a reflection afterwards
                if at > now - timedelta(minutes=5):
                    continue
            entry_type = rng.choices(list(p.reflection_types), weights=list(p.reflection_types.values()), k=1)[0]
            chances = dict(p.triggers)
            if short:
                chances["short sleep"] = 0.8
            if crowded:
                chances["crowded places"] = 0.85
                chances["public transit"] = max(chances.get("public transit", 0), 0.4)
            triggers = [t for t, chance in chances.items() if rng.random() < chance][:4]
            if entry_type == "voice" and short and p is MAYA and "short sleep" not in triggers:
                triggers.insert(0, "short sleep")
            text = _text(rng, p, entry_type, triggers, sleep)
            body = {
                "recorded_at": at.isoformat(), "type": entry_type, "theme": _theme(rng, entry_type, triggers),
                "distress_before": base, "distress_after": None if rng.random() < 0.2 else max(1, base - rng.choice([0, 1, 1, 2])),
                "extracted_distress": min(5, max(1, base + rng.choice([-1, 0, 0, 1]))),
                "triggers": triggers,
                "voice_location": rng.choice(["outside", "inside", "unsure"]) if entry_type == "voice" else None,
                "risk_flag": False,
            }
            plan.reflections.append((at, body, text))

        if p is MAYA and i == len(days) - 1 + MAYA_RISK_DAY:  # one safety-flagged reflection
            at = datetime.combine(day, time(23, 10), tzinfo=zone)
            body = {"recorded_at": at.isoformat(), "type": "other", "theme": "hopelessness", "distress_before": 5,
                    "distress_after": 3, "extracted_distress": 5, "triggers": ["short sleep"], "voice_location": None,
                    "risk_flag": True}
            plan.reflections.append((at, body, RISK_TEXT.format(friend=p.friend)))
    plan.checkins.sort(key=lambda x: x[0])
    plan.reflections.sort(key=lambda x: x[0])
    return plan


# =============================================================================================
# Doing it through the API, like the apps
# =============================================================================================

class SeedError(RuntimeError):
    pass


class Api:
    def __init__(self, client):
        self.client = client

    def call(self, method: str, path: str, token: str | None = None, expect=(200, 201, 204), **kw):
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        r = self.client.request(method, "/api/v1" + path, headers=headers, **kw)
        if r.status_code not in expect:
            raise SeedError(f"{method} {path} -> HTTP {r.status_code}: {r.text[:300]}")
        return r.json() if r.content else None


@dataclass
class Account:
    email: str
    name: str
    role: str
    identity: object
    token: str
    id: str
    journal_keys: dict[int, bytes] = field(default_factory=dict)


def _label(email: str) -> str:
    return f"{SEED_LABEL}:{email}"


def register(api: Api, engine, email: str, name: str, role: str, created_at: datetime) -> Account:
    from sqlalchemy import update

    from app.models import User
    from client_crypto import ClientIdentity

    ident = ClientIdentity.create(email, DEMO_PASSWORD, deterministic_label=_label(email))
    out = api.call("POST", "/auth/register", json=ident.register_body(role, name))
    with engine.begin() as conn:
        conn.execute(update(User).where(User.id == out["user"]["id"]).values(is_synthetic=True, created_at=created_at))
    return Account(email, name, role, ident, out["access_token"], out["user"]["id"])


class Clock:
    """Moves audit entries written by the next API call(s) to a moment in the past."""

    def __init__(self, engine):
        self.engine = engine

    def backdate(self, when: datetime, fn, *, clinician_id: str):
        from sqlalchemy import text

        from app.timeutil import utcnow

        marker = utcnow()
        result = fn()
        with self.engine.begin() as conn:
            conn.execute(text("UPDATE audit_log SET at = :when + (at - :marker) WHERE clinician_id = :cid AND at >= :marker"),
                         {"when": when, "marker": marker, "cid": clinician_id})
        return result


def build(api: Api, engine, *, days: int, out) -> dict[str, Account]:
    from sqlalchemy import text

    from app.config import get_settings
    from app.timeutil import utcnow
    from client_crypto import decrypt_text, deterministic_journal_key, fingerprint, seal, unseal

    zone = ZoneInfo(get_settings().default_timezone)
    now = utcnow()
    today = now.astimezone(zone).date()
    day_list = [today - timedelta(days=days - 1 - i) for i in range(days)]
    clock = Clock(engine)

    def at(day_offset: int, hour: float) -> datetime:
        return datetime.combine(today + timedelta(days=day_offset), time.min, tzinfo=zone) + timedelta(hours=hour)

    created = now - timedelta(days=days + 2)
    accounts = {c.key: register(api, engine, c.email, c.name, "clinician", created) for c in CLINICIANS}
    for p in PATIENTS:
        accounts[p.key] = register(api, engine, p.email, p.name, "patient", created)
    print(f"  registered {len(accounts)} synthetic accounts", file=out)

    plans = {p.key: make_plan(p, day_list, zone, now) for p in PATIENTS}
    revoke_at = at(ALEX_REVOKES_CHEN_DAY, 20.5)

    for p in PATIENTS:
        acc = accounts[p.key]
        api.call("PATCH", "/me/settings", acc.token, json={
            "analysis_enabled": p.analysis, "save_context_transcripts": p.save_transcripts,
            "health_sharing_enabled": True, "haptics": True, "earbud_audio": p is JORDAN})
        name, phone, message = p.contact
        api.call("PUT", "/safety/contact", acc.token, json={"name": name, "phone_e164": phone, "preset_message": message})
        jk1 = deterministic_journal_key(_label(p.email), 1)
        api.call("POST", "/keys/journal", acc.token, json={"key_version": 1, "grants": [
            {"recipient_user_id": acc.id, "sealed_key": seal(jk1, acc.identity.public_key)}]})
        acc.journal_keys[1] = jk1
        api.call("POST", "/health/daily", acc.token, json={"days": plans[p.key].health})
        cutoff = revoke_at if p is ALEX else None
        _post_entries(api, acc, plans[p.key], version=1, before=cutoff)
        print(f"  {p.name}: {len(plans[p.key].checkins)} check-ins, {len(plans[p.key].reflections)} reflections, "
              f"{len(plans[p.key].health)} health days", file=out)

    def link(p: Patient, c: Clinician, requested: int, approved: int):
        pa, ca = accounts[p.key], accounts[c.key]
        code = clock.backdate(at(requested, 9.25), lambda: api.call("POST", "/sharing/invites", pa.token)["code"],
                              clinician_id=ca.id)
        clock.backdate(at(requested, 10.1), lambda: api.call("POST", "/clinician/access-requests", ca.token,
                                                             json={"code": code}), clinician_id=ca.id)
        req = next(r for r in api.call("GET", "/sharing/requests", pa.token) if r["clinician"]["user_id"] == ca.id)
        if req["clinician"]["fingerprint"] != fingerprint(ca.identity.public_key):  # what the patient compares
            raise SeedError(f"fingerprint mismatch for {c.name}")
        grants = [{"key_version": v, "sealed_key": seal(k, req["clinician"]["public_key"])}
                  for v, k in sorted(pa.journal_keys.items())]
        clock.backdate(at(approved, 18.4), lambda: api.call("POST", f"/sharing/requests/{req['id']}/approve", pa.token,
                                                            json={"grants": grants}), clinician_id=ca.id)
        with engine.begin() as conn:
            conn.execute(text("UPDATE care_links SET requested_at = :r, approved_at = :a WHERE id = :id"),
                         {"r": at(requested, 10.1), "a": at(approved, 18.4), "id": req["id"]})
            conn.execute(text("UPDATE invites SET created_at = :r, used_at = :u, expires_at = :e "
                              "WHERE patient_id = :pid AND used_at IS NOT NULL AND created_at > :r"),
                         {"r": at(requested, 9.25), "u": at(requested, 10.1), "e": at(requested + 1, 9.25), "pid": pa.id})

    def visit(p: Patient, c: Clinician, day: int, *, check_text: bool = False):
        pa, ca = accounts[p.key], accounts[c.key]
        base = f"/clinician/patients/{pa.id}"
        hour = 9 + (sum(map(ord, p.key + c.key)) + day) % 8 + 0.3  # stable across runs (unlike hash())
        when = at(day, hour)
        # Like the dashboard: the reflections for the 60 days on screen (as they stood at the visit).
        window = {"from": (when.date() - timedelta(days=59)).isoformat(), "to": when.isoformat()}

        def reads():
            api.call("GET", f"{base}/summary?days=60", ca.token)
            api.call("GET", f"{base}/insights", ca.token)
            keys = api.call("GET", f"{base}/keys", ca.token)
            rows = api.call("GET", f"{base}/reflections", ca.token, params=window)
            if check_text:  # the clinician really can read the E2E text, every key version
                jks = {g["key_version"]: unseal(g["sealed_key"], ca.identity.private_key) for g in keys}
                versions = {r["key_version"] for r in rows}
                if not versions <= set(jks):
                    raise SeedError(f"{c.name} is missing journal keys {versions - set(jks)} for {p.name}")
                for r in rows:
                    decrypt_text(jks[r["key_version"]], r["text_ciphertext"])

        clock.backdate(when, reads, clinician_id=ca.id)

    for p, c, requested, approved in LINKS:
        link(p, c, requested, approved)
    print("  linked: " + ", ".join(f"{p.key}->{c.key}" for p, c, *_ in LINKS), file=out)

    # Dr. Chen's visits to Alex, then Alex revokes, rotates the journal key and Dr. Chen is refused.
    for day in VISITS[(ALEX, CHEN)]:
        visit(ALEX, CHEN, day)
    alex, chen = accounts["alex"], accounts["chen"]
    clock.backdate(revoke_at, lambda: api.call("DELETE", f"/sharing/clinicians/{chen.id}", alex.token), clinician_id=chen.id)
    with engine.begin() as conn:
        conn.execute(text("UPDATE care_links SET revoked_at = :t WHERE patient_id = :p AND clinician_id = :c AND status = 'revoked'"),
                     {"t": revoke_at, "p": alex.id, "c": chen.id})
    jk2 = deterministic_journal_key(_label(ALEX.email), 2)
    recipients = api.call("GET", "/keys/recipients", alex.token)
    if {r["user_id"] for r in recipients} != {alex.id, accounts["rivera"].id}:
        raise SeedError("unexpected recipients for Alex's key rotation")
    api.call("POST", "/keys/journal", alex.token, json={"key_version": 2, "grants": [
        {"recipient_user_id": r["user_id"], "sealed_key": seal(jk2, r["public_key"])} for r in recipients]})
    alex.journal_keys[2] = jk2
    _post_entries(api, alex, plans["alex"], version=2, after=revoke_at)
    clock.backdate(at(CHEN_REFUSED_DAY, 11.2),
                   lambda: api.call("GET", f"/clinician/patients/{alex.id}/summary", chen.token, expect=(403,)),
                   clinician_id=chen.id)
    print("  alex revoked chen, rotated the journal key to v2; chen's next try was refused", file=out)

    for (p, c), visit_days in VISITS.items():
        if (p, c) == (ALEX, CHEN):
            continue
        for day in visit_days:
            visit(p, c, day, check_text=(day == visit_days[-1]))

    # Dr. Chen asks Maya for access (pending, so the approve screen can be demoed).
    maya = accounts["maya"]
    code = clock.backdate(at(MAYA_PENDING_CHEN_DAY, 15.0), lambda: api.call("POST", "/sharing/invites", maya.token)["code"],
                          clinician_id=chen.id)
    clock.backdate(at(MAYA_PENDING_CHEN_DAY, 15.2), lambda: api.call("POST", "/clinician/access-requests", chen.token,
                                                                     json={"code": code}), clinician_id=chen.id)
    with engine.begin() as conn:
        conn.execute(text("UPDATE care_links SET requested_at = :t WHERE patient_id = :p AND clinician_id = :c AND status = 'pending'"),
                     {"t": at(MAYA_PENDING_CHEN_DAY, 15.2), "p": maya.id, "c": chen.id})
        ids = [a.id for a in accounts.values()]
        conn.execute(text("UPDATE checkins SET created_at = started_at, updated_at = started_at + interval '4 minutes' "
                          "WHERE patient_id = ANY(CAST(:ids AS uuid[]))"), {"ids": ids})
        conn.execute(text("UPDATE reflections SET created_at = recorded_at WHERE patient_id = ANY(CAST(:ids AS uuid[]))"),
                     {"ids": ids})
    return accounts


def _post_entries(api: Api, acc: Account, plan: Plan, *, version: int, before: datetime | None = None,
                  after: datetime | None = None) -> None:
    from client_crypto import encrypt_text

    def keep(when: datetime) -> bool:
        return (before is None or when < before) and (after is None or when >= after)

    jk = acc.journal_keys[version]
    for when, body, transcript in plan.checkins:
        if keep(when):
            extra = {"transcript_ciphertext": encrypt_text(jk, transcript), "key_version": version} if transcript else {}
            api.call("POST", "/checkins", acc.token, json={**body, **extra})
    for when, body, text_ in plan.reflections:
        if keep(when):
            api.call("POST", "/reflections", acc.token,
                     json={**body, "text_ciphertext": encrypt_text(jk, text_), "key_version": version})


# =============================================================================================
# Reset, verify, report
# =============================================================================================

def existing_demo_accounts(engine) -> dict[str, bool]:
    """email -> is_synthetic, for the demo emails that exist."""
    from sqlalchemy import select

    from app.models import User
    from app.security import email_lookup_hash

    lookups = {email_lookup_hash(e): e for e in ALL_EMAILS}
    with engine.connect() as conn:
        rows = conn.execute(select(User.email_lookup, User.is_synthetic).where(User.email_lookup.in_(list(lookups)))).all()
    return {lookups[r.email_lookup]: r.is_synthetic for r in rows}


def reset(engine, out) -> int:
    """Delete every synthetic account (and all its data). Real accounts are never touched."""
    from sqlalchemy import select

    from app.db import get_sessionmaker
    from app.models import User
    from app.services.deletion import delete_user_rows

    with get_sessionmaker()() as db:
        # Only ids and roles: no encrypted column is read, so this works even if the rows were
        # written with an older DATA_ENCRYPTION_KEY.
        users = db.execute(select(User.id, User.role).where(User.is_synthetic.is_(True))).all()
        for uid, role in sorted(users, key=lambda r: r.role != "patient"):  # patients first
            delete_user_rows(db, uid, role)
    print(f"  removed {len(users)} synthetic accounts and all their data", file=out)
    return len(users)


def fresh_invite(api: Api, engine, token: str, patient_id: str) -> dict:
    from sqlalchemy import text

    with engine.begin() as conn:  # only one open code at a time, so every run leaves the same shape
        conn.execute(text("DELETE FROM invites WHERE patient_id = :p AND used_at IS NULL"), {"p": patient_id})
    return api.call("POST", "/sharing/invites", token)


def login(api: Api, email: str) -> Account:
    """Sign in exactly like a new device: params -> Argon2id -> login -> unlock the private key."""
    from client_crypto import ClientIdentity, derive_keys, unb64

    params = api.call("GET", "/auth/params", params={"email": email})
    _, auth_key = derive_keys(DEMO_PASSWORD, unb64(params["kdf_salt"]), params["opslimit"], params["memlimit"])
    body = api.call("POST", "/auth/login", json={"email": email, "password_auth_key": auth_key})
    ident = ClientIdentity.from_login(email, DEMO_PASSWORD, body["kdf_salt"], body["encrypted_private_key"],
                                      params["opslimit"], params["memlimit"])
    if ident.public_key != body["public_key"]:
        raise SeedError(f"{email}: unlocked key doesn't match the stored public key")
    user = body["user"]
    if not user["is_synthetic"]:
        raise SeedError(f"{email} is not marked synthetic")
    return Account(email, user["display_name"], user["role"], ident, body["access_token"], user["id"])


def verify(api: Api) -> dict[str, Account]:
    """Every demo login works and every patient can read their own E2E text (no clinician reads,
    so the audit logs stay as seeded)."""
    from client_crypto import decrypt_text, unseal

    accounts = {}
    for p in PATIENTS:
        acc = login(api, p.email)
        keys = {g["key_version"]: unseal(g["sealed_key"], acc.identity.private_key)
                for g in api.call("GET", "/keys/journal", acc.token)}
        rows = api.call("GET", "/reflections?limit=2000", acc.token)
        if not rows:
            raise SeedError(f"{p.name} has no reflections")
        for r in rows:
            decrypt_text(keys[r["key_version"]], r["text_ciphertext"])
        accounts[p.key] = acc
    for c in CLINICIANS:
        accounts[c.key] = login(api, c.email)
    status = {(r["patient"]["display_name"], r["status"])
              for r in api.call("GET", "/clinician/access-requests", accounts["chen"].token)}
    expected = {(ALEX.name, "revoked"), (SAM.name, "active"), (MAYA.name, "pending")}
    if status != expected:
        raise SeedError(f"Dr. Chen's links are {status}, expected {expected}")
    return accounts


def report(out, invite: dict) -> None:
    print(f"""
Synthetic demo data is ready. Every account below is fictional (is_synthetic=true; both apps
show a "Synthetic demo data" banner). The password for ALL of them is:  {DEMO_PASSWORD}

  Patients (mobile app)
    {MAYA.email:<28} {MAYA.name:<27} short sleep -> more episodes; analysis on; transcripts saved;
    {'':<28} {'':<27} shares with Dr. Rivera; Dr. Chen's request is waiting for approval
    {JORDAN.email:<28} {JORDAN.name:<27} triggers cluster around crowded places; shares with Dr. Rivera
    {SAM.email:<28} {SAM.name:<27} analysis turned OFF; shares with Dr. Chen
    {ALEX.email:<28} {ALEX.name:<27} revoked Dr. Chen (see the audit log); journal key rotated to v2;
    {'':<28} {'':<27} shares with Dr. Rivera

  Clinicians (dashboard)
    {RIVERA.email:<28} {RIVERA.name:<27} sees Maya, Jordan, Alex
    {CHEN.email:<28} {CHEN.name:<27} sees Sam; Alex revoked access; Maya's approval pending

  Fresh invite code from Jordan (single use, expires {invite['expires_at'][:16].replace('T', ' ')} UTC): {invite['code']}
  (Sign in to the dashboard as Dr. Chen and enter it to demo the request -> approve flow.)

Trusted contacts use fictional +1-202-555-01xx numbers. Nothing is ever texted or called.""", file=out)


def main(argv: list[str] | None = None, out=None) -> int:
    out = out or sys.stdout
    parser = argparse.ArgumentParser(prog="python -m seed", description="Create Vera's SYNTHETIC demo accounts and data.")
    parser.add_argument("--reset", action="store_true", help="delete every synthetic account first, then create them again")
    parser.add_argument("--days", type=int, default=60, help="days of history to create (14-120, default 60)")
    parser.add_argument("--token", metavar="EMAIL",
                        help="don't seed: sign in as this demo account and print a bearer token (for /docs)")
    args = parser.parse_args(argv)
    if not 14 <= args.days <= 120:
        parser.error("--days must be between 14 and 120")
    _language_check()

    import warnings
    warnings.filterwarnings("ignore", message="Using `httpx` with `starlette.testclient` is deprecated")
    from fastapi.testclient import TestClient

    import ml_client
    from app.db import get_engine
    from app.main import app

    ml_client.configure(use_mock=True, mock_seed=SEED_LABEL)  # the seed never needs a real ML service
    engine = get_engine()
    if args.token:
        if args.token not in ALL_EMAILS:
            parser.error(f"--token works for the demo accounts only: {', '.join(ALL_EMAILS)}")
        with TestClient(app) as client:
            acc = login(Api(client), args.token)
        print(acc.token, file=out)
        return 0
    print(f"Seeding database '{engine.url.database}' with SYNTHETIC demo data...", file=out)
    with TestClient(app, base_url="http://seed.localhost") as client:
        api = Api(client)
        if args.reset:
            reset(engine, out)
        found = existing_demo_accounts(engine)
        if any(not synthetic for synthetic in found.values()):
            taken = [e for e, synthetic in found.items() if not synthetic]
            print(f"ERROR: {', '.join(taken)} exist but are not synthetic accounts. Delete them first.", file=out)
            return 2
        if found and set(found) != set(ALL_EMAILS):
            print("ERROR: only some demo accounts exist. Run `python -m seed --reset` to recreate them.", file=out)
            return 2
        if found:
            print("  demo accounts already exist; keeping their data (use --reset to recreate)", file=out)
        else:
            build(api, engine, days=args.days, out=out)
        accounts = verify(api)
        print("  verified: all 6 demo logins work and every patient's journal decrypts", file=out)
        invite = fresh_invite(api, engine, accounts["jordan"].token, accounts["jordan"].id)
    report(out, invite)
    return 0


if __name__ == "__main__":
    sys.exit(main())
