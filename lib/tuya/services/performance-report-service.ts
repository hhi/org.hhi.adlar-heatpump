/* eslint-disable import/prefer-default-export */
/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/* eslint-disable import/extensions */
import Homey from 'homey';

/**
 * Performance report (v3.14.0, see ADR-069).
 *
 * The report is a list of signals with a score. Only what is measured is scored:
 * efficiency (COP against the Carnot limit for the supply and outdoor temperature),
 * the water circuit while heating, and health. Building, defrost, energy and pricing
 * are shown for information. Refrigerant values are informational: their measuring
 * points and limits are not confirmed for these models.
 *
 * Efficiency and water circuit use samples of the last 24 hours, kept in the device
 * store, so that the hourly score does not depend on whether the compressor happens
 * to run at the moment of the report.
 *
 * The three driver copies of this service (Tuya, Aurora I/II, Aurora III) differ only
 * in the CAPS table below.
 */

// ─── Driver capabilities ─────────────────────────────────────────────────────

type CapKey = 'inlet' | 'outlet' | 'ambient' | 'discharge' | 'highPressureSat' | 'lowPressureSat'
  | 'condenser' | 'compressorFreq' | 'waterTarget';

/** Capability IDs of this driver; null = not available on this model. */
const CAPS: Record<CapKey, string | null> = {
  inlet: 'measure_temperature.temp_top',
  outlet: 'measure_temperature.temp_bottom',
  ambient: 'measure_temperature.around_temp',
  discharge: 'measure_temperature.venting_temp',
  highPressureSat: 'measure_temperature.temp_current_f',
  lowPressureSat: 'measure_temperature.top_temp_f',
  condenser: 'measure_temperature.bottom_temp_f',
  compressorFreq: 'measure_frequency.compressor_strength',
  waterTarget: 'target_temperature',
};

// ─── Types ───────────────────────────────────────────────────────────────────

type DomainStatus = 'scored' | 'informational' | 'learning' | 'disabled' | 'unavailable';

interface DomainScore {
  status: DomainStatus;
  score?: number;
  rating?: string;
  detail?: string;
  reason?: string;
  [key: string]: unknown; // Allow extra fields (e.g. telemetry sub-checks)
}

interface TelemetryCheck {
  value?: number;
  optimal?: string;
  /** Present on scored checks only */
  ok?: boolean;
  /** Shown in the report but not counted in the telemetry score */
  informational?: boolean;
  interpretation?: string;
  [key: string]: unknown;
}

interface TelemetrySubCategories {
  waterCircuit: {
    waterDelta: TelemetryCheck;
    flowIndication: TelemetryCheck;
  };
  refrigerantCircuit: {
    dischargeSuperHeat: TelemetryCheck;
    condensationApproach: TelemetryCheck;
    pressureTempSpread: TelemetryCheck;
  };
  operationalEfficiency: {
    temperatureLift: TelemetryCheck;
    supplyTempOptimality: TelemetryCheck;
  };
}

export interface PerformanceReport {
  timestamp: string;
  overallScore: number;
  scoredDomains: number;
  totalDomains: number;
  rating: string;
  scores: {
    efficiency: DomainScore;
    building: DomainScore;
    defrost: DomainScore;
    energy: DomainScore;
    pricing: DomainScore;
    telemetry: DomainScore & Partial<TelemetrySubCategories>;
    health: DomainScore;
  };
  recommendations: string[];
  summary: string;
}

export interface PerformanceReportServiceOptions {
  device: Homey.Device;
  logger?: (message: string, ...args: unknown[]) => void;
}

