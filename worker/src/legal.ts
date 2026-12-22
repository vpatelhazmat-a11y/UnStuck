import type { Env } from './env';

/**
 * The public privacy policy and terms, served at /privacy and /terms.
 *
 * Apple and Google require both links for subscription apps. They are served by
 * this Worker so there is nothing else to host. The owner's name and contact
 * email come from the LEGAL_NAME and CONTACT_EMAIL vars in wrangler.jsonc.
 *
 * Keep these pages true: if a change adds a service, a data type or a price
 * rule, update them in the same pull request. They are a starting draft, not
 * legal advice, and should be reviewed by a lawyer before launch.
 */

export const LEGAL_UPDATED = '21 December 2026';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function who(env: Env): { name: string; contact: string } {
  const name = esc((env.LEGAL_NAME ?? '').trim() || 'the developer of Lilypip');
  const email = (env.CONTACT_EMAIL ?? '').trim();
  const contact = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email)
    ? `<a href="mailto:${esc(email)}">${esc(email)}</a>`
    : 'the support link on the app’s store page';
  return { name, contact };
}

const STYLE = `
:root{--ink:#14110f;--paper:#f3efe7;--cobalt:#2f45ff;--muted:#4a4540}
@media (prefers-color-scheme:dark){:root{--ink:#f4f1ea;--paper:#14110f;--cobalt:#9aa6ff;--muted:#c9c2b8}}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:17px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:42rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
h1{font-size:2.1rem;line-height:1.15;margin:0 0 .25rem;letter-spacing:-.01em}
h2{font-size:1.2rem;margin:2.2rem 0 .4rem}
.upd{color:var(--muted);margin:0 0 2rem}
.lede{font-size:1.1rem}
a{color:var(--cobalt)}
ul{padding-left:1.25rem}
li{margin:.3rem 0}
footer{margin-top:3rem;color:var(--muted);font-size:.95rem}
`;

function page(title: string, body: string, other: { href: string; label: string }): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${title} · Lilypip</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${body}
<footer><a href="${other.href}">${other.label}</a></footer>
</main>
</body>
</html>`;
}

const COUNTS_HTML = `<h2>Anonymous daily totals (only if you say yes)</h2>
<p>Lilypip may ask if it can count you in. If you say yes, your phone sends a few numbers now and then, such as “4 stones, 1 timer”, along with the day, whether it’s an iPhone or Android phone, and whether you’ve had the app a week, a month or longer. Our server adds them to everyone’s total for that day and keeps only the total. It doesn’t store which phone they came from, and the numbers never include what you type. We use them to see which parts of the app help.</p>
<p>It’s off unless you turn it on, and you can turn it off again in Settings. Totals can’t be deleted for one person, because we can’t tell whose they were.</p>

`;

/** `counts`: whether anonymous daily totals are switched on, so the page always says what is true today. */
export function privacyHtml(env: Env, counts = false): string {
  const { name, contact } = who(env);
  return page(
    'Privacy policy',
    `<h1>Privacy policy</h1>
<p class="upd">Last updated ${LEGAL_UPDATED}</p>
<p class="lede">Lilypip is built to know as little about you as it can. Your tasks live on your phone. You don’t need an account. There are no ads and no tracking${counts ? '' : ', and no analytics'}.</p>
<p>This policy explains what Lilypip, the app made by ${name} (“we”), does with information. Questions: ${contact}.</p>

<h2>What stays on your phone</h2>
<p>Your tasks, steps, piles, tiny wins and settings are stored on your device. We never see them unless you ask the AI for help or turn on backup, as described below. Deleting the app deletes them.</p>
<p>If your phone makes its own backups (iCloud Backup or Google’s Android backup), your list may be part of them, like the data of your other apps. Those backups belong to you and are handled by Apple or Google. We can’t see them.</p>

