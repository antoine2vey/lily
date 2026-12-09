import { scopeLines } from './scope-lines'

export const en = {
  metadata: {
    title: 'Lily: Plant Care App with Smart Watering Reminders',
    description:
      'Lily is a plant care app that times each watering to your plant, its light and the season. Smart reminders, AI diagnosis and care guides.',
    ogTitle: 'Lily — Never lose a plant again',
    ogDescription:
      'Smart reminders, AI diagnosis, and care schedules personalized to every plant in your home.',
    imageAlt: 'Lily, the plant care app',
  },
  Header: {
    themeLight: 'Light mode',
    themeDark: 'Dark mode',
    about: 'About',
    blog: 'Blog',
    getApp: 'Get the app',
    langSwitch: 'FR',
  },
  Timelapse: {
    kicker: 'Plant care app with smart watering reminders',
    title: 'Same plant. Same window.',
    titleEm: 'One has Lily.',
    sub: 'Drag through a year. Lily moves every watering around heatwaves, holidays and winter light. The other one gets watered on Sundays.',
    cta: 'Get Lily, free',
    ctaSecondary: 'See the app',
    tagLily: 'With Lily',
    tagGuess: 'Every Sunday',
    play: 'Play the year',
    pause: 'Pause',
    replay: 'Replay the year',
    slider: 'Month of the year',
    dragMe: 'drag me',
    fine: 'Illustrative timelapse',
    months: [
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
    ],
    lily: [
      {
        when: 'Jun 10',
        title: 'Meet your pothos',
        body: 'Bright, indirect light. Water every 6 days.',
      },
      {
        when: 'Jun 28',
        title: 'Sunny week ahead',
        body: 'Watering moved up to Thursday.',
      },
      {
        when: 'Jul 14',
        title: 'Heatwave tomorrow, 34°',
        body: 'Water today instead of Sunday.',
      },
      {
        when: 'Aug 9',
        title: 'Away Aug 10 to 18?',
        body: 'Give it a deep soak tonight.',
      },
      {
        when: 'Aug 27',
        title: 'Welcome back',
        body: 'Soil is dry. Water it today.',
      },
      {
        when: 'Sep 18',
        title: 'Light is dropping',
        body: 'Watering every 8 days now.',
      },
      {
        when: 'Oct 12',
        title: 'Shorter days, slower drying',
        body: 'Next watering moved to Saturday.',
      },
      {
        when: 'Nov 1',
        title: 'Skip this week',
        body: 'Soil is still damp. No water needed.',
      },
      {
        when: 'Nov 20',
        title: 'Heating is on',
        body: 'Dry air. Check the soil a day early.',
      },
      {
        when: 'Dec 16',
        title: 'Frost warning',
        body: 'Move it 30 cm back from the glass.',
      },
      {
        when: 'Jan 18',
        title: 'Snow tonight, −1°',
        body: 'Light watering only. It is resting.',
      },
      {
        when: 'Feb 12',
        title: 'Days are getting longer',
        body: 'Rotate the pot a quarter turn.',
      },
      {
        when: 'Mar 7',
        title: 'First new leaf of spring',
        body: 'Back to watering every 6 days.',
      },
      {
        when: 'Mar 24',
        title: 'Growing season is back',
        body: 'Feeding starts this week.',
      },
      {
        when: 'Apr 18',
        title: 'Roots out of the drainage hole',
        body: 'Time to repot, one size up.',
      },
      {
        when: 'May 12',
        title: 'One year on the sill',
        body: 'Twice the size it was in June.',
      },
    ],
    guesses: [
      'Water it every Sunday. Easy.',
      'It is sunny. Plants love sun.',
      'Is it hot in here or is it just me?',
      'Did I water it before leaving? Probably.',
      'Crunchy soil. Extra big glass, then.',
      'Every Sunday, like the label says.',
      'A few yellow leaves is normal, right?',
      'Why are the leaves going crispy?',
      'The radiator spot looks cosy.',
      'Plants rest in winter, right?',
      'Maybe it needs more water.',
      'Maybe it needs less water.',
      'It will bounce back. Probably.',
      'Two leaves left. That still counts.',
      'Garden centre has pothos on sale…',
    ],
  },
  WaterCombo: {
    title: 'Never lose a plant',
    titleEm: 'again.',
    sub: 'Smart reminders, AI diagnosis and care schedules for every plant you own.',
    cta: 'Get Lily, free',
    ctaSecondary: 'See how it works',
    hints: [
      'Go on. Tap “Water All”.',
      'Keep going…',
      "Don't stop now.",
      'You absolute gardener.',
    ],
    phoneLabel: 'Interactive preview of the Lily home screen',
    greeting: 'Good morning,',
    weather: '18°C · 12 plants adjusted',
    addPlant: 'Add plant',
    askLily: 'Ask Lily',
    today: 'TODAY',
    tasks: '{done}/6 tasks done',
    level: 'Level 4 · 11 achievements',
    hydration: 'Hydration Time',
    hydrationStates: [
      '3 plants need water today',
      'Almost there…',
      'Hydrated. Extremely hydrated.',
    ],
    plants: ['Snake Plant', 'Pothos', 'Fern'],
    attention: 'Needs Attention',
    attentionCount: '5 plants',
    week: 'This Week',
    days: ['TODAY', 'FRI', 'SAT', 'SUN', 'MON', 'TUE'],
    tabs: ['Home', 'My Plants', 'Care', 'Profile'],
    tiers: [
      {
        label: '',
        button: 'Water All',
      },
      {
        label: 'Nice!',
        button: 'Again!',
      },
      {
        label: 'Sprouting!',
        button: 'More water',
      },
      {
        label: 'In full bloom!',
        button: 'Keep going',
      },
      {
        label: 'Jackpot!',
        button: 'MAX WATER',
      },
    ],
    rare: '✦ Rare golden leaf ✦',
  },
  Bits: {
    kicker: 'And the rest',
    title: 'The little things,',
    titleEm: 'sorted.',
    rooms: {
      title: 'Rooms',
      body: "Group plants by room or balcony and note how much light each spot gets. Lily tells you when a room's light does not match what a plant needs.",
      items: [
        {
          emoji: '🛋️',
          name: 'Living Room',
          count: 4,
          light: '⛅ Bright indirect',
          outdoor: false,
        },
        {
          emoji: '🛏️',
          name: 'Bedroom',
          count: 2,
          light: '⛅ Bright indirect',
          outdoor: false,
        },
        {
          emoji: '☀️',
          name: 'Balcony',
          count: 2,
          light: '☀️ Direct light',
          outdoor: true,
        },
      ],
      outdoor: 'Outdoor',
      plants: { one: '1 plant', other: '{count} plants' },
    },
    home: {
      title: 'On your home screen',
      body: 'The Today widget shows what is due at a glance. On iPhone, a Live Activity keeps the count on your lock screen when care is due.',
      widget: 'Today',
      queue: [
        { name: 'Snake Plant', type: 'watering', late: 2 },
        { name: 'Fern', type: 'watering', late: 1 },
        { name: 'Monstera', type: 'fertilization', late: 1 },
        { name: 'Calathea', type: 'fertilization', late: 0 },
        { name: 'Pothos', type: 'watering', late: 0 },
      ],
      action: { watering: 'Water', fertilization: 'Fertilize' },
      late: { one: '1 day late', other: '{count} days late' },
      caption: { one: 'plant needs care', other: 'plants need care' },
      more: { one: '+1 plant', other: '+{count} plants' },
      allDone: 'All done for today',
      activity: {
        title: '🌱 Tend your jungle',
        headline: {
          one: '1 plant needs care today',
          other: '{count} plants need care today',
        },
      },
      lock: { date: 'Thursday 19 November', time: '08:30' },
    },
    cemetery: {
      title: 'The cemetery. Yes, really.',
      body: 'When a plant dies, you say goodbye. Reminders stop, its photos and history stay, and the cause is noted so the next one lives longer. Changed your mind? Bring it back.',
      try: 'Tap Bring back.',
      plant: {
        name: 'Basil',
        category: 'Herb',
        lived: 'Lived with you for 1 year and 2 months',
        died: 'Died on March 14, 2026',
        cause: 'Overwatering',
      },
      back: 'Bring back',
      empty: 'No losses yet',
      toast: '{name} is back!',
    },
    devices: {
      title: 'Everywhere you are',
      body: 'Lily runs on iPhone and iPad today, and Android is on the way. Your plants live in your account, so they follow you to every device you sign in on.',
      names: ['iPhone', 'iPad', 'Android'],
      time: '13:31',
      padDate: 'Thu 21 Nov',
      greeting: 'Good morning,',
      user: 'Alex ☀️',
      weather: '18°C · 12 plants adjusted',
      addPlant: 'Add plant',
      askLily: 'Ask Lily',
      today: 'TODAY',
      tasks: '1/6 tasks done',
      level: 'Level 4 · 11 achievements',
      hydration: 'Hydration Time',
      hydrationSub: '3 plants need water today',
      plants: ['Snake Plant', 'Pothos', 'Fern'],
      waterAll: 'Water All',
      attention: 'Needs Attention',
      attentionCount: '5 plants',
      week: 'This Week',
      days: ['TODAY', 'FRI', 'SAT', 'SUN', 'MON', 'TUE'],
      tabs: ['Home', 'My Plants', 'Care', 'Profile'],
    },
  },
  Story: {
    kicker: 'Inside Lily',
    title: 'Five chapters.',
    titleEm: 'Zero guesswork.',
    lede: 'Everything Lily does for the plants on your windowsill, in the order you will meet it.',
    toc: [
      { title: 'Scan it', sub: 'Photo in, care plan out' },
      { title: 'Know when', sub: 'Reminders that read the forecast' },
      { title: 'Ask Lily', sub: 'An expert who has read the file' },
      { title: 'Remember everything', sub: 'A journal for every leaf' },
      { title: 'Share the jungle', sub: 'Rooms, light and your people' },
    ],
    partLabels: [
      'Scan it, Know when, Ask Lily',
      'Remember everything, Share the jungle',
    ],
    scan: {
      title: 'Scan it.',
      body: 'Snap the mystery plant from the garden centre. Lily names the species and writes its care plan before you have found a saucer for it.',
      steps: ['Scan', 'Check the match', 'Add to Collection'],
      note: 'Or pick a photo from your gallery, or add it by hand. The camera reads the light too, in lux.',
      try: 'Tap the shutter on the phone.',
    },
    care: {
      title: 'Know when.',
      body: "Every plant gets its own watering, feeding and misting schedule. Lily checks the forecast and the season's light, then moves the date for you. You just see the new date on Care.",
      weather: [
        {
          emoji: '🌧️',
          title: 'Heavy rain outdoors',
          body: 'Outdoor plants skip a watering after 6mm of rain, or a wet forecast.',
        },
        {
          emoji: '☀️',
          title: 'Three hot days in a row',
          body: 'Potted plants get watered sooner.',
        },
        {
          emoji: '🌙',
          title: 'Short winter days',
          body: 'Indoor plants wait longer between waterings.',
        },
      ],
      pills: [
        'Reminders at the time you pick',
        'Today widget',
        'Live Activity on iPhone',
      ],
      try: 'Tap a task on the phone to complete it.',
    },
    ask: {
      title: 'Ask Lily.',
      body: 'Yellow leaves, brown tips, tiny bugs, a suspicious smell from the pot. Lily already knows the plant, its schedule and every care you logged. Add a photo and it looks too.',
      me: 'Why are the tips going brown?',
      lilyName: 'Lily',
      lily: 'There are three likely causes for your Aloe: gentle underwatering, mineral buildup from tap water, and occasional sunburn from harsh afternoon sun.',
      try: 'Tap the field on the phone, then send.',
    },
    log: {
      title: 'Remember everything.',
      body: 'Log a watering, a feed, a misting or a repot in a few taps. Every plant keeps its care history and a growth journal of photos, back to the day it was three leaves and a stick.',
      types: ['Watering', 'Fertilization', 'Misting', 'Repotting'],
      grave: {
        name: 'Basil, 2025 to 2026',
        cause: 'Cause: Overwatering',
        back: 'Bring back',
      },
      graveCopy:
        'And if one does not make it, you say goodbye. Its photos and history stay in the cemetery, the cause is noted so the next one lives longer, and you can always bring it back.',
      try: 'Tap + on the phone, then Save Log.',
    },
    share: {
      title: 'Share the jungle.',
      body: 'Group plants by room and see how much light each spot gets. Then bring in the people you live with, so the watering is not all on you.',
      rooms: [
        { name: 'Living Room', lux: 3, meta: '4 plants · Bright indirect' },
        { name: 'Kitchen', lux: 3, meta: '2 plants · Bright indirect' },
        { name: 'Balcony', lux: 4, meta: '2 plants · Direct light · Outdoor' },
      ],
      more: 'Meet Canopy',
      try: 'Tap Invite a member on the phone.',
    },
    marquee: {
      label: 'Plants and care',
      plants: [
        'Monstera',
        'Pothos',
        'Fiddle leaf fig',
        'Snake plant',
        'Calathea',
        'Peace lily',
        'Aloe vera',
        'Boston fern',
        'African violet',
        'Anthurium',
      ],
      actions: ['Water', 'Mist', 'Fertilise', 'Repot', 'Scan', 'Log it'],
    },
  },
  Together: {
    kicker: 'Together and away',
    title: 'Plants are a',
    titleEm: 'group project.',
    canopy: {
      title: 'Canopy is your plant household.',
      lede: 'Invite the people you live with and choose which plants they see. The rest stay yours.',
      facts: [
        { dt: '9 people', dd: 'can join your Canopy.' },
        { dt: '7 days', dd: 'is how long an invite link works.' },
        {
          dt: 'Own hour',
          dd: 'Everyone gets reminders at the time that suits them.',
        },
      ],
      inviteKicker: 'Invite to Canopy',
      inviteName: "Alex's flat",
      link: 'Link works for 7 days',
      copy: 'Copy link',
      members: [
        {
          initial: 'A',
          name: 'Alex',
          meta: '12 plants · owner',
          time: '08:30',
          tone: 'primary',
        },
        {
          initial: 'S',
          name: 'Sam',
          meta: '5 shared plants',
          time: '07:15',
          tone: 'water',
        },
        {
          initial: 'J',
          name: 'Jo',
          meta: '3 shared plants',
          time: '19:00',
          tone: 'coral',
        },
      ],
    },
    away: {
      title: 'While you are',
      titleEm: 'away.',
      lede: 'A long weekend, start to finish. Nobody comes home to a crispy fern.',
      leave: {
        day: 'Friday · 18:40',
        title: 'You leave.',
        body: 'Switch on vacation mode. Your reminders pause until you are back.',
        toggle: 'Vacation mode',
        paused: 'Paused until Monday',
        days: ['FRI', 'SAT', 'SUN', 'MON'],
      },
      waters: {
        day: 'Saturday · 09:00',
        title: 'Sam waters.',
        body: 'You handed three plants to Sam for the weekend, with a note. Sam accepted, did the rounds, and you can see exactly what happened.',
        done: 'Sam watered 3 plants',
        plants: 'Monstera, Pothos, Fern',
        noteLabel: 'Your note:',
        note: 'the fern drinks fast, check it first.',
      },
      back: {
        day: 'Monday · 08:00',
        title: "You're back.",
        body: 'Due dates moved forward, so you ease back in instead of facing a pile of overdue tasks.',
        shifts: [
          { task: 'Mist calathea', from: 'Sat', to: 'Tue' },
          { task: 'Feed pothos', from: 'Sun', to: 'Thu' },
        ],
      },
    },
  },
  Proof: {
    heading: 'People and their plants',
    stats: [
      { value: '10,000+', label: 'plants tracked' },
      { value: '4.8', star: true, label: 'on the App Store' },
      { value: '7 days', label: 'free, every feature' },
      { value: '289', label: 'free care guides' },
    ],
    reviews: [
      {
        quote:
          "I used to forget to water my plants for weeks at a time. Since using Lily, I haven't lost a single one. The reminders are perfectly timed and it feels like having a plant expert in my pocket.",
        initial: 'S',
        name: 'Sarah K.',
        detail: '8 plants',
        tone: 'primary',
      },
      {
        quote:
          'The AI diagnosis feature is genuinely impressive. It identified root rot on my monstera before it was obvious to me and gave me a step-by-step recovery plan. Plant saved!',
        initial: 'M',
        name: 'Marcus T.',
        detail: '14 plants',
        tone: 'coral',
      },
      {
        quote:
          "I've tried every plant app out there. Lily is the only one that actually sticks because the care schedules adapt to each plant individually. My whole collection is thriving.",
        initial: 'P',
        name: 'Priya L.',
        detail: '23 plants',
        tone: 'water',
      },
    ],
    prev: 'Previous review',
    next: 'Next review',
    count: '{n} / {total}',
  },
  Pricing: {
    kicker: 'Pricing',
    title: 'One week free.',
    titleEm: 'Every feature.',
    lede: 'Try all of Lily for 7 days. Then pick the pace that suits you.',
    pre: '$',
    post: '',
    monthly: {
      name: 'Monthly',
      amount: '2.99',
      per: 'per month',
      note: 'Stay as long as your plants need you.',
    },
    yearly: {
      name: 'Yearly',
      save: 'Save 33%',
      amount: '24.99',
      per: 'per year',
      note: 'About $2.08 a month.',
    },
    fine: [
      { mark: '3', text: 'We remind you 3 days before the trial ends.' },
      {
        mark: '✕',
        text: 'Cancel any time in App Store or Google Play settings.',
      },
      {
        mark: '✓',
        text: 'Skip it and your collection and history stay readable. Reminders and Ask Lily stop.',
      },
    ],
    cta: 'Start your free week',
  },
  Faq: {
    kicker: 'FAQ',
    title: 'Good questions.',
    items: [
      {
        q: 'How much does Lily cost?',
        a: 'The first 7 days are free, with every feature. After that it is $2.99 a month or $24.99 a year, which works out to about $2.08 a month.',
      },
      {
        q: 'Will I be charged when the trial ends?',
        a: 'Only if you keep going. Lily reminds you 3 days before the trial ends, and you can cancel any time from App Store or Google Play settings.',
      },
      {
        q: "What happens if I don't subscribe?",
        a: 'Your account stays readable, so your collection and care history are still there. Reminders and Ask Lily stop.',
      },
      {
        q: 'How does Lily decide when to water?',
        a: "Each plant has its own schedule for watering, fertilising and misting. Lily adjusts it for local rain and heat and, for indoor plants, for the season's light. You choose the time of day your reminders arrive.",
      },
      {
        q: 'Can I share plants with my household?',
        a: 'Yes. With Canopy you invite up to 9 people with a link that works for 7 days. You choose which plants to share, and everyone gets reminders at their own time.',
      },
      {
        q: 'Which devices does Lily work on?',
        a: 'iPhone and iPad today, synced across both, with Android on the way. On iPhone you also get a Today widget and a Live Activity on the lock screen when care is due.',
      },
    ],
  },
  Category: {
    'care-guides': 'Care guides',
    watering: 'Watering',
    'plant-problems': 'Plant problems',
    pests: 'Pests and diseases',
    'houseplant-basics': 'Houseplant basics',
  },
  Blog: {
    kicker: 'From the blog',
    title: 'Read up.',
    all: 'All {n} care guides',
    read: 'Read the guide',
  },
  Cta: {
    title: 'Your plants are',
    titleEm: 'waiting.',
    lede: 'Seven days free on iPhone and iPad.',
    appStoreSmall: 'Download on the',
    appStore: 'App Store',
    googlePlaySmall: 'Get it on',
    googlePlay: 'Google Play',
  },
  Phone: {
    status: { clock: '13:31' },
    scan: {
      aria: 'Lily app, plant scanner. Tap the shutter to identify the plant.',
      feedAlt: 'Camera view of a Monstera leaf',
      photoAlt: 'Captured photo',
      lux: 'Bright indirect',
      luxValue: '2140 lux',
      detected: 'Plant detected',
      identifying: 'Identifying...',
      analyzing: 'Analyzing the plant...',
      adding: 'Adding...',
      add: 'Add to Collection',
      species: 'Monstera Deliciosa',
      family: 'Araceae',
      confidence: '94%',
      water: 'Every 7 days',
      light: 'Bright indirect',
      again: 'Scan again',
      close: 'Close',
      hint: 'Point your camera at a plant or tap to capture',
      capture: 'Capture',
      gallery: 'Choose from gallery',
      ar: 'Measure with AR',
      manual: 'Add manually',
    },
    care: {
      aria: 'Lily app, Care screen. Tap a task to complete it.',
      title: 'Care',
      date: 'Today, Thursday, May 21',
      skip: 'Skip waiting',
      overdue: 'Overdue',
      today: 'Today',
      upcoming: 'Upcoming',
      friday: 'Friday',
      kind: {
        watering: 'WATERING',
        fertilization: 'FERTILIZATION',
        misting: 'MISTING',
        repotting: 'REPOTTING',
      },
      done: {
        watering: 'Watered',
        fertilization: 'Fertilized',
        misting: 'Misted',
        repotting: 'Repotted',
      },
      undo: 'Undo ?',
      doneToast: '{plant} {verb}!',
      plant: {
        snake: 'Snake Plant',
        pothos: 'Pothos',
        fern: 'Fern',
        monstera: 'Monstera',
        fiddle: 'Fiddle Leaf Fig',
        peace: 'Peace Lily',
      },
      room: { balcony: 'Balcony', bedroom: 'Bedroom', living: 'Living Room' },
      tabs: {
        home: 'Home',
        plants: 'My Plants',
        care: 'Care',
        profile: 'Profile',
      },
    },
    ask: {
      aria: 'Lily app, Ask Lily chat about an Aloe Vera. Tap the field, then send.',
      assistant: 'Lily Assistant',
      online: 'Online',
      lilyAv: 'L',
      meAv: 'A',
      messages: [
        {
          text: "There are three likely causes for your Aloe: gentle underwatering (the top 3cm of soil should be dry, but not powder-dry), mineral buildup from tap water, and occasional sunburn from harsh afternoon sun. Based on your last watering 5 days ago and current conditions, I'd lean toward a light thorough soak, until water runs through the drainage holes, then let it dry out fully before the next one. If the tips keep browning, switch to filtered or rainwater for a month.",
          time: '07:28',
        },
        {
          text: 'Is the light in my living room enough for it?',
          time: '12:28',
        },
        {
          text: "Aloes want bright, indirect light with a few hours of gentle direct sun. A south- or west-facing window, about a metre back from the glass, is the sweet spot. If the leaves start stretching toward the window or the new growth looks pale, it's a sign to move it closer. Rotate the pot every couple of weeks so it grows evenly.",
          time: '12:28',
        },
      ],
      gallery: 'Gallery',
      photo: 'Photo',
      placeholder: 'Ask about this plant...',
      send: 'Send',
      question: 'Should I feed it this month?',
      answer:
        "Yes. Your last feed was on April 6, and aloes grow through spring and summer. Give it a succulent fertilizer at half strength once a month until early autumn, then stop for the winter. Water first so the roots don't burn.",
      time: '13:31',
      typing: 'Lily is typing',
    },
    log: {
      aria: 'Lily app, care history of an Aloe Vera. Tap the plus button to log care.',
      title: 'Care History',
      plant: 'Aloe Vera',
      history: [
        { date: 'Saturday, May 16', note: 'Light watering' },
        { date: 'Saturday, May 2', note: 'Regular watering' },
        { date: 'Saturday, Apr 18', note: 'Thorough watering' },
        { date: 'Monday, Apr 6', note: 'Succulent fertilizer' },
        { date: 'Sunday, Mar 22', note: 'Divided pups and repotted' },
      ],
      historyTime: '12:43 PM',
      logged: {
        watering: 'Watered',
        fertilization: 'Fertilized',
        misting: 'Misted',
        repotting: 'Repotted',
      },
      fab: 'Log care',
      sheet: 'Log Care',
      close: 'Close',
      selectPlant: 'Select Plant',
      careType: 'Care Type',
      type: {
        watering: 'Watering',
        fertilization: 'Fertilization',
        misting: 'Misting',
        repotting: 'Repotting',
      },
      dateTime: 'Date & Time',
      now: 'Now',
      date: 'Thu, May 21',
      time: '1:31 PM',
      notes: 'Notes (Optional)',
      notesHint: 'How did the soil feel?',
      addPhoto: 'Add Photo',
      save: 'Save Log',
      today: 'Today',
    },
    share: {
      aria: 'Lily app, Canopy screen. Tap Invite a member.',
      canopy: 'Canopy',
      name: 'Name',
      canopyName: 'Our Flat',
      members: 'Members',
      memberCount: '{count} of {max} members',
      alex: 'Alex',
      maya: 'Maya',
      you: 'You',
      owner: 'Owner',
      invitePeople: 'Invite people',
      inviteNote:
        'Anyone with the link can join for 7 days. Sharing again makes a new link and turns off the old one.',
      inviteMember: 'Invite a member',
      shareLink: 'Share invite link',
      waiting: 'Waiting for an answer',
      pendingName: 'Sam',
      until: 'Invited until Thu, May 28',
      withdraw: 'Withdraw',
      timePlace: 'Time and place',
      timezone: 'Time zone',
      timezoneValue: 'Paris (CET)',
      location: 'Location',
      set: 'Set',
      back: 'Back',
      person: 'Person',
      search: 'Search by name or @handle',
      clear: 'Clear',
      suggested: 'Suggested',
      people: ['Sam', 'Jules'],
      description:
        'They get a notification and can join {name} for 7 days. Your link stays as it is.',
      send: 'Send invitation',
      sent: 'Invitation sent to {name}',
    },
  },
  Footer: {
    brand: 'Lily',
    iconAlt: 'Lily app icon',
    tagline: 'Plant care that remembers, so you do not have to.',
    nav: 'Footer',
    blog: 'Blog',
    calculator: 'Watering calculator',
    team: 'Team',
    about: 'About',
    support: 'Support',
    developers: 'Developers',
    github: 'GitHub',
    privacy: 'Privacy',
    terms: 'Terms',
    language: 'Language',
    appStore: 'App Store',
    googlePlay: 'Google Play',
    copyright: '© 2026 Lily. Made for plants and the people who forget them.',
  },
  Consent: {
    label: 'Cookie consent',
    body: 'May we use Google Analytics to count visits? It sets cookies, so we load it only if you accept. You can change your choice at any time with “Cookie settings” at the bottom of the page.',
    policy: 'Privacy policy',
    accept: 'Accept',
    refuse: 'Refuse',
    settings: 'Cookie settings',
  },
  BlogIndex: {
    back: '← Back to Lily',
    heading: 'Plant Care Blog',
    subheading:
      'Expert guides on watering, light, pests, and more — for every plant in your collection.',
    empty: 'No posts yet. Check back soon.',
    metaTitle: 'Plant Care Blog — Lily',
    metaDescription:
      'Houseplant care guides checked against university extension services: how often to water, light, soil, pests, and fixes for yellow or drooping leaves.',
    metaDescriptionPage:
      'Houseplant care guides checked against university extension services, page {page} of {total}: watering, light, soil, pests and leaf problems.',
    searchPlaceholder: 'Search posts…',
    searchAriaLabel: 'Search blog posts',
    searchClear: 'Clear search',
    noResults: 'No posts match your search.',
    searchResultsCount: {
      zero: 'No results',
      one: '{count} result',
      other: '{count} results',
    },
    paginationPrevious: '← Previous',
    paginationNext: 'Next →',
    paginationLabel: 'Blog pagination',
    paginationPage: 'Page {page} of {total}',
    paginationPageNumber: 'Go to page {page}',
    pageSuffix: '— Page {page}',
  },
  BlogPost: {
    home: 'Home',
    blog: 'Blog',
    updated: 'Updated',
    by: 'by',
    minRead: '{minutes} min read',
    ctaHeading: 'Track your plants with Lily',
    ctaText:
      'Get personalised care reminders and AI-powered diagnosis — free for 7 days.',
    ctaButton: 'Download Lily Free →',
    backLink: '← More plant care guides',
    metaTitleSuffix: '| Lily',
  },
  About: {
    heading: 'About Lily',
    metaDescription:
      'Lily is an independent plant care app built by one developer in France. Read why it exists and how it decides when each of your plants needs water.',
    introHeading: 'About Lily',
    introText:
      'Lily is a plant care app built by plant lovers, for plant lovers. We help you track every plant in your home with smart reminders, AI-powered diagnosis, and personalised care schedules — so no plant gets forgotten.',
    sections: [
      {
        heading: 'Our Story',
        blocks: [
          'Lily was born from a simple frustration: too many plants dying from forgotten care. We had tried every trick — sticky notes on the fridge, phone alarms, even spreadsheets — and still watched perfectly healthy plants wilt because life got in the way.',
          'So Antoine de Veyrac, a developer in France, built the app he wished existed. Lily started as a side project in June 2025 and is still made by one person, who writes the code, tunes the watering model and publishes the guides on the blog.',
        ],
      },
      {
        heading: 'Our Mission',
        blocks: [
          'We believe every plant deserves attentive care, and every plant parent deserves a little help. Plants improve our spaces, clean our air, and calm our minds — but only if they survive long enough.',
          'Our mission is simple: make plant care effortless. Whether you have one cactus on a windowsill or a jungle filling every room, Lily adapts to your collection and keeps you on track. No guilt, no guesswork, just healthier plants.',
        ],
      },
    ],
    teamLink: 'Meet the person who builds Lily →',
    ctaHeading: 'Ready to keep your plants alive?',
    ctaText: 'Download Lily and start your free 7-day trial.',
    ctaButton: 'Download Lily Free →',
  },
  Team: {
    heading: 'Who builds Lily',
    metaDescription:
      'Lily is built by Antoine de Veyrac, a full-stack developer in France. Meet the person behind the app, its watering model and the plant care guides.',
    name: 'Antoine de Veyrac',
    role: 'Founder and developer of Lily',
    lead: 'Lily is an independent app made by one person. Antoine de Veyrac designs it, writes its code and publishes the plant care guides on this blog.',
    sections: [
      {
        heading: 'What he works on',
        blocks: [
          'Antoine is a full-stack developer with ten years of experience in React, React Native and TypeScript. He started Lily in June 2025 and ships every release himself, from the iPhone app to the server that schedules your reminders.',
          'Most of that work goes into one question: when does this plant actually need water? Lily moves each reminder with the season, the light in your room and the weather where you live, instead of repeating it on a fixed day.',
        ],
      },
      {
        heading: 'How the guides are written',
        blocks: [
          'Every guide on the blog is published under his name, and he answers for what it says. Guides give numbers where numbers exist, such as days between waterings, light levels and pot sizes, and link to the extension services, botanical gardens and veterinary sources they rely on.',
          'If you spot a mistake, email support@withlily.app. A corrected guide shows its new date at the top.',
        ],
      },
      {
        heading: 'Open source',
        blocks: [
          'The code behind Lily is public on GitHub under the AGPL-3.0 licence. You can read how reminders are calculated, or open an issue when something looks wrong.',
        ],
      },
    ],
    linksHeading: 'Find Antoine elsewhere',
    links: {
      site: 'Personal site',
      github: 'GitHub',
      linkedin: 'LinkedIn',
      source: 'Lily source code',
    },
  },
  Privacy: {
    heading: 'Privacy Policy',
    metaDescription:
      'How Lily collects, uses, and protects your personal data under the GDPR: your rights, how long data is kept, cookies, and the services we share it with.',
    lastUpdated: 'Last updated: November 2026',
    intro:
      'This Privacy Policy explains how Lily ("we", "us", or "our") collects, uses, stores, and protects your personal data when you use the Lily mobile application (the "App") and our website at withlily.app. We are committed to protecting your privacy and complying with the General Data Protection Regulation (GDPR), the California Consumer Privacy Act (CCPA), and other applicable data protection laws.',
    sections: [
      {
        heading: '1. Data Controller',
        blocks: [
          'The data controller responsible for your personal data is Lily. For any questions regarding data processing, you can reach our data protection team at privacy@withlily.app.',
        ],
      },
      {
        heading: '2. Information We Collect',
        blocks: [
          'We collect the following categories of personal data:',
          {
            title: 'Information you provide directly',
            list: [
              'Name and email address (during account creation)',
              'Plant collection data (plant names, species, photos, locations, care logs)',
              'Subscription and payment status (managed by Apple App Store or Google Play — we do not store credit card details)',
              'Support requests and feedback you send us',
            ],
          },
          {
            title: 'Information collected automatically',
            list: [
              'Device information (device model, operating system, app version)',
              'Usage data: how many chat messages, plant identifications and plant tag scans you use each month, which we count to apply the limits of your plan; how many times you open your care history, which counts toward an achievement; and the screens and taps that come before a crash. Our servers also keep daily totals across all users, with no user ID',
              'IP address, which our servers use to limit repeated requests, such as sign-in attempts',
              'Your location, if you allow it. The app reads the coordinates of your device to within about 100 m and stores them for the weather forecast. A Canopy owner can also set the location of the Canopy',
              'Crash reports and performance data',
            ],
          },
          {
            title: 'Information from third-party services',
            list: [
              'Authentication data if you sign in with Apple or Google',
              'App Store or Google Play subscription status',
            ],
          },
        ],
      },
      {
        heading: '3. Legal Basis for Processing',
        blocks: [
          'Under GDPR Article 6, we process your personal data based on the following legal grounds:',
          {
            list: [
              'Contract performance: To provide the Lily app services you requested, including care reminders, plant tracking, and AI diagnosis (Art. 6(1)(b))',
              'Legitimate interest: To improve our app, fix bugs, analyze usage patterns, and prevent fraud, where these interests do not override your rights (Art. 6(1)(f))',
              'Consent: For optional features such as push notifications, marketing emails, and AI-powered plant photo analysis. You can withdraw consent at any time (Art. 6(1)(a))',
              'Legal obligation: To comply with tax, accounting, or regulatory requirements (Art. 6(1)(c))',
            ],
          },
        ],
      },
      {
        heading: '4. How We Use Your Data',
        blocks: [
          'We use your personal data for the following purposes:',
          {
            list: [
              'Providing and maintaining the App, including personalized care reminders and schedules',
              'Processing plant photos and chat messages with OpenAI models for species identification, disease diagnosis and plant care chat',
              'Sending push notifications for watering, fertilizing, and other care tasks (with your consent)',
              'Analyzing aggregated, anonymized usage data to improve features and user experience',
              'Responding to your support requests and feedback',
              'Processing subscriptions and managing your account',
              'Detecting and preventing fraud or misuse of the service',
            ],
          },
          'We never sell your personal data to third parties. We do not use your data for automated decision-making or profiling that produces legal effects.',
        ],
      },
      {
        heading: '5. Data Sharing and Third Parties',
        blocks: [
          'We share your data only with the following service providers, which process it on our behalf:',
          {
            list: [
              'Railway hosts our servers, our databases and this website in its European Union region, in the Netherlands. Our databases hold your account and plant data.',
              'Cloudflare (Cloudflare, Inc.) relays the requests that reach our website and our servers. It sees your IP address and the address of each page or request.',
              'Google Cloud Storage (Google LLC) stores your plant photos, your profile picture, and the photos you send for identification, diagnosis, plant tag scans or chat.',
              "OpenAI runs the AI features. It receives the photos you send for identification, diagnosis or plant tag scans, and the messages and photos you send in the chat. It also receives the details and care history of the plant you chat about, including your care notes. OpenAI's published API terms say that OpenAI does not use API data to train its models by default, and that it keeps API data for up to 30 days unless zero data retention applies.",
              'Resend sends the sign-in links we email you. It receives your email address.',
              'Open-Meteo, and OpenWeatherMap as a backup, provide the weather forecast for watering advice. They receive the coordinates of your location or of your Canopy, and no other account data.',
              'RevenueCat manages subscriptions. It receives your Lily user ID and your App Store or Google Play purchases.',
              'Sentry receives crash reports and performance traces from the app. A report holds your device model, operating system and app version, the error, and the screens and taps that came before it. The app does not attach your name or email address.',
              'Honeycomb receives traces of the requests the app makes to our servers, so that we can find errors and slow requests. A trace can include your Lily user ID and the IDs of your plants.',
              'Discord receives our error alerts. An alert can include your Lily user ID and the address of the failed request.',
              'Expo delivers push notifications. It receives the push token of your device and the notification text, which can name your plants. Expo passes each notification to Apple Push Notification service or Firebase Cloud Messaging for delivery. On iPhone, we also send Live Activity updates to Apple Push Notification service directly. Each time you open or return to Lily, the app also asks Expo for app updates. That request shows Expo your IP address, your platform, the app version, the update channel, a random ID created when you install the app and, after a failed update, its error message.',
              'Google Analytics (Google LLC) measures visits to our website, as section 9 describes. The app does not use Google Analytics.',
              'Apple App Store and Google Play handle subscription payments. We receive your subscription status, not your payment details.',
            ],
          },
          "If you connect an AI assistant such as ChatGPT to your Lily account, that assistant receives the plant data it asks for. The privacy policy of the assistant's provider covers that data.",
          'We may also disclose your data if required by law, court order, or to protect our legal rights.',
        ],
      },
      {
        heading: '6. Data Retention',
        blocks: [
          'We retain your personal data only for as long as necessary to fulfill the purposes described in this policy:',
          {
            list: [
              'Account data (name, email): Retained while your account is active, and deleted within 30 days of account deletion',
              'Plant data (collection, care logs): Retained while your account is active. Exported to you upon request before deletion',
              'Photos (your plant photos, your profile picture, and the photos you send for identification, diagnosis, plant tag scans or chat): Stored in Google Cloud Storage. They stay there after you delete your account, until we remove them at your request. To ask, write to privacy@withlily.app. Section 5 describes how long OpenAI keeps the photos it receives',
              'Website analytics: Google Analytics keeps visit data for up to 14 months, the longest period that a standard Google Analytics property allows',
              'App usage totals: Daily counts across all users. They hold no user ID',
              'Support correspondence: Retained for up to 2 years after resolution',
              'Payment records: Retained as required by applicable tax and accounting laws (typically 5-7 years)',
            ],
          },
        ],
      },
      {
        heading: '7. Data Storage and Security',
        blocks: [
          'Your data is stored on secure servers with industry-standard protections, including:',
          {
            list: [
              'Encryption in transit (TLS 1.2+) and at rest (AES-256)',
              'Access controls and authentication for all internal systems',
              'Regular security reviews and dependency updates',
              'Automated backups with encryption',
            ],
          },
          'While we implement robust security measures, no system is completely secure. Lily has no passwords. You sign in with a link that we email you, or with your Apple or Google account. That account and your device give access to your Lily account, so keep them secure.',
        ],
      },
      {
        heading: '8. International Data Transfers',
        blocks: [
          'Our databases run on Railway in the European Union. Several providers in section 5 are based in the United States, including Cloudflare, Google, OpenAI, Resend, RevenueCat, Sentry, Expo and Discord, so your data may be processed there. For transfers of personal data from the European Economic Area (EEA), the United Kingdom, or Switzerland to the US, we rely on Standard Contractual Clauses (SCCs) approved by the European Commission, or other valid transfer mechanisms as required by applicable law. You can request a copy of the applicable SCCs by contacting us at privacy@withlily.app.',
        ],
      },
      {
        heading: '9. Cookies and Tracking',
        blocks: [
          'Our website (withlily.app) uses the following tracking technologies:',
          {
            list: [
              'Google Analytics: Collects page views, session length, referral sources, and the type of device and browser. It sets first-party cookies that expire after 2 years. The website loads it only after you accept, and you can change your choice at any time with “Cookie settings” in the footer. The website stores that choice in your browser, which needs no consent. You can also block the cookies in your browser settings or with the Google Analytics opt-out browser add-on',
              'Local storage: If you pick a light or dark theme, the website stores that choice in your browser. It needs no consent. The language comes from the page address, not from a cookie',
            ],
          },
          'The Lily mobile app does not use cookies and contains no analytics or advertising SDK. It sends crash reports to Sentry, as section 5 describes. Our servers keep daily usage totals across all users, with no user ID.',
        ],
      },
      {
        heading: '10. Your Rights',
        blocks: [
          'Under GDPR and applicable data protection laws, you have the following rights regarding your personal data:',
          {
            list: [
              'Right of access (Art. 15): Request a copy of all personal data we hold about you',
              'Right to rectification (Art. 16): Request correction of inaccurate or incomplete data',
              'Right to erasure (Art. 17): Request deletion of your personal data ("right to be forgotten")',
              'Right to restriction (Art. 18): Request that we limit how we process your data',
              'Right to data portability (Art. 20): Receive your data in a structured, machine-readable format (JSON export)',
              'Right to object (Art. 21): Object to processing based on legitimate interest, including analytics',
              'Right to withdraw consent (Art. 7): Withdraw consent for optional processing (e.g., push notifications, marketing) at any time without affecting prior processing',
            ],
          },
          "To exercise any of these rights, contact us at privacy@withlily.app. We will respond within 30 days. If you are unsatisfied with our response, you have the right to lodge a complaint with your local supervisory authority. For users in France, this is the CNIL (Commission Nationale de l'Informatique et des Libertés) at cnil.fr.",
        ],
      },
      {
        heading: "11. Children's Privacy",
        blocks: [
          'Lily is not directed at children under 16 years of age. We do not knowingly collect personal data from children under 16. If you believe we have collected data from a child under 16, please contact us at privacy@withlily.app and we will promptly delete the data.',
        ],
      },
      {
        heading: '12. Changes to This Policy',
        blocks: [
          'We may update this Privacy Policy from time to time to reflect changes in our practices, technology, legal requirements, or other factors. When we make material changes, we will notify you through the App or by email at least 30 days before the changes take effect. Your continued use of Lily after the effective date constitutes acceptance of the updated policy.',
        ],
      },
      {
        heading: '13. Contact Us',
        blocks: [
          'For any privacy-related questions, data requests, or concerns, contact our data protection team at privacy@withlily.app.',
          'You can also write to us at: Lily, privacy@withlily.app.',
        ],
      },
    ],
  },
  Terms: {
    heading: 'Terms of Service',
    metaDescription:
      'The Terms of Service for Lily, the plant care app for iPhone and iPad: using the app, subscriptions and billing, the free trial, and our disclaimer.',
    lastUpdated: 'Last updated: March 2026',
    sections: [
      {
        heading: 'Acceptance of Terms',
        blocks: [
          'By downloading or using Lily, you agree to be bound by these Terms of Service. If you do not agree to these terms, please do not use the app.',
        ],
      },
      {
        heading: 'Use of the Service',
        blocks: [
          'Lily is provided for personal, non-commercial use. You may not use the app to distribute malware, infringe intellectual property rights, or engage in unlawful activities.',
        ],
      },
      {
        heading: 'Subscriptions and Billing',
        blocks: [
          'Lily offers a 7-day free trial with no credit card required. After the trial, continued use of premium features requires a paid subscription managed through Apple App Store or Google Play. You may cancel at any time; access continues until the end of the billing period.',
        ],
      },
      {
        heading: 'Disclaimer',
        blocks: [
          "Lily's AI plant diagnosis is provided for informational purposes only. Always consult a professional horticulturist for critical plant health issues. We are not liable for plant losses resulting from following in-app advice.",
        ],
      },
      {
        heading: 'Contact Us',
        blocks: [
          'For questions about these terms, reach us at legal@withlily.app.',
        ],
      },
    ],
  },
  Support: {
    heading: 'Support',
    metaDescription:
      'Get help with Lily. Contact support, find answers to common questions about subscriptions, account deletion, data export, and plant care features.',
    intro:
      "Need help with Lily? You're in the right place. Below you'll find answers to common questions and ways to reach our team directly.",
    contact: {
      heading: 'Contact Us',
      blocks: [
        'For any question, bug report, or feedback, email our support team at support@withlily.app.',
        'We typically respond within 1 business day (Monday–Friday, Paris time).',
      ],
    },
    faqHeading: 'Frequently Asked Questions',
    faqs: [
      {
        q: 'How do I start my free trial?',
        a: 'Lily offers a 7-day free trial with no credit card required. Download the app from the App Store, create an account, and your trial starts automatically.',
      },
      {
        q: 'How do I manage or cancel my subscription?',
        a: 'Subscriptions are managed through your App Store or Google Play account. On iOS, open Settings → [your name] → Subscriptions → Lily. On Android, open Google Play → Profile → Payments & subscriptions → Subscriptions. Cancelling stops future renewals; you keep access until the end of the current billing period.',
      },
      {
        q: 'How do I request a refund?',
        a: 'Refunds are handled by Apple and Google, not by Lily. For App Store refunds, visit reportaproblem.apple.com. For Google Play refunds, go to play.google.com/store/account and locate the order.',
      },
      {
        q: 'How do I delete my account and data?',
        a: 'You can delete your account directly from the app: Settings → Account → Delete Account. This permanently erases your plants, care logs, photos, and personal data within 30 days. You can also email privacy@withlily.app to request deletion.',
      },
      {
        q: 'How do I export my plant data?',
        a: "Email privacy@withlily.app from the address linked to your account. We'll send you a JSON export of your plants, care logs, and account data within 30 days, as required by GDPR.",
      },
      {
        q: "Why didn't I receive a care reminder?",
        a: 'Check that notifications are enabled: iOS Settings → Lily → Notifications, or Android Settings → Apps → Lily → Notifications. Inside Lily, go to Settings → Notifications to confirm reminders are switched on. If problems persist, email us.',
      },
      {
        q: 'Is my plant photo data private?',
        a: "Photos you send for identification, diagnosis or chat go to OpenAI for analysis, and we store them in Google Cloud Storage with your plant data. OpenAI's API terms say that OpenAI does not train its models on them by default. Your plant photos appear on your public profile unless you turn it off in Settings → Privacy. Our Privacy Policy has the details.",
      },
      {
        q: 'How accurate is the AI plant diagnosis?',
        a: "Lily's AI is a helpful starting point but not a substitute for expert advice. For critical plant-health issues, consult a professional horticulturist.",
      },
    ],
    account: {
      heading: 'Account & Data Requests',
      blocks: [
        'For GDPR/CCPA requests — access, correction, deletion, or data portability — contact our data protection team at privacy@withlily.app.',
      ],
    },
    linksHeading: 'Related Resources',
    linkPrivacy: 'Privacy Policy',
    linkTerms: 'Terms of Service',
    linkBlog: 'Plant Care Blog',
  },
  Mcp: {
    heading: 'Lily MCP server',
    title: 'Lily MCP server: connect your AI assistant to Lily',
    metaDescription:
      'Connect Claude, ChatGPT or another AI assistant to your Lily account with the Lily MCP server. List your plants, log a watering and see what is due.',
    intro:
      "The Lily MCP server lets an AI assistant such as Claude or ChatGPT work with your Lily account. Once you connect it, the assistant can list your plants, tell you what needs water or fertiliser today, log a watering for you, add a plant, and answer a care question from Lily's plant care knowledge base.",
    server: {
      heading: 'Server URL',
      blocks: [
        'Add this address to an AI client that supports remote MCP servers over HTTP.',
      ],
    },
    auth: {
      heading: 'Sign-in and permissions',
      blocks: [
        'The server uses OAuth 2.1. Your AI client registers itself through dynamic client registration and signs you in with PKCE (S256), so you never paste a key or a password into the assistant.',
        'To approve the connection, check the permissions the page lists, then enter your email address. Lily sends a sign-in link to that address. Open it in the same browser to finish connecting. If the address has no Lily account yet, the link creates one.',
        {
          title: 'Scopes',
          list: scopeLines('en'),
        },
        'A client that asks for no scope gets all seven. Only identify_plant and set_plant_photo need photos:write.',
      ],
    },
    metadata: {
      intro:
        'A client or an agent reads the same scopes from these machine-readable documents:',
      links: {
        resource: 'OAuth protected resource metadata (RFC 9728)',
        authServer: 'OAuth authorization server metadata (RFC 8414)',
        catalog: 'API catalog of withlily.app (RFC 9727)',
      },
    },
    tools: {
      heading: 'Tools',
      intro:
        'The server offers twenty tools. Each one needs the scope next to it.',
      columns: { tool: 'Tool', scope: 'Scope', does: 'What it does' },
      rows: [
        {
          tool: 'list_plants',
          scope: 'plants:read',
          does: 'Lists your living plants with their health status, room and care info. It can also list the plants that died.',
        },
        {
          tool: 'get_plant_details',
          scope: 'plants:read',
          does: 'Shows one plant with its care schedules and recent history.',
        },
        {
          tool: 'get_care_tasks',
          scope: 'plants:read',
          does: 'Lists pending care tasks: overdue, due today, and due in the next 7 days.',
        },
        {
          tool: 'get_overdue_plants',
          scope: 'plants:read',
          does: 'Lists the plants that are overdue for care and what each one needs.',
        },
        {
          tool: 'list_rooms',
          scope: 'plants:read',
          does: "Lists your rooms and your Canopy's rooms, with the number of plants in each.",
        },
        {
          tool: 'get_care_history',
          scope: 'plants:read',
          does: "Lists the care logged on one plant, newest first, or the recent care on your plants and your Canopy's plants.",
        },
        {
          tool: 'search_plant_catalog',
          scope: 'plants:read',
          does: "Searches Lily's plant catalog and gives the care needs of each species.",
        },
        {
          tool: 'care_plant',
          scope: 'plants:write',
          does: 'Logs a watering, fertilisation, misting or repotting for a plant, with optional notes.',
        },
        {
          tool: 'create_plant',
          scope: 'plants:write',
          does: "Adds a plant with a watering schedule. Given a species, such as one the assistant recognises in a photo you share, it takes the plant's other care from the plant catalog when the name matches a catalog entry exactly. When the name only comes close, it adds nothing and lists the closest entries so the assistant can ask you which one it is. Its first watering is due today.",
        },
        {
          tool: 'update_plant',
          scope: 'plants:write',
          does: 'Renames a plant, moves it to another room, or changes how often it needs watering, fertilising, misting or repotting.',
        },
        {
          tool: 'create_room',
          scope: 'plants:write',
          does: 'Creates a room, in your Canopy if you ask for it, to group your plants.',
        },
        {
          tool: 'mark_plant_dead',
          scope: 'plants:delete',
          does: 'Marks a plant as dead, with a cause and a note. You can revive it in the app.',
        },
        {
          tool: 'undo_care_log',
          scope: 'plants:delete',
          does: 'Deletes a care log you added by mistake. Lily then recalculates when the care is next due.',
        },
        {
          tool: 'delete_plant',
          scope: 'plants:delete',
          does: 'Deletes a plant with its photos and history. The assistant asks you first and offers to mark the plant as dead instead.',
        },
        {
          tool: 'ask_plant_question',
          scope: 'knowledge:read',
          does: 'Searches the plant care knowledge base and returns advice from community and expert sources.',
        },
        {
          tool: 'get_vacation',
          scope: 'account:read',
          does: 'Tells you whether you have a vacation set, with its first and last day.',
        },
        {
          tool: 'get_account',
          scope: 'account:read',
          does: 'Shows your name, timezone, reminder time and notification settings, your plan and its plant limit.',
        },
        {
          tool: 'set_vacation',
          scope: 'account:write',
          does: 'Sets your vacation with its first and last day, or cancels it. Lily holds your care reminders while you are away.',
        },
        {
          tool: 'update_reminders',
          scope: 'account:write',
          does: 'Changes your reminder time, turns care reminders on or off, and sets quiet hours.',
        },
        {
          tool: 'identify_plant',
          scope: 'photos:write',
          does: "Identifies the plant in a photo you attach in ChatGPT and lists the likely species, so the assistant can add it with create_plant. Each identification counts toward your plan's monthly identifications.",
        },
        {
          tool: 'set_plant_photo',
          scope: 'photos:write',
          does: "Makes a photo you attach in ChatGPT the photo of one of your plants, the one the app shows on its card. The assistant uses it after adding a plant from your photo. It uses none of your plan's monthly identifications.",
        },
      ],
    },
    connect: {
      heading: 'Connect it to Claude or ChatGPT',
      blocks: [
        'In Claude and in ChatGPT, add the server as a custom connector and paste the server URL. The client then opens the Lily sign-in page in your browser. Menus change between versions and plans, so look for connectors or MCP servers in the settings of your client.',
        'Any other MCP client that supports remote servers and OAuth works the same way: give it the server URL and approve the sign-in.',
      ],
    },
    account: {
      heading: 'What you need',
      blocks: [
        'A Lily account. Create it in the Lily app on iPhone or iPad first. The sign-in link only goes to the email address of an existing account.',
        'The tools work on any Lily account, and they read and change the same plants as the app. Adding a plant follows the same plant limit as adding it in the app.',
      ],
    },
    developers: {
      heading: 'For developers',
      blocks: [
        'Lily has no public REST API. The MCP server is the supported way for a program to read and change a Lily account.',
        'The server is open source. It lives in the packages/mcp folder of the Lily repository.',
      ],
    },
    sourceLink: 'Read the source on GitHub',
    versioning: {
      heading: 'Versions and deprecation',
      blocks: [
        'The client and the server agree on the MCP protocol version when the client initializes, and the client sends it back in the MCP-Protocol-Version header. The server accepts 2025-06-18, 2025-03-26 and 2024-11-05.',
        'Lily removes a tool, a scope or an endpoint only after at least 30 days of notice. During that time, the responses it affects carry a Deprecation header (RFC 9745), a Sunset header with the removal date (RFC 8594), and a Link header with rel="deprecation" that points to this page.',
        'Nothing is deprecated today.',
      ],
    },
  },
  Join: {
    metaTitle: 'Join a Canopy on Lily',
    metaDescription:
      "You're invited to a Canopy, a shared home on Lily where members care for the same plants together. Open the invite in the Lily app to join.",
    invitedBy: '{inviter} invited you to join',
    invited: "You're invited to join",
    canopyHint:
      'A Canopy is a shared home on Lily. Members care for the same plants and everyone gets the reminders.',
    openInLily: 'Open in Lily',
    getTheApp: "Don't have Lily yet?",
    tapAgain: 'After installing, tap this link again to join.',
    expiredTitle: 'This invite has expired',
    expiredBody:
      'Invite links last 7 days. Ask a member of the Canopy to send you a new one.',
    invalidTitle: 'This invite link is not valid',
    invalidBody:
      'The link may be incomplete, or a newer invite has replaced it. Ask a member of the Canopy to send you a new one.',
    unavailableTitle: "We couldn't load this invite",
    unavailableBody: 'Check your connection and try again in a moment.',
    retry: 'Try again',
    loading: 'Loading the invite',
    appStore: 'App Store',
    googlePlay: 'Google Play',
  },
} as const

// Literal strings widen to string; tuples keep their length, so a translation cannot drop or add a list entry.
export type Widen<T> = T extends string
  ? string
  : T extends number
    ? number
    : { readonly [K in keyof T]: Widen<T[K]> }

export type Messages = Widen<typeof en>
