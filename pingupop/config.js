// PinguPop — configurazione ATRALAB V1.3. Tempi in millisecondi.
window.PINGU_CONFIG = {
  slots: 20, // caselle invisibili
  durations: [30,60,90,120], defaultDuration: 60,
  minSize: 0.4875, initialMaxSize: 0.75, maxSize: 1.8, // dimensione in multipli della larghezza casella
  maxSag: 0.42, // frazione dell'altezza del campo
  popMs: 180, spawnAnimationMs: 180, moveMs: 180,
  cursorRepeatMs: 90, spring: 65, damping: 12,
  // Soglie del carico (0–1) e colori del filo.
  wireWarning: 0.60, wireDanger: 0.80, wireCritical: 0.90,
  wireWarningColor: '#e5b629', wireDangerColor: '#ef8526', wireCriticalColor: '#e53935',
  wirePulseMs: 850, wirePulseDepth: 0.28, // pulsazione del rosso (opacità)
  wireColor: '#34353b', skyTop: '#8acdf5', skyBottom: '#e5f5ff',
  cloudCount: 5, cloudSpeed: 8, volume: 0.16,
  birdUrl: 'https://cdn.jsdelivr.net/gh/jdecked/twemoji@17.0.3/assets/svg/1f427.svg',
  // V3 — effetti sonori: frequenze iniziali per pinguini piccoli/grandi.
  popHighHz: 850, popLowHz: 380, popEndHz: 120, popSoundMs: 120,
  mirrorChance: 0.5, // probabilità di specchiare un pinguino
  // Combo: intervallo massimo tra due POP e soglie del moltiplicatore.
  comboMs: 800, comboSteps: [[1,1],[3,2],[5,3],[7,4]],
  // Bonus dorato: durata, probabilità, punti e dimensione fissa.
  goldChance: 0.08, goldMs: 2000, goldPoints: 50, goldSize: 1.15,
  goldGuaranteedAt: 0.5, goldPulseMs: 550, goldPulseDepth: 0.07,
  // Malus: una bomba occupa una casella ma non pesa sul filo.
  bombChance: 0.05, bombMs: 3000, bombSize: 1.0,
  bombUrl: 'https://cdn.jsdelivr.net/gh/jdecked/twemoji@17.0.3/assets/svg/1f4a3.svg',
  // V4 — messaggi alternativi: uno scelto casualmente per ogni evento.
  messages: {
    start: [
      'Pronto a far scoppiare qualche pinguino?',
      'Un filo, tanti pinguini e una pessima idea!',
      'Chi ha invitato i pinguini sul filo?',
      'Oggi sul filo si fa POP!'
    ],
    pause: [
      'Anche i pinguini si riposano!',
      'Pausa polare: il filo può aspettare.',
      'Un attimo di tregua per le zampette.',
      'Tutti fermi! Nessun pinguino si muova.'
    ],
    broken: [
      'Troppi pinguini, povero filo!',
      'Il filo ha chiesto le ferie.',
      'Quel filo non era fatto per i pinguini!',
      'Troppa ciccia sul filo!'
    ],
    full: [
      'Tutti a bordo... forse troppi!',
      'Non c’è posto nemmeno per una zampetta!',
      'Filo al completo: prossima fermata, il Polo Sud!',
      'Tutto esaurito sul filo dei pinguini!'
    ],
    bomb: [
      'BOOOOM! Quello non era un pinguino!',
      'Ops! Il pinguino sbagliato.',
      'Quella pallina nera non aveva le zampe!',
      'La bomba non gradisce i POP!'
    ],
    victory: [
      'Filo salvo, pinguini sistemati!',
      'Il filo ti ringrazia!',
      'Missione polare compiuta!',
      'Un applauso da tutte le zampette!'
    ]
  },
  // V1.3 — moltiplicatori per dispositivi prevalentemente touch.
  // 1 = come PC; 2 = frequenza/velocità doppia (intervalli dimezzati).
  mobile: {
    spawnMultiplier: 2, // frequenza di comparsa
    growthMultiplier: 2, // velocità di crescita
    moveMultiplier: 2 // frequenza dei tentativi di spostamento
  },
  presets: {
    easy: {spawnMin:1200,spawnMax:1600,growMs:10000,moveInterval:3077,moveChance:0.35,maxWeight:25},
    medium: {spawnMin:750,spawnMax:1150,growMs:7000,moveInterval:2308,moveChance:0.55,maxWeight:22},
    hard: {spawnMin:350,spawnMax:650,growMs:4000,moveInterval:1538,moveChance:0.75,maxWeight:18}
  }
};