/** One sample per report run (at most one per SAMPLE_MIN_INTERVAL_MS), kept for 24 hours */
interface ReportSample {
  at: number;
  ambient?: number;
  /** Only while heating: COP divided by the Carnot COP of supply and outdoor temperature */
  carnot?: number;
  /** Only while heating: |supply − return| in K */
  delta?: number;
  /** Only while heating and with a flow sensor: false = no flow */
  flowOk?: boolean;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const SAMPLE_STORE_KEY = 'performance_report_samples';
const SAMPLE_WINDOW_MS = 24 * 60 * 60 * 1000;
const SAMPLE_MIN_INTERVAL_MS = 50 * 60 * 1000;
const SAMPLE_MAX_COUNT = 48;

/**
 * Carnot ratio bands: COP / (T_supply / (T_supply − T_outdoor)), water-side temperatures in K.
 * Rule of thumb for air-to-water heat pumps: about 0.35–0.45 is usual.
 */
const CARNOT_BANDS: Array<[number, number]> = [[0.45, 95], [0.40, 85], [0.35, 75], [0.30, 60], [0.25, 45]];
const CARNOT_FLOOR_SCORE = 25;
/** Below this supply − outdoor difference the Carnot COP is too sensitive to compare */
const MIN_LIFT_K = 10;
/** Supply − return above this points to a low water flow (design ΔT is usually about 5 K) */
const WATER_DELTA_MAX_K = 7;
/** A signal counts when it shows in at least this share of the samples */
const SIGNAL_SHARE = 0.5;
/** Defrosting is usual at or below this outdoor temperature */
const DEFROST_USUAL_UP_TO_C = 7;
const DEFROST_ADVICE_MIN_COUNT = 4;
const DISCONNECT_ADVICE_ABOVE = 5;

/** Domains that can receive a score; the others are informational */
const SCORABLE_DOMAINS = ['efficiency', 'telemetry', 'health'] as const;
const DOMAIN_WEIGHTS: Record<string, number> = {
  efficiency: 2.0,
  telemetry: 1.5,
  health: 1.5,
};

// ─── Translations ────────────────────────────────────────────────────────────

interface Translations {
  ratings: Record<'excellent' | 'good' | 'fair' | 'poor', string>;
  recommendations: Record<string, string>;
  summaryTemplate: string;
  summaryNotScored: string;
  summaryDisabled: string;
  domainNames: Record<string, string>;
  telemetry: Record<string, string>;
  detail: Record<string, string>;
}

const TRANSLATIONS: Record<string, Translations> = {
  nl: {
    ratings: {
      excellent: 'uitstekend', good: 'goed', fair: 'matig', poor: 'slecht',
    },
    recommendations: {
      cop_high: 'COP is hoog voor de aanvoer- en buitentemperatuur van de afgelopen 24 uur',
      cop_normal: 'COP past bij de aanvoer- en buitentemperatuur van de afgelopen 24 uur',
      cop_low: 'COP is laag voor de aanvoer- en buitentemperatuur van de afgelopen 24 uur — houd de COP de komende dagen in de gaten',
      building_learning: 'Gebouwmodel is nog aan het leren — de gegevens worden nauwkeuriger na meer metingen',
      defrost_frequent: 'Veel ontdooicycli ({count} in 24 uur) bij een buitentemperatuur boven {limit} °C — controleer of de buitenunit vrij en schoon is',
      delta_high: 'Groot verschil tussen aanvoer- en retourtemperatuur (gemiddeld {value} K) — controleer waterdebiet en filter',
      no_flow: 'Geen waterdebiet gemeten terwijl de compressor verwarmde — controleer de circulatiepomp',
      disconnect_high: 'Veel verbindingsonderbrekingen vandaag ({count}) — controleer de netwerkverbinding',
      fault_active: 'Storingscode {fault} is actief — zie de storingsmelding van de warmtepomp',
      connection_lost: 'Geen verbinding met de warmtepomp op het moment van het rapport',
    },
    summaryTemplate: 'Je warmtepomp presteert {rating} ({score}/100 op basis van {scored} van {total} beoordeelde onderdelen).',
    summaryNotScored: ' Niet beoordeeld: {list}.',
    summaryDisabled: ' Activeer {disabled} voor een vollediger rapport.',
    domainNames: {
      efficiency: 'Efficiëntie',
      building: 'Gebouwmodel',
      defrost: 'Ontdooiing',
      energy: 'Energie',
      pricing: 'Energieprijzen',
      telemetry: 'Telemetrie',
      health: 'Gezondheid',
    },
    telemetry: {
      delta_ok: 'Normaal temperatuurverschil',
      delta_high: 'Groot temperatuurverschil; mogelijk te laag debiet',
      flow_ok: 'Debiet gemeten tijdens verwarmen',
      flow_none: 'Geen debiet tijdens verwarmen',
      informational: 'Alleen ter informatie; geen bevestigde grenswaarde voor dit model',
    },
    detail: {
      carnot: 'Carnot-rendement {ratio} (gemiddelde van {n} momentopnames in 24 uur)',
      cop: 'COP {value}',
      cop_daily: 'dag-COP {value}',
      scop: 'SCOP {value}',
      not_heating: 'Geen momentopname tijdens verwarmen in de afgelopen 24 uur',
      no_cop: 'Geen COP-gegevens',
      ua: 'UA {value}',
      tau: 'τ {value} uur',
      profile: 'profiel {value}',
      confidence: 'zekerheid {value}%',
      no_building: 'Geen gegevens van het gebouwmodel',
      defrost: '{count} cycli, {minutes} min ({share}% van de dag)',
      no_defrost: 'Geen ontdooigegevens',
      energy_today: '{value} kWh vandaag',
      power_now: '{value} W nu',
      cost_today: '€{value} vandaag',
      no_energy: 'Geen energiegegevens',
      price_now: '€{value}/kWh nu',
      dynamic_tariff: 'dynamisch tarief',
      no_dynamic: 'Geen dynamische energieprijzen',
      telemetry: '{ok} van {n} controles in orde ({samples} momentopnames in 24 uur)',
      disconnects: '{count} verbindingsonderbrekingen vandaag',
      no_fault: 'geen storing',
      fault: 'storing {value}',
      connection_lost: 'geen verbinding',
    },
  },
  en: {
    ratings: {
      excellent: 'excellent', good: 'good', fair: 'fair', poor: 'poor',
    },
    recommendations: {
      cop_high: 'COP is high for the supply and outdoor temperature of the last 24 hours',
      cop_normal: 'COP matches the supply and outdoor temperature of the last 24 hours',
      cop_low: 'COP is low for the supply and outdoor temperature of the last 24 hours — keep an eye on the COP in the coming days',
      building_learning: 'Building model is still learning — the data becomes more accurate with more measurements',
      defrost_frequent: 'Many defrost cycles ({count} in 24 hours) at an outdoor temperature above {limit} °C — check that the outdoor unit is clear and clean',
      delta_high: 'Large difference between supply and return temperature (average {value} K) — check water flow and filter',
      no_flow: 'No water flow measured while the compressor was heating — check the circulation pump',
      disconnect_high: 'Many connection interruptions today ({count}) — check the network connection',
      fault_active: 'Fault code {fault} is active — see the heat pump\'s fault message',
      connection_lost: 'No connection to the heat pump at the time of the report',
    },
    summaryTemplate: 'Your heat pump is performing {rating} ({score}/100 based on {scored} of {total} assessed parts).',
    summaryNotScored: ' Not assessed: {list}.',
    summaryDisabled: ' Enable {disabled} for a more complete report.',
    domainNames: {
      efficiency: 'Efficiency',
      building: 'Building model',
      defrost: 'Defrost',
      energy: 'Energy',
      pricing: 'Energy prices',
      telemetry: 'Telemetry',
      health: 'Health',
    },
    telemetry: {
      delta_ok: 'Normal temperature difference',
      delta_high: 'Large temperature difference; flow may be too low',
      flow_ok: 'Flow measured while heating',
      flow_none: 'No flow while heating',
      informational: 'For information only; no confirmed limit for this model',
    },
    detail: {
      carnot: 'Carnot efficiency {ratio} (average of {n} samples in 24 hours)',
      cop: 'COP {value}',
      cop_daily: 'daily COP {value}',
      scop: 'SCOP {value}',
      not_heating: 'No sample while heating in the last 24 hours',
      no_cop: 'No COP data',
      ua: 'UA {value}',
      tau: 'τ {value} h',
      profile: 'profile {value}',
      confidence: 'confidence {value}%',
      no_building: 'No building model data',
      defrost: '{count} cycles, {minutes} min ({share}% of the day)',
      no_defrost: 'No defrost data',
      energy_today: '{value} kWh today',
      power_now: '{value} W now',
      cost_today: '€{value} today',
      no_energy: 'No energy data',
      price_now: '€{value}/kWh now',
      dynamic_tariff: 'dynamic tariff',
      no_dynamic: 'No dynamic energy prices',
      telemetry: '{ok} of {n} checks OK ({samples} samples in 24 hours)',
      disconnects: '{count} connection interruptions today',
      no_fault: 'no fault',
      fault: 'fault {value}',
      connection_lost: 'no connection',
    },
  },
  de: {
    ratings: {
      excellent: 'ausgezeichnet', good: 'gut', fair: 'mäßig', poor: 'schlecht',
    },
    recommendations: {
      cop_high: 'COP ist hoch für die Vorlauf- und Außentemperatur der letzten 24 Stunden',
      cop_normal: 'COP passt zur Vorlauf- und Außentemperatur der letzten 24 Stunden',
      cop_low: 'COP ist niedrig für die Vorlauf- und Außentemperatur der letzten 24 Stunden — COP in den nächsten Tagen beobachten',
      building_learning: 'Gebäudemodell lernt noch — die Daten werden mit mehr Messungen genauer',
      defrost_frequent: 'Viele Abtauzyklen ({count} in 24 Stunden) bei einer Außentemperatur über {limit} °C — prüfen, ob das Außengerät frei und sauber ist',
      delta_high: 'Großer Unterschied zwischen Vorlauf- und Rücklauftemperatur (durchschnittlich {value} K) — Wasserdurchfluss und Filter prüfen',
      no_flow: 'Kein Wasserdurchfluss gemessen, während der Kompressor heizte — Umwälzpumpe prüfen',
      disconnect_high: 'Viele Verbindungsunterbrechungen heute ({count}) — Netzwerkverbindung prüfen',
      fault_active: 'Fehlercode {fault} ist aktiv — siehe Fehlermeldung der Wärmepumpe',
      connection_lost: 'Keine Verbindung zur Wärmepumpe zum Zeitpunkt des Berichts',
    },
    summaryTemplate: 'Ihre Wärmepumpe arbeitet {rating} ({score}/100 basierend auf {scored} von {total} bewerteten Bereichen).',
    summaryNotScored: ' Nicht bewertet: {list}.',
    summaryDisabled: ' Aktivieren Sie {disabled} für einen vollständigeren Bericht.',
    domainNames: {
      efficiency: 'Effizienz',
      building: 'Gebäudemodell',
      defrost: 'Abtauung',
      energy: 'Energie',
      pricing: 'Energiepreise',
      telemetry: 'Telemetrie',
      health: 'Gesundheit',
    },
    telemetry: {
      delta_ok: 'Normaler Temperaturunterschied',
      delta_high: 'Großer Temperaturunterschied; Durchfluss möglicherweise zu gering',
      flow_ok: 'Durchfluss beim Heizen gemessen',
      flow_none: 'Kein Durchfluss beim Heizen',
      informational: 'Nur zur Information; kein bestätigter Grenzwert für dieses Modell',
    },
    detail: {
      carnot: 'Carnot-Gütegrad {ratio} (Durchschnitt aus {n} Momentaufnahmen in 24 Stunden)',
      cop: 'COP {value}',
      cop_daily: 'Tages-COP {value}',
      scop: 'SCOP {value}',
      not_heating: 'Keine Momentaufnahme beim Heizen in den letzten 24 Stunden',
      no_cop: 'Keine COP-Daten',
      ua: 'UA {value}',
      tau: 'τ {value} h',
      profile: 'Profil {value}',
      confidence: 'Sicherheit {value}%',
      no_building: 'Keine Daten des Gebäudemodells',
      defrost: '{count} Zyklen, {minutes} Min. ({share}% des Tages)',
      no_defrost: 'Keine Abtaudaten',
      energy_today: '{value} kWh heute',
      power_now: '{value} W jetzt',
      cost_today: '€{value} heute',
      no_energy: 'Keine Energiedaten',
      price_now: '€{value}/kWh jetzt',
      dynamic_tariff: 'dynamischer Tarif',
      no_dynamic: 'Keine dynamischen Energiepreise',
      telemetry: '{ok} von {n} Prüfungen in Ordnung ({samples} Momentaufnahmen in 24 Stunden)',
      disconnects: '{count} Verbindungsunterbrechungen heute',
      no_fault: 'keine Störung',
      fault: 'Störung {value}',
      connection_lost: 'keine Verbindung',
    },
  },
  fr: {
    ratings: {
      excellent: 'excellent', good: 'bon', fair: 'moyen', poor: 'mauvais',
    },
    recommendations: {
      cop_high: 'COP élevé pour la température de départ et la température extérieure des dernières 24 heures',
      cop_normal: 'COP conforme à la température de départ et à la température extérieure des dernières 24 heures',
      cop_low: 'COP faible pour la température de départ et la température extérieure des dernières 24 heures — surveillez le COP dans les prochains jours',
      building_learning: 'Le modèle de bâtiment est encore en apprentissage — les données deviennent plus précises avec plus de mesures',
      defrost_frequent: 'Nombreux cycles de dégivrage ({count} en 24 heures) avec une température extérieure supérieure à {limit} °C — vérifiez que l\'unité extérieure est dégagée et propre',
      delta_high: 'Grand écart entre la température de départ et de retour (en moyenne {value} K) — vérifiez le débit d\'eau et le filtre',
      no_flow: 'Aucun débit d\'eau mesuré pendant que le compresseur chauffait — vérifiez la pompe de circulation',
      disconnect_high: 'Nombreuses interruptions de connexion aujourd\'hui ({count}) — vérifiez la connexion réseau',
      fault_active: 'Le code de défaut {fault} est actif — voir le message de défaut de la pompe à chaleur',
      connection_lost: 'Aucune connexion avec la pompe à chaleur au moment du rapport',
    },
    summaryTemplate: 'Votre pompe à chaleur fonctionne {rating} ({score}/100 sur la base de {scored} des {total} parties évaluées).',
    summaryNotScored: ' Non évalué : {list}.',
    summaryDisabled: ' Activez {disabled} pour un rapport plus complet.',
    domainNames: {
      efficiency: 'Efficacité',
      building: 'Modèle bâtiment',
      defrost: 'Dégivrage',
      energy: 'Énergie',
      pricing: 'Prix énergie',
      telemetry: 'Télémétrie',
      health: 'Santé',
    },
    telemetry: {
      delta_ok: 'Écart de température normal',
      delta_high: 'Grand écart de température ; débit peut-être trop faible',
      flow_ok: 'Débit mesuré pendant le chauffage',
      flow_none: 'Aucun débit pendant le chauffage',
      informational: 'À titre indicatif uniquement ; aucune limite confirmée pour ce modèle',
    },
    detail: {
      carnot: 'Rendement de Carnot {ratio} (moyenne de {n} instantanés sur 24 heures)',
      cop: 'COP {value}',
      cop_daily: 'COP journalier {value}',
      scop: 'SCOP {value}',
      not_heating: 'Aucun instantané pendant le chauffage au cours des dernières 24 heures',
      no_cop: 'Aucune donnée COP',
      ua: 'UA {value}',
      tau: 'τ {value} h',
      profile: 'profil {value}',
      confidence: 'fiabilité {value} %',
      no_building: 'Aucune donnée du modèle de bâtiment',
      defrost: '{count} cycles, {minutes} min ({share} % de la journée)',
      no_defrost: 'Aucune donnée de dégivrage',
      energy_today: '{value} kWh aujourd\'hui',
      power_now: '{value} W maintenant',
      cost_today: '{value} € aujourd\'hui',
      no_energy: 'Aucune donnée énergétique',
      price_now: '{value} €/kWh maintenant',
      dynamic_tariff: 'tarif dynamique',
      no_dynamic: 'Aucun prix dynamique de l\'énergie',
      telemetry: '{ok} contrôles sur {n} en ordre ({samples} instantanés sur 24 heures)',
      disconnects: '{count} interruptions de connexion aujourd\'hui',
      no_fault: 'aucun défaut',
      fault: 'défaut {value}',
      connection_lost: 'pas de connexion',
    },
  },
};

/** Fill {placeholders} in a translated template */
function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match
  ));
}

