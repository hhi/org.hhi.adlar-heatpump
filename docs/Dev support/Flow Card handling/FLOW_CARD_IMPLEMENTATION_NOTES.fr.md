# Notes d’implémentation des cartes Flow

Notes techniques historiques. Les noms de fichiers et les numéros de ligne se rapportent à une ancienne version du code.

[NL](FLOW_CARD_IMPLEMENTATION_NOTES.nl.md) · [EN](FLOW_CARD_IMPLEMENTATION_NOTES.en.md) · [DE](FLOW_CARD_IMPLEMENTATION_NOTES.de.md) · [FR](FLOW_CARD_IMPLEMENTATION_NOTES.fr.md)

## 📁 Emplacements du Code Source

### Définitions JSON
```
.homeycompose/flow/
├── triggers/   → Définitions des triggers de flux
├── conditions/ → Définitions des conditions de flux
└── actions/    → Définitions des actions de flux
```

### Référence d'Implémentation du Code

> **Légende** : Trigger = où le flow est appelé | RunListener = où le filtrage/args sont traités

#### TRIGGERS

| Flow ID | Emplacement Trigger | Emplacement RunListener |
|---------|---------------------|-------------------------|
| `adaptive_simulation_update` | `adaptive-control-service.ts:945` | - |
| `temperature_adjustment_recommended` | `adaptive-control-service.ts:907` | - |
| `adaptive_status_change` | `adaptive-control-service.ts:882` | - |
| `building_insight_detected` | `building-insights-service.ts:748` | - |
| `price_trend_changed` | `adaptive-control-service.ts:1919` | - |
| `price_threshold_crossed` | `adaptive-control-service.ts:1678` | - |
| `cop_efficiency_changed` | `device.ts:2043` | `app.ts:988` |
| `cop_outlier_detected` | `device.ts:2019` | - |
| `cop_trend_detected` | `rolling-cop-calculator.ts:586` | - |
| `daily_cop_efficiency_changed` | `rolling-cop-calculator.ts:618` | `app.ts:1022` |
| `monthly_cop_efficiency_changed` | `rolling-cop-calculator.ts:636` | `app.ts:1056` |

#### ACTIONS

| Flow ID | Emplacement Handler |
|---------|---------------------|
| `receive_external_indoor_temperature` | `flow-card-manager-service.ts:988` |
| `receive_external_energy_prices` | `flow-card-manager-service.ts:1021` |
| `receive_external_power_data` | `flow-card-manager-service.ts:945` |
| `receive_external_flow_data` | `flow-card-manager-service.ts:964` |
| `receive_external_ambient_data` | `flow-card-manager-service.ts:976` |
| `force_insight_analysis` | `flow-card-manager-service.ts:745` |
| `receive_external_wind_data` | `flow-card-manager-service.ts:984` |
| `receive_external_solar_power` | `flow-card-manager-service.ts:996` |
| `receive_external_solar_radiation` | `flow-card-manager-service.ts:1008` |

#### CONDITIONS

| Flow ID | Emplacement Handler |
|---------|---------------------|
| `confidence_above` | `flow-card-manager-service.ts:814` |
| `insight_is_active` | `flow-card-manager-service.ts:798` |
| `price_in_cheapest_hours` | `flow-card-manager-service.ts:506` |
| `price_vs_daily_average` | `flow-card-manager-service.ts:629` |
| `price_trend_is` | `flow-card-manager-service.ts:563` |
| `savings_above` (obsolète depuis 3.4.2) | `flow-card-manager-service.ts` |

## Intégration de l'Architecture de Service (v0.99.23+)

### Comment les Données Externes Circulent à Travers les Services

1. **Déclencheur de Flux** : L'appareil externe (compteur électrique, capteur de débit) déclenche le flux Homey
2. **Action de Flux** : Le flux de l'utilisateur exécute la carte d'action "Envoyer [type de données] à la pompe à chaleur"
3. **EnergyTrackingService** : Reçoit et valide les données externes (vérifications de plage, validation null)
4. **Mise en Cache des Données** : EnergyTrackingService stocke les données avec horodatage (TTL de 5 minutes)
5. **Demande COPCalculator** : Lorsque le calcul du COP s'exécute, interroge EnergyTrackingService pour des données fraîches
6. **Sélection de Méthode** : COPCalculator passe automatiquement à une méthode de précision supérieure si des données externes sont disponibles
7. **Calcul du COP** : Utilise les données externes dans la méthode Thermique Directe (précision ±5%)
8. **Émission d'Événement** : COPCalculator émet un événement `cop-calculated` avec le résultat
9. **RollingCOPCalculator** : S'abonne à l'événement, ajoute un point de données au tampon de séries temporelles
10. **Publication de l'Appareil** : Les valeurs COP mises à jour sont publiées aux capacités Homey

**Avantages de la Coordination des Services** :

- **Sélection Automatique de Méthode** : Le service COPCalculator choisit automatiquement la meilleure méthode en fonction des données disponibles
- **Validation des Données** : EnergyTrackingService valide les données externes avant utilisation
- **Isolation des Services** : La gestion des données externes est isolée de la logique de calcul
- **Piloté par Événements** : Les services communiquent via des événements, pas de couplage étroit

## Commandes de diagnostic

**Vérifier les valeurs des capabilities** :
```javascript
// In Homey Developer Tools → Device Capabilities
adlar_cop // Devrait afficher le COP actuel
adlar_fault // Devrait afficher 0 (pas de défaut) ou un code défaut
measure_power // Devrait afficher la puissance actuelle en watts
meter_power.electric_total // Devrait afficher le cumul kWh
```

**Vérifier les jalons déclenchés** :
```javascript
// In Homey Developer Tools → Device Storage
triggered_energy_milestones // Tableau des jalons déclenchés
```
