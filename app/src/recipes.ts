/**
 * Hand-written breakdowns for common tasks, for when Pip has no internet or no
 * AI. Each step starts with a verb and is one action. A wrong recipe is worse
 * than none, so a match has to be sure of what the task is: "Buy toilet paper"
 * is not an essay.
 */

interface Recipe {
  match: RegExp;
  /** Fits when the task is to buy or fetch something. */
  errand?: true;
  steps: readonly string[];
}

/** The first match wins, so a narrow one goes before a wide one: "meal prep" before "meal". */
const RECIPES: readonly Recipe[] = [
  {
    match: /^(?!pay\b).*\btax(es)?\b/i,
    steps: [
      'Make a folder called Taxes',
      'Find last year’s return',
      'Download your income forms (W-2, 1099)',
      'Gather receipts for deductions into the folder',
      'Open your tax software or call your preparer',
      'Enter your income forms',
      'Enter deductions and credits',
      'Review the summary for anything odd',
      'Submit and save the confirmation',
    ],
  },
  {
    match: /\blaundry\b|\bwash (the )?clothes\b/i,
    steps: [
      'Carry the laundry basket to the machine',
      'Sort out anything that needs a gentle wash',
      'Load the machine and start it',
      'Set a phone timer for when it finishes',
      'Move everything to the dryer or rack',
      'Fold just the shirts first',
      'Fold the rest',
      'Put one pile away',
      'Put the other piles away',
    ],
  },
  {
    match: /\b(do|wash|dry|clean|finish|load|put away)\b.*\bdishes\b|\bwashing[- ]up\b|\b(clean|tidy|wipe|scrub)\b.*\bkitchen\b|^(the )?(dishes|kitchen)$/i,
    steps: [
      'Clear one spot next to the sink',
      'Put on music or a podcast',
      'Scrape plates into the trash',
      'Load or wash the cups and glasses',
      'Do the plates and bowls',
      'Do the pots and pans',
      'Wipe the counter',
      'Take out the trash if it’s full',
    ],
  },
  {
    match: /\b(clean|tidy)\b.*\b(room|bedroom|apartment|house|flat|space)\b|\b(room|bedroom)\b.*\b(clean|tidy|mess)\b/i,
    steps: [
      'Open a window or a curtain',
      'Grab a trash bag',
      'Pick up all the obvious trash',
      'Gather dishes and take them to the kitchen',
      'Put dirty clothes in the hamper',
      'Make the bed, roughly is fine',
      'Put things back where they live, one surface at a time',
      'Vacuum or sweep the open floor',
      'Take the trash bag out',
    ],
  },
  {
    match: /\b(clean|clear|tidy|organi[sz]e|sort)\b.*\bdesk\b|\bdeclutter\b|\bclutter\b|^(my )?desk$/i,
    steps: [
      'Throw out the obvious trash',
      'Take mugs and dishes to the kitchen',
      'Stack all the papers in one pile',
      'Put pens and small things in one container',
      'Wipe the surface',
      'Sort the paper pile into keep, act and recycle',
    ],
  },
  {
    match: /\b(clean|scrub|tidy)\b.*\b(bathroom|toilet|shower|tub)\b|^(the )?bathroom$/i,
    steps: [
      'Gather a cleaner, a cloth and gloves',
      'Clear things off the counter',
      'Spray the sink, shower and toilet',
      'Wipe the sink and counter',
      'Scrub the toilet',
      'Rinse the shower',
      'Wipe the mirror',
      'Put things back on the counter',
    ],
  },
  {
    match: /^(vacuum|hoover|mop|sweep)\b(?! (bags?|cleaner)\b)|\b(vacuum|hoover|mop|sweep|clean|wash|do)\b.*\bfloors?\b/i,
    steps: [
      'Pick things up off the floor',
      'Plug in the vacuum',
      'Do the room you’re in',
      'Do the hallway',
      'Do one more room',
      'Empty the vacuum and put it away',
    ],
  },
  {
    match: /\binbox\b|\be-?mails\b/i,
    steps: [
      'Open your inbox',
      'Archive anything that needs no action',
      'Star the ones that need a reply',
      'Reply to the shortest one first',
      'Reply to the next one',
      'Snooze or schedule anything that can wait',
      'Close the inbox',
    ],
  },
  {
    match: /\be-?mail\b(?! address)/i,
    steps: ['Open a new message', 'Write one sentence that says what you need', 'Add a hello and a thank you', 'Read it once', 'Send it'],
  },
  {
    match: /\b(reply|respond|write back)\b|^(text|message)\b|\b(send|answer)\b.*\b(text|message)\b/i,
    steps: ['Open the message', 'Decide your answer in one sentence', 'Type a short reply', 'Read it once', 'Send it'],
  },
  {
    match: /^call\b|\b(to|and) call\b|\b(give|make|return)\b.*\bcall\b|\b(phone|ring) (the|my|up|back|mum|mom|dad)\b/i,
    steps: [
      'Find the phone number',
      'Write down the one thing you need to say or ask',
      'Pick a time in the next hour',
      'Make the call',
      'Write down anything they told you',
    ],
  },
  {
    match:
      /\b(book|schedule|make)\b.*\b(appointment|checkup|check-up|cleaning|haircut)\b(?! (list|plan|rota|schedule)\b)|\b(dentist|doctor)\b|\bvet\b(?! the\b)/i,
    steps: [
      'Find the office’s phone number or booking page',
      'Check your calendar for two free times',
      'Call or open the booking page',
      'Book the appointment',
      'Add it to your calendar with a reminder',
    ],
  },
  {
    match:
      /\bgrocer(y|ies)\b|\b(do the|food|weekly) shop(ping)?\b|^shopping$|\bsupermarket\b|\b(buy|get|order|pick up)\b.*\b(milk|bread|eggs|food(?! for\b)|toilet paper)\b/i,
    errand: true,
    steps: [
      'Check the fridge and cupboards',
      'Write the list on your phone',
      'Grab bags and your wallet',
      'Go to the store or open the delivery app',
      'Get everything on the list',
      'Put the cold things away first',
      'Put the rest away',
    ],
  },
  {
    match: /\bmeal ?prep\b/i,
    steps: [
      'Pick two easy recipes',
      'Write a shopping list',
      'Buy the ingredients',
      'Cook the first recipe',
      'Cook the second recipe',
      'Portion into containers',
      'Label and refrigerate',
    ],
  },
  {
    match: /\bcook\b|\b(make|start|plan|prepare)\b.*\b(dinner|lunch|meal)\b(?! (reservation|party|date|meeting)\b)|^(dinner|lunch)( tonight| today)?$/i,
    steps: [
      'Pick one simple recipe',
      'Check you have the ingredients',
      'Get out a pan and a cutting board',
      'Chop what needs chopping',
      'Start cooking',
      'Set the table or grab a plate',
      'Eat',
      'Put leftovers away',
    ],
  },
  {
    match: /\bbills\b|\b(the|my|phone|internet|water|gas|energy|electric(ity)?|card) bill\b|\bpay\b(?! (attention|a visit)\b)|\brent\b(?! an?\b)/i,
    steps: [
      'Find the bill or the due date',
      'Log in to the account or banking app',
      'Check the amount',
      'Make the payment',
      'Save the confirmation',
      'Set a reminder for next time',
    ],
  },
  {
    match: /\bbudget\b(?! meeting\b)|\bfinances?\b|\bspending\b/i,
    steps: [
      'Open your banking app',
      'Write down your monthly income',
      'List your fixed bills',
      'Look at last month’s spending',
      'Pick one category to watch',
      'Set a simple limit for it',
    ],
  },
  {
    match: /\b(study|studying|exams?|quiz|revise|revision)\b|\bfor (a|the|my) test\b/i,
    steps: [
      'Put your phone in another room or on Focus',
      'Open your notes for one topic',
      'Skim the headings',
      'Read one section',
      'Write three things you remember without looking',
      'Check them against your notes',
      'Do one practice question',
      'Pick the next topic',
    ],
  },
  {
    match: /\bhomework\b|\bassignment\b|\bworksheet\b/i,
    steps: [
      'Open the assignment',
      'Read the instructions twice',
      'Do the easiest question first',
      'Do the next question',
      'Mark the ones you’re stuck on',
      'Ask or look up the stuck ones',
      'Check it once and hand it in',
    ],
  },
  {
    match:
      /^(?!(re-?read|read|report|review|send|share|submit|print|find)\b).*(\b(essay|report|article|blog post|thesis|chapter)\b|\b(term|research) paper\b|\b(write|finish|draft)\b.*\b(paper|draft)\b)/i,
    steps: [
      'Open a blank document and give it a title',
      'Write one sentence about the main point',
      'List three things you want to say',
      'Write a messy first paragraph',
      'Write a messy paragraph for each point',
      'Write a short ending',
      'Read it once and fix the worst bits',
      'Save and send or submit',
    ],
  },
  {
    match: /\b(presentation|slides|slide deck|keynote)\b|\b(give|prepare|practi[cs]e|write)\b.*\b(talk|speech)\b/i,
    steps: [
      'Write the one thing people should remember',
      'List three supporting points',
      'Make a title slide',
      'Make one slide per point',
      'Add one picture or example per slide',
      'Practise out loud once',
      'Fix what felt awkward',
    ],
  },
  {
    match: /\b(cv|cover letter)\b|\w resume\b|^resume$|\bjob (application|search|hunt)\b|\bapply\b.*\b(job|role|position)\b/i,
    steps: [
      'Open your current resume',
      'Read the job post and highlight three requirements',
      'Update your summary for this job',
      'Add one achievement that matches each requirement',
      'Check names, dates and contact details',
      'Save as PDF',
      'Submit the application',
    ],
  },
  {
    match: /\b(workout|work out|exercise|yoga|go for a (run|walk)|go running)\b|\bgym\b(?! ?(bag|membership)\b)/i,
    steps: [
      'Put on your workout clothes',
      'Fill a water bottle',
      'Get out the door or onto the mat',
      'Warm up for five minutes',
      'Do the main part',
      'Cool down and stretch',
    ],
  },
  {
    match: /\bpack(ing)?\b.*\b(trip|travel|holiday|vacation|weekend|suitcase)\b|\bsuitcase\b/i,
    steps: [
      'Check the weather where you’re going',
      'Count the days and nights',
      'Put your bag open on the bed',
      'Lay out clothes for each day',
      'Add underwear, socks and something to sleep in',
      'Pack your wash bag',
      'Add chargers and any medicine',
      'Put tickets, ID and keys by the door',
      'Close the bag',
    ],
  },
  {
    match: /^moving$|\b(move|moving) (house|home|out|in|day|flat|apartment)\b|\bpack(ing)?\b.*\b(boxes|house|flat|apartment|room|kitchen)\b/i,
    steps: [
      'Get boxes and tape',
      'Pick one room to start',
      'Pack the things you won’t need this week',
      'Label each box with the room',
      'Stack finished boxes by the door',
      'Pick the next room',
    ],
  },
  {
    match: /\b(renew|replace|apply|get)\b.*\b(passport|licen[cs]e|permit|visa)\b|\bpassport (renewal|application)\b|\bforms?\b|\bpaperwork\b|\bapplication\b/i,
    steps: [
      'Find the official website for the form',
      'Check what documents you need',
      'Gather the documents in one place',
      'Fill in the form',
      'Get a photo if one is needed',
      'Pay the fee',
      'Submit it and save the confirmation',
    ],
  },
  {
    match:
      /\b(service|repair|fix|inspect)\w*\b.*\bcar\b|\bcar\b.*\b(serviced?|repair(s|ed)?|fixed|inspection|garage|mechanic|mot)\b|\boil change\b|\bmechanic\b/i,
    steps: [
      'Find the garage’s number or booking page',
      'Pick a time that works',
      'Book it',
      'Add it to your calendar',
      'Clear personal things out of the car',
      'Drop the car off',
    ],
  },
  {
    match: /\b(sort|organi[sz]e|tidy|clear|clean|delete|go through)\b.*\b(photos?|pictures?)\b|\bcamera roll\b/i,
    steps: [
      'Open your photo app',
      'Pick one month to start',
      'Delete obvious blurry shots and screenshots',
      'Favourite the ones you love',
      'Move the month’s best into an album',
      'Pick the next month',
    ],
  },
];

/** Getting a thing, changing it or giving it up isn't the chore it's for: "Buy a kitchen table" is no reason to wash up. */
const ERRAND = /^(buy|order|sell|return|cancel|pick up|paint|assemble|set up|set\b.*\bup)\b/i;

export function recipeFor(title: string): readonly string[] | undefined {
  const errand = ERRAND.test(title);
  return RECIPES.find((r) => r.match.test(title) && (r.errand || !errand))?.steps;
}

/** For anything else. */
export const ANY_TASK: readonly string[] = [
  'Write one line on what “done” looks like',
  'Gather what you need in one place',
  'Do the smallest first piece, two minutes tops',
  'Do the next small piece',
  'Take a short break',
  'Do the next small piece',
  'Check what’s left and note the next step',
  'Finish the last piece',
  'Put things away and tick it off',
];