function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

// ─── Service ─────────────────────────────────────────────────────────────────

export class PerformanceReportService {
  private device: Homey.Device;
  private logger: (message: string, ...args: unknown[]) => void;
  /** Samples of the last 24 hours, including the sample of this run */
  private samples: ReportSample[] = [];

  constructor(options: PerformanceReportServiceOptions) {
    this.device = options.device;
    this.logger = options.logger || (() => { });
  }

  // ─── Main Entry Point ──────────────────────────────────────────────────────

  /**
   * Generate a complete performance report.
   * Takes a sample of the current state, combines it with the samples of the last
   * 24 hours, scores the scorable domains and produces a structured report.
   */
  public generateReport(): PerformanceReport {
    this.logger('PerformanceReportService: Generating performance report...');

    const lang = this.getLanguage();
    const t = TRANSLATIONS[lang] || TRANSLATIONS.en;

    this.samples = this.updateSamples(Date.now());

    const scores = {
      efficiency: this.scoreEfficiency(t),
      building: this.scoreBuilding(t),
      defrost: this.scoreDefrost(t),
      energy: this.scoreEnergy(t),
      pricing: this.scorePricing(t),
      telemetry: this.scoreTelemetry(t),
      health: this.scoreHealth(t),
    };

    const recommendations = this.collectRecommendations(scores, t);

    // Overall score: weighted average of the scored domains only
    const scoredEntries = SCORABLE_DOMAINS
      .map((key) => [key, scores[key]] as const)
      .filter(([, v]) => v.status === 'scored' && typeof v.score === 'number');
    const scoredDomains = scoredEntries.length;

    let overallScore = 0;
    if (scoredDomains > 0) {
      let totalWeight = 0;
      let weightedSum = 0;
      for (const [key, val] of scoredEntries) {
        const w = DOMAIN_WEIGHTS[key] || 1.0;
        weightedSum += (val.score as number) * w;
        totalWeight += w;
      }
      overallScore = Math.round(weightedSum / totalWeight);
    }

    const rating = this.scoreToRating(overallScore, t);
    const summary = this.generateSummary(overallScore, rating, scoredDomains, scores, t);

    const report: PerformanceReport = {
      timestamp: new Date().toISOString(),
      overallScore,
      scoredDomains,
      totalDomains: SCORABLE_DOMAINS.length,
      rating: rating.toUpperCase(),
      scores,
      recommendations,
      summary,
    };

    this.logger(`PerformanceReportService: Report generated — score ${overallScore}, ${scoredDomains}/${SCORABLE_DOMAINS.length} domains scored`);
    return report;
  }