<h2>When you use AI help</h2>
<p>When you tap Sort, Break it down or Smaller, the text of those tasks is sent over an encrypted connection to our server, which passes it to an AI model and sends the answer back to your phone. We do not store that text, and our server logs never contain it.</p>
<p>The AI model is provided by Anthropic. If Anthropic is unavailable, the same request may go to Anthropic’s models on Amazon Web Services (Amazon Bedrock). Both process it only to produce the answer, under terms that don’t let them use it to train their models. They may keep it briefly for safety and abuse checks under their own policies. Don’t put anything in a task that you wouldn’t want processed this way. You can use Lilypip fully without AI.</p>

<h2>What our server keeps</h2>
<ul>
<li><strong>A random device ID</strong> the app makes on first launch. It isn’t linked to your name, email, phone number or advertising ID.</li>
<li><strong>A device check</strong> from Apple (App Attest) or Google (Play Integrity) that shows requests come from the real app on a real phone. It stops abuse and doesn’t identify you.</li>
<li><strong>Usage counts</strong>: how many AI helps your device used in the last 24 hours, so we can apply the daily limit.</li>
<li><strong>Whether you have Pro</strong>, as reported by the app store through our payments provider.</li>
<li><strong>Short technical logs</strong>: which feature was called, whether it worked, how long it took and a short prefix of the device ID. Never what you typed.</li>
</ul>

${counts ? COUNTS_HTML : ''}<h2>Signing in (optional)</h2>
<p>You can sign in with Apple on iPhone or with Google on Android. You never have to. When you do, Apple or Google tells our server a user ID for you. We keep only a one-way hash of it, joined to a random account ID and the devices you signed in on. We don’t ask for or keep your name or email.</p>
<p>If backup is on, the app saves your recovery code in your iCloud Keychain or your Google account, so a new phone signed in the same way can open your backup. That code goes to Apple or Google, not to us, and we still can’t read your backup.</p>
<p>To sign out or delete your account, open Settings in the app. Deleting your account removes it, its sign-ins and the saved recovery code, and signs out every phone. On iPhone we also ask Apple to end Lilypip’s access to your Apple ID.</p>

<h2>Backup and sync (Pro)</h2>
<p>If you turn on backup, your tasks are encrypted on your phone with a key made from a recovery code that only you have, then stored on our server. We can’t read them, and we can’t recover them if you lose the code. A backup that no device has used for 400 days deletes itself.</p>

<h2>Purchases</h2>
<p>Subscriptions and lifetime purchases go through the App Store or Google Play. We never see your card details. We use RevenueCat to check purchases; it receives your random device ID and the store’s purchase record.</p>

<h2>Notifications</h2>
<p>Timer alerts, the Lock Screen timer and the trial reminder are created on your phone. We don’t send push notifications and we don’t collect a push token.</p>

<h2>Scroll check (optional)</h2>
<p>You can ask Lilypip to offer you a small step when you’ve been scrolling for a while. On Android, that needs usage access, which you allow in Android’s own settings. The app then looks at whether one of a short list of scrolling apps has been open, on your phone only. It doesn’t save which apps you use, and nothing about it is sent to us or anyone else. On iPhone you connect it yourself with a Shortcuts automation, and Lilypip isn’t told which app you opened.</p>

<h2>Who processes data for us</h2>
<ul>
<li>Cloudflare: runs our server and stores encrypted backups.</li>
<li>Anthropic, and Amazon Web Services as a fallback: AI answers.</li>
<li>RevenueCat: purchase status.</li>
<li>Apple and Google: app stores, device checks, payments and the optional sign-in.</li>
</ul>
<p>We don’t sell or share your information for advertising, and we don’t use it to build a profile of you. These providers may process data in the United States and other countries.</p>

<h2>Deleting your data</h2>
<p>In the app, open Settings and choose <strong>Delete my data</strong>. That erases your tasks and settings on the phone, your backup on our server, your account if you signed in, and your device’s usage history. We keep only the record that you bought Pro, so you don’t lose what you paid for. Uninstalling the app removes everything on the phone.</p>

<h2>Your rights</h2>
<p>Depending on where you live, you may have the right to access, correct, delete or move your data, and to object to how it’s used. Because we hold so little, the Delete my data button covers most of this. For anything else, contact us at ${contact}. If you are in the EU or UK, you can also complain to your data protection authority.</p>

