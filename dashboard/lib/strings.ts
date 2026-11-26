// Every clinician-facing string in the dashboard lives in this file, so the team can review
// the wording in one place. tests/strings.test.ts fails if a phrase from the language rule
// in docs/ARCHITECTURE.md shows up here.
//
// Wording rule: describe what the patient logged and what the sensors detected, in neutral
// clinical language. Never judge the patient's experience and never suggest a conclusion.

export const MIN_PASSWORD_LENGTH = 12;

const EMERGENCY_LINE =
  "In an emergency, call 911, or call or text 988 (Suicide & Crisis Lifeline).";

export const S = {
  app: {
    name: "Vera",
    product: "Vera clinician dashboard",
    titleTemplate: "%s · Vera clinician dashboard",
    metaDescription:
      "Review the trends your patients choose to share from Vera between appointments. Prototype using synthetic demo data.",
    skipToContent: "Skip to main content",
    homeLink: "Vera clinician dashboard, home",
    brandSub: "clinician",
  },

  nav: {
    label: "Main",
    patients: "Patients",
    requests: "Request access",
    about: "About your access",
    account: "Your account",
    signIn: "Sign in",
    register: "Create account",
    signOut: "Sign out",
    signedInAs: (name: string) => `Signed in as ${name}`,
    syntheticAccount: "Synthetic demo account",
  },

  footer: {
    label: "About this dashboard",
    prototype:
      "Vera is a student prototype designed around HIPAA principles. It is not HIPAA-compliant. Use it only with synthetic demo data.",
    emergency: `Vera is not for emergency monitoring. ${EMERGENCY_LINE}`,
    aboutLink: "What you can and can't see",
  },

  common: {
    loading: "Loading…",
    refresh: "Refresh",
    refreshing: "Refreshing…",
    tryAgain: "Try again",
    showMore: "Show more",
    networkError: "The Vera server couldn't be reached. Check that the backend is running, then try again.",
    genericError: "Something went wrong. Please try again.",
    sessionEnded: "Your session has ended. Please sign in again.",
    notAllowed: "Your account isn't allowed to do that.",
    rateLimited: "Too many attempts in a short time. Please wait a few minutes, then try again.",
    noValue: "Not recorded",
    yes: "Yes",
    no: "No",
  },

  auth: {
    login: {
      pageTitle: "Sign in",
      title: "Sign in",
      intro: "Sign in to review the logs your patients have chosen to share with you.",
      emailLabel: "Email",
      passwordLabel: "Password",
      showPassword: "Show password",
      submit: "Sign in",
      working: "Unlocking your keys in this browser…",
      privacyNote:
        "Your password never leaves this browser. It is turned into two keys here: one signs you in, and the other unlocks your private key, which stays in this tab's memory only.",
      noAccount: "New to Vera?",
      registerLink: "Create a clinician account",
      demoHint: "Demo sign-ins for the synthetic clinicians are listed in backend/README.md.",
    },
    register: {
      pageTitle: "Create a clinician account",
      title: "Create a clinician account",
      intro:
        "Your keys are created in this browser. The server keeps only an encrypted copy of your private key, which it can't open.",
      displayNameLabel: "Name shown to patients",
      displayNameHint: "For example, Dr. Ana Rivera. Patients see this name when you ask to see their log.",
      emailLabel: "Email",
      passwordLabel: "Password",
      passwordHint: `At least ${MIN_PASSWORD_LENGTH} characters. Vera can't reset it for you, because it protects the key that opens shared reflections.`,
      confirmLabel: "Confirm password",
      showPassword: "Show passwords",
      submit: "Create account",
      working: "Creating your keys in this browser…",
      haveAccount: "Already have an account?",
      loginLink: "Sign in",
      welcome:
        "Your account is ready. Your key fingerprint is below: patients compare it in their app before they approve you.",
    },
    errors: {
      missingFields: "Enter your email and password.",
      missingRegisterFields: "Fill in every field.",
      invalidEmail: "Enter a valid email address, like name@example.com.",
      passwordTooShort: `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`,
      passwordMismatch: "The two passwords don't match.",
      badCredentials: "That email and password don't match a clinician account.",
      emailTaken: "An account with this email already exists. Try signing in instead.",
      notClinician:
        "This account belongs to a patient. Patients use the Vera phone app; this dashboard is for clinicians.",
      keyUnlockFailed:
        "Your private key couldn't be unlocked. Check your password and try again.",
      unsupportedParams:
        "The server asked for key settings this dashboard doesn't support, so sign-in stopped to keep your account safe.",
      cryptoUnavailable: "This browser couldn't load the encryption library. Try a current version of Chrome, Edge, Firefox or Safari.",
    },
    notices: {
      signedOutUser: "You signed out. Your keys were cleared from this browser's memory.",
      signedOutIdle: (minutes: number) =>
        `You were signed out after ${minutes} minutes without activity. Your keys were cleared from this browser's memory.`,
      signedOutExpired: "Your session ended, so your keys were cleared. Please sign in again.",
      memoryOnly:
        "For your patients' privacy, keys are kept only in this tab's memory. Reloading or closing the tab signs you out.",
    },
  },

  fingerprint: {
    title: "Your key fingerprint",
    explain:
      "When a patient approves your request, their Vera app shows the fingerprint of the key it will share with. Ask them to check that it matches this one exactly. If it doesn't match, they shouldn't approve.",
    label: (spelled: string) => `Your key fingerprint: ${spelled}`,
    mismatch:
      "The public key stored on the server doesn't match the key unlocked in this browser, so patients would see a different fingerprint. Please don't ask anyone to approve you until this is sorted out.",
  },

  account: {
    pageTitle: "Your account",
    title: "Your account",
    detailsTitle: "Account details",
    nameLabel: "Name",
    emailLabel: "Email",
    roleLabel: "Role",
    roleClinician: "Clinician",
    sessionTitle: "This session",
    sessionExplain: (minutes: number) =>
      `Your private key is held only in this tab's memory. Signing out, reloading, closing the tab, or ${minutes} minutes without activity clears it.`,
    signOut: "Sign out now",
  },

  requests: {
    pageTitle: "Request access",
    title: "Request access to a patient's log",
    intro:
      "Ask the patient to create an invite code in their Vera app, then enter it here. The patient decides whether to approve, and can stop sharing at any time.",
    codeLabel: "Invite code",
    codeHint: "8 characters, like ABCD-EFGH. Each code works once and expires after 24 hours.",
    submit: "Send request",
    working: "Sending request…",
    sent: "Request sent. It shows as waiting until the patient approves it in their app.",
    errors: {
      codeFormat: "Enter the 8 characters of the invite code, for example ABCD-EFGH.",
      codeNotAccepted:
        "That code didn't work. It may be mistyped, already used, or expired. Ask the patient for a new code.",
      conflict: "There's already a request or an active link with this patient.",
    },
    listTitle: "Your requests",
    listIntro: "Statuses update when you refresh this page.",
    listEmpty: "You haven't sent any requests yet.",
    listError: "Your requests couldn't be loaded right now.",
    requestedOn: (date: string) => `Requested ${date}`,
    approvedOn: (date: string) => `Approved ${date}`,
    deniedOn: (date: string) => `Declined ${date}`,
    revokedOn: (date: string) => `Sharing stopped ${date}`,
    openFor: (name: string) => `Open overview for ${name}`,
    open: "Open overview",
    patientUnknown: "Name not shown",
    statusLabel: "Status",
    status: {
      pending: "Waiting for the patient",
      active: "Sharing with you",
      denied: "Declined by the patient",
      revoked: "Sharing stopped by the patient",
      other: (value: string) => `Status: ${value}`,
    },
    fingerprintReminder: "Patients compare this fingerprint before they approve:",
  },

  patients: {
    pageTitle: "Your patients",
    title: "Your patients",
    intro: "Patients who share their Vera log with you. You see only what each patient has chosen to share.",
    loading: "Loading your patients…",
    empty: "No patients are sharing with you yet.",
    emptyHint: "Ask a patient for an invite code, then enter it on the Request access page.",
    emptyAction: "Go to Request access",
    sharingSince: (date: string) => `Sharing since ${date}`,
    open: "Open overview",
    openFor: (name: string) => `Open overview for ${name}`,
    loadError: "Your patient list couldn't be loaded right now.",
  },

  banners: {
    trendsTitle: "For reviewing trends between appointments. Not for emergency monitoring.",
    trendsEmergency: `Vera doesn't send alerts. ${EMERGENCY_LINE}`,
    syntheticBadge: "Synthetic demo data",
    syntheticBanner:
      "Synthetic demo data. This is a fictional persona made for demonstrations. It doesn't describe a real person.",
  },

  patient: {
    pageTitle: "Patient overview",
    headingFallback: "Patient overview",
    loading: "Loading this patient's shared log…",
    loadedAt: (time: string) => `Loaded at ${time}`,
    timezoneNote: (zone: string) => `Days follow ${zone.replace(/_/g, " ")} time`,
    rangeLabel: "Date range",
    rangeOption: (days: number) => `Last ${days} days`,
    rangeDescription: (days: number) => `Showing the last ${days} days.`,
    onThisPage: "On this page",
    back: "Back to your patients",
    sectionError: "This part couldn't be loaded right now.",
    sections: {
      overview: "Overview",
      flags: "Flags to discuss",
      episodes: "Episodes over time",
      distress: "Distress before and after check-ins",
      triggers: "Top triggers",
      themes: "Theme trends",
      health: "Health overlay",
      reflections: "Reflections",
    },
  },

  revoked: {
    title: "This patient has stopped sharing with you.",
    body:
      "Their data and keys have been cleared from this screen and from this browser's memory. Nothing from this patient loads unless they choose to share with you again.",
    next: "If you have questions about this, you can talk with the patient at your next appointment.",
    back: "Back to your patients",
    goneTitle: "This patient's information isn't available.",
    goneBody:
      "They may have stopped sharing or closed their account. Anything shown before has been cleared from this screen.",
  },

  kpi: {
    groupLabel: "Overview for this date range",
    episodes: "Episodes logged",
    episodesDetail: (checkins: number, reflections: number) =>
      `${checkins} ${checkins === 1 ? "check-in" : "check-ins"} and ${reflections} ${reflections === 1 ? "reflection" : "reflections"}`,
    avgBefore: "Average distress before check-ins",
    avgAfter: "Average distress after check-ins",
    change: "Average change after check-ins",
    changeDetail: "Negative means lower distress after checking in.",
    scaleDetail: "Patient rating, 1 (low) to 5 (high).",
    noRatings: "No ratings yet",
    points: (value: string) => `${value} points`,
  },

  charts: {
    legend: "Legend",
    showTable: "Show the numbers as a table",
    dateColumn: "Date",
    weekColumn: "Week of",
    noData: "No entries in this date range.",
    tooltipNoData: "No entries",
  },

  episodes: {
    title: "Episodes over time",
    subtitle: "Check-ins and reflections the patient logged each day.",
    checkins: "Check-ins",
    reflections: "Reflections",
    total: "Total",
    summary: (total: number, days: number, perDay: string) =>
      `${total} ${total === 1 ? "episode" : "episodes"} logged over ${days} days, about ${perDay} a day.`,
    busiest: (date: string, count: number) => `The busiest day was ${date}, with ${count}.`,
    recent: (recent: string, earlier: string) =>
      `In the last 7 days the patient logged ${recent} a day on average, compared with ${earlier} a day in the 7 days before.`,
  },

  distress: {
    title: "Distress before vs. after check-ins",
    subtitle:
      "Ratings the patient gave just before and just after a check-in, averaged for each day. 1 is low, 5 is high.",
    before: "Before check-in",
    after: "After check-in",
    summary: (count: number, before: string, after: string) =>
      `Based on ${count} ${count === 1 ? "check-in" : "check-ins"} with both ratings. Average before: ${before}. Average after: ${after}.`,
    direction: (lower: number, same: number, higher: number) =>
      `Distress was rated lower afterwards in ${lower}, the same in ${same}, and higher in ${higher}.`,
    noPairs: "No check-ins with both a before and an after rating in this date range.",
    tableBefore: "Average before",
    tableAfter: "Average after",
    tableCount: "Check-ins",
  },

  triggers: {
    title: "Top triggers",
    subtitle: "Triggers recorded with the patient's reflections, most frequent first.",
    summary: (items: string) => `Most often recorded: ${items}.`,
    mentions: (count: number) => `${count} ${count === 1 ? "time" : "times"}`,
    triggerColumn: "Trigger",
    countColumn: "Times recorded",
    none: "No triggers recorded in this date range.",
  },

  themes: {
    title: "Theme trends by week",
    subtitle: "Each small chart shows how often one theme came up per week. All of them use the same scale.",
    summary: (count: number, top: string, topCount: number) =>
      `${count} ${count === 1 ? "theme" : "themes"} recorded. The most frequent was ${top} (${topCount}).`,
    perTheme: (theme: string, total: number, recentWeek: string, recentCount: number) =>
      `${theme}: ${total} in total, ${recentCount} in the week of ${recentWeek}.`,
    other: "Other themes",
    total: (count: number) => `${count} in total`,
    none: "No themes recorded in this date range.",
  },

  health: {
    title: "Health overlay",
    subtitle:
      "Shared Apple Health data lined up by day under the episode counts, so patterns are easier to compare. All charts share the same dates.",
    notShared: "This patient isn't sharing health data.",
    noData: "Health sharing is on, but no health data was synced for these days.",
    episodesRow: "Episodes per day",
    metrics: {
      sleep: "Sleep (hours)",
      restingHr: "Resting heart rate (beats per minute)",
      hrv: "Heart rate variability (milliseconds)",
      steps: "Steps",
    },
    metricSummary: (label: string, average: string, low: string, high: string, days: number) =>
      `${label}: average ${average}, from ${low} to ${high}, over ${days} ${days === 1 ? "day" : "days"} with data.`,
    metricMissing: (label: string) => `${label}: no data shared for this range.`,
    sleepComparison: (hours: number, shortDays: number, shortAverage: string, otherDays: number, otherAverage: string) =>
      `On the ${shortDays} days with under ${hours} hours of sleep, the patient logged ${shortAverage} episodes a day on average, compared with ${otherAverage} on the other ${otherDays} days.`,
    descriptiveNote: "This describes the shared log. It isn't a finding.",
  },

  flags: {
    title: "Flags to discuss at next appointment",
    intro:
      "Patterns that Vera's analysis noticed in the shared log. They are prompts for conversation, not findings. Vera does not diagnose.",
    disabledTitle: "Analysis is turned off by the patient.",
    disabledBody:
      "The patient has chosen not to have their log analyzed, so there are no flags to show. The charts on this page still show what they share.",
    empty: "No flags for this period.",
    listLabel: "Flags",
    triggersLabel: "Triggers mentioned most",
    distressChangeLabel: "Change in average distress after check-ins",
    generatedAt: (date: string) => `Generated ${date}`,
    unavailable: "Flags couldn't be loaded right now.",
  },

  reflections: {
    title: "Reflections",
    intro:
      "Reflection text is decrypted here in your browser with the keys the patient shared with you. The server stores only encrypted text.",
    count: (shown: number, total: number) => `Showing ${shown} of ${total} ${total === 1 ? "reflection" : "reflections"}.`,
    keysHeld: (versions: string) => `Key versions you hold for this patient: ${versions}.`,
    noKeys: "The patient hasn't shared a journal key with you, so reflection text stays locked.",
    keysError: "The patient's journal keys couldn't be loaded, so reflection text stays locked.",
    keysUnopened: (versions: string) =>
      `Some keys couldn't be opened with your private key (versions ${versions}). Entries using them stay locked.`,
    empty: "No reflections in this date range.",
    edited: (date: string) => `Edited ${date}`,
    textLabel: "What the patient wrote",
    types: {
      voice: "Voice experience",
      vision: "Visual experience",
      misreading: "Reading of someone's words or intent",
      other: "Other experience",
    } as Record<string, string>,
    unknownType: "Experience",
    themeLabel: "Theme",
    distressLabel: "Distress",
    distressBeforeAfter: (before: string, after: string) => `${before} before, ${after} after`,
    extractedDistressLabel: "Distress estimated from the text",
    triggersLabel: "Triggers",
    voiceLocationLabel: "The voice seemed",
    voiceLocations: {
      outside: "Outside their head",
      inside: "Inside their head",
      unsure: "Not sure",
    } as Record<string, string>,
    safetyNote: "After this entry, the app showed the patient crisis resources (988 and their trusted contact).",
    locked: (version: number) =>
      `Locked: this entry uses key version ${version}, which the patient hasn't shared with you.`,
    lockedNoVersion: "Locked: this entry has no key version, so it can't be opened.",
    unreadable:
      "This entry couldn't be decrypted. The text may be damaged, or it uses a format this dashboard doesn't know.",
    noText: "No text was saved with this entry.",
    decrypting: "Decrypting reflections…",
  },

  about: {
    pageTitle: "About your access",
    title: "About your access",
    intro:
      "Vera's patients decide what you see. This page explains what the dashboard shows, what it never shows, and how sharing can end.",
    canSeeTitle: "What you can see",
    canSee: [
      "Daily counts of check-ins and reflections the patient logged.",
      "Distress ratings (1 to 5) the patient gave before and after check-ins.",
      "Triggers and themes recorded with reflections.",
      "Sleep, resting heart rate, heart rate variability and steps, only if the patient shares health data.",
      "Reflection text, decrypted only in your browser, for the key versions the patient shared with you.",
      "Flags to discuss, only when the patient has turned analysis on.",
    ],
    cannotSeeTitle: "What you can't see",
    cannotSee: [
      "Audio or camera frames from the badge. Vera never stores them: they are analyzed and discarded.",
      "Check-in transcripts, the patient's trusted contact, their location, or whether they called 988.",
      "Reflection text encrypted with a key version the patient hasn't shared with you. It shows as locked.",
      "Anything at all once the patient stops sharing with you.",
    ],
    auditTitle: "Every view is recorded",
    audit:
      "Each time you open a patient's overview, flags, reflections or keys, Vera records which clinician viewed what, and when, in an audit log the patient can see in their app. Opening your patient list records that the patient's name was shown to you.",
    stopTitle: "When a patient stops sharing",
    stop:
      "A patient can stop sharing at any time. The server refuses your next request straight away, and this dashboard then clears that patient's data and keys from the screen and from memory. Vera can't take back text that you already read before sharing ended.",
    keysTitle: "How the encryption works",
    keys:
      "Your password never leaves your browser. It is turned into a sign-in key and a key that unlocks your private key. Patients share their journal key by encrypting it to your public key, so only your browser can open their reflections. The server stores only encrypted text. Your keys live in this tab's memory and are cleared when you sign out, reload, close the tab, or stay inactive for a while.",
    emergencyTitle: "Not for emergencies",
    emergency: `Vera is for reviewing trends between appointments. Nobody monitors it and it doesn't send alerts. ${EMERGENCY_LINE}`,
    prototypeTitle: "Prototype status",
    prototype:
      "Vera is a prototype designed around HIPAA principles: patients choose what to share, access is limited to what they approve, data is encrypted, views are audit-logged, and idle sessions sign out. It is not HIPAA-compliant and must not be used with real patient information. Vera does not diagnose.",
  },

  notFound: {
    pageTitle: "Page not found",
    title: "This page doesn't exist.",
    body: "The address may be mistyped, or the page may have moved.",
    home: "Go to your patients",
  },
} as const;

export type Strings = typeof S;