  // ─── Samples ───────────────────────────────────────────────────────────────

  /** Whether the compressor is heating now: frequency above 0 Hz and defrost known to be off */
  private isHeatingNow(): boolean {
    const freq = this.getCapNum(CAPS.compressorFreq);
    const defrost = this.device.getCapabilityValue('adlar_state_defrost_state') as boolean | null;
    return freq !== null && freq > 0 && defrost === false;
  }

  /** Take a sample of the current state; null when there is nothing to record */
  private takeSample(now: number): ReportSample | null {
    const sample: ReportSample = { at: now };
    const ambient = this.getCapNum(CAPS.ambient);
    if (ambient !== null) sample.ambient = ambient;

    if (this.isHeatingNow()) {
      const outlet = this.getCapNum(CAPS.outlet);
      const inlet = this.getCapNum(CAPS.inlet);
      const cop = this.getCapNum('adlar_cop');
      const flow = this.getCapNum('measure_water');

      if (cop !== null && cop > 0 && outlet !== null && ambient !== null && outlet - ambient >= MIN_LIFT_K) {
        const carnotCop = (outlet + 273.15) / (outlet - ambient);
        sample.carnot = Number((cop / carnotCop).toFixed(3));
      }
      if (outlet !== null && inlet !== null) {
        sample.delta = Number(Math.abs(outlet - inlet).toFixed(1));
      }
      if (flow !== null) {
        sample.flowOk = flow > 0;
      }
    }

    return Object.keys(sample).length > 1 ? sample : null;
  }

