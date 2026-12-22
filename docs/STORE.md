# Store listings

Ready-to-paste text for App Store Connect and the Google Play Console, plus the privacy answers both stores ask for. Character limits are in brackets; every field here fits.

Keep claims modest: no "treats", "cures" or "clinically proven", and no promises about ADHD symptoms. Apple and Google both reject health claims an app can't back up. If a feature, price or data practice changes, update this file, the in-app text and the privacy page (`worker/src/legal.ts`) together.

## Shared copy

**Name** [30]: `Lilypip: ADHD Task Breaker`

**Subtitle (App Store)** [30]: `Tiny steps for stuck days`

**Short description (Google Play)** [80]: `Dump your brain, break big tasks into tiny steps, and just start for 5 minutes.`

**Promotional text (App Store)** [170]: `Frozen on a big task? Pour everything out, let Pip the frog sort it, crack the scary one into tiny stepping stones, and give it five minutes. Stopping still counts.`

**Description** [4000]:

```
Some tasks are so big your brain just… freezes. Lilypip is for that moment.

Pour everything on your mind into the notepad. Lilypip sorts it into three piles, Now, Soon and Someday, so the list stops shouting at you. Then pick the scariest one and tap Break it down. It turns into a river of small stepping stones, and Pip, a little green frog, hops across with you one stone at a time.

START WITH FIVE MINUTES
The sun timer gives you five minutes on the very next stone. When it ends, keep going or stop. Both count.

MADE FOR BRAINS THAT FREEZE
• Brain dump: messy is perfect. One thought per line, or just commas.
• Three piles: Now (never more than three), Soon and Someday.
• Break it down: pick the step size, from a few big chunks to lots of tiny crumbs.
• "It's for" modes: studying, cleaning, work, admin or creative projects.
• Smaller: any step still too big? Split just that one.
• Pick for me: tell Pip how much energy you have, and she chooses.
• Sit with Pip: a quiet full-screen timer with Pip beside you, like a body double.
• Routines and due dates: daily, weekday or weekly tasks that rest until their day. A missed one just waits.
• One small nudge a day from Pip, never at night, and never a guilt trip.
• Tiny wins jar and a pond that grows with every stone, and never shrinks.
• It remembers: open the app tomorrow and Pip tells you which stone you got to.

ON YOUR LOCK SCREEN
The timer shows on your Lock Screen and in the Dynamic Island on iPhone, and as a live notification on Android. Home Screen widgets show your next step and your Now pile, and you can tick a step right there. Ask Siri for your next step, or tell it a thought and stop holding it.

KIND BY DESIGN
No streaks to break, no guilt, no scores. Light and dark themes, large readable type, and sounds and vibration you can switch off.

PRIVATE BY DEFAULT
No sign-up, no ads, no tracking. Your tasks stay on your phone. When you ask for AI help, the text goes to our server only to get the answer and isn't stored. Pro backups are encrypted on your phone with a code only you have. Sign in with Apple or Google if you like, and a new phone opens your backup without the code.

WORKS OFFLINE
Sorting and starter steps for common tasks work with no internet and no AI.

LILYPIP PRO
Free includes the full app and 5 AI helps a day. Pro adds 60 AI helps a day, every step size and "It's for" mode, Smaller, and encrypted backup and sync across your phones. Choose monthly, yearly with a 7-day free trial, or a one-time lifetime purchase. Subscriptions renew automatically unless cancelled at least 24 hours before the period ends; manage them in your store account settings.

Lilypip is a planning tool, not medical advice or treatment.

Terms: <your server URL>/terms
Privacy: <your server URL>/privacy
```

**Keywords (App Store)** [100, comma-separated, no spaces needed; nothing repeated from the name or subtitle, because Apple already searches those]:
`planner,todo,list,focus,timer,procrastination,paralysis,routine,brain,dump,executive,function,chores`

**Category**: Productivity (primary), Health & Fitness is _not_ recommended (it invites medical review). Google Play: Productivity.

**Age rating**: answer "no" to every content question. Apple gives 4+; Google's IARC gives Everyone. The app has no user-to-user contact, no web browsing and no gambling.

**Support URL**: a page or email you can answer. **Marketing URL**: optional.

**What's new (first release)**: `Hello from Pip. Dump your brain, crack a big task into stones, and give it five minutes.`

## Screenshots

Done: a set of six for iPhone, iPad and Android is in the shared project files (`store-screenshots/`, preview in `store-preview-iphone.png`, earlier sets in `previous-*`). Two soft colors take turns, periwinkle and lemon. Pip, the phones and the pond things are real 3D models, big and tilted, and some run from one picture into the next so people want to swipe. Every phone shows the real app. Headlines are two to six words, with one part in a handwritten script:

1. The Lilypip name in fat 3D letters, a tilted phone with the river, Pip on her lily pad: **Big tasks, _tiny steps_**
2. Pip filling the bottom of the picture, three stones with ticks (No sign-up, Works offline, No streaks to break): **Made for _ADHD_ brains**
3. Sticky notes flying around the piles, Pip peeking over the phone: **Dump the mess, Pip _sorts it_**
4. The next step popped out of the plan as a thick card, stones along the bottom: **Only see the _next step_**
5. Sit with Pip on the phone, the five-minute sun in front: **Start with just _five minutes_**
6. Today's jar on the phone, a glass jar of marbles, Pip waving: **Every tiny win _counts_**

