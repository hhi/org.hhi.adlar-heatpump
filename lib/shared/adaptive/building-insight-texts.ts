/**
 * Texts of the building insights in the four languages of the app.
 *
 * Every insight has two texts: the insight itself (what was found, also shown on the device)
 * and the recommendation (what the user can do with it). Flows can show both next to each other,
 * so they must never be the same text.
 */

export interface BuildingInsightTexts {
  learning: (percent: string) => string;
  insulation: { poor: string; good: string; average: string };
  /** Time to heat 2 °C per pre-heat category, see getPreHeatCategory() */
  preHeat: Record<string, string>;
  preHeatOther: (hours: number) => string;
  preHeatNow: (outdoor: number, hours: number) => string;
  /** Not within 48 hours at the current weather */
  preHeatNowLong: (outdoor: number) => string;
  buffer: { small: string; medium: string; large: string };
  loss: { high: string; medium: string; low: string };
  addDynamicPricing: string;
  profileVerifying: (profile: string, percent: string) => string;
  profileAppropriate: (profile: string, deviationPercent: number) => string;
  profileChange: (profile: string) => string;
  profileMatches: (profile: string) => string;
  advice: {
    nothingToDo: string;
    checkInsulation: string;
    startPreHeating: (hours: number) => string;
    /** With a calculated time, which holds at the highest measured heating power */
    startPreHeatingFullPower: (hours: number) => string;
    startPreHeatingEarly: string;
    storageUseless: string;
    storageLimited: string;
    storageUseCheapHours: string;
    storageAfterPrices: string;
    chooseProfile: string;
  };
}