  /** Load the stored samples, add the current one (at most once per interval) and store them */
  private updateSamples(now: number): ReportSample[] {
    let stored: ReportSample[] = [];
    try {
      const raw = typeof this.device.getStoreValue === 'function'
        ? this.device.getStoreValue(SAMPLE_STORE_KEY) as unknown
        : null;
      if (Array.isArray(raw)) {
        stored = raw.filter((s): s is ReportSample => !!s && typeof (s as ReportSample).at === 'number');
      }
    } catch { /* store not available */ }

    const samples = stored.filter((s) => now - s.at < SAMPLE_WINDOW_MS && s.at <= now);
    const current = this.takeSample(now);
    const last = samples[samples.length - 1];
    if (current && (!last || now - last.at >= SAMPLE_MIN_INTERVAL_MS)) {
      samples.push(current);
    }
    const kept = samples.slice(-SAMPLE_MAX_COUNT);

    if (typeof this.device.setStoreValue === 'function') {
      this.device.setStoreValue(SAMPLE_STORE_KEY, kept).catch((error: unknown) => {
        this.logger('PerformanceReportService: Could not store samples:', error);
      });
    }
    return kept;
  }

  // ─── Domain Scoring ────────────────────────────────────────────────────────

  private scoreEfficiency(t: Translations): DomainScore {
    const copEnabled = this.device.getSetting('cop_calculation_enabled');
    if (copEnabled === false) {
      return { status: 'disabled', reason: t.domainNames.efficiency };
    }

    const cop = this.getCapNum('adlar_cop');
    const copDaily = this.getCapNum('adlar_cop_daily');
    const scop = this.getCapNum('adlar_scop');

    const parts: string[] = [];
    // v3.19.3: 0 means that nothing was measured, for instance with the compressor off
    const compressorOff = this.getCapNum(CAPS.compressorFreq) === 0;
    if (cop !== null && cop > 0 && !compressorOff) parts.push(fill(t.detail.cop, { value: cop.toFixed(1) }));
    if (copDaily !== null && copDaily > 0) parts.push(fill(t.detail.cop_daily, { value: copDaily.toFixed(1) }));
    if (scop !== null && scop > 0) parts.push(fill(t.detail.scop, { value: scop.toFixed(1) }));

    const ratios = this.samples.map((s) => s.carnot).filter((r): r is number => typeof r === 'number');
    if (ratios.length === 0) {
      const reason = cop === null && copDaily === null ? t.detail.no_cop : t.detail.not_heating;
      return { status: 'unavailable', reason, detail: parts.join(', ') || undefined };
    }

    const carnotRatio = Number(mean(ratios).toFixed(2));
    const band = CARNOT_BANDS.find(([min]) => carnotRatio >= min);
    const score = band ? band[1] : CARNOT_FLOOR_SCORE;

    const detail = [fill(t.detail.carnot, { ratio: carnotRatio.toFixed(2), n: ratios.length }), ...parts].join(', ');

    return {
      status: 'scored',
      score,
      rating: this.scoreToRating(score, t),
      detail,
      carnotRatio,
      samples: ratios.length,
    };
  }