The first three show in App Store search results, so they carry the name, who it's for and what it does. Never add ratings, awards, "#1" or user counts unless they are true on the day: both stores reject it, and people notice.

To change one: the Blender scenes and the headline script are in `store-screenshots/source/`, with a short README.

Still to take on a real phone: the Lock Screen timer and widgets (**Your next step, always in view.**).

Sizes: App Store needs 6.9" iPhone (1320 × 2868) and, because the app runs on iPad, 13" iPad (2064 × 2752). Google Play needs at least two phone screenshots (1080 × 1920 or larger) and a 1024 × 500 feature graphic.

## App Store privacy label ("App Privacy")

Answer **Yes, we collect data** and declare exactly these. For each: **not linked to the user's identity** (except User ID, below), **not used for tracking**.

| Apple data type | Purpose | Why |
| --- | --- | --- |
| User Content → Other User Content | App Functionality | Task text sent for AI help (not stored), and encrypted backups for Pro. |
| Identifiers → Device ID | App Functionality | The random device ID for limits and Pro. It is not the advertising ID. |
| Purchases → Purchase History | App Functionality | Whether this device has Pro (via RevenueCat). |
| Diagnostics → Other Diagnostic Data | App Functionality | Short request logs with no user text. |
| Identifiers → User ID | App Functionality | Optional Sign in with Apple: a hash of the Apple user id, joined to a random account id. Mark this one **linked to the user's identity**. |

Do **not** declare: contact info, location, health, contacts, browsing, search, usage data for analytics, or advertising data. Tracking: **No**. This matches `app/ios/App/App/PrivacyInfo.xcprivacy`; if you add a data type there, add it here.

### If you turn on anonymous totals

They're off by default (docs/RUNBOOK.md). Before turning them on, add **Usage Data → Product Interaction**, purpose Analytics, not linked, not tracking, to the App Store label, and the same in `PrivacyInfo.xcprivacy` (`NSPrivacyCollectedDataTypeProductInteraction`, `NSPrivacyCollectedDataTypePurposeAnalytics`), which needs an app update. On Google Play add **App activity → App interactions**, collected, optional, Analytics. Change "no tracking" in the description only if you also stop asking first.

## Google Play data safety form

- **Does your app collect or share any of the required user data types?** Yes.
- **Is all of the user data encrypted in transit?** Yes.
- **Do you provide a way for users to request that their data is deleted?** Yes: in the app (Settings → Delete my data, and Settings → Account → Delete my account). Also give the privacy page URL.
- **Account creation**: optional, with Sign in with Google. Account deletion is in the app (Settings → Account → Delete my account); give the privacy page URL as the web link.

| Data type | Collected | Shared | Optional? | Purpose |
| --- | --- | --- | --- | --- |
| App activity → Other user-generated content | Yes (ephemeral for AI; stored encrypted for Pro backup) | No* | Yes (only when using AI or backup) | App functionality |
| Device or other IDs | Yes | No* | No | App functionality, fraud prevention |
| Financial info → Purchase history | Yes | No* | No | App functionality |
| App info and performance → Diagnostics | Yes | No | No | App functionality |
| Personal info → User IDs | Yes | No | Yes (only if you sign in) | App functionality, account management |

\*Google doesn't count transfers to service providers that process data on your behalf (Cloudflare, Anthropic, Amazon, RevenueCat) as "sharing". Mark "processed ephemerally" for the AI text.

**Data deletion URL** (asked separately): `<your server URL>/privacy`, which explains the in-app button and how to contact you.

## Subscriptions to create

Both stores, entitlement `pro` in RevenueCat (see `docs/SETUP.md` step 7):

| Product | Price (US) | Notes |
| --- | --- | --- |
| Yearly | $34.99 | 7-day free trial for new subscribers. Optional launch offer $24.99 for the first year. |
| Monthly | $4.99 | No trial. |
| Lifetime | $79.99 | Non-consumable (App Store) / one-time product (Google Play). |

**Review notes for Apple** (App Review Information → Notes):

```
Lilypip works without an account. Sign-in (Sign in with Apple, in Settings → Account) is optional; it saves the backup's recovery code to iCloud Keychain. Delete my account is in the same place. AI features need a network connection and are limited to 5 a day on the free tier; the review device gets the same limits. To see Pro, use the sandbox purchase on the paywall (tap any Pro tag). Live Activities: start the five-minute timer, then lock the device.
```

### Usage access (scroll check, Android)

If Play Console asks why the app uses `PACKAGE_USAGE_STATS`:

> Lilypip has an optional feature, off by default, that offers the user a small task step after about 20 minutes in social or video apps. The user turns it on in the app's settings, where it explains what is read, and then allows usage access in Android settings. The check runs on the device. App usage is not stored, logged or sent off the device.

In the data safety form, app activity stays **not collected**, because it never leaves the phone.
