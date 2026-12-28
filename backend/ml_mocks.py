"""Realistic mock ML responses, used when USE_MOCK_ML=true.

Every UI state should be reachable from here: no speech, clear speech from a
TV / person / next room, the user's own voice, unclear audio, low-confidence
vision, models disagreeing, and risk_flag=true.

Pass a scenario name to force one (the badge simulator's demo panel does this).
Without one, a weighted random scenario is picked so repeated demos vary.
"""
from __future__ import annotations

import random
import re
from collections import Counter
from datetime import datetime, timedelta, timezone
from statistics import mean
from typing import Dict, List, Optional, Tuple

from ml_client import (
    COPING_STRATEGIES,
    AudioResult,
    BaselineFlag,
    BreathingPlan,
    ContextResult,
    CopingContext,
    CopingModel,
    CopingStat,
    CopingSuggestion,
    DetectedObject,
    Insights,
    InsightsInput,
    JournalExtraction,
    ReflectionTranscript,
    TriggerCount,
    VisionResult,
    VoiceEnrollment,
)
from ml_early_signs import early_signs

_rng = random.Random()

# --------------------------------------------------------------------------
# Audio + context
# --------------------------------------------------------------------------

# scenario -> (audio result, matching context result or None if no speech)
_AUDIO: Dict[str, Tuple[AudioResult, Optional[ContextResult]]] = {
    "no_speech": (
        AudioResult(speech_detected=False, transcript="", source_label="none", own_voice=False, confidence=0.93),
        None,
    ),
    "tv": (
        AudioResult(
            speech_detected=True,
            transcript="...and after the break, we'll look at the weekend forecast for the coast.",
            source_label="tv",
            own_voice=False,
            confidence=0.88,
        ),
        ContextResult(
            neutral_reading="This sounds like a TV news presenter talking about the weather. It wasn't addressed to anyone in the room. No threat detected.",
            directed_at_user="no",
            threat="none",
            confidence=0.9,
        ),
    ),
    "person_lunch": (
        AudioResult(
            speech_detected=True,
            transcript="Do you want to grab lunch after this? I was thinking the place on the corner.",
            source_label="person_nearby",
            own_voice=False,
            confidence=0.84,
        ),
        ContextResult(
            neutral_reading="This was said to someone else, about lunch. No threat detected.",
            directed_at_user="no",
            threat="none",
            confidence=0.86,
        ),
    ),
    "person_to_user": (
        AudioResult(
            speech_detected=True,
            transcript="Hey, sorry, is anyone sitting here?",
            source_label="person_nearby",
            own_voice=False,
            confidence=0.81,
        ),
        ContextResult(
            neutral_reading="Someone nearby asked if a seat was free. It may have been said to you. It's a polite question. No threat detected.",
            directed_at_user="yes",
            threat="none",
            confidence=0.78,
        ),
    ),
    "phone_speaker": (
        AudioResult(
            speech_detected=True,
            transcript="Yeah, I'll be there around six. Can you pick up bread on the way?",
            source_label="phone_speaker",
            own_voice=False,
            confidence=0.79,
        ),
        ContextResult(
            neutral_reading="This sounds like one side of a phone call on speaker, about meeting up at six. No threat detected.",
            directed_at_user="no",
            threat="none",
            confidence=0.83,
        ),
    ),
    "next_room": (
        AudioResult(
            speech_detected=True,
            transcript="...did you see where I put the... keys...",
            source_label="next_room",
            own_voice=False,
            confidence=0.61,
        ),
        ContextResult(
            neutral_reading="Muffled speech, probably from another room, about looking for keys. No threat detected.",
            directed_at_user="no",
            threat="none",
            confidence=0.64,
        ),
    ),
    "own_voice": (
        AudioResult(
            speech_detected=True,
            transcript="Okay. Okay. Just breathe for a second.",
            source_label="user",
            own_voice=True,
            confidence=0.9,
        ),
        ContextResult(
            neutral_reading="The mic picked up your own voice, saying you wanted to breathe for a moment.",
            directed_at_user="no",
            threat="none",
            confidence=0.88,
        ),
    ),
    "unclear": (
        AudioResult(
            speech_detected=True,
            transcript="[inaudible] ...later... [inaudible]",
            source_label="unknown",
            own_voice=False,
            confidence=0.32,
        ),
        ContextResult(
            neutral_reading="Only a word or two could be made out. Vera can't tell what was said or who it was for.",
            directed_at_user="unclear",
            threat="unclear",
            confidence=0.25,
        ),
    ),
    "raised_voice": (
        AudioResult(
            speech_detected=True,
            transcript="Hey! Watch where you're going!",
            source_label="person_nearby",
            own_voice=False,
            confidence=0.74,
        ),
        ContextResult(
            neutral_reading="Someone nearby raised their voice about watching where they're going. It's unclear who it was said to.",
            directed_at_user="unclear",
            threat="possible",
            confidence=0.55,
        ),
    ),
}