  private scoreBuilding(t: Translations): DomainScore {
    const adaptiveEnabled = this.device.getSetting('adaptive_control_enabled');
    if (adaptiveEnabled === false) {
      return { status: 'disabled', reason: t.domainNames.building };
    }

    const ua = this.getCapNum('adlar_building_ua');
    const tau = this.getCapNum('adlar_building_tau');

    // Read confidence from building_model_diagnostics JSON capability
    let confidence: number | null = null;
    try {
      const diagJson = this.device.getCapabilityValue('building_model_diagnostics') as string | null;
      if (diagJson) {
        const diag = JSON.parse(diagJson);
        // v3.4.3: the diagnostics JSON keeps confidence under learning.confidence
        const diagConfidence = diag.learning?.confidence ?? diag.confidence;
        if (typeof diagConfidence === 'number') {
          confidence = diagConfidence;
        }
      }
    } catch { /* diagnostics not available */ }

    if (ua === null && tau === null) {
      return { status: 'unavailable', reason: t.detail.no_building };
    }

    const parts: string[] = [];
    if (ua !== null) parts.push(fill(t.detail.ua, { value: ua.toFixed(2) }));
    if (tau !== null) parts.push(fill(t.detail.tau, { value: tau.toFixed(1) }));
    const profile = this.device.getSetting('building_profile');
    if (typeof profile === 'string' && profile) parts.push(fill(t.detail.profile, { value: profile }));
    if (confidence !== null) parts.push(fill(t.detail.confidence, { value: confidence.toFixed(0) }));

    if (confidence !== null && confidence < 30) {
      return { status: 'learning', reason: fill(t.detail.confidence, { value: confidence.toFixed(0) }), detail: parts.join(', ') };
    }

    return {
      status: 'informational',
      detail: parts.join(', '),
      ua: ua ?? undefined,
      tau: tau ?? undefined,
      confidence: confidence ?? undefined,
    };
  }

  private scoreDefrost(t: Translations): DomainScore {
    const count = this.getCapNum('adlar_defrost_count_24h');
    const minutes = this.getCapNum('adlar_defrost_minutes_24h');

    if (count === null && minutes === null) {
      return { status: 'unavailable', reason: t.detail.no_defrost };
    }

    const defrostCount = count ?? 0;
    const defrostMinutes = minutes ?? 0;
    const shareOfDay = Math.round((defrostMinutes / 1440) * 100);

    // Outdoor temperature: average of the samples of the last 24 hours, else the current value
    const ambients = this.samples.map((s) => s.ambient).filter((a): a is number => typeof a === 'number');
    const ambientNow = this.getCapNum(CAPS.ambient);
    const ambient24h = ambients.length > 0 ? Number(mean(ambients).toFixed(1)) : ambientNow;

    return {
      status: 'informational',
      detail: fill(t.detail.defrost, { count: defrostCount, minutes: Math.round(defrostMinutes), share: shareOfDay }),
      count: defrostCount,
      minutes: defrostMinutes,
      ambient24h: ambient24h ?? undefined,
    };
  }

  private scoreEnergy(t: Translations): DomainScore {
    const costDaily = this.getCapNum('adlar_energy_cost_daily');
    const energyDaily = this.getCapNum('adlar_external_energy_daily');
    const power = this.getCapNum('measure_power');

    if (costDaily === null && energyDaily === null && power === null) {
      return { status: 'unavailable', reason: t.detail.no_energy };
    }

    const parts: string[] = [];
    if (energyDaily !== null) parts.push(fill(t.detail.energy_today, { value: energyDaily.toFixed(1) }));
    if (power !== null) parts.push(fill(t.detail.power_now, { value: Math.round(power) }));
    if (costDaily !== null) parts.push(fill(t.detail.cost_today, { value: costDaily.toFixed(2) }));

    return { status: 'informational', detail: parts.join(', ') };
  }

