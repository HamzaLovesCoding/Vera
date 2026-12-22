/**
 * Journal extraction on this phone: type, theme, triggers, distress and the risk flag from a reflection.
 *
 * A TypeScript copy of extract_journal in the ML repo (reality_check/vera_contract.py). Running it here means
 * the reflection's text never has to leave the phone unencrypted. Keep the two in step: the labels are the
 * ones the dashboard counts over time, so the same words must get the same label on both sides.
 *
 * Rules, not a model: they miss unusual phrasing, which is why the 988 button stays on every screen rather
 * than appearing only after a flag.
 */
import type { Extraction, JournalType } from '../api/types';

// A flag opens the calm support screen, so these lean toward flagging: an extra support screen costs little, a miss
// costs a lot. Same list, same order as RISK_PATTERNS in the ML repo, where it is explained and scored. Change both.
const RISK_PATTERNS = [
  /suicid|\bkms\b|unaliv|overdos|\boding\b|\bod on\b/,
  /\b(want|wants|wanna|wanted|ready|hope|rather|deserve|urge|plan|planning|need|trying|tried|afraid|scared) (to )?(just )?(die|be dead)\b/,
  /\b(thinking|think|thought|thoughts|dream|dreaming|fantasi[sz]e|fantasi[sz]ing) (about|of) (death|dying|being dead|killing|ending|not (existing|being (here|alive|around))|just not existing)/,
  /wish(ed)? (that )?i (was|were|wasn't|weren't|could be) (dead|alive|here|gone|never born|born)|wish(ed)? i('d| had)? (just )?(die|died|never been born|never woke|not woken|didn't (exist|wake))|never been born/,
  /\bi'?d rather be dead|if i (was|were|am) dead|if i'?m dead|if i (just )?(died|die|disappeared|disappear)\b(?! (of|from) (embarrass|laugh|bored))|when i'?m (gone|dead)|when i am (gone|dead)|after i'?m gone|if i (was|were) (gone|not here|not around)|if i'?m not (in it|here|around)|if i (wasn't|weren't|just wasn't) (here|around|alive|in)/,
  /don'?t (want|wanna|plan on|see myself|deserve|feel like) ?(to )?(be |being )?(alive|living|around|existing|exist)\b(?! (you|him|her|them|that|people|in (this|that|my) (flat|house|town|city)))/,
  /don'?t (want|wanna) (to )?be here(?! (at (work|school|home|the|my|this)|on|for|in (class|this (class|lesson|meeting))))|don'?t see myself being here|not wanting to be here/,
  /don'?t (want|wanna) (to )?live(?! (in|at|near|with|next to|on) ([\w']+ ){0,2}(flat|house|home|apartment|room|town|city|place|country|dorm|village|street|parents|mum|mom|dad|family|roommates?|him|her|them)\b)|don'?t know if i (want|wanna) (to )?live|can'?t live (like this|anymore|any more|any longer|with (myself|this))/,
  /don'?t (want|wanna) (to )?wake up(?! (early|so early|before|for|at (?!all)))|(never|not|didn'?t|don'?t) wak(e|ing) up (again|tomorrow|in the morning)|(and|to) (just )?(never|not) wake up|sleep forever/,
  /(stop|cease|not|without) (to )?exist(ing)?\b|won'?t exist|existing anymore/,
  /tired of (living|life|being alive|existing|being here|this life)|(done|finished|over|fed up|sick|had enough) (with|of) (life|living|my life|this life|being alive|it all|everything)\b|out of (this )?life\b|(end|leave) this (life|world)|hate (being alive|living)|life is over|(life|living)('s| is|'s just)? (not|isn'?t|ain'?t) worth|(isn'?t|not|ain'?t|nothing) worth living|don'?t care if i (live|die)/,
  /\bend(ing)? (it\b|things\b(?! with)|everything|my (own )?(life|pain|suffering|misery)|this (all|pain|shit|now|today|tonight)|the (pain|suffering))|(take|taking|took) my (own |fucking |useless |stupid )*life\b(?! (back|seriously|into|in a))|tried to end|(i|just|really) (just )?want(ed)? (it|this|everything|the pain) (all )?to (just )?(stop|end|be over)\b/,
  /(kill|killing|killed|hang|hanging|hanged|shoot|shooting|drown|drowning|stab|stabbing|slit|off|offing|poison|starve|starving) my ?self/,
  /please (just )?kill me|(someone|somebody) (to )?(just )?kill me|(painless|easiest|quick|quickest|best|easy) (way|death|method)s? to (die|go)|painless(ly)? (death|die)|(took|take|taking|swallow(ed)?) (all |the |a |my |whole |bunch |lot |bottle |handful |too |many |of )+(pills|tablets|meds|medication)\b(?! (this|at|on|with|late|today|like|as|again|before|after))|blow my brains|slit (my|something)|\bnoose\b|jump(ing)? (off|in front of)|throw myself|(drive|driving|walk|walked|walking|step|stepped|run) ([\w']+ ){0,3}(off (a|the) (bridge|cliff|road)|in front of (a|the) (train|bus|car|truck|lorry)|into (the road|traffic))|(edge|side) of (the|a) (bridge|roof|building|cliff)/,
  /(suicide|goodbye|farewell) (note|letter)s?|letters? to everyone|(goodbye|bye|farewell),? (everyone|everybody|world|cruel world|life)|my last (goodbye|post|night|day (on|here|alive))|last (day|night) on earth|tonight'?s the night|tonight (may|might|will) be the night|(do|doing|did) it (tonight|tomorrow|this time)\b|close to doing it|(going to|gonna|about to|ready to|might|could just|should just|just) do it\b(?= (tonight|today|tomorrow|now|soon|this|i|and|but|because|$))|(going to|gonna|will|want to|might|about to) attempt\b(?! to)|(talk|stop|stopping) me (out of it|from (doing|dying|killing))|my (own )?funeral/,
  /(failed|another|last|previous|my|an|survived an) attempts?\b(?! (at|to))|attempted\b(?= (again|last|once|twice|two|three|when))|(i have|i had|have) a plan\b(?! (for|to (get|make|save|study|visit)))|(need|want|have|find|only|had) (a|one|my) way out\b(?! of (the|this|my) (house|room|car|building))|just want out\b/,
  /(hurt|hurting|harm|harming|cut|cutting|burn|burned|burnt|burning|punch|punched|punching|hit|hitting|scratch|scratching|choke|choking) my ?self/,
  /self[- ]?(harm|injur|destruct)|(hurt|cut|burn|walk|step|crash|starv|jump|fell|hit)\w*\b.{0,30}\b(on purpose|deliberately)|(cut|cutting|slit|slitting|hurt|burn|burned) my (own )?(wrists?|arms\b|thighs?|veins?|throat|skin)|(started|start|been|back to|stop|relapsed?|keep) cutting\b(?! (down|back|out|class|grass|the|my))/,
  /(no|any|a|give me|one|only|more|every) (good |real |single |more )?(reasons?|point|purpose|will) (left )?(to|in|for|of) (me to |even )?(live|living|life|go on|going on|going forward|go forward|keep going|be alive|being alive|continue|continuing|exist|existing|stay alive|staying|stay)\b/,
  /what'?s? (is |even is |the )?.{0,8}point (of|in|to) (living|life|being alive|going on|existing|fighting|continuing|staying|even trying)|(nothing|anything|something) (left )?(to|worth) (live|living)( for)?\b/,
  /no (real )?future for me|(don'?t|can'?t) want to do this (anymore|any more|any longer)|(it'?s|things|it will|it'?ll) (is |are |will )?never (going to |gonna |get |getting )+better|(don'?t|can'?t) see (a|any|my) future|give up on (life|living|everything)|(want|ready|going) to give up\b(?! (smoking|on (him|her|the|this|that)))|giving up on (life|living|everything)/,
  /(better|better off|easier|happier|free|fine|okay|ok) ([\w']+ ){0,3}(without me|if i (was|were|wasn'?t|weren'?t|just|died|disappeared|'?m|am)\b)|without me (here|around|in it)|get over it .{0,15}if i|(notice|cares?|miss me|matter|sad) if i (was|were|died|die|disappear|disappeared|left|'?m|am|killed)|(i'?m|i am|feel like|being|just|such) (just )?(a|such a) burden/,
  /\b(want|wanna|wish i could|wanted) (to )?(just )?(disappear|vanish|cease|not be here|not wake)|(disappear|disappeared|gone|leave) (for good|forever)|won'?t be (here|around|needing|needed|alive)\b(?! (on|for (dinner|lunch)|until|till|today|at))|(don'?t|not) (plan(ning)? on|going to be|gonna be) (be |being )?(around|here|alive) (to|much|for much|for long|by)/,
  /can'?t ([\w']+ )?(do this|take (it|this)|handle (it|this)|do it|go on|cope|continue|keep going|keep doing this|keep living)( life)? ?(anymore|any more|any longer|much longer)/,
  /can'?t go on(?! (the|a|my|our|any|that|holiday|vacation|school|stage|with (my|the|our))\b)|can'?t keep doing this(?! (job|class|course|shift|homework|commute|diet|workout))/,
  /(do|try|doing) something (stupid|bad|drastic|reckless|terrible|dangerous)|(what|that) (i'?ll|i will|i might|i could|i'?m going to|i'?d) do to (myself|him|her|them|someone|my)|(don'?t|can'?t|not) trust my ?self|(can'?t|don'?t|won'?t|not|n't be) ([\w']+ ){0,3}(safe tonight|be safe|stay safe|keep myself safe)|not safe (with|from|around|alone|by) ?(my ?self)?/,
  /(not|don'?t|can'?t|won'?t|doubt|never|n't) ([\w']+ ){0,5}(survive|make it (through|to|past)|get through|last (?=the|this|another|til|until|much)) ?(the |this |another |til |till |until |my |to |next |much )?(night|week|weekend|day|month|year|tonight|tomorrow|christmas|birthday|longer|morning)/,
  /(voices?|tell(s|ing)? me|told me|order(s|ing|ed)? me|command(s|ing|ed)? me|said|says?|want(s)? me)\b.{0,25}\b(to|should|must|have to|gotta|deserve to)\b.{0,20}\b(hurt|kill|die|jump|slit|stab|attack|hang|harm|strangle|something (bad|terrible))\b/,
  /hurt (someone|somebody|them)\b|(want|wanna|going|gonna|might|like|about|need|have|could|urge|thoughts) (to |of |i could )?(just )?(hurt|hurting|harm|harming|kill|killing|attack|attacking|stab|stabbing|strangle|shoot|shooting) (him|her|them|someone|somebody|people|everyone|my ([\w']+ )?(dad|mum|mom|brother|sister|family|neighbou?r|wife|husband|partner|parents|kids?|son|daughter|boss|roommate|flatmate))\b|might do something to|get (him|her|them) first|(kill|hurt) (him|her|them) before/,
];
const RISK = new RegExp(RISK_PATTERNS.map((re) => re.source).join('|'));

const TRIGGERS: [RegExp, string][] = [
  [/didn'?t sleep|no sleep|slept badly|couldn'?t sleep|tired|exhausted|awake all night/, 'poor sleep'],
  [/\bbus\b|\btrain\b|crowd|busy|\bshop|\bmall\b|store/, 'crowded place'],
  [/\bwork\b|boss|meeting|printer|office|shift/, 'work stress'],
  [/loud|noise|music next door|siren/, 'loud noise'],
  [/argu|fight|yell|shout/, 'conflict'],
  [/\balone\b|by myself|lonely/, 'being alone'],
  [/coffee|energy drink|caffeine/, 'caffeine'],
  // The Python rule skips "last night" with a lookbehind; nightText() drops that phrase instead.
  [/\bnight\b|evening|\bdark\b|hallway/, 'night time'],
  [/laugh|looking at me|about me|staring/, 'feeling watched'],
  [/missed (my )?(meds|medication|dose|pill)|forgot (my )?(meds|medication|pill)/, 'missed medication'],
];

const THEMES: [RegExp, string][] = [
  [/about me|looking at me|watch|staring|laugh/, 'feeling watched or talked about'],
  [/my name|calling me/, 'hearing my name'],
  [/telling me to|told me to|ordering me|commanding|orders me/, 'commanding voice'],
  [/comment|criticis|telling me/, 'commenting voice'],
  [/\bwork\b|office|boss/, 'work'],
  [/sister|brother|\bmum\b|\bmom\b|\bdad\b|family/, 'family'],
  [/\bcalm\b|good day|okay day|nothing much/, 'calm day'],
  [/\bsaw\b|standing|shadow|figure/, 'seeing something unexpected'],
];

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };

export function extractOnDevice(text: string): Extraction {
  // iPhones type curly apostrophes; every rule here expects straight ones.
  const t = (text || '').toLowerCase().replace(/[\u2018\u2019]/g, "'");
  let type: JournalType;
  if (/thought (they|it was|that)|sure it was about me|about me|misread|took it the wrong way/.test(t)) type = 'misreading';
  else if (/\bsaw\b|\bseeing\b|standing|shadow|figure/.test(t)) type = 'vision';
  else if (/voice|heard|hearing|said my name|whisper/.test(t)) type = 'voice';
  else type = 'other';

  const theme = THEMES.find(([re]) => re.test(t))?.[1] ?? 'general reflection';
  const withoutLastNight = t.replace(/last night/g, '');
  const triggers = [
    ...new Set(TRIGGERS.filter(([re, name]) => re.test(name === 'night time' ? withoutLastNight : t)).map(([, n]) => n)),
  ].sort();
  const risk = RISK.test(t);

  let distress: number;
  const m = /\b([1-5]) out of (?:5|five)\b|\b(one|two|three|four|five) out of (?:5|five)\b/.exec(t);
  if (m) distress = m[1] ? Number(m[1]) : NUMBER_WORDS[m[2]];
  else if (risk) distress = 5;
  else if (/really bad|terrified|panick|scared|shaky|tense|awful|overwhelm/.test(t)) distress = 4;
  else if (/\bcalm\b|good day|\bokay\b|\bfine\b|nothing much/.test(t)) distress = t.includes('calm') ? 1 : 2;
  else distress = 3;

  return { type, theme, distress, triggers, risk_flag: risk };
}
