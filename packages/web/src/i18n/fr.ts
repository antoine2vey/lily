import type { Messages } from './en'

export const fr = {
  metadata: {
    title: 'Lily : appli d’entretien et rappel d’arrosage des plantes',
    description:
      'Lily, l’appli d’entretien des plantes qui cale chaque arrosage sur la plante, sa lumière et la saison. Rappels intelligents, diagnostic IA, guides.',
    ogTitle: 'Lily — Ne perdez plus jamais une plante',
    ogDescription:
      'Rappels intelligents, diagnostic IA et calendriers de soins personnalisés pour chaque plante chez vous.',
    imageAlt: "Lily, l'application de soin des plantes",
  },
  Header: {
    themeLight: 'Mode clair',
    themeDark: 'Mode sombre',
    about: 'À propos',
    blog: 'Blog',
    getApp: 'Télécharger',
    langSwitch: 'EN',
  },
  Timelapse: {
    kicker: 'L’appli d’entretien des plantes qui rappelle quand arroser',
    title: 'Même plante. Même fenêtre.',
    titleEm: 'Une seule a Lily.',
    sub: "Faites défiler une année. Lily ajuste chaque arrosage aux canicules, aux vacances et à la lumière d'hiver. L'autre est arrosée le dimanche.",
    cta: 'Essayer Lily gratuitement',
    ctaSecondary: "Voir l'app",
    tagLily: 'Avec Lily',
    tagGuess: 'Chaque dimanche',
    play: "Lire l'année",
    pause: 'Pause',
    replay: "Revoir l'année",
    slider: "Mois de l'année",
    dragMe: 'glissez-moi',
    fine: 'Timelapse illustratif',
    months: [
      'Juin',
      'Juil',
      'Août',
      'Sept',
      'Oct',
      'Nov',
      'Déc',
      'Janv',
      'Févr',
      'Mars',
      'Avr',
      'Mai',
    ],
    lily: [
      {
        when: '10 juin',
        title: 'Voici votre pothos',
        body: 'Lumière vive et indirecte. Arrosage tous les 6 jours.',
      },
      {
        when: '28 juin',
        title: 'Semaine ensoleillée',
        body: 'Arrosage avancé à jeudi.',
      },
      {
        when: '14 juil.',
        title: 'Canicule demain, 34°',
        body: "Arrosez aujourd'hui plutôt que dimanche.",
      },
      {
        when: '9 août',
        title: 'Absent du 10 au 18 août ?',
        body: 'Faites-lui un bon trempage ce soir.',
      },
      {
        when: '27 août',
        title: 'Bon retour',
        body: "La terre est sèche. Arrosez aujourd'hui.",
      },
      {
        when: '18 sept.',
        title: 'La lumière baisse',
        body: 'Arrosage tous les 8 jours désormais.',
      },
      {
        when: '12 oct.',
        title: 'Jours plus courts, séchage plus lent',
        body: 'Prochain arrosage décalé à samedi.',
      },
      {
        when: '1er nov.',
        title: 'Pas cette semaine',
        body: "La terre est encore humide. Pas besoin d'eau.",
      },
      {
        when: '20 nov.',
        title: 'Le chauffage est allumé',
        body: 'Air sec. Vérifiez la terre un jour plus tôt.',
      },
      {
        when: '16 déc.',
        title: 'Alerte gel',
        body: 'Éloignez-le de 30 cm de la vitre.',
      },
      {
        when: '18 janv.',
        title: 'Neige ce soir, −1°',
        body: 'Arrosage léger seulement. Il se repose.',
      },
      {
        when: '12 févr.',
        title: 'Les jours rallongent',
        body: "Tournez le pot d'un quart de tour.",
      },
      {
        when: '7 mars',
        title: 'Première feuille du printemps',
        body: 'Retour à un arrosage tous les 6 jours.',
      },
      {
        when: '24 mars',
        title: 'La saison de croissance revient',
        body: "L'engrais reprend cette semaine.",
      },
      {
        when: '18 avr.',
        title: 'Des racines sous le pot',
        body: 'Rempotez, une taille au-dessus.',
      },
      {
        when: '12 mai',
        title: 'Un an sur le rebord',
        body: "Deux fois plus grand qu'en juin.",
      },
    ],
    guesses: [
      'Je l’arrose tous les dimanches. Facile.',
      'Il fait beau. Les plantes adorent le soleil.',
      'Il fait chaud ici ou c’est moi ?',
      'Je l’ai arrosé avant de partir ? Sûrement.',
      'Terre craquante. Un grand verre, alors.',
      'Tous les dimanches, comme dit l’étiquette.',
      'Quelques feuilles jaunes, c’est normal, non ?',
      'Pourquoi les feuilles deviennent croustillantes ?',
      'Le coin du radiateur a l’air douillet.',
      'Les plantes se reposent en hiver, non ?',
      'Il lui faut peut-être plus d’eau.',
      'Il lui faut peut-être moins d’eau.',
      'Il va s’en remettre. Sûrement.',
      'Plus que deux feuilles. Ça compte encore.',
      'La jardinerie solde des pothos…',
    ],
  },
  WaterCombo: {
    title: 'Ne perdez plus jamais',
    titleEm: 'une plante.',
    sub: 'Rappels intelligents, diagnostic IA et calendriers de soins pour chacune de vos plantes.',
    cta: 'Essayer Lily gratuitement',
    ctaSecondary: 'Voir comment ça marche',
    hints: [
      'Allez. Touchez « Tout arroser ».',
      'Continuez…',
      'Ne vous arrêtez pas.',
      'Main verte confirmée.',
    ],
    phoneLabel: "Aperçu interactif de l'écran d'accueil de Lily",
    greeting: 'Bonjour,',
    weather: '18 °C · 12 plantes ajustées',
    addPlant: 'Ajouter',
    askLily: 'Demander à Lily',
    today: "AUJOURD'HUI",
    tasks: '{done}/6 tâches faites',
    level: 'Niveau 4 · 11 succès',
    hydration: "L'heure de l'arrosage",
    hydrationStates: [
      "3 plantes ont soif aujourd'hui",
      'Presque…',
      'Hydratées. Très hydratées.',
    ],
    plants: ['Sansevieria', 'Pothos', 'Fougère'],
    attention: 'À surveiller',
    attentionCount: '5 plantes',
    week: 'Cette semaine',
    days: ['AUJ.', 'VEN', 'SAM', 'DIM', 'LUN', 'MAR'],
    tabs: ['Accueil', 'Mes plantes', 'Soins', 'Profil'],
    tiers: [
      {
        label: '',
        button: 'Tout arroser',
      },
      {
        label: 'Joli !',
        button: 'Encore !',
      },
      {
        label: 'Ça pousse !',
        button: "Plus d'eau",
      },
      {
        label: 'En pleine floraison !',
        button: 'Continuez',
      },
      {
        label: 'Jackpot !',
        button: 'EAU MAX',
      },
    ],
    rare: '✦ Feuille d’or rare ✦',
  },
  Bits: {
    kicker: 'Et le reste',
    title: 'Les petites choses,',
    titleEm: 'réglées.',
    rooms: {
      title: 'Pièces',
      body: "Regroupez vos plantes par pièce ou par balcon et notez la lumière de chaque endroit. Lily vous prévient quand la lumière d'une pièce ne correspond pas aux besoins d'une plante.",
      items: [
        {
          emoji: '🛋️',
          name: 'Salon',
          count: 4,
          light: '⛅ Lumineux indirect',
          outdoor: false,
        },
        {
          emoji: '🛏️',
          name: 'Chambre',
          count: 2,
          light: '⛅ Lumineux indirect',
          outdoor: false,
        },
        {
          emoji: '☀️',
          name: 'Balcon',
          count: 2,
          light: '☀️ Lumière directe',
          outdoor: true,
        },
      ],
      outdoor: 'Extérieur',
      plants: { one: '1 plante', other: '{count} plantes' },
    },
    home: {
      title: "Sur votre écran d'accueil",
      body: "Le widget Aujourd'hui montre ce qui est à faire d'un coup d'œil. Sur iPhone, une Live Activity garde le compte sur votre écran verrouillé quand des soins sont dus.",
      widget: "Aujourd'hui",
      queue: [
        { name: 'Sansevieria', type: 'watering', late: 2 },
        { name: 'Fougère', type: 'watering', late: 1 },
        { name: 'Monstera', type: 'fertilization', late: 1 },
        { name: 'Calathea', type: 'fertilization', late: 0 },
        { name: 'Pothos', type: 'watering', late: 0 },
      ],
      action: { watering: 'Arroser', fertilization: 'Fertiliser' },
      late: { one: '1 jour de retard', other: '{count} jours de retard' },
      caption: { one: 'plante à soigner', other: 'plantes à soigner' },
      more: { one: '+1 plante', other: '+{count} plantes' },
      allDone: "Tout est fait pour aujourd'hui",
      activity: {
        title: '🌱 Ton moment jardinage',
        headline: {
          one: "1 plante a besoin de soins aujourd'hui",
          other: "{count} plantes ont besoin de soins aujourd'hui",
        },
      },
      lock: { date: 'jeudi 19 novembre', time: '08:30' },
    },
    cemetery: {
      title: 'Le cimetière. Oui, vraiment.',
      body: "Quand une plante meurt, vous lui dites au revoir. Les rappels s'arrêtent, ses photos et son historique restent, et la cause est notée pour que la suivante vive plus longtemps. Vous changez d'avis ? Faites-la revenir.",
      try: 'Appuyez sur Faire revenir.',
      plant: {
        name: 'Basilic',
        category: 'Aromatique',
        lived: 'A vécu 1 an et 2 mois avec vous',
        died: 'Décédée le 14 mars 2026',
        cause: "Excès d'arrosage",
      },
      back: 'Faire revenir',
      empty: 'Aucune perte pour le moment',
      toast: '{name} est de retour !',
    },
    devices: {
      title: 'Partout avec vous',
      body: 'Lily fonctionne aujourd’hui sur iPhone et iPad, et arrive bientôt sur Android. Vos plantes vivent dans votre compte, elles vous suivent donc sur chaque appareil où vous vous connectez.',
      names: ['iPhone', 'iPad', 'Android'],
      time: '13:31',
      padDate: 'jeu. 21 nov.',
      greeting: 'Bonjour,',
      user: 'Alex ☀️',
      weather: '18 °C · 12 plantes ajustées',
      addPlant: 'Ajouter une plante',
      askLily: 'Demander à Lily',
      today: "AUJOURD'HUI",
      tasks: '1/6 tâches faites',
      level: 'Niveau 4 · 11 succès',
      hydration: "Temps d'hydratation",
      hydrationSub: "3 plantes ont besoin d'eau aujourd'hui",
      plants: ['Sansevieria', 'Pothos', 'Fougère'],
      waterAll: 'Tout arroser',
      attention: 'À surveiller',
      attentionCount: '5 plantes',
      week: 'Cette semaine',
      days: ['AUJ.', 'VEN', 'SAM', 'DIM', 'LUN', 'MAR'],
      tabs: ['Accueil', 'Mes plantes', 'Soins', 'Profil'],
    },
  },
  Story: {
    kicker: 'Dans Lily',
    title: 'Cinq chapitres.',
    titleEm: 'Zéro devinette.',
    lede: "Tout ce que Lily fait pour les plantes de votre rebord de fenêtre, dans l'ordre où vous le découvrirez.",
    toc: [
      { title: 'Scannez', sub: 'Une photo, un plan de soins' },
      { title: 'Au bon moment', sub: 'Des rappels qui lisent la météo' },
      { title: 'Demandez à Lily', sub: 'Un expert qui a lu le dossier' },
      { title: 'Souvenez-vous de tout', sub: 'Un journal pour chaque feuille' },
      { title: 'Partagez la jungle', sub: 'Pièces, lumière et vos proches' },
    ],
    partLabels: [
      'Scannez, Au bon moment, Demandez à Lily',
      'Souvenez-vous de tout, Partagez la jungle',
    ],
    scan: {
      title: 'Scannez.',
      body: "Photographiez la plante mystère de la jardinerie. Lily nomme l'espèce et rédige son plan de soins avant que vous ayez trouvé une soucoupe.",
      steps: ['Scanner', 'Vérifier le résultat', 'Ajouter à ma collection'],
      note: "Ou choisissez une photo dans votre galerie, ou ajoutez-la à la main. L'appareil photo mesure aussi la lumière, en lux.",
      try: 'Appuyez sur le déclencheur du téléphone.',
    },
    care: {
      title: 'Au bon moment.',
      body: "Chaque plante a son propre calendrier d'arrosage, de fertilisation et de vaporisation. Lily consulte la météo et la lumière de la saison, puis déplace la date pour vous. Vous voyez simplement la nouvelle date dans Soins.",
      weather: [
        {
          emoji: '🌧️',
          title: 'Grosse pluie dehors',
          body: "Les plantes d'extérieur sautent un arrosage après 6 mm de pluie, ou si la pluie est annoncée.",
        },
        {
          emoji: '☀️',
          title: "Trois jours chauds d'affilée",
          body: 'Les plantes en pot sont arrosées plus tôt.',
        },
        {
          emoji: '🌙',
          title: "Journées d'hiver courtes",
          body: "Les plantes d'intérieur attendent plus longtemps entre deux arrosages.",
        },
      ],
      pills: [
        "Des rappels à l'heure que vous choisissez",
        "Widget Aujourd'hui",
        'Live Activity sur iPhone',
      ],
      try: 'Appuyez sur une tâche du téléphone pour la terminer.',
    },
    ask: {
      title: 'Demandez à Lily.',
      body: 'Feuilles jaunes, pointes brunes, petites bêtes, une odeur suspecte dans le pot. Lily connaît déjà la plante, son calendrier et chaque soin que vous avez noté. Ajoutez une photo et elle regarde aussi.',
      me: 'Pourquoi les pointes brunissent-elles ?',
      lilyName: 'Lily',
      lily: "Il y a trois causes probables pour votre Aloe : un léger manque d'eau, des dépôts minéraux dus à l'eau du robinet, et parfois un coup de soleil l'après-midi.",
      try: 'Appuyez sur le champ du téléphone, puis envoyez.',
    },
    log: {
      title: 'Souvenez-vous de tout.',
      body: "Notez un arrosage, un apport d'engrais, une vaporisation ou un rempotage en quelques gestes. Chaque plante garde son historique de soins et un journal de croissance en photos, depuis le jour où elle n'était que trois feuilles et une tige.",
      types: ['Arrosage', 'Fertilisation', 'Vaporisation', 'Rempotage'],
      grave: {
        name: 'Basilic, 2025 à 2026',
        cause: "Cause : excès d'arrosage",
        back: 'Faire revenir',
      },
      graveCopy:
        "Et si l'une d'elles ne s'en sort pas, vous lui dites au revoir. Ses photos et son historique restent au cimetière, la cause est notée pour que la suivante vive plus longtemps, et vous pouvez toujours la faire revenir.",
      try: 'Appuyez sur + sur le téléphone, puis sur Enregistrer.',
    },
    share: {
      title: 'Partagez la jungle.',
      body: "Regroupez vos plantes par pièce et voyez la lumière de chaque endroit. Puis invitez les personnes avec qui vous vivez, pour que l'arrosage ne repose pas que sur vous.",
      rooms: [
        { name: 'Salon', lux: 3, meta: '4 plantes · Lumineux indirect' },
        { name: 'Cuisine', lux: 3, meta: '2 plantes · Lumineux indirect' },
        {
          name: 'Balcon',
          lux: 4,
          meta: '2 plantes · Lumière directe · Extérieur',
        },
      ],
      more: 'Découvrir Canopy',
      try: 'Appuyez sur Inviter un membre sur le téléphone.',
    },
    marquee: {
      label: 'Plantes et soins',
      plants: [
        'Monstera',
        'Pothos',
        'Ficus lyrata',
        'Sansevieria',
        'Calathea',
        'Spathiphyllum',
        'Aloe vera',
        'Fougère de Boston',
        'Violette africaine',
        'Anthurium',
      ],
      actions: [
        'Arroser',
        'Vaporiser',
        'Fertiliser',
        'Rempoter',
        'Scanner',
        'Noter',
      ],
    },
  },
  Together: {
    kicker: 'Ensemble et en voyage',
    title: 'Les plantes sont un',
    titleEm: 'projet de groupe.',
    canopy: {
      title: "Canopy, c'est votre foyer végétal.",
      lede: 'Invitez les personnes avec qui vous vivez et choisissez les plantes qu’elles voient. Les autres restent à vous.',
      facts: [
        { dt: '9 personnes', dd: 'peuvent rejoindre votre Canopy.' },
        {
          dt: '7 jours',
          dd: "c'est la durée de validité d'un lien d'invitation.",
        },
        {
          dt: 'Son heure',
          dd: "Chacun reçoit ses rappels à l'heure qui lui convient.",
        },
      ],
      inviteKicker: 'Inviter dans Canopy',
      inviteName: "L'appart d'Alex",
      link: 'Le lien fonctionne 7 jours',
      copy: 'Copier le lien',
      members: [
        {
          initial: 'A',
          name: 'Alex',
          meta: '12 plantes · propriétaire',
          time: '08:30',
          tone: 'primary',
        },
        {
          initial: 'S',
          name: 'Sam',
          meta: '5 plantes partagées',
          time: '07:15',
          tone: 'water',
        },
        {
          initial: 'J',
          name: 'Jo',
          meta: '3 plantes partagées',
          time: '19:00',
          tone: 'coral',
        },
      ],
    },
    away: {
      title: 'Pendant que vous êtes',
      titleEm: 'loin.',
      lede: 'Un long week-end, du début à la fin. Personne ne rentre sur une fougère grillée.',
      leave: {
        day: 'Vendredi · 18:40',
        title: 'Vous partez.',
        body: "Activez le mode vacances. Vos rappels sont en pause jusqu'à votre retour.",
        toggle: 'Mode vacances',
        paused: "En pause jusqu'à lundi",
        days: ['VEN', 'SAM', 'DIM', 'LUN'],
      },
      waters: {
        day: 'Samedi · 09:00',
        title: 'Sam arrose.',
        body: "Vous avez confié trois plantes à Sam pour le week-end, avec un mot. Sam a accepté, a fait sa tournée, et vous voyez exactement ce qui s'est passé.",
        done: 'Sam a arrosé 3 plantes',
        plants: 'Monstera, Pothos, Fougère',
        noteLabel: 'Votre mot :',
        note: 'la fougère boit vite, commence par elle.',
      },
      back: {
        day: 'Lundi · 08:00',
        title: 'Vous rentrez.',
        body: "Les échéances ont été décalées, vous reprenez en douceur au lieu d'affronter une pile de tâches en retard.",
        shifts: [
          { task: 'Vaporiser le calathea', from: 'Sam', to: 'Mar' },
          { task: 'Nourrir le pothos', from: 'Dim', to: 'Jeu' },
        ],
      },
    },
  },
  Proof: {
    heading: 'Des gens et leurs plantes',
    stats: [
      { value: '10 000+', label: 'plantes suivies' },
      { value: '4,8', star: true, label: "sur l'App Store" },
      { value: '7 jours', label: 'gratuits, toutes les fonctions' },
      { value: '289', label: 'guides de soins gratuits' },
    ],
    reviews: [
      {
        quote:
          "J'oubliais d'arroser mes plantes pendant des semaines. Depuis que j'utilise Lily, je n'en ai perdu aucune. Les rappels sont parfaitement synchronisés, c'est comme avoir un expert des plantes dans ma poche.",
        initial: 'S',
        name: 'Sarah K.',
        detail: '8 plantes',
        tone: 'primary',
      },
      {
        quote:
          "La fonctionnalité de diagnostic IA est vraiment impressionnante. Elle a détecté la pourriture des racines de mon monstera avant que ce soit visible et m'a donné un plan de récupération étape par étape. Plante sauvée !",
        initial: 'M',
        name: 'Marcus T.',
        detail: '14 plantes',
        tone: 'coral',
      },
      {
        quote:
          "J'ai essayé toutes les applis de plantes. Lily est la seule qui fonctionne vraiment parce que les calendriers de soins s'adaptent à chaque plante individuellement. Toute ma collection s'épanouit.",
        initial: 'P',
        name: 'Priya L.',
        detail: '23 plantes',
        tone: 'water',
      },
    ],
    prev: 'Avis précédent',
    next: 'Avis suivant',
    count: '{n} / {total}',
  },
  Pricing: {
    kicker: 'Tarifs',
    title: 'Une semaine gratuite.',
    titleEm: 'Toutes les fonctions.',
    lede: 'Essayez tout Lily pendant 7 jours. Puis choisissez le rythme qui vous convient.',
    pre: '',
    post: ' $',
    monthly: {
      name: 'Mensuel',
      amount: '2,99',
      per: 'par mois',
      note: 'Restez aussi longtemps que vos plantes ont besoin de vous.',
    },
    yearly: {
      name: 'Annuel',
      save: '33 % d’économie',
      amount: '24,99',
      per: 'par an',
      note: 'Environ 2,08 $ par mois.',
    },
    fine: [
      {
        mark: '3',
        text: "Nous vous prévenons 3 jours avant la fin de l'essai.",
      },
      {
        mark: '✕',
        text: "Annulez à tout moment dans les réglages de l'App Store ou de Google Play.",
      },
      {
        mark: '✓',
        text: "Sans abonnement, votre collection et votre historique restent consultables. Les rappels et Demander à Lily s'arrêtent.",
      },
    ],
    cta: 'Commencer ma semaine gratuite',
  },
  Faq: {
    kicker: 'FAQ',
    title: 'Les bonnes questions.',
    items: [
      {
        q: 'Combien coûte Lily ?',
        a: "Les 7 premiers jours sont gratuits, avec toutes les fonctions. Ensuite, c'est 2,99 $ par mois ou 24,99 $ par an, soit environ 2,08 $ par mois.",
      },
      {
        q: "Serai-je facturé à la fin de l'essai ?",
        a: "Seulement si vous continuez. Lily vous prévient 3 jours avant la fin de l'essai, et vous pouvez annuler à tout moment dans les réglages de l'App Store ou de Google Play.",
      },
      {
        q: "Que se passe-t-il si je ne m'abonne pas ?",
        a: "Votre compte reste consultable : votre collection et votre historique de soins sont toujours là. Les rappels et Demander à Lily s'arrêtent.",
      },
      {
        q: 'Comment Lily décide-t-elle quand arroser ?',
        a: "Chaque plante a son propre calendrier d'arrosage, de fertilisation et de vaporisation. Lily l'ajuste selon la pluie et la chaleur locales et, pour les plantes d'intérieur, selon la lumière de la saison. Vous choisissez l'heure à laquelle vos rappels arrivent.",
      },
      {
        q: 'Puis-je partager mes plantes avec mon foyer ?',
        a: 'Oui. Avec Canopy, vous invitez jusqu’à 9 personnes avec un lien valable 7 jours. Vous choisissez les plantes à partager, et chacun reçoit ses rappels à son heure.',
      },
      {
        q: 'Sur quels appareils Lily fonctionne-t-elle ?',
        a: "iPhone et iPad aujourd'hui, synchronisés entre eux, et Android arrive bientôt. Sur iPhone, vous avez aussi un widget Aujourd'hui et une Live Activity sur l'écran verrouillé quand un soin est dû.",
      },
    ],
  },
  Category: {
    'care-guides': 'Fiches d’entretien',
    watering: 'Arrosage',
    'plant-problems': 'Problèmes des plantes',
    pests: 'Ravageurs et maladies',
    'houseplant-basics': 'Les bases',
  },
  Blog: {
    kicker: 'Sur le blog',
    title: 'À lire.',
    all: 'Les {n} guides de soins',
    read: 'Lire le guide',
  },
  Cta: {
    title: 'Vos plantes vous',
    titleEm: 'attendent.',
    lede: 'Sept jours gratuits sur iPhone et iPad.',
    appStoreSmall: "Télécharger dans l'",
    appStore: 'App Store',
    googlePlaySmall: 'Disponible sur',
    googlePlay: 'Google Play',
  },
  Phone: {
    status: { clock: '13:31' },
    scan: {
      aria: 'Application Lily, scanner de plantes. Appuyez sur le déclencheur pour identifier la plante.',
      feedAlt: "Vue caméra d'une feuille de Monstera",
      photoAlt: 'Photo capturée',
      lux: 'Vif indirect',
      luxValue: '2140 lux',
      detected: 'Plante détectée',
      identifying: 'Identification...',
      analyzing: 'Analyse de la plante...',
      adding: 'Ajout...',
      add: 'Ajouter à ma collection',
      species: 'Monstera Deliciosa',
      family: 'Araceae',
      confidence: '94%',
      water: 'Tous les 7 jours',
      light: 'Vif indirect',
      again: 'Scanner à nouveau',
      close: 'Fermer',
      hint: 'Pointez votre caméra vers une plante ou appuyez pour capturer',
      capture: 'Capturer',
      gallery: 'Choisir depuis la galerie',
      ar: 'Mesurer en AR',
      manual: 'Ajouter manuellement',
    },
    care: {
      aria: 'Application Lily, écran Soins. Appuyez sur une tâche pour la terminer.',
      title: 'Soins',
      date: "Aujourd'hui, jeudi 21 mai",
      skip: 'Sans délai',
      overdue: 'En retard',
      today: "Aujourd'hui",
      upcoming: 'À venir',
      friday: 'Vendredi',
      kind: {
        watering: 'ARROSAGE',
        fertilization: 'FERTILISATION',
        misting: 'VAPORISATION',
        repotting: 'REMPOTAGE',
      },
      done: {
        watering: 'Arrosé',
        fertilization: 'Fertilisé',
        misting: 'Vaporisé',
        repotting: 'Rempoté',
      },
      undo: 'Annuler ?',
      doneToast: '{plant} {verb} !',
      plant: {
        snake: 'Sansevieria',
        pothos: 'Pothos',
        fern: 'Fougère',
        monstera: 'Monstera',
        fiddle: 'Ficus lyrata',
        peace: 'Spathiphyllum',
      },
      room: { balcony: 'Balcon', bedroom: 'Chambre', living: 'Salon' },
      tabs: {
        home: 'Accueil',
        plants: 'Mes plantes',
        care: 'Soins',
        profile: 'Profil',
      },
    },
    ask: {
      aria: "Application Lily, discussion Demander à Lily à propos d'un Aloe Vera. Appuyez sur le champ, puis envoyez.",
      assistant: 'Assistant Lily',
      online: 'En ligne',
      lilyAv: 'L',
      meAv: 'A',
      messages: [
        {
          text: "Il y a trois causes probables pour votre Aloe : un léger manque d'eau (les 3 premiers centimètres de terre doivent être secs, mais pas poussiéreux), une accumulation de minéraux due à l'eau du robinet, et parfois un coup de soleil dû au soleil brûlant de l'après-midi. Vu votre dernier arrosage il y a 5 jours et les conditions actuelles, je pencherais pour un arrosage léger mais complet, jusqu'à ce que l'eau s'écoule par les trous de drainage, puis laissez sécher entièrement avant le suivant. Si les pointes continuent de brunir, passez à l'eau filtrée ou de pluie pendant un mois.",
          time: '07:28',
        },
        { text: 'La lumière de mon salon lui suffit-elle ?', time: '12:28' },
        {
          text: "Les aloès aiment une lumière vive et indirecte avec quelques heures de soleil direct doux. Une fenêtre orientée sud ou ouest, à environ un mètre de la vitre, est l'idéal. Si les feuilles s'étirent vers la fenêtre ou si les nouvelles pousses paraissent pâles, c'est le signe qu'il faut la rapprocher. Tournez le pot toutes les deux semaines pour une croissance régulière.",
          time: '12:28',
        },
      ],
      gallery: 'Galerie',
      photo: 'Photo',
      placeholder: 'Posez une question sur cette plante...',
      send: 'Envoyer',
      question: 'Dois-je la nourrir ce mois-ci ?',
      answer:
        "Oui. Votre dernier apport date du 6 avril, et les aloès poussent au printemps et en été. Donnez-lui un engrais pour succulentes à demi-dose une fois par mois jusqu'au début de l'automne, puis arrêtez pour l'hiver. Arrosez d'abord pour ne pas brûler les racines.",
      time: '13:31',
      typing: 'Lily écrit',
    },
    log: {
      aria: "Application Lily, historique des soins d'un Aloe Vera. Appuyez sur le bouton plus pour enregistrer un soin.",
      title: 'Historique des soins',
      plant: 'Aloe Vera',
      history: [
        { date: 'samedi 16 mai', note: 'Arrosage léger' },
        { date: 'samedi 2 mai', note: 'Arrosage normal' },
        { date: 'samedi 18 avr.', note: 'Arrosage abondant' },
        { date: 'lundi 6 avr.', note: 'Engrais pour succulentes' },
        { date: 'dimanche 22 mars', note: 'Rejets séparés et rempotée' },
      ],
      historyTime: '12:43',
      logged: {
        watering: 'Arrosé',
        fertilization: 'Fertilisé',
        misting: 'Vaporisé',
        repotting: 'Rempoté',
      },
      fab: 'Enregistrer un soin',
      sheet: 'Enregistrer un soin',
      close: 'Fermer',
      selectPlant: 'Sélectionner une plante',
      careType: 'Type de soin',
      type: {
        watering: 'Arrosage',
        fertilization: 'Fertilisation',
        misting: 'Vaporisation',
        repotting: 'Rempotage',
      },
      dateTime: 'Date et heure',
      now: 'Maintenant',
      date: 'jeu. 21 mai',
      time: '13:31',
      notes: 'Notes (Optionnel)',
      notesHint: 'Comment était le sol ?',
      addPhoto: 'Ajouter une photo',
      save: 'Enregistrer',
      today: "Aujourd'hui",
    },
    share: {
      aria: 'Application Lily, écran Canopy. Appuyez sur Inviter un membre.',
      canopy: 'Canopy',
      name: 'Nom',
      canopyName: 'Notre appart',
      members: 'Membres',
      memberCount: '{count} membres sur {max}',
      alex: 'Alex',
      maya: 'Maya',
      you: 'Vous',
      owner: 'Propriétaire',
      invitePeople: 'Inviter des personnes',
      inviteNote:
        "Toute personne qui a le lien peut rejoindre pendant 7 jours. Partager à nouveau crée un nouveau lien et désactive l'ancien.",
      inviteMember: 'Inviter un membre',
      shareLink: "Partager le lien d'invitation",
      waiting: 'En attente de réponse',
      pendingName: 'Sam',
      until: "Invité jusqu'au jeu. 28 mai",
      withdraw: 'Retirer',
      timePlace: 'Heure et lieu',
      timezone: 'Fuseau horaire',
      timezoneValue: 'Paris (CET)',
      location: 'Lieu',
      set: 'Défini',
      back: 'Retour',
      person: 'Personne',
      search: 'Rechercher par nom ou @pseudo',
      clear: 'Effacer',
      suggested: 'Suggestions',
      people: ['Sam', 'Jules'],
      description:
        'Cette personne reçoit une notification et peut rejoindre {name} pendant 7 jours. Votre lien reste inchangé.',
      send: "Envoyer l'invitation",
      sent: 'Invitation envoyée à {name}',
    },
  },
  Footer: {
    brand: 'Lily',
    iconAlt: "Icône de l'application Lily",
    tagline:
      "Des soins qui se souviennent, pour que vous n'ayez pas à le faire.",
    nav: 'Pied de page',
    blog: 'Blog',
    calculator: "Calculateur d'arrosage",
    team: 'Équipe',
    about: 'À propos',
    support: 'Assistance',
    developers: 'Développeurs',
    github: 'GitHub',
    privacy: 'Confidentialité',
    terms: 'Conditions',
    language: 'Langue',
    appStore: 'App Store',
    googlePlay: 'Google Play',
    copyright: '© 2026 Lily. Fait pour les plantes et ceux qui les oublient.',
  },
  Consent: {
    label: 'Consentement aux cookies',
    body: 'Pouvons-nous utiliser Google Analytics pour compter les visites ? Il dépose des cookies, donc nous ne le chargeons que si vous acceptez. Vous pouvez changer d’avis à tout moment avec « Gestion des cookies » en bas de page.',
    policy: 'Politique de confidentialité',
    accept: 'Accepter',
    refuse: 'Refuser',
    settings: 'Gestion des cookies',
  },
  BlogIndex: {
    back: '← Retour à Lily',
    heading: 'Blog Soins des Plantes',
    subheading:
      "Guides d'experts sur l'arrosage, la lumière, les nuisibles et plus encore.",
    empty: "Aucun article pour l'instant. Revenez bientôt.",
    metaTitle: 'Blog Soins des Plantes — Lily',
    metaDescription:
      "Fiches d'entretien des plantes d'intérieur vérifiées auprès de sources universitaires : arrosage, lumière, terreau, ravageurs et feuilles qui jaunissent.",
    metaDescriptionPage:
      "Fiches d'entretien des plantes d'intérieur vérifiées auprès de sources universitaires, page {page} sur {total} : arrosage, lumière, terreau et ravageurs.",
    searchPlaceholder: 'Rechercher des articles…',
    searchAriaLabel: 'Rechercher dans le blog',
    searchClear: 'Effacer la recherche',
    noResults: 'Aucun article ne correspond à votre recherche.',
    searchResultsCount: {
      zero: 'Aucun résultat',
      one: '{count} résultat',
      other: '{count} résultats',
    },
    paginationPrevious: '← Précédent',
    paginationNext: 'Suivant →',
    paginationLabel: 'Pagination du blog',
    paginationPage: 'Page {page} sur {total}',
    paginationPageNumber: 'Aller à la page {page}',
    pageSuffix: '— Page {page}',
  },
  BlogPost: {
    home: 'Accueil',
    blog: 'Blog',
    updated: 'Mis à jour',
    by: 'par',
    minRead: '{minutes} min de lecture',
    ctaHeading: 'Suivez vos plantes avec Lily',
    ctaText:
      'Obtenez des rappels de soins personnalisés et un diagnostic IA — gratuit pendant 7 jours.',
    ctaButton: 'Télécharger Lily gratuitement →',
    backLink: '← Plus de guides de plantes',
    metaTitleSuffix: '| Lily',
  },
  About: {
    heading: 'À propos de Lily',
    metaDescription:
      'Lily est une appli d’entretien des plantes indépendante, créée par un développeur en France. Pourquoi elle existe, et comment elle décide quand arroser.',
    introHeading: 'À propos de Lily',
    introText:
      'Lily est une application de soins des plantes créée par des amoureux des plantes, pour des amoureux des plantes. Nous vous aidons à suivre chaque plante chez vous grâce à des rappels intelligents, un diagnostic IA et des calendriers de soins personnalisés — pour qu’aucune plante ne soit oubliée.',
    sections: [
      {
        heading: 'Notre histoire',
        blocks: [
          'Lily est née d’une frustration toute simple : trop de plantes mouraient par oubli. Nous avions tout essayé — post-its sur le frigo, alarmes sur le téléphone, même des tableurs — et nous regardions quand même des plantes en pleine santé dépérir parce que la vie prenait le dessus.',
          'Alors Antoine de Veyrac, développeur en France, a créé l’application qu’il rêvait d’avoir. Lily a commencé comme un projet perso en juin 2025 et reste l’œuvre d’une seule personne, qui écrit le code, règle le modèle d’arrosage et publie les guides du blog.',
        ],
      },
      {
        heading: 'Notre mission',
        blocks: [
          'Nous croyons que chaque plante mérite une attention particulière, et que chaque parent de plante mérite un petit coup de pouce. Les plantes améliorent nos espaces, purifient notre air et apaisent nos esprits — mais seulement si elles survivent assez longtemps.',
          'Notre mission est simple : rendre le soin des plantes sans effort. Que vous ayez un cactus sur un rebord de fenêtre ou une jungle dans chaque pièce, Lily s’adapte à votre collection et vous garde sur la bonne voie. Pas de culpabilité, pas d’approximation, juste des plantes en meilleure santé.',
        ],
      },
    ],
    teamLink: 'Qui fait Lily →',
    ctaHeading: 'Prêt à garder vos plantes en pleine forme ?',
    ctaText: 'Téléchargez Lily et commencez votre essai gratuit de 7 jours.',
    ctaButton: 'Télécharger Lily gratuitement →',
  },
  Team: {
    heading: 'Qui fait Lily',
    metaDescription:
      'Lily est développée par Antoine de Veyrac, développeur full-stack en France. Découvrez qui conçoit l’appli, son modèle d’arrosage et les guides du blog.',
    name: 'Antoine de Veyrac',
    role: 'Fondateur et développeur de Lily',
    lead: 'Lily est une application indépendante, faite par une seule personne. Antoine de Veyrac la conçoit, écrit son code et publie les guides d’entretien de ce blog.',
    sections: [
      {
        heading: 'Ce qu’il fait',
        blocks: [
          'Antoine est développeur full-stack depuis dix ans, spécialisé en React, React Native et TypeScript. Il a lancé Lily en juin 2025 et publie lui-même chaque version, de l’application iPhone au serveur qui planifie vos rappels.',
          'L’essentiel du travail tourne autour d’une question : quand cette plante a-t-elle vraiment besoin d’eau ? Lily ajuste chaque rappel selon la saison, la lumière de la pièce et la météo chez vous, au lieu de le répéter à jour fixe.',
        ],
      },
      {
        heading: 'Comment les guides sont écrits',
        blocks: [
          'Chaque guide du blog est publié sous son nom, et il répond de ce qu’il contient. Les guides donnent des chiffres quand il en existe (jours entre deux arrosages, niveaux de lumière, tailles de pot) et renvoient aux services de vulgarisation agricole, jardins botaniques et sources vétérinaires sur lesquels ils s’appuient.',
          'Une erreur ? Écrivez à support@withlily.app. Un guide corrigé affiche sa nouvelle date en haut de page.',
        ],
      },
      {
        heading: 'Open source',
        blocks: [
          'Le code de Lily est public sur GitHub, sous licence AGPL-3.0. Vous pouvez y lire comment les rappels sont calculés, ou ouvrir un ticket quand quelque chose semble faux.',
        ],
      },
    ],
    linksHeading: 'Retrouver Antoine',
    links: {
      site: 'Site personnel',
      github: 'GitHub',
      linkedin: 'LinkedIn',
      source: 'Code source de Lily',
    },
  },
  Privacy: {
    heading: 'Politique de confidentialité',
    metaDescription:
      'Comment Lily collecte, utilise et protège vos données personnelles selon le RGPD : vos droits, la durée de conservation, les cookies et les tiers.',
    lastUpdated: 'Dernière mise à jour : novembre 2026',
    intro:
      "Cette Politique de confidentialité explique comment Lily (« nous » ou « notre ») collecte, utilise, stocke et protège vos données personnelles lorsque vous utilisez l'application mobile Lily (l'« Application ») et notre site web withlily.app. Nous nous engageons à protéger votre vie privée et à respecter le Règlement Général sur la Protection des Données (RGPD), la loi Informatique et Libertés, et toute autre législation applicable en matière de protection des données.",
    sections: [
      {
        heading: '1. Responsable du traitement',
        blocks: [
          'Le responsable du traitement de vos données personnelles est Lily. Pour toute question relative au traitement des données, vous pouvez contacter notre équipe de protection des données à privacy@withlily.app.',
        ],
      },
      {
        heading: '2. Données que nous collectons',
        blocks: [
          'Nous collectons les catégories de données personnelles suivantes :',
          {
            title: 'Données que vous fournissez directement',
            list: [
              'Nom et adresse e-mail (lors de la création du compte)',
              'Données de collection de plantes (noms, espèces, photos, emplacements, journaux de soins)',
              "Statut d'abonnement et de paiement (géré par l'App Store d'Apple ou Google Play — nous ne stockons aucun numéro de carte bancaire)",
              "Demandes d'assistance et retours que vous nous envoyez",
            ],
          },
          {
            title: 'Données collectées automatiquement',
            list: [
              "Informations sur l'appareil (modèle, système d'exploitation, version de l'application)",
              "Données d'utilisation : chaque mois, nous comptons vos messages dans le chat, vos identifications de plantes et vos lectures d'étiquettes de plantes pour appliquer les limites de votre offre. Nous comptons aussi le nombre de fois où vous ouvrez votre historique de soins, qui compte pour un succès, et nous recevons les écrans et appuis qui précèdent un plantage. Nos serveurs conservent aussi des totaux quotidiens sur l'ensemble des utilisateurs, sans identifiant utilisateur",
              'Adresse IP, que nos serveurs utilisent pour limiter les requêtes répétées, comme les tentatives de connexion',
              "Votre position, si vous l'autorisez. L'application lit les coordonnées de votre appareil à environ 100 m près et les enregistre pour les prévisions météo. Le propriétaire d'une Canopy peut aussi définir la position de la Canopy",
              'Rapports de plantage et données de performance',
            ],
          },
          {
            title: 'Données provenant de services tiers',
            list: [
              "Données d'authentification si vous vous connectez avec Apple ou Google",
              "Statut d'abonnement App Store ou Google Play",
            ],
          },
        ],
      },
      {
        heading: '3. Base juridique du traitement',
        blocks: [
          "Conformément à l'article 6 du RGPD, nous traitons vos données personnelles sur les bases juridiques suivantes :",
          {
            list: [
              "Exécution du contrat : Pour fournir les services de l'application Lily que vous avez demandés, notamment les rappels de soins, le suivi des plantes et le diagnostic IA (Art. 6(1)(b))",
              "Intérêt légitime : Pour améliorer notre application, corriger les bugs, analyser les tendances d'utilisation et prévenir la fraude, lorsque ces intérêts ne prévalent pas sur vos droits (Art. 6(1)(f))",
              "Consentement : Pour les fonctionnalités optionnelles telles que les notifications push, les e-mails marketing et l'analyse de photos par IA. Vous pouvez retirer votre consentement à tout moment (Art. 6(1)(a))",
              'Obligation légale : Pour respecter les obligations fiscales, comptables ou réglementaires (Art. 6(1)(c))',
            ],
          },
        ],
      },
      {
        heading: '4. Comment nous utilisons vos données',
        blocks: [
          'Nous utilisons vos données personnelles aux fins suivantes :',
          {
            list: [
              "Fournir et maintenir l'Application, y compris les rappels de soins personnalisés et les plannings",
              "Traiter les photos de plantes et les messages du chat avec des modèles d'OpenAI pour l'identification d'espèces, le diagnostic de maladies et le chat sur l'entretien des plantes",
              "Envoyer des notifications push pour l'arrosage, la fertilisation et autres soins (avec votre consentement)",
              "Analyser des données d'utilisation agrégées et anonymisées pour améliorer les fonctionnalités et l'expérience utilisateur",
              "Répondre à vos demandes d'assistance et retours",
              'Traiter les abonnements et gérer votre compte',
              "Détecter et prévenir la fraude ou l'utilisation abusive du service",
            ],
          },
          "Nous ne vendons jamais vos données personnelles à des tiers. Nous n'utilisons pas vos données pour la prise de décision automatisée ou le profilage produisant des effets juridiques.",
        ],
      },
      {
        heading: '5. Partage des données et tiers',
        blocks: [
          'Nous partageons vos données uniquement avec les prestataires suivants, qui les traitent pour notre compte :',
          {
            list: [
              'Railway héberge nos serveurs, nos bases de données et ce site dans sa région Union européenne, aux Pays-Bas. Nos bases de données contiennent les données de votre compte et de vos plantes.',
              "Cloudflare (Cloudflare, Inc.) relaie les requêtes qui arrivent sur notre site et nos serveurs. Cloudflare voit votre adresse IP et l'adresse de chaque page ou requête.",
              "Google Cloud Storage (Google LLC) stocke les photos de vos plantes, votre photo de profil, et les photos que vous envoyez pour une identification, un diagnostic, la lecture d'une étiquette de plante ou dans le chat.",
              "OpenAI fournit les fonctionnalités d'IA. OpenAI reçoit les photos que vous envoyez pour une identification, un diagnostic ou la lecture d'une étiquette de plante, ainsi que les messages et les photos que vous envoyez dans le chat. OpenAI reçoit aussi les informations et l'historique de soins de la plante dont vous parlez, y compris vos notes de soin. Selon les conditions publiées de son API, OpenAI n'utilise pas les données de l'API pour entraîner ses modèles par défaut, et les conserve jusqu'à 30 jours, sauf si la conservation zéro des données s'applique.",
              'Resend envoie les liens de connexion que nous vous adressons par e-mail. Resend reçoit votre adresse e-mail.',
              "Open-Meteo, et OpenWeatherMap en secours, fournissent les prévisions météo pour les conseils d'arrosage. Ils reçoivent les coordonnées de votre position ou de votre Canopy, et aucune autre donnée de votre compte.",
              "RevenueCat gère les abonnements. RevenueCat reçoit votre identifiant utilisateur Lily et vos achats sur l'App Store ou Google Play.",
              "Sentry reçoit les rapports de plantage et les traces de performance de l'application. Un rapport contient le modèle de votre appareil, son système d'exploitation et la version de l'application, l'erreur, et les écrans et appuis qui l'ont précédée. L'application n'y joint ni votre nom ni votre adresse e-mail.",
              "Honeycomb reçoit les traces des requêtes que l'application envoie à nos serveurs, pour que nous trouvions les erreurs et les requêtes lentes. Une trace peut contenir votre identifiant utilisateur Lily et les identifiants de vos plantes.",
              "Discord reçoit nos alertes d'erreur. Une alerte peut contenir votre identifiant utilisateur Lily et l'adresse de la requête en échec.",
              "Expo envoie les notifications push. Expo reçoit le jeton push de votre appareil et le texte de la notification, qui peut nommer vos plantes. Expo transmet chaque notification à Apple Push Notification service ou à Firebase Cloud Messaging pour la livraison. Sur iPhone, nous envoyons aussi les mises à jour des Live Activities directement à Apple Push Notification service. Chaque fois que vous ouvrez Lily ou y revenez, l'application demande aussi à Expo si une mise à jour est disponible. Cette requête transmet à Expo votre adresse IP, votre plateforme, la version de l'application, le canal de mise à jour, un identifiant aléatoire créé à l'installation de l'application et, après l'échec d'une mise à jour, son message d'erreur.",
              "Google Analytics (Google LLC) mesure les visites de notre site, comme le décrit la section 9. L'application n'utilise pas Google Analytics.",
              "L'App Store d'Apple et Google Play gèrent le paiement des abonnements. Nous recevons votre statut d'abonnement, pas vos informations de paiement.",
            ],
          },
          "Si vous connectez un assistant IA comme ChatGPT à votre compte Lily, cet assistant reçoit les données de plantes qu'il demande. La politique de confidentialité du fournisseur de l'assistant couvre ces données.",
          "Nous pouvons également divulguer vos données si la loi, une décision de justice ou la protection de nos droits légaux l'exige.",
        ],
      },
      {
        heading: '6. Conservation des données',
        blocks: [
          'Nous conservons vos données personnelles uniquement aussi longtemps que nécessaire pour les finalités décrites dans cette politique :',
          {
            list: [
              'Données de compte (nom, e-mail) : Conservées tant que votre compte est actif, supprimées dans les 30 jours suivant la suppression du compte',
              'Données de plantes (collection, journaux de soins) : Conservées tant que votre compte est actif. Exportées sur demande avant suppression',
              "Photos (les photos de vos plantes, votre photo de profil, et les photos que vous envoyez pour une identification, un diagnostic, la lecture d'une étiquette de plante ou dans le chat) : Stockées dans Google Cloud Storage. Elles y restent après la suppression de votre compte, jusqu'à ce que nous les supprimions à votre demande. Pour le demander, écrivez à privacy@withlily.app. La section 5 indique combien de temps OpenAI conserve les photos qu'il reçoit",
              "Statistiques du site : Google Analytics conserve les données de visite jusqu'à 14 mois, la durée maximale d'une propriété Google Analytics standard",
              "Totaux d'utilisation de l'application : Des comptages quotidiens sur l'ensemble des utilisateurs, sans identifiant utilisateur",
              "Correspondance d'assistance : Conservée jusqu'à 2 ans après résolution",
              'Données de paiement : Conservées conformément aux obligations fiscales et comptables applicables (généralement 5 à 7 ans)',
            ],
          },
        ],
      },
      {
        heading: '7. Stockage et sécurité des données',
        blocks: [
          "Vos données sont stockées sur des serveurs sécurisés avec des protections conformes aux standards de l'industrie, notamment :",
          {
            list: [
              'Chiffrement en transit (TLS 1.2+) et au repos (AES-256)',
              "Contrôles d'accès et authentification pour tous les systèmes internes",
              'Revues de sécurité régulières et mises à jour des dépendances',
              'Sauvegardes automatiques chiffrées',
            ],
          },
          "Bien que nous mettions en œuvre des mesures de sécurité robustes, aucun système n'est totalement sûr. Lily n'utilise pas de mot de passe. Vous vous connectez avec un lien que nous vous envoyons par e-mail, ou avec votre compte Apple ou Google. Ce compte et votre appareil donnent accès à votre compte Lily : protégez-les.",
        ],
      },
      {
        heading: '8. Transferts internationaux de données',
        blocks: [
          "Nos bases de données sont hébergées par Railway dans l'Union européenne. Plusieurs prestataires de la section 5 sont basés aux États-Unis, notamment Cloudflare, Google, OpenAI, Resend, RevenueCat, Sentry, Expo et Discord, et vos données peuvent donc y être traitées. Pour les transferts de données personnelles depuis l'Espace Économique Européen (EEE), le Royaume-Uni ou la Suisse vers les États-Unis, nous nous appuyons sur les Clauses Contractuelles Types (CCT) approuvées par la Commission européenne, ou d'autres mécanismes de transfert valides requis par la loi applicable. Vous pouvez demander une copie des CCT applicables en nous contactant à privacy@withlily.app.",
        ],
      },
      {
        heading: '9. Cookies et suivi',
        blocks: [
          'Notre site web (withlily.app) utilise les technologies de suivi suivantes :',
          {
            list: [
              "Google Analytics : Collecte les pages vues, la durée des sessions, les sources de référence, et le type d'appareil et de navigateur. Google Analytics dépose des cookies propriétaires qui expirent au bout de 2 ans. Le site ne le charge qu'après votre accord, et vous pouvez changer d'avis à tout moment avec « Gestion des cookies » en pied de page. Le site enregistre ce choix dans votre navigateur, ce qui ne requiert pas de consentement. Vous pouvez aussi bloquer ces cookies dans les réglages de votre navigateur ou avec le module complémentaire de désactivation de Google Analytics",
              "Stockage local : Si vous choisissez un thème clair ou sombre, le site enregistre ce choix dans votre navigateur. Ce stockage ne requiert pas de consentement. La langue vient de l'adresse de la page, pas d'un cookie",
            ],
          },
          "L'application mobile Lily n'utilise pas de cookies et ne contient aucun SDK d'analytique ou de publicité. Elle envoie les rapports de plantage à Sentry, comme le décrit la section 5. Nos serveurs conservent des totaux d'utilisation quotidiens sur l'ensemble des utilisateurs, sans identifiant utilisateur.",
        ],
      },
      {
        heading: '10. Vos droits',
        blocks: [
          'En vertu du RGPD et des lois applicables en matière de protection des données, vous disposez des droits suivants concernant vos données personnelles :',
          {
            list: [
              "Droit d'accès (Art. 15) : Demander une copie de toutes les données personnelles que nous détenons à votre sujet",
              'Droit de rectification (Art. 16) : Demander la correction de données inexactes ou incomplètes',
              "Droit à l'effacement (Art. 17) : Demander la suppression de vos données personnelles (« droit à l'oubli »)",
              'Droit à la limitation (Art. 18) : Demander que nous limitions le traitement de vos données',
              'Droit à la portabilité (Art. 20) : Recevoir vos données dans un format structuré et lisible par machine (export JSON)',
              "Droit d'opposition (Art. 21) : Vous opposer au traitement fondé sur l'intérêt légitime, y compris les analyses",
              'Droit de retirer le consentement (Art. 7) : Retirer votre consentement pour les traitements optionnels (notifications push, marketing, etc.) à tout moment sans affecter les traitements antérieurs',
            ],
          },
          "Pour exercer l'un de ces droits, contactez-nous à privacy@withlily.app. Nous répondrons dans un délai de 30 jours. Si vous n'êtes pas satisfait de notre réponse, vous avez le droit de déposer une réclamation auprès de votre autorité de contrôle locale. Pour les utilisateurs en France, il s'agit de la CNIL (Commission Nationale de l'Informatique et des Libertés) sur cnil.fr.",
        ],
      },
      {
        heading: '11. Protection des mineurs',
        blocks: [
          "Lily ne s'adresse pas aux enfants de moins de 16 ans. Nous ne collectons pas sciemment de données personnelles d'enfants de moins de 16 ans. Si vous pensez que nous avons collecté des données d'un enfant de moins de 16 ans, veuillez nous contacter à privacy@withlily.app et nous supprimerons rapidement ces données.",
        ],
      },
      {
        heading: '12. Modifications de cette politique',
        blocks: [
          "Nous pouvons mettre à jour cette Politique de confidentialité de temps à autre pour refléter les changements dans nos pratiques, notre technologie, les exigences légales ou d'autres facteurs. En cas de modifications substantielles, nous vous informerons via l'Application ou par e-mail au moins 30 jours avant l'entrée en vigueur des changements. Votre utilisation continue de Lily après la date d'entrée en vigueur vaut acceptation de la politique mise à jour.",
        ],
      },
      {
        heading: '13. Nous contacter',
        blocks: [
          "Pour toute question relative à la confidentialité, demande d'accès aux données ou préoccupation, contactez notre équipe de protection des données à privacy@withlily.app.",
          'Vous pouvez également nous écrire à : Lily, privacy@withlily.app.',
        ],
      },
    ],
  },
  Terms: {
    heading: "Conditions d'utilisation",
    metaDescription:
      "Consultez les Conditions d'utilisation de Lily, l'application de soins des plantes. Comprenez vos droits et nos politiques.",
    lastUpdated: 'Dernière mise à jour : mars 2026',
    sections: [
      {
        heading: 'Acceptation des conditions',
        blocks: [
          "En téléchargeant ou en utilisant Lily, vous acceptez d'être lié par ces Conditions d'utilisation. Si vous n'acceptez pas ces conditions, veuillez ne pas utiliser l'application.",
        ],
      },
      {
        heading: 'Utilisation du service',
        blocks: [
          "Lily est fourni pour un usage personnel et non commercial. Vous ne pouvez pas utiliser l'application pour distribuer des logiciels malveillants, porter atteinte aux droits de propriété intellectuelle ou vous engager dans des activités illégales.",
        ],
      },
      {
        heading: 'Abonnements et facturation',
        blocks: [
          "Lily propose un essai gratuit de 7 jours sans carte bancaire requise. Après l'essai, l'utilisation des fonctionnalités premium nécessite un abonnement payant géré via l'App Store ou Google Play. Vous pouvez annuler à tout moment ; l'accès continue jusqu'à la fin de la période de facturation.",
        ],
      },
      {
        heading: 'Avertissement',
        blocks: [
          "Le diagnostic IA de Lily est fourni à titre informatif uniquement. Consultez toujours un professionnel pour les problèmes de santé critiques des plantes. Nous ne sommes pas responsables des pertes résultant du suivi des conseils de l'application.",
        ],
      },
      {
        heading: 'Nous contacter',
        blocks: [
          'Pour toute question sur ces conditions, contactez-nous à legal@withlily.app.',
        ],
      },
    ],
  },
  Support: {
    heading: 'Assistance',
    metaDescription:
      "Obtenez de l'aide avec Lily. Contactez l'assistance et trouvez les réponses sur les abonnements, la suppression de compte et l'export de données.",
    intro:
      "Besoin d'aide avec Lily ? Vous êtes au bon endroit. Vous trouverez ci-dessous les réponses aux questions fréquentes et les moyens de contacter notre équipe.",
    contact: {
      heading: 'Nous contacter',
      blocks: [
        'Pour toute question, signalement de bug ou retour, écrivez à notre équipe à support@withlily.app.',
        'Nous répondons généralement sous 1 jour ouvré (lundi–vendredi, heure de Paris).',
      ],
    },
    faqHeading: 'Questions fréquentes',
    faqs: [
      {
        q: 'Comment démarrer mon essai gratuit ?',
        a: "Lily propose un essai gratuit de 7 jours sans carte bancaire requise. Téléchargez l'application sur l'App Store, créez un compte, et votre essai démarre automatiquement.",
      },
      {
        q: 'Comment gérer ou annuler mon abonnement ?',
        a: "Les abonnements sont gérés via votre compte App Store ou Google Play. Sur iOS, ouvrez Réglages → [votre nom] → Abonnements → Lily. Sur Android, ouvrez Google Play → Profil → Paiements et abonnements → Abonnements. L'annulation stoppe les futurs renouvellements ; l'accès reste actif jusqu'à la fin de la période en cours.",
      },
      {
        q: 'Comment demander un remboursement ?',
        a: "Les remboursements sont traités par Apple et Google, pas par Lily. Pour l'App Store, rendez-vous sur reportaproblem.apple.com. Pour Google Play, allez sur play.google.com/store/account et retrouvez la commande.",
      },
      {
        q: 'Comment supprimer mon compte et mes données ?',
        a: "Vous pouvez supprimer votre compte directement depuis l'application : Réglages → Compte → Supprimer le compte. Vos plantes, journaux de soin, photos et données personnelles sont effacés définitivement sous 30 jours. Vous pouvez aussi écrire à privacy@withlily.app pour demander la suppression.",
      },
      {
        q: 'Comment exporter mes données ?',
        a: "Écrivez à privacy@withlily.app depuis l'adresse liée à votre compte. Nous vous enverrons un export JSON de vos plantes, journaux de soin et données de compte sous 30 jours, comme l'exige le RGPD.",
      },
      {
        q: "Pourquoi n'ai-je pas reçu de rappel de soin ?",
        a: 'Vérifiez que les notifications sont activées : Réglages iOS → Lily → Notifications, ou Réglages Android → Applications → Lily → Notifications. Dans Lily, allez dans Réglages → Notifications pour confirmer que les rappels sont actifs. Si le problème persiste, contactez-nous.',
      },
      {
        q: 'Mes photos de plantes sont-elles privées ?',
        a: "Les photos que vous envoyez pour une identification, un diagnostic ou dans le chat partent chez OpenAI pour l'analyse, et nous les stockons dans Google Cloud Storage avec vos données de plantes. Selon les conditions de son API, OpenAI n'entraîne pas ses modèles sur ces photos par défaut. Les photos de vos plantes apparaissent sur votre profil public, sauf si vous le désactivez dans Paramètres → Confidentialité. Notre Politique de confidentialité donne tous les détails.",
      },
      {
        q: 'Quelle est la fiabilité du diagnostic IA ?',
        a: "L'IA de Lily est un point de départ utile, mais ne remplace pas l'avis d'un expert. Pour les problèmes de santé critiques, consultez un professionnel de l'horticulture.",
      },
    ],
    account: {
      heading: 'Compte et demandes de données',
      blocks: [
        'Pour les demandes RGPD/CCPA — accès, rectification, suppression ou portabilité des données — contactez notre équipe à privacy@withlily.app.',
      ],
    },
    linksHeading: 'Ressources liées',
    linkPrivacy: 'Politique de confidentialité',
    linkTerms: "Conditions d'utilisation",
    linkBlog: 'Blog soins des plantes',
  },
  Mcp: {
    heading: 'Serveur MCP de Lily',
    title: 'Serveur MCP de Lily : connectez votre assistant IA',
    metaDescription:
      'Connectez Claude, ChatGPT ou un autre assistant IA à votre compte Lily avec le serveur MCP. Listez vos plantes, notez un arrosage, voyez ce qui est dû.',
    intro:
      'Le serveur MCP de Lily permet à un assistant IA comme Claude ou ChatGPT de travailler avec votre compte Lily. Une fois connecté, l’assistant peut lister vos plantes, vous dire lesquelles ont besoin d’eau ou d’engrais aujourd’hui, noter un arrosage pour vous, ajouter une plante et répondre à une question d’entretien à partir de la base de connaissances de Lily.',
    server: {
      heading: 'Adresse du serveur',
      blocks: [
        'Ajoutez cette adresse à un client IA qui prend en charge les serveurs MCP distants en HTTP.',
      ],
    },
    auth: {
      heading: 'Connexion et autorisations',
      blocks: [
        'Le serveur utilise OAuth 2.1. Votre client IA s’enregistre par enregistrement dynamique de client et vous connecte avec PKCE (S256), et vous ne collez jamais de clé ni de mot de passe dans l’assistant.',
        'Pour autoriser la connexion, saisissez l’adresse e-mail de votre compte Lily. Lily envoie un lien de connexion à cette adresse. Ouvrez-le dans le même navigateur pour terminer.',
        {
          title: 'Portées',
          list: [
            'plants:read : lire vos plantes et vos pièces, leurs photos, leurs calendriers et leur historique de soins, ce qui est dû ou en retard, et chercher dans le catalogue de plantes',
            'plants:write : noter un soin, ajouter et modifier une plante, chercher son espèce dans le catalogue de plantes, et créer une pièce',
            'plants:delete : supprimer une plante, la déclarer morte, et supprimer un soin noté',
            'photos:write : scanner et identifier des plantes en photo et ajouter des photos de plantes, ce qui compte dans votre quota de scans',
            'knowledge:read : chercher dans la base de connaissances de Lily',
            'account:read : lire votre profil, vos réglages, vos vacances et votre abonnement',
            'account:write : modifier vos réglages de rappels et vos vacances',
          ],
        },
        'Un client qui ne demande aucune portée reçoit les sept. Aucun outil n’utilise encore photos:write.',
      ],
    },
    metadata: {
      intro:
        'Un client ou un agent lit ces mêmes portées dans ces documents lisibles par machine :',
      links: {
        resource: 'Métadonnées de ressource protégée OAuth (RFC 9728)',
        authServer: 'Métadonnées du serveur d’autorisation OAuth (RFC 8414)',
        catalog: 'Catalogue d’API de withlily.app (RFC 9727)',
      },
    },
    tools: {
      heading: 'Outils',
      intro:
        'Le serveur propose dix-neuf outils. Chacun demande la portée indiquée à côté.',
      columns: { tool: 'Outil', scope: 'Portée', does: 'Ce qu’il fait' },
      rows: [
        {
          tool: 'list_plants',
          scope: 'plants:read',
          does: 'Liste vos plantes vivantes avec leur état, leur pièce et leurs soins. Il peut aussi lister les plantes mortes.',
        },
        {
          tool: 'get_plant_details',
          scope: 'plants:read',
          does: 'Affiche une plante avec ses calendriers de soins et son historique récent.',
        },
        {
          tool: 'get_care_tasks',
          scope: 'plants:read',
          does: 'Liste les soins à faire : en retard, dus aujourd’hui et dus dans les 7 prochains jours.',
        },
        {
          tool: 'get_overdue_plants',
          scope: 'plants:read',
          does: 'Liste les plantes en retard de soins et ce dont chacune a besoin.',
        },
        {
          tool: 'list_rooms',
          scope: 'plants:read',
          does: 'Liste vos pièces et celles de votre Canopy, avec le nombre de plantes dans chacune.',
        },
        {
          tool: 'get_care_history',
          scope: 'plants:read',
          does: 'Liste les soins notés sur une plante, du plus récent au plus ancien, ou les soins récents sur vos propres plantes. Une plante partagée dans une Canopy demande son identifiant.',
        },
        {
          tool: 'search_plant_catalog',
          scope: 'plants:read',
          does: 'Cherche dans le catalogue de plantes de Lily et donne les besoins d’entretien de chaque espèce.',
        },
        {
          tool: 'care_plant',
          scope: 'plants:write',
          does: 'Note un arrosage, un engrais, une brumisation ou un rempotage pour une plante, avec des notes facultatives.',
        },
        {
          tool: 'create_plant',
          scope: 'plants:write',
          does: 'Ajoute une plante avec un calendrier d’arrosage. Avec une espèce, par exemple celle que l’assistant reconnaît sur une photo que vous partagez, elle prend le reste de ses soins dans le catalogue de plantes quand le nom correspond exactement à une fiche. Quand le nom en est seulement proche, elle n’ajoute rien et liste les fiches les plus proches pour que l’assistant vous demande laquelle c’est. Son premier arrosage est dû aujourd’hui.',
        },
        {
          tool: 'update_plant',
          scope: 'plants:write',
          does: 'Renomme une plante, la change de pièce, ou change la fréquence de son arrosage, de son engrais, de sa brumisation ou de son rempotage.',
        },
        {
          tool: 'create_room',
          scope: 'plants:write',
          does: 'Crée une pièce, dans votre Canopy si vous le demandez, pour regrouper vos plantes.',
        },
        {
          tool: 'mark_plant_dead',
          scope: 'plants:delete',
          does: 'Déclare une plante morte, avec une cause et une note. Vous pouvez la ranimer dans l’app.',
        },
        {
          tool: 'undo_care_log',
          scope: 'plants:delete',
          does: 'Supprime un soin noté par erreur. Lily recalcule ensuite la date du prochain soin.',
        },
        {
          tool: 'delete_plant',
          scope: 'plants:delete',
          does: 'Supprime une plante avec ses photos et son historique. L’assistant vous demande d’abord et propose de la déclarer morte à la place.',
        },
        {
          tool: 'ask_plant_question',
          scope: 'knowledge:read',
          does: 'Cherche dans la base de connaissances sur l’entretien des plantes et renvoie des conseils de sources communautaires et expertes.',
        },
        {
          tool: 'get_vacation',
          scope: 'account:read',
          does: 'Indique si vous avez des vacances prévues, avec leur premier et leur dernier jour.',
        },
        {
          tool: 'get_account',
          scope: 'account:read',
          does: 'Affiche votre nom, votre fuseau horaire, l’heure de vos rappels et vos réglages de notifications, votre offre et sa limite de plantes.',
        },
        {
          tool: 'set_vacation',
          scope: 'account:write',
          does: 'Enregistre vos vacances avec leur premier et leur dernier jour, ou les annule. Lily suspend vos rappels de soins pendant votre absence.',
        },
        {
          tool: 'update_reminders',
          scope: 'account:write',
          does: 'Change l’heure de vos rappels, active ou coupe les rappels de soins, et règle les heures de silence.',
        },
      ],
    },
    connect: {
      heading: 'Le connecter à Claude ou ChatGPT',
      blocks: [
        'Dans Claude comme dans ChatGPT, ajoutez le serveur comme connecteur personnalisé et collez l’adresse du serveur. Le client ouvre ensuite la page de connexion de Lily dans votre navigateur. Les menus changent selon les versions et les offres, alors cherchez les connecteurs ou les serveurs MCP dans les réglages de votre client.',
        'Tout autre client MCP qui prend en charge les serveurs distants et OAuth fonctionne de la même façon : donnez-lui l’adresse du serveur et autorisez la connexion.',
      ],
    },
    account: {
      heading: 'Ce qu’il vous faut',
      blocks: [
        'Un compte Lily. Créez-le d’abord dans l’app Lily sur iPhone ou iPad. Le lien de connexion n’est envoyé qu’à l’adresse e-mail d’un compte existant.',
        'Les outils fonctionnent avec tout compte Lily et lisent et modifient les mêmes plantes que l’app. Ajouter une plante suit la même limite de plantes que dans l’app.',
      ],
    },
    developers: {
      heading: 'Pour les développeurs',
      blocks: [
        'Lily n’a pas d’API REST publique. Le serveur MCP est la façon prise en charge pour qu’un programme lise et modifie un compte Lily.',
        'Le serveur est open source. Il se trouve dans le dossier packages/mcp du dépôt de Lily.',
      ],
    },
    sourceLink: 'Lire le code source sur GitHub',
    versioning: {
      heading: 'Versions et retraits',
      blocks: [
        'Le client et le serveur conviennent de la version du protocole MCP à l’initialisation, et le client la renvoie dans l’en-tête MCP-Protocol-Version. Le serveur accepte 2025-06-18, 2025-03-26 et 2024-11-05.',
        'Lily ne retire un outil, un scope ou un endpoint qu’après un préavis d’au moins 30 jours. Pendant ce délai, les réponses concernées portent un en-tête Deprecation (RFC 9745), un en-tête Sunset avec la date du retrait (RFC 8594) et un en-tête Link avec rel="deprecation" qui renvoie vers cette page.',
        'Rien n’est déprécié aujourd’hui.',
      ],
    },
  },
  Join: {
    metaTitle: 'Rejoindre une Canopy sur Lily',
    metaDescription:
      "Vous êtes invité dans une Canopy, un foyer partagé sur Lily où les membres prennent soin des mêmes plantes. Ouvrez l'invitation dans Lily pour rejoindre.",
    invitedBy: '{inviter} vous invite à rejoindre',
    invited: 'Vous êtes invité à rejoindre',
    canopyHint:
      'Une Canopy est un foyer partagé sur Lily. Les membres prennent soin des mêmes plantes et chacun reçoit les rappels.',
    openInLily: 'Ouvrir dans Lily',
    getTheApp: "Vous n'avez pas encore Lily ?",
    tapAgain:
      "Après l'installation, touchez de nouveau ce lien pour rejoindre.",
    expiredTitle: 'Cette invitation a expiré',
    expiredBody:
      "Les liens d'invitation sont valables 7 jours. Demandez un nouveau lien à un membre de la Canopy.",
    invalidTitle: "Ce lien d'invitation n'est pas valide",
    invalidBody:
      "Le lien est peut-être incomplet, ou une invitation plus récente l'a remplacé. Demandez un nouveau lien à un membre de la Canopy.",
    unavailableTitle: "Impossible de charger l'invitation",
    unavailableBody: 'Vérifiez votre connexion et réessayez dans un instant.',
    retry: 'Réessayer',
    loading: "Chargement de l'invitation",
    appStore: 'App Store',
    googlePlay: 'Google Play',
  },
} as const satisfies Messages