  private scorePricing(t: Translations): DomainScore {
    const priceOptEnabled = this.device.getSetting('price_optimizer_enabled');
    if (priceOptEnabled === false) {
      return { status: 'disabled', reason: t.domainNames.pricing };
    }

    if (!this.checkHasDynamicPricing()) {
      return { status: 'unavailable', reason: t.detail.no_dynamic };
    }

    const currentPrice = this.getCapNum('adlar_energy_price_current');
    const costDaily = this.getCapNum('adlar_energy_cost_daily');

    const parts: string[] = [];
    if (currentPrice !== null) parts.push(fill(t.detail.price_now, { value: currentPrice.toFixed(4) }));
    if (costDaily !== null) parts.push(fill(t.detail.cost_today, { value: costDaily.toFixed(2) }));
    parts.push(t.detail.dynamic_tariff);

    return { status: 'informational', detail: parts.join(', ') };
  }

  private scoreTelemetry(t: Translations): DomainScore & Partial<TelemetrySubCategories> {
    // ── Scored: water circuit over the samples taken while heating ──
    const deltas = this.samples.map((s) => s.delta).filter((d): d is number => typeof d === 'number');
    const flows = this.samples.map((s) => s.flowOk).filter((f): f is boolean => typeof f === 'boolean');

    let waterDeltaCheck: TelemetryCheck;
    if (deltas.length > 0) {
      const highShare = deltas.filter((d) => d > WATER_DELTA_MAX_K).length / deltas.length;
      const ok = highShare < SIGNAL_SHARE;
      waterDeltaCheck = {
        value: Number(mean(deltas).toFixed(1)),
        optimal: `≤ ${WATER_DELTA_MAX_K}`,
        ok,
        interpretation: ok ? t.telemetry.delta_ok : t.telemetry.delta_high,
        samples: deltas.length,
      };
    } else {
      waterDeltaCheck = { informational: true };
    }

    let flowIndicationCheck: TelemetryCheck;
    if (flows.length > 0) {
      const noFlowShare = flows.filter((f) => !f).length / flows.length;
      const ok = noFlowShare < SIGNAL_SHARE;
      flowIndicationCheck = {
        ok,
        interpretation: ok ? t.telemetry.flow_ok : t.telemetry.flow_none,
        samples: flows.length,
      };
    } else {
      flowIndicationCheck = { informational: true };
    }

    // ── Informational: values at this moment, only while heating ──
    const heating = this.isHeatingNow();
    const outlet = this.getCapNum(CAPS.outlet);
    const ambient = this.getCapNum(CAPS.ambient);
    const discharge = this.getCapNum(CAPS.discharge);
    const highPressureSat = this.getCapNum(CAPS.highPressureSat);
    const lowPressureSat = this.getCapNum(CAPS.lowPressureSat);
    const condenser = this.getCapNum(CAPS.condenser);
    const waterTarget = this.getCapNum(CAPS.waterTarget);

    const info = (value: number | null): TelemetryCheck => (
      heating && value !== null
        ? { value: Number(value.toFixed(1)), informational: true, interpretation: t.telemetry.informational }
        : { informational: true }
    );
    const diff = (a: number | null, b: number | null): number | null => (a !== null && b !== null ? a - b : null);

    const supplyTempCheck = info(outlet);
    if (supplyTempCheck.value !== undefined && waterTarget !== null) {
      supplyTempCheck.target = waterTarget;
    }

    // ── Score: flow weighs double, the water temperature difference once ──
    const scored: Array<[TelemetryCheck, number]> = [
      [waterDeltaCheck, 1],
      [flowIndicationCheck, 2],
    ];
    const measured = scored.filter(([check]) => typeof check.ok === 'boolean');

    const telemetry: DomainScore & TelemetrySubCategories = {
      status: 'unavailable',
      waterCircuit: {
        waterDelta: waterDeltaCheck,
        flowIndication: flowIndicationCheck,
      },
      refrigerantCircuit: {
        dischargeSuperHeat: info(diff(discharge, highPressureSat)),
        condensationApproach: info(diff(condenser, outlet)),
        pressureTempSpread: info(diff(highPressureSat, lowPressureSat)),
      },
      operationalEfficiency: {
        temperatureLift: info(diff(outlet, ambient)),
        supplyTempOptimality: supplyTempCheck,
      },
    };

    if (measured.length === 0) {
      telemetry.reason = t.detail.not_heating;
      return telemetry;
    }

    const totalWeight = measured.reduce((sum, [, w]) => sum + w, 0);
    const okWeight = measured.reduce((sum, [check, w]) => sum + (check.ok ? w : 0), 0);
    const score = Math.round((okWeight / totalWeight) * 100);
    const okCount = measured.filter(([check]) => check.ok).length;
    const sampleCount = Math.max(deltas.length, flows.length);

    telemetry.status = 'scored';
    telemetry.score = score;
    telemetry.rating = this.scoreToRating(score, t);
    telemetry.detail = fill(t.detail.telemetry, { ok: okCount, n: measured.length, samples: sampleCount });
    return telemetry;
  }