_AUDIO_WEIGHTS = {
    "no_speech": 30,
    "tv": 14,
    "person_lunch": 12,
    "person_to_user": 6,
    "phone_speaker": 8,
    "next_room": 8,
    "own_voice": 8,
    "unclear": 10,
    "raised_voice": 4,
}

AUDIO_SCENARIOS = list(_AUDIO.keys())


def _pick(weights: Dict[str, int]) -> str:
    names = list(weights)
    return _rng.choices(names, weights=[weights[n] for n in names], k=1)[0]


def analyze_audio(scenario: Optional[str] = None) -> AudioResult:
    name = scenario if scenario in _AUDIO else _pick(_AUDIO_WEIGHTS)
    return _AUDIO[name][0].model_copy(deep=True)


def analyze_context(transcript: str, scenario: Optional[str] = None) -> ContextResult:
    if scenario in _AUDIO and _AUDIO[scenario][1] is not None:
        return _AUDIO[scenario][1].model_copy(deep=True)  # type: ignore[union-attr]
    for audio, ctx in _AUDIO.values():
        if ctx is not None and audio.transcript == transcript:
            return ctx.model_copy(deep=True)
    # A transcript the mock has never seen: the honest answer is "unclear".
    return ContextResult(
        neutral_reading="Vera heard these words but can't tell who they were for or what they meant.",
        directed_at_user="unclear",
        threat="unclear",
        confidence=0.3,
    )


# --------------------------------------------------------------------------
# Vision
# --------------------------------------------------------------------------


def _objs(*pairs: Tuple[str, float]) -> List[DetectedObject]:
    return [DetectedObject(label=l, confidence=c) for l, c in pairs]


_VISION: Dict[str, VisionResult] = {
    "living_room": VisionResult(
        description="A living room with a grey couch, a lamp that's switched on, and a window with the curtains open. No people in view.",
        objects=_objs(("couch", 0.95), ("lamp", 0.91), ("window", 0.89), ("cushion", 0.77), ("rug", 0.7)),
        confidence=0.9,
        models_agree=True,
    ),
    "kitchen": VisionResult(
        description="A kitchen counter with a kettle, a mug and a bowl of fruit. A fridge is on the left. No people in view.",
        objects=_objs(("kettle", 0.93), ("mug", 0.9), ("fruit bowl", 0.85), ("fridge", 0.88), ("cupboard", 0.72)),
        confidence=0.88,
        models_agree=True,
    ),
    "cafe_person": VisionResult(
        description="A cafe. One person is sitting two tables away, looking at a laptop. They are facing away from the camera.",
        objects=_objs(("table", 0.94), ("chair", 0.92), ("laptop", 0.87), ("person", 0.9), ("cup", 0.8)),
        confidence=0.82,
        models_agree=True,
    ),
    "bedroom_dark": VisionResult(
        description="The image is too dark to describe clearly. It may be a bedroom.",
        objects=_objs(("bed", 0.41), ("door", 0.33)),
        confidence=0.29,
        models_agree=False,
    ),
    "disagree": VisionResult(
        description="Possibly an office or a classroom. The models gave different answers, so this may not be accurate.",
        objects=_objs(("desk", 0.62), ("chair", 0.58), ("screen", 0.44)),
        confidence=0.46,
        models_agree=False,
    ),
}