const TEXTS: Record<'nl' | 'en' | 'de' | 'fr', BuildingInsightTexts> = {
  nl: {
    learning: (percent) => `⏳ Aan het leren (${percent}%)`,
    insulation: {
      poor: '🔴 Hoog verlies • Dak/muren/ramen',
      good: '✅ Goed geïsoleerd',
      average: '✅ Binnen verwachting',
    },
    preHeat: {
      very_fast_response: 'Zeer snel (~2 uur voor 2°C)',
      fast_response: 'Snel (~4 uur voor 2°C)',
      medium_response: 'Normaal (~8 uur voor 2°C)',
      slow_response: 'Langzaam (~16 uur voor 2°C)',
      very_slow_response: 'Zeer langzaam (~24 uur voor 2°C)',
      extremely_slow_response: 'Extreem langzaam (~32 uur voor 2°C)',
    },
    preHeatOther: (hours) => `~${hours} uur voor 2°C`,
    preHeatNow: (outdoor, hours) => `Ongeveer ${hours} uur voor 2°C, bij ${outdoor}°C buiten en vol vermogen`,
    preHeatNowLong: (outdoor) => `2 dagen of langer voor 2°C, bij ${outdoor}°C buiten en vol vermogen`,
    buffer: { small: 'Kleine buffer', medium: 'Gem. buffer', large: 'Grote buffer' },
    loss: { high: 'Veel verlies', medium: 'Gem. verlies', low: 'Weinig verlies' },
    addDynamicPricing: ' • Voeg dynamische prijzen toe',
    profileVerifying: (profile, percent) => `🔄 Profiel '${profile}' actief — wordt geverifieerd (${percent}%)`,
    profileAppropriate: (profile, deviation) => `✅ Profiel '${profile}' is passend (τ wijkt ${deviation}% af)`,
    profileChange: (profile) => `🔄 Wijzig naar '${profile}' profiel`,
    profileMatches: (profile) => `✅ Profiel '${profile}' past goed`,
    advice: {
      nothingToDo: 'Je hoeft niets te doen.',
      checkInsulation: 'Laat de isolatie van dak, muren en ramen controleren.',
      startPreHeating: (hours) => `Begin ongeveer ${hours} uur van tevoren met verwarmen voor 2 °C warmer.`,
      startPreHeatingFullPower: (hours) => `Begin ongeveer ${hours} uur van tevoren met verwarmen op vol vermogen voor 2 °C warmer.`,
      startPreHeatingEarly: 'Begin ruim op tijd met verwarmen: 2 °C warmer duurt bij dit weer 2 dagen of langer.',
      storageUseless: 'Warmte vooraf opslaan heeft weinig zin.',
      storageLimited: 'Warmte vooraf opslaan levert weinig op.',
      storageUseCheapHours: 'Verwarm extra in goedkope uren.',
      storageAfterPrices: 'Verwarm dan extra in goedkope uren.',
      chooseProfile: 'Kies dit gebouwprofiel in de instellingen.',
    },
  },
  en: {
    learning: (percent) => `⏳ Learning (${percent}%)`,
    insulation: {
      poor: '🔴 High loss • Roof/walls/windows',
      good: '✅ Well insulated',
      average: '✅ Within expectations',
    },
    preHeat: {
      very_fast_response: 'Very fast (~2 hours for 2°C)',
      fast_response: 'Fast (~4 hours for 2°C)',
      medium_response: 'Normal (~8 hours for 2°C)',
      slow_response: 'Slow (~16 hours for 2°C)',
      very_slow_response: 'Very slow (~24 hours for 2°C)',
      extremely_slow_response: 'Extremely slow (~32 hours for 2°C)',
    },
    preHeatOther: (hours) => `~${hours} hours for 2°C`,
    preHeatNow: (outdoor, hours) => `About ${hours} ${hours === 1 ? 'hour' : 'hours'} for 2°C, at ${outdoor}°C outside and full power`,
    preHeatNowLong: (outdoor) => `2 days or more for 2°C, at ${outdoor}°C outside and full power`,
    buffer: { small: 'Small buffer', medium: 'Med. buffer', large: 'Large buffer' },
    loss: { high: 'High loss', medium: 'Med. loss', low: 'Low loss' },
    addDynamicPricing: ' • Add dynamic pricing',
    profileVerifying: (profile, percent) => `🔄 Profile '${profile}' active — verifying (${percent}%)`,
    profileAppropriate: (profile, deviation) => `✅ Profile '${profile}' is appropriate (τ deviates ${deviation}%)`,
    profileChange: (profile) => `🔄 Change to '${profile}' profile`,
    profileMatches: (profile) => `✅ Profile '${profile}' matches well`,
    advice: {
      nothingToDo: 'You do not need to do anything.',
      checkInsulation: 'Have the insulation of the roof, walls and windows checked.',
      startPreHeating: (hours) => `Start heating about ${hours} ${hours === 1 ? 'hour' : 'hours'} ahead to get 2 °C warmer.`,
      startPreHeatingFullPower: (hours) => `Start heating at full power about ${hours} ${hours === 1 ? 'hour' : 'hours'} ahead to get 2 °C warmer.`,
      startPreHeatingEarly: 'Start heating well ahead: getting 2 °C warmer takes 2 days or more in this weather.',
      storageUseless: 'Storing heat in advance is of little use.',
      storageLimited: 'Storing heat in advance gains little.',
      storageUseCheapHours: 'Heat extra during cheap hours.',
      storageAfterPrices: 'Then heat extra during cheap hours.',
      chooseProfile: 'Choose this building profile in the settings.',
    },
  },
  de: {
    learning: (percent) => `⏳ Lernt noch (${percent}%)`,
    insulation: {
      poor: '🔴 Hoher Verlust • Dach/Wände/Fenster',
      good: '✅ Gut gedämmt',
      average: '✅ Im erwarteten Bereich',
    },
    preHeat: {
      very_fast_response: 'Sehr schnell (~2 Std. für 2°C)',
      fast_response: 'Schnell (~4 Std. für 2°C)',
      medium_response: 'Normal (~8 Std. für 2°C)',
      slow_response: 'Langsam (~16 Std. für 2°C)',
      very_slow_response: 'Sehr langsam (~24 Std. für 2°C)',
      extremely_slow_response: 'Extrem langsam (~32 Std. für 2°C)',
    },
    preHeatOther: (hours) => `~${hours} Std. für 2°C`,
    preHeatNow: (outdoor, hours) => `Etwa ${hours} Std. für 2°C, bei ${outdoor}°C außen und voller Leistung`,
    preHeatNowLong: (outdoor) => `2 Tage oder länger für 2°C, bei ${outdoor}°C außen und voller Leistung`,
    buffer: { small: 'Kleiner Puffer', medium: 'Mittl. Puffer', large: 'Großer Puffer' },
    loss: { high: 'Hoher Verlust', medium: 'Mittl. Verlust', low: 'Geringer Verlust' },
    addDynamicPricing: ' • Dynamische Preise hinzufügen',
    profileVerifying: (profile, percent) => `🔄 Profil '${profile}' aktiv — wird überprüft (${percent}%)`,
    profileAppropriate: (profile, deviation) => `✅ Profil '${profile}' ist passend (τ weicht ${deviation}% ab)`,
    profileChange: (profile) => `🔄 Zum Profil '${profile}' wechseln`,
    profileMatches: (profile) => `✅ Profil '${profile}' passt gut`,
    advice: {
      nothingToDo: 'Sie müssen nichts tun.',
      checkInsulation: 'Lassen Sie die Dämmung von Dach, Wänden und Fenstern prüfen.',
      startPreHeating: (hours) => `Beginnen Sie etwa ${hours} ${hours === 1 ? 'Stunde' : 'Stunden'} vorher mit dem Heizen, um 2 °C wärmer zu werden.`,
      startPreHeatingFullPower: (hours) => `Beginnen Sie etwa ${hours} ${hours === 1 ? 'Stunde' : 'Stunden'} vorher, mit voller Leistung zu heizen, um 2 °C wärmer zu werden.`,
      startPreHeatingEarly: 'Beginnen Sie frühzeitig mit dem Heizen: 2 °C wärmer dauert bei diesem Wetter 2 Tage oder länger.',
      storageUseless: 'Wärme im Voraus zu speichern ist kaum sinnvoll.',
      storageLimited: 'Wärme im Voraus zu speichern bringt wenig.',
      storageUseCheapHours: 'Heizen Sie in günstigen Stunden zusätzlich.',
      storageAfterPrices: 'Heizen Sie dann in günstigen Stunden zusätzlich.',
      chooseProfile: 'Wählen Sie dieses Gebäudeprofil in den Einstellungen.',
    },
  },
  fr: {
    learning: (percent) => `⏳ Apprentissage (${percent}%)`,
    insulation: {
      poor: '🔴 Pertes élevées • Toit/murs/fenêtres',
      good: '✅ Bien isolé',
      average: '✅ Conforme aux attentes',
    },
    preHeat: {
      very_fast_response: 'Très rapide (~2 h pour 2°C)',
      fast_response: 'Rapide (~4 h pour 2°C)',
      medium_response: 'Normal (~8 h pour 2°C)',
      slow_response: 'Lent (~16 h pour 2°C)',
      very_slow_response: 'Très lent (~24 h pour 2°C)',
      extremely_slow_response: 'Extrêmement lent (~32 h pour 2°C)',
    },
    preHeatOther: (hours) => `~${hours} h pour 2°C`,
    preHeatNow: (outdoor, hours) => `Environ ${hours} h pour 2°C, à ${outdoor}°C dehors et à pleine puissance`,
    preHeatNowLong: (outdoor) => `2 jours ou plus pour 2°C, à ${outdoor}°C dehors et à pleine puissance`,
    buffer: { small: 'Petit tampon', medium: 'Tampon moyen', large: 'Grand tampon' },
    loss: { high: 'Pertes élevées', medium: 'Pertes moyennes', low: 'Pertes faibles' },
    addDynamicPricing: ' • Ajoutez des prix dynamiques',
    profileVerifying: (profile, percent) => `🔄 Profil '${profile}' actif — vérification en cours (${percent}%)`,
    profileAppropriate: (profile, deviation) => `✅ Profil '${profile}' adapté (τ s'écarte de ${deviation}%)`,
    profileChange: (profile) => `🔄 Passez au profil '${profile}'`,
    profileMatches: (profile) => `✅ Profil '${profile}' bien adapté`,
    advice: {
      nothingToDo: 'Vous n\'avez rien à faire.',
      checkInsulation: 'Faites contrôler l\'isolation du toit, des murs et des fenêtres.',
      startPreHeating: (hours) => `Commencez à chauffer environ ${hours} ${hours === 1 ? 'heure' : 'heures'} à l'avance pour gagner 2 °C.`,
      startPreHeatingFullPower: (hours) => `Commencez à chauffer à pleine puissance environ ${hours} ${hours === 1 ? 'heure' : 'heures'} à l'avance pour gagner 2 °C.`,
      startPreHeatingEarly: 'Commencez à chauffer bien à l\'avance : gagner 2 °C prend 2 jours ou plus par ce temps.',
      storageUseless: 'Stocker de la chaleur à l\'avance n\'est guère utile.',
      storageLimited: 'Stocker de la chaleur à l\'avance rapporte peu.',
      storageUseCheapHours: 'Chauffez davantage pendant les heures bon marché.',
      storageAfterPrices: 'Chauffez alors davantage pendant les heures bon marché.',
      chooseProfile: 'Choisissez ce profil de bâtiment dans les paramètres.',
    },
  },
};

/** Texts in the language of the Homey; English for every other language. */
export function getBuildingInsightTexts(language: string): BuildingInsightTexts {
  return TEXTS[language as keyof typeof TEXTS] ?? TEXTS.en;
}