  private scoreHealth(t: Translations): DomainScore {
    const disconnects = this.getCapNum('adlar_daily_disconnect_count');
    const fault = this.device.getCapabilityValue('adlar_fault') as string | null;
    // Boolean capability: independent of the localized, timestamped status text
    const connectionActive = this.device.getCapabilityValue('adlar_connection_active') as boolean | null;

    let score = 100;

    // Disconnect penalty
    const dc = disconnects ?? 0;
    if (dc > 10) score -= 30;
    else if (dc > 5) score -= 15;
    else if (dc > 2) score -= 5;

    // Fault penalty
    const faultActive = this.isFaultActive(fault);
    if (faultActive) {
      score -= 25;
    }

    // Connection status: only a confirmed lost connection costs points; null = unknown, no penalty
    if (connectionActive === false) {
      score -= 20;
    }

    score = Math.max(0, Math.min(100, score));

    const parts = [fill(t.detail.disconnects, { count: dc })];
    parts.push(faultActive ? fill(t.detail.fault, { value: String(fault) }) : t.detail.no_fault);
    if (connectionActive === false) parts.push(t.detail.connection_lost);

    return {
      status: 'scored',
      score,
      rating: this.scoreToRating(score, t),
      detail: parts.join(', '),
      disconnects: dc,
      fault: faultActive ? String(fault) : undefined,
      connectionLost: connectionActive === false,
    };
  }

  // ─── Helpers ───────────────────────────────────────────────────────────────

  private isFaultActive(fault: unknown): boolean {
    return !!fault && fault !== '0' && fault !== '' && fault !== 'none';
  }

  private getCapNum(capabilityId: string | null): number | null {
    if (!capabilityId) return null;
    try {
      if (!this.device.hasCapability(capabilityId)) return null;
      const val = this.device.getCapabilityValue(capabilityId);
      if (typeof val === 'number' && Number.isFinite(val)) return val;
      return null;
    } catch {
      return null;
    }
  }

  private getLanguage(): string {
    try {
      const lang: string = this.device.homey.i18n.getLanguage() || 'en';
      return TRANSLATIONS[lang] ? lang : 'en';
    } catch {
      return 'en';
    }
  }

  private scoreToRating(score: number, t: Translations): string {
    if (score >= 90) return t.ratings.excellent;
    if (score >= 70) return t.ratings.good;
    if (score >= 50) return t.ratings.fair;
    return t.ratings.poor;
  }

  private checkHasDynamicPricing(): boolean {
    try {
      // @ts-expect-error - Accessing MyDevice.serviceCoordinator
      const adaptiveControl = this.device.serviceCoordinator?.getAdaptiveControl?.();
      if (adaptiveControl && typeof adaptiveControl.hasDynamicPricing === 'function') {
        return adaptiveControl.hasDynamicPricing();
      }
      return false;
    } catch {
      return false;
    }
  }

  private collectRecommendations(
    scores: PerformanceReport['scores'],
    t: Translations,
  ): string[] {
    const recs: string[] = [];

    // Efficiency: against the Carnot limit of the last 24 hours
    if (scores.efficiency.status === 'scored') {
      const s = scores.efficiency.score ?? 0;
      if (s >= 95) recs.push(t.recommendations.cop_high);
      else if (s >= 60) recs.push(t.recommendations.cop_normal);
      else recs.push(t.recommendations.cop_low);
    }

    // Building
    if (scores.building.status === 'learning') {
      recs.push(t.recommendations.building_learning);
    }

    // Defrost: frequent defrosting is only unusual above the outdoor temperature where it is common
    const { defrost } = scores;
    if (defrost.status === 'informational'
      && typeof defrost.count === 'number' && defrost.count >= DEFROST_ADVICE_MIN_COUNT
      && typeof defrost.ambient24h === 'number' && defrost.ambient24h > DEFROST_USUAL_UP_TO_C) {
      recs.push(fill(t.recommendations.defrost_frequent, { count: defrost.count, limit: DEFROST_USUAL_UP_TO_C }));
    }

    // Water circuit
    const water = scores.telemetry.waterCircuit;
    if (water?.flowIndication.ok === false) {
      recs.push(t.recommendations.no_flow);
    }
    if (water?.waterDelta.ok === false) {
      recs.push(fill(t.recommendations.delta_high, { value: water.waterDelta.value ?? '?' }));
    }

    // Health: one recommendation per cause
    const { health } = scores;
    if (health.connectionLost === true) {
      recs.push(t.recommendations.connection_lost);
    }
    if (typeof health.fault === 'string') {
      recs.push(fill(t.recommendations.fault_active, { fault: health.fault }));
    }
    if (typeof health.disconnects === 'number' && health.disconnects > DISCONNECT_ADVICE_ABOVE) {
      recs.push(fill(t.recommendations.disconnect_high, { count: health.disconnects }));
    }

    return recs;
  }

  private generateSummary(
    overallScore: number,
    rating: string,
    scoredDomains: number,
    scores: PerformanceReport['scores'],
    t: Translations,
  ): string {
    let summary = fill(t.summaryTemplate, {
      rating, score: overallScore, scored: scoredDomains, total: SCORABLE_DOMAINS.length,
    });

    // Scorable domains that could not be scored this time
    const notScored = SCORABLE_DOMAINS
      .filter((key) => scores[key].status === 'unavailable')
      .map((key) => t.domainNames[key]);
    if (notScored.length > 0) {
      summary += fill(t.summaryNotScored, { list: notScored.join(', ') });
    }

    const disabledDomains = Object.entries(scores)
      .filter(([, v]) => v.status === 'disabled')
      .map(([k]) => t.domainNames[k] || k);
    if (disabledDomains.length > 0) {
      summary += fill(t.summaryDisabled, { disabled: disabledDomains.join(', ') });
    }

    return summary;
  }
}