<h2>If something worrying comes up</h2>
<p>If a task suggests you might be in crisis, Lilypip shows a card with crisis line links. That happens on your phone; nothing about it is stored or logged. Lilypip is not a medical or mental health service.</p>

<h2>Children</h2>
<p>Lilypip is not directed at children under 13, and we don’t knowingly collect information from them.</p>

<h2>Changes</h2>
<p>If this policy changes, we’ll update the date at the top. If a change affects what we collect, we’ll say so in the app before it takes effect.</p>`,
    { href: '/terms', label: 'Terms of use' },
  );
}

export function termsHtml(env: Env): string {
  const { name, contact } = who(env);
  return page(
    'Terms of use',
    `<h1>Terms of use</h1>
<p class="upd">Last updated ${LEGAL_UPDATED}</p>
<p class="lede">The short version: Lilypip is a tool to help you start. Use it kindly, know that the AI can be wrong, and manage your subscription in your app store.</p>
<p>These terms are an agreement between you and ${name} (“we”) about the Lilypip app. By using the app you accept them. Questions: ${contact}.</p>

<h2>What Lilypip is, and isn’t</h2>
<p>Lilypip helps you sort tasks, break them into steps and start with a short timer. It is not medical, psychological or professional advice, and it doesn’t diagnose or treat any condition, including ADHD. If you are in crisis, contact local emergency services or a crisis line.</p>

<h2>AI suggestions</h2>
<p>Sorting and step suggestions come from an AI model and can be incomplete, wrong or unsuitable. Use your own judgement, especially for anything involving money, health, safety or legal matters. Free users get a limited number of AI helps a day, and Pro users a higher limit. We may pause AI features for maintenance or to prevent abuse; the rest of the app keeps working.</p>

<h2>Pro, subscriptions and trials</h2>
<ul>
<li>Pro is sold as a monthly or yearly subscription, or as a one-time lifetime purchase. Prices are shown in the app before you buy and are set by your app store in your currency.</li>
<li>Payment is charged to your Apple ID or Google Play account. Subscriptions renew automatically unless you cancel at least 24 hours before the end of the current period.</li>
<li>If a free trial is offered, you are charged when it ends unless you cancel before then. The app reminds you two days before.</li>
<li>Manage or cancel in your App Store or Google Play account settings. Deleting the app doesn’t cancel a subscription.</li>
<li>Refunds are handled by Apple or Google under their policies.</li>
<li>“Lifetime” means for as long as we offer the app and its Pro features.</li>
</ul>

<h2>Your content</h2>
<p>Your tasks are yours. You give us only the permission needed to process them when you ask for AI help or turn on backup, as described in the <a href="/privacy">privacy policy</a>. You are responsible for keeping your backup recovery code; without it we can’t restore your backup.</p>

<h2>Fair use</h2>
<p>Don’t misuse the app or its server: no attempts to get around limits, device checks or payments, no automated or bulk use, no reverse engineering of the server, and nothing illegal or harmful. We may suspend AI access for a device that does.</p>

<h2>Changes and availability</h2>
<p>We may change, add or remove features, and we can’t promise the app or its server will always be available or free of errors. If we change these terms in a way that matters, we’ll update the date at the top and tell you in the app.</p>

<h2>Liability</h2>
<p>The app is provided “as is”. To the extent the law allows, we aren’t liable for indirect or consequential losses, or for decisions you make based on its suggestions, and our total liability is limited to what you paid for Lilypip in the 12 months before the claim. Nothing in these terms limits rights you have under consumer law that can’t be waived.</p>

<h2>App stores</h2>
<p>These terms are between you and us, not Apple or Google. Apple and its subsidiaries are third-party beneficiaries of these terms for users of the iOS app and may enforce them. Apple’s and Google’s own terms also apply to your use of their stores.</p>`,
    { href: '/privacy', label: 'Privacy policy' },
  );
}

/** HTML response with a strict policy: no scripts, no outside resources. */
export function htmlResponse(html: string): Response {
  return new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=3600',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    },
  });
}