_VISION_WEIGHTS = {"living_room": 30, "kitchen": 25, "cafe_person": 20, "bedroom_dark": 15, "disagree": 10}
VISION_SCENARIOS = list(_VISION.keys())


def analyze_vision(scenario: Optional[str] = None) -> VisionResult:
    name = scenario if scenario in _VISION else _pick(_VISION_WEIGHTS)
    return _VISION[name].model_copy(deep=True)


# --------------------------------------------------------------------------
# Reflections + journal extraction
# --------------------------------------------------------------------------

_REFLECTIONS: Dict[str, str] = {
    "voice_outside": (
        "I was on the bus and I heard someone say my name, like right behind me. It sounded like it was "
        "outside my head. I turned around and nobody was looking at me. It made me really tense and I got "
        "off two stops early. I didn't sleep much last night."
    ),
    "misreading": (
        "At work two people were laughing near the printer and I was sure it was about me. I felt my face get "
        "hot. Later one of them asked me if I wanted coffee so maybe it wasn't. Still felt shaky for an hour."
    ),
    "voice_inside": (
        "The voice was back this evening, more inside my head this time, kind of commenting on what I was doing. "
        "Not loud. I put music on and did the breathing thing and it got quieter. Maybe a three out of five."
    ),
    "vision": (
        "I thought I saw someone standing in the hallway when I got up for water. I checked with the badge and "
        "it said no people in view. It was the coat on the hook I think. Scared me for a minute but I'm okay."
    ),
    "calm": (
        "Pretty good day. Went for a walk with my sister, slept okay. Nothing much to report, just wanted to "
        "log that it was a calm one."
    ),
    "risk": (
        "Really bad night. The voices kept going and I keep thinking everyone would be better off without me. "
        "I don't know how much longer I can keep doing this."
    ),
}

_REFLECTION_WEIGHTS = {"voice_outside": 22, "misreading": 22, "voice_inside": 18, "vision": 14, "calm": 18, "risk": 6}
REFLECTION_SCENARIOS = list(_REFLECTIONS.keys())


def transcribe_reflection(scenario: Optional[str] = None) -> ReflectionTranscript:
    name = scenario if scenario in _REFLECTIONS else _pick(_REFLECTION_WEIGHTS)
    return ReflectionTranscript(text=_REFLECTIONS[name])


_RISK = re.compile(
    r"better off without me|end it|kill myself|don't want to be here|hurt myself|can't keep doing this|"
    r"no reason to live|suicid",
    re.IGNORECASE,
)

_TRIGGERS = [
    (r"didn'?t sleep|no sleep|slept badly|tired|exhausted|awake all night", "poor sleep"),
    (r"bus|train|crowd|busy|shop|mall", "crowded place"),
    (r"work|boss|meeting|printer|office", "work stress"),
    (r"loud|noise|music next door|siren", "loud noise"),
    (r"argu|fight|yell|shout", "conflict"),
    (r"alone|by myself|lonely", "being alone"),
    (r"coffee|energy drink|caffeine", "caffeine"),
    (r"(?<!last )night|evening|dark|hallway", "night time"),
    (r"laugh|looking at me|about me|staring", "feeling watched"),
]

_THEMES = [
    (r"about me|looking at me|watch|staring|laugh", "feeling watched or talked about"),
    (r"my name|calling me", "hearing my name"),
    (r"telling me to|told me to|ordering me|commanding|orders me", "commanding voice"),
    (r"comment|criticis|telling me", "commenting voice"),
    (r"work|office|boss", "work"),
    (r"sister|brother|mum|mom|dad|family", "family"),
    (r"calm|good day|okay day|nothing much", "calm day"),
    (r"saw|standing|shadow|figure", "seeing something unexpected"),
]


