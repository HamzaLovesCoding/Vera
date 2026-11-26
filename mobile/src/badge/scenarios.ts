/**
 * Demo only: the names of the backend's mock ML scenarios (backend/ml_client.py,
 * GET /api/v1/ml/scenarios). The app asks the server first and falls back to this list.
 */
export const BUILT_IN_CHECKIN_SCENARIOS = [
  'quiet_room',
  'tv_weather',
  'tv_tense',
  'phone_speaker',
  'next_room',
  'next_room_unclear',
  'person_lunch',
  'person_other',
  'person_tense',
  'own_voice',
  'radio',
  'unclear_speech',
  'low_light',
  'models_disagree',
  'blurry',
  'ml_unavailable',
] as const;

export const BUILT_IN_REFLECTION_SCENARIOS = [
  'reflection_voice',
  'reflection_vision',
  'reflection_misreading',
  'reflection_crowds',
  'reflection_sleep',
  'reflection_calm',
  'reflection_risk',
  'ml_unavailable',
] as const;

export type ScenarioOption = { name: string; about: string | null };