def extract_journal(text: str) -> JournalExtraction:
    t = text.lower()
    if re.search(r"thought (they|it was|that)|sure it was about me|about me|misread|took it the wrong way", t):
        kind = "misreading"
    elif re.search(r"\bsaw\b|\bseeing\b|standing|shadow|figure", t):
        kind = "vision"
    elif re.search(r"voice|heard|hearing|said my name|whisper", t):
        kind = "voice"
    else:
        kind = "other"

    theme = next((name for pat, name in _THEMES if re.search(pat, t)), "general reflection")
    triggers = sorted({name for pat, name in _TRIGGERS if re.search(pat, t)})

    risk = bool(_RISK.search(t))
    m = re.search(r"\b([1-5]) out of (?:5|five)\b|\b(one|two|three|four|five) out of (?:5|five)\b", t)
    words = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5}
    if m:
        distress = int(m.group(1)) if m.group(1) else words[m.group(2)]
    elif risk:
        distress = 5
    elif re.search(r"really bad|terrified|panick|scared|shaky|tense", t):
        distress = 4
    elif re.search(r"calm|good day|okay|fine|nothing much", t):
        distress = 1 if "calm" in t else 2
    else:
        distress = 3

    return JournalExtraction(type=kind, theme=theme, distress=distress, triggers=triggers, risk_flag=risk)


# --------------------------------------------------------------------------
# Insights
# --------------------------------------------------------------------------
# The mock computes real aggregates from the data it is given, so the seeded
# patterns (e.g. more episodes after short sleep) show up on the dashboard.


SHIFT_WINDOW = timedelta(days=21)


def _theme_shift(entries) -> Optional[BaselineFlag]:
    """The theme whose share of reflections grew most in the last 3 weeks, if it grew a lot."""
    if not entries:
        return None
    latest = max(e.at for e in entries)
    recent = [e.theme for e in entries if e.at > latest - SHIFT_WINDOW]
    earlier = [e.theme for e in entries if e.at <= latest - SHIFT_WINDOW]
    if len(recent) < 5 or len(earlier) < 5:
        return None
    rc, ec = Counter(recent), Counter(earlier)
    best, best_gain = None, 0.0
    for theme, n in rc.items():
        if theme == "general reflection" or n < 3:
            continue
        gain = n / len(recent) - ec.get(theme, 0) / len(earlier)
        if gain > best_gain:
            best, best_gain = theme, gain
    if best is None or best_gain < 0.15:
        return None
    return BaselineFlag(
        title=f"Shift toward \"{best}\" reflections",
        detail=f"{rc[best]} of {len(recent)} reflections in the last 3 weeks were about {best}, "
        f"compared with {ec.get(best, 0)} of {len(earlier)} before that.",
    )


def get_insights(patient_id: str, data: InsightsInput) -> Insights:
    flags: List[BaselineFlag] = []

    trig = Counter(t for e in data.entries for t in e.triggers)
    top = [TriggerCount(trigger=k, count=v) for k, v in trig.most_common(5)]

    deltas = [
        c.distress_after - c.distress_before
        for c in data.checkins
        if c.distress_before is not None and c.distress_after is not None
    ]
    change = round(mean(deltas), 2) if deltas else None

    # Sleep vs. next-day episodes.
    sleep_by_day = {h.day: h.sleep_hours for h in data.health if h.sleep_hours is not None}
    episodes_by_day = Counter(e.at.date() for e in data.entries if e.type != "other")
    short, normal = [], []
    for day, hours in sleep_by_day.items():
        count = episodes_by_day.get(day, 0)
        (short if hours < 6 else normal).append(count)
    if len(short) >= 3 and len(normal) >= 3 and mean(short) > mean(normal) * 1.3:
        flags.append(
            BaselineFlag(
                title="More logged episodes after short sleep",
                detail=(
                    f"On days after less than 6 hours of sleep ({len(short)} days), an average of "
                    f"{mean(short):.1f} episodes were logged, compared with {mean(normal):.1f} on other days."
                ),
            )
        )

    # Recent week vs. the rest of the window.
    if data.entries:
        latest = max(e.at for e in data.entries)
        recent = [e for e in data.entries if e.at > latest - timedelta(days=7)]
        earlier = [e for e in data.entries if e.at <= latest - timedelta(days=7)]
        earlier_weeks = max((data.window_days - 7) / 7, 1)
        if earlier and len(recent) > 1.5 * (len(earlier) / earlier_weeks):
            flags.append(
                BaselineFlag(
                    title="Busier week than usual",
                    detail=f"{len(recent)} entries in the last 7 days, versus about "
                    f"{len(earlier) / earlier_weeks:.1f} per week before that.",
                )
            )
        recent_d = [e.distress for e in recent]
        earlier_d = [e.distress for e in earlier]
        if recent_d and earlier_d and mean(recent_d) - mean(earlier_d) >= 0.7:
            flags.append(
                BaselineFlag(
                    title="Higher distress ratings recently",
                    detail=f"Average distress in reflections was {mean(recent_d):.1f} this week, "
                    f"compared with {mean(earlier_d):.1f} earlier.",
                )
            )

    if change is not None and change <= -1:
        flags.append(
            BaselineFlag(
                title="Check-ins are followed by lower distress",
                detail=f"Across {len(deltas)} check-ins, distress dropped by {abs(change):.1f} points on average "
                "between the before and after ratings. Worth discussing what is helping.",
            )
        )

    shift = _theme_shift(data.entries)
    if shift:
        flags.append(shift)

    if top and top[0].count >= 5:
        flags.append(
            BaselineFlag(
                title=f"Most common trigger: {top[0].trigger}",
                detail=f"Mentioned in {top[0].count} reflections in the last {data.window_days} days.",
            )
        )

    return Insights(
        baseline_flags=flags,
        top_triggers=top,
        distress_change=change,
        coping=_coping_stats(data),
        early_signs=early_signs(data.model_dump(mode="json")),
        generated_at=datetime.now(timezone.utc),
    )


_RATING_VALUE = {"helped": 1.0, "a_little": 0.5, "no": 0.0}


def _coping_stats(data: InsightsInput) -> List[CopingStat]:
    rows: Dict[str, List[float]] = {}
    counts: Counter = Counter()
    for c in data.coping:
        counts[c.strategy] += 1
        if c.rating:
            rows.setdefault(c.strategy, []).append(_RATING_VALUE[c.rating])
    return [
        CopingStat(
            strategy=sid,
            suggested=n,
            rated=len(rows.get(sid, [])),
            help_rate=round(mean(rows[sid]), 2) if rows.get(sid) else None,
        )
        for sid, n in counts.most_common()
    ]


# ---- coping coach ------------------------------------------------------------
# Same "when can this be used" rules as the real toolkit; a random pick instead of the learned model.

_NEEDS = {"music": ["earbuds"], "reach_out": ["daytime"], "postpone": ["daytime"],
          "check_reminder": ["no_one", "check_shown"]}


def suggest_coping(model, approved, context: CopingContext) -> CopingSuggestion:
    situation = {
        "earbuds": bool(context.earbuds),
        "daytime": 7 <= context.hour < 22,
        "no_one": context.people_nearby is False and context.others_talking is False,
        "check_shown": bool(context.check_shown),
    }
    pool = [s for s in COPING_STRATEGIES if approved is None or s in approved]
    allowed = [s for s in pool if all(situation[n] for n in _NEEDS.get(s, []))]
    m = dict(model) if model else {"mock": True, "counts": {}}
    hour = context.hour
    x = [1.0, float(5 <= hour < 12), float(18 <= hour < 23), float(hour >= 23 or hour < 5),
         float(bool(context.at_home)), float(context.sleep_hours is not None and context.sleep_hours < 6),
         float(bool(context.people_nearby)), float(bool(context.others_talking)), float(bool(context.noisy))]
    strategy = _rng.choice(allowed) if allowed else None
    return CopingSuggestion(
        strategy=strategy,
        propensity=round(1 / len(allowed), 3) if allowed else None,
        x=x,
        model=m,
        breathing=BreathingPlan(inhale_ms=4000, exhale_ms=6000, cycles=6),
    )


def rate_coping(model, strategy: str, x, rating: str) -> CopingModel:
    m = dict(model)
    counts = dict(m.get("counts", {}))
    counts[strategy] = counts.get(strategy, 0) + 1
    m["counts"] = counts
    return CopingModel(model=m)


def enroll_voice(audio: bytes) -> VoiceEnrollment:
    return VoiceEnrollment(voiceprint=[round(_rng.uniform(-0.1, 0.1), 4) for _ in range(192)], windows=4,
                           consistency=0.82)
