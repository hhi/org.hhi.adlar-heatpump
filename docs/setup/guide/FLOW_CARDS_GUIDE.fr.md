# Flows Homey pour votre pompe à chaleur

Utilisez les Flows Homey pour recevoir une notification quand votre pompe à chaleur signale un défaut ou atteint un total de consommation que vous avez défini. Vous pouvez aussi utiliser une mesure comme condition, par exemple pour vérifier que le rendement (COP) dépasse un seuil de votre choix.

## Aperçu

- **Quand** détermine le déclenchement du Flow, par exemple quand la pompe à chaleur signale un défaut ou que la puissance dépasse le seuil choisi.
- **Et** détermine si le Flow se poursuit. Vous pouvez vérifier le COP moyen journalier ou mensuel, ou l’écart de température entre le départ et le retour.
- **Alors** choisit l’action. Demandez par exemple à Homey d’envoyer une notification. L’application propose aussi des cartes pour calculer des valeurs à partir d’un horaire ou d’une courbe.

Pour commencer, essayez **Quand → Défaut détecté** sur la pompe à chaleur et **Alors → Envoyer une notification** dans Homey. Ajoutez le code de défaut à la notification pour savoir ce que la pompe à chaleur a signalé.

Le [catalogue des cartes Flow](FLOW_CARDS_CATALOG.fr.md) indique les cartes disponibles pour votre pilote. La [référence](FLOW_CARDS_REFERENCE.fr.md) décrit les champs et les tags de chaque carte. Pour la régulation adaptative, les prix de l’énergie et les données météo, consultez le [guide des cartes Flow avancées](../advanced-control/ADVANCED_FLOWCARDS_GUIDE.fr.md).

## Déclencheurs

### 1. Défaut détecté

Utilisez cette carte **Quand** pour recevoir une notification pour un défaut précis. Relevez le code sur l’écran de la pompe à chaleur ou dans ses informations de défaut.

| Pilote | Code à saisir |
| --- | --- |
| Aurora I/II via Tuya | Un nombre entre 1 et 100. |
| Aurora I/II via Modbus | Le code sous forme de texte, par exemple `F1.1`. |
| Aurora III via Modbus | Le code sous forme de texte, par exemple `E03`. |

1. Dans **Quand**, sélectionnez la pompe à chaleur et **Défaut détecté**. Saisissez le code à surveiller.
2. Dans **Alors**, sélectionnez **Envoyer une notification**. Ajoutez les tags du code de défaut et de sa description au message.
3. Testez l’action avec un exemple de message pour vérifier que vous le recevez.

---

### 2. Seuil de puissance dépassé

Utilisez cette carte **Quand** pour recevoir une notification lorsque la puissance mesurée de la pompe à chaleur dépasse une limite. Indiquez un seuil de 100 à 10 000 W par pas de 100 W dans la carte.

Par exemple, choisissez **Quand → Consommation dépassée 3500 W** et **Alors → Envoyer une notification**. Ajoutez le tag **Consommation actuelle** au message. Si plusieurs Flows utilisent des seuils différents, chaque seuil est suivi séparément.

Le seuil peut déclencher de nouveau si la puissance est d’abord descendue de plus de 5 % sous le seuil et qu’au moins cinq minutes se sont écoulées depuis la dernière notification. Pour 3500 W, la puissance doit d’abord descendre sous 3325 W.

---

### 3. Jalon de consommation totale atteint

Utilisez cette carte **Quand** pour un jalon de consommation cumulée. Le total continue d’augmenter d’un mois à l’autre. Choisissez une valeur de 100 à 50 000 kWh par pas de 100 kWh.

Par exemple, choisissez **Quand → Consommation totale atteinte 300 kWh**. Dans **Et**, ajoutez une carte de logique qui vérifie que la **Valeur jalon** est exactement 300. Dans **Alors**, envoyez une notification avec le tag **Consommation totale**. La condition sélectionne le jalon voulu si plusieurs paliers sont atteints à la fois.

L’application mémorise les jalons déjà signalés. Si un total existe déjà, elle peut signaler des jalons antérieurs.

---

## Conditions

### 4. 🎯 Vérification d'efficacité COP

**ID** : `cop_efficiency_check` **Catégorie** : Surveillance des performances **Quand c'est vrai** : Quand le COP actuel dépasse le seuil ET que le compresseur tourne

#### Configuration

```yaml
SI : L'efficacité COP est au-dessus/en-dessous de [threshold]
```

**Paramètres** :
- `threshold` (1.0-8.0) : Valeur seuil COP
  - Défaut : 2.0
  - Plage typique : 2.5-4.5 pour les pompes à chaleur
  - Excellent : > 4.0, Bon : 3.0-4.0, Faible : < 2.5

#### Comportement intelligent

**Vérification de l'état du compresseur** :
- **Retourne `false` quand le compresseur est au repos** (même si COP > seuil)
- Pourquoi ? COP=0 au repos est techniquement correct mais trompeur dans les flows
- Empêche les faux positifs dans les flows "SI COP < 2.0"

**Surveillance en temps réel** :
- Utilise la capability `adlar_cop` actuelle (mise à jour toutes les 30 secondes)
- Reflète l'efficacité instantanée, pas des moyennes

#### Exemples de Flows

**Alerte d'efficacité** :
```
SI : L'efficacité COP est en-dessous de 2.5
  ET L'appareil est allumé
ALORS : Envoyer notification "Faible efficacité : COP {{adlar_cop}}"
  ET Vérifier les problèmes
```

**Déclencheur d'optimisation** :
```
SI : L'efficacité COP est au-dessus de 4.0
  ET Température extérieure < 0°C
ALORS : Envoyer notification "Excellente efficacité malgré le froid !"
  ET Journaliser comme point de référence
```

---

### 5. 📊 COP journalier au-dessus du seuil

**ID** : `daily_cop_above_threshold` **Catégorie** : Surveillance des performances **Quand c'est vrai** : Quand la moyenne glissante COP sur 24h dépasse le seuil

#### Configuration

```yaml
SI : Le COP journalier est au-dessus/en-dessous de [threshold]
```

**Paramètres** :
- `threshold` (1.0-8.0) : Seuil COP journalier
  - Défaut : 2.5
  - Recommandé : 3.0 pour une bonne performance quotidienne

#### Comportement intelligent

**Vérification de disponibilité des données** :
- **Retourne `false` si les données sont insuffisantes** (dailyCOP = 0)
- Nécessite au moins 10 points de données (~5 minutes de fonctionnement)
- Cela évite les faux positifs au démarrage

**Moyenne glissante** :
- Calcule le COP sur les dernières 24 heures
- Pondéré par le temps de fonctionnement (périodes d'arrêt exclues)
- Plus stable que le COP en temps réel

---

### 6. 📈 COP mensuel au-dessus du seuil

**ID** : `monthly_cop_above_threshold` **Catégorie** : Performance long terme **Quand c'est vrai** : Quand la moyenne glissante COP sur 30 jours dépasse le seuil

#### Configuration

```yaml
SI : Le COP mensuel est au-dessus/en-dessous de [threshold]
```

**Paramètres** :
- `threshold` (1.0-8.0) : Seuil COP mensuel
  - Défaut : 3.0
  - Objectif : > 3.5 pour une excellente performance saisonnière

#### Exemples de Flows

**Rapport mensuel** :
```
CHAQUE 1er jour du mois à 09:00 :
SI : COP mensuel au-dessus de 3.5
ALORS : Envoyer notification "Excellente efficacité mensuelle : {{adlar_cop_monthly}}"
  ET Calculer les coûts estimés
  ET Comparer avec les mois précédents
```

**Maintenance prédictive** :
```
CHAQUE MOIS :
SI : COP mensuel a baissé de > 10% vs le mois précédent
ALORS : Envoyer une alerte "Efficacité en baisse"
  ET Recommander une vérification des filtres
  ET Planifier une inspection professionnelle
```

---

### 7. ✅ Différentiel de température

**ID** : `temperature_differential` **Catégorie** : Santé système

#### Configuration

```yaml
SI : Le différentiel de température est au-dessus/en-dessous de [differential]°C
```

**Paramètres** :
- `differential` (1-50°C) : Seuil de différence de température
  - Typique : 5-10°C pour un fonctionnement efficace
  - Trop bas (< 3°C) : Mauvais transfert thermique
  - Trop élevé (> 15°C) : Problèmes de débit possibles

#### Exemples de Flows

**Efficacité de transfert thermique** :
```
SI : Différentiel de température en-dessous de 3°C
  ET Le compresseur tourne
ALORS : Envoyer notification "Mauvais transfert thermique détecté"
  ET Vérifier le débit d'eau
  ET Vérifier le fonctionnement de la pompe
```

**Détection de problème de débit** :
```
SI : Différentiel de température au-dessus de 15°C
  ET Débit d'eau en-dessous de 20 L/min
ALORS : Envoyer une alerte "Restriction de débit possible"
  ET Recommander une vérification des filtres
```

---

## Actions

### 8. 🕐 Calculer valeur depuis planning horaire

**ID** : `calculate_time_based_value` **Catégorie** : Automatisation basée sur le temps **Objectif** : Évaluer l'heure actuelle par rapport aux plannings quotidiens pour calculer les valeurs de sortie

#### Aperçu

Le calculateur de planning horaire permet la **programmation par période** pour les calendriers de température automatiques, l'optimisation des heures de pointe et les routines quotidiennes.

#### Configuration

```yaml
ACTION : Calculer valeur depuis planning horaire
  Planning : 06:00-09:00: 22, 09:00-17:00: 19, 17:00-23:00: 21, 23:00-06:00: 18
  Retourne : {{result_value}}
```

**Paramètres** :
- `schedule` (texte) : Chaîne de définition du planning (séparée par virgules ou retours à la ligne)

**Retourne** :
- `result_value` (number) : Valeur de sortie calculée basée sur l'heure actuelle

#### Format du planning

**Syntaxe** : `HH:MM-HH:MM: valeur_sortie`

**Fonctionnalités** :
- Supporte les **plages de nuit** (ex : `23:00-06:00` traverse minuit)
- Maximum **30 plages horaires** par planning
- Support du **fallback par défaut** (`default: valeur`)
- Entrées séparées par virgules ou retours à la ligne

#### Exemples de Flows

**Programmation température quotidienne** :
```
TOUTES LES 5 MINUTES :
ALORS : Calculer valeur depuis planning horaire
      Planning : 06:00-09:00: 22, 09:00-17:00: 19, 17:00-23:00: 21, 23:00-06:00: 18
  ET Régler température cible sur {{result_value}}
```

**Optimisation des heures pleines** :
```
CHAQUE HEURE :
ALORS : Calculer valeur depuis planning horaire
      Planning : 17:00-21:00: 2500, default: 4000
  ET Régler la limite de puissance maximale à {{result_value}}W
```

---

### 9. 🌡️ Obtenir le mode saisonnier

**ID** : `get_seasonal_mode` **Catégorie** : Automatisation saisonnière **Objectif** : Détecter automatiquement la saison de chauffage/refroidissement basée sur la date actuelle

#### Aperçu

Le calculateur de mode saisonnier fournit une **détection automatique des saisons** alignée sur le standard EN 14825 SCOP. Parfait pour basculer entre les plannings d'hiver et d'été sans intervention manuelle.

#### Configuration

```yaml
ACTION : Obtenir le mode saisonnier
  Retourne 4 tokens :
    - {{mode}} - "heating" ou "cooling"
    - {{is_heating_season}} - true/false
    - {{is_cooling_season}} - true/false
    - {{days_until_season_change}} - nombre
```

**Paramètres** : Aucun (utilise la date actuelle)

**Retourne** :
- `mode` (string) : Mode saisonnier actuel ("heating" ou "cooling")
- `is_heating_season` (boolean) : True si 1 oct - 15 mai
- `is_cooling_season` (boolean) : True si 16 mai - 30 sep
- `days_until_season_change` (number) : Jours avant le début de la prochaine saison

#### Définitions des saisons

**Saison de chauffage** : 1er octobre - 15 mai (227 jours)
- Aligné sur le **standard EN 14825 SCOP**
- Correspond à la période de calcul SCOP existante
- Saison de chauffage européenne typique

**Saison de refroidissement** : 16 mai - 30 septembre (138 jours)
- Période intermédiaire + été
- Période de besoin de chauffage réduit

#### Exemples de Flows

**Changement automatique de planning** :
```
CHAQUE JOUR à 00:00 :
ALORS : Obtenir le mode saisonnier
  ET SI {{is_heating_season}} est vrai
    ALORS : Activer planning hivernal (températures élevées)
    SINON : Activer planning estival (températures plus basses)
```

**Notification de changement de saison** :
```
CHAQUE JOUR à 09:00 :
ALORS : Obtenir le mode saisonnier
  ET SI {{days_until_season_change}} < 7
    ALORS : Envoyer notification "Changement de saison dans {{days_until_season_change}} jours"
```

---

### 10. 📊 Calculer valeur depuis courbe

**ID** : `calculate_curve_value` **Catégorie** : Optimisation dynamique **Objectif** : Calculer des valeurs de sortie basées sur des conditions d'entrée utilisant des courbes configurables

#### Aperçu

Le calculateur de courbe est un outil puissant pour les calculs de valeurs dynamiques. Principalement conçu pour le **chauffage compensé en fonction de la météo** (température extérieure → consigne de chauffage), il est suffisamment polyvalent pour tout scénario de mapping entrée-sortie.

#### Configuration

```yaml
ACTION : Calculer valeur depuis courbe
  Valeur d'entrée : {{outdoor_temperature}}
  Définition de courbe : < 0 : 55, < 5 : 50, < 10 : 45, default : 35
  Retourne : {{result_value}}
```

**Paramètres** :
- `input_value` (nombre ou expression) : La valeur d'entrée à évaluer
- `curve` (texte) : Chaîne de définition de courbe (séparée par virgules ou retours à la ligne)

**Retourne** :
- `result_value` (number) : Valeur de sortie calculée basée sur la courbe

#### Format de courbe

**Syntaxe** : `[opérateur] seuil : valeur_sortie`

**Opérateurs supportés** :
- `>` - Supérieur à
- `>=` - Supérieur ou égal
- `<` - Inférieur à
- `<=` - Inférieur ou égal
- `==` - Égal à
- `!=` - Différent de
- `default` ou `*` - Valeur de repli (correspond toujours, utiliser en dernière ligne)

**Règles d'évaluation** :
1. Évalue de **haut en bas**
2. Retourne la **première** condition correspondante
3. Replie sur `default` si aucune correspondance (recommandé de toujours inclure)
4. Maximum 50 entrées par courbe

#### Exemples de Flows

**Chauffage compensé météo** (Cas d'usage principal) :
```
QUAND : Température extérieure changée
ALORS : Calculer valeur depuis courbe
      Entrée : {{outdoor_temperature}}
      Courbe : < -5 : 60, < 0 : 55, < 5 : 50, < 10 : 45, < 15 : 40, default : 35
  ET Régler température cible sur {{result_value}}
```

**Ajustement dynamique basé sur COP** :
```
QUAND : COP changé
ALORS : Calculer valeur depuis courbe
      Entrée : {{adlar_cop}}
      Courbe : < 2.0 : -5, < 2.5 : -3, >= 3.5 : +2, default : 0
  ET Ajuster température cible de {{result_value}}°C
```

**Courbe de chauffage multi-étapes** :
```
QUAND : Température extérieure changée
ALORS : Calculer valeur depuis courbe
      Entrée : {{outdoor_temperature}}
      Courbe :
        < -10 : 65
        < -5  : 60
        < 0   : 55
        < 5   : 50
        < 10  : 45
        < 15  : 40
        default : 35
  ET Régler la consigne de chauffage sur {{result_value}}
```

#### Bonnes pratiques

**✅ À FAIRE** :
- Toujours ajouter `default : <valeur>` en dernière ligne (empêche les erreurs)
- Utiliser retours à la ligne ou virgules pour séparer les règles
- Tester votre courbe avec différentes entrées avant déploiement
- Garder les courbes simples (moins de 20 entrées recommandé)
- Documenter votre logique de courbe dans la description du flow

**⚠️ À NE PAS FAIRE** :
- Dépasser 50 entrées (limite stricte)
- Oublier le fallback par défaut (cause des erreurs si pas de correspondance)
- Mélanger logique chauffage/refroidissement dans la même courbe (utiliser des flows séparés)
- Ignorer l'ordre d'évaluation (haut vers bas est important !)

#### Messages d'erreur

| Message d'erreur | Cause | Solution |
|------------------|-------|----------|
| `"Input value must be a valid number"` | Tag d'entrée invalide ou valeur nulle | Vérifier votre token/variable d'entrée |
| `"No matching curve condition found"` | Aucune condition correspondante et pas de défaut | Ajouter `default : <valeur>` en dernière ligne |
| `"Invalid curve syntax at line N"` | Condition mal formée | Vérifier le format : `opérateur seuil : valeur` |
| `"Curve exceeds maximum allowed entries (50)"` | Trop de lignes dans la courbe | Simplifier la courbe ou diviser en plusieurs flows |

---

## Modèles Modbus : Aurora I/II et Aurora III

L'application dispose d'un pilote Modbus distinct par modèle. De nombreuses cartes de flux existent **une fois par pilote** avec le même titre : dans l'éditeur de Flow, vous voyez les cartes du pilote de l'appareil sélectionné. Un flow créé pour un appareil Aurora I/II ne fonctionne donc pas pour un appareil Aurora III ; recréez-le avec la carte de l'appareil Aurora III.

Les cartes 11 à 15 ci-dessous sont **réservées à l’Aurora III**. La carte 16 fonctionne sur les Aurora I/II et Aurora III.

### 11. 🔥 Commuter l'Appoint Électrique Forcé (Aurora III)

**ID** : `set_backup_heater` **Type** : Action

```yaml
THEN: Commuter l'appoint électrique forcé sur [marche/arrêt]
```

**Paramètres** :

- `state` (marche/arrêt) : force l'appoint électrique ou le libère

### 12. 🚿 Commuter la Fonction Eau Chaude (Aurora III)

**ID** : `set_dhw_function` **Type** : Action

```yaml
THEN: Commuter la fonction eau chaude sur [marche/arrêt]
```

**Paramètres** :

- `state` (marche/arrêt) : active ou désactive la production d'eau chaude sanitaire

### 13. 🤫 Régler le Mode Silencieux (Aurora III)

**ID** : `set_silent_mode` **Type** : Action

```yaml
THEN: Régler le mode silencieux sur [Arrêt/Niveau 1/Niveau 2]
```

**Paramètres** :

- `level` (Arrêt, Niveau 1, Niveau 2) : niveau du mode silencieux. Le niveau 2 n'est disponible que sur les pompes à chaleur R290.

### 14. 🚿 L'Eau Chaude Est en Chauffe (Aurora III)

**ID** : `dhw_heating_active` **Type** : Condition

```yaml
IF: L'eau chaude (n')est (pas) en chauffe
```

### 15. 🤫 Le Mode Silencieux Est (Aurora III)

**ID** : `silent_mode_is` **Type** : Condition

```yaml
IF: Le mode silencieux (n')est (pas) [Arrêt/Niveau 1/Niveau 2]
```

#### Exemple de flow

**Silence la nuit** :

```text
WHEN: Il est 22:00
THEN: Régler le mode silencieux sur Niveau 1
WHEN: Il est 07:00
THEN: Régler le mode silencieux sur Arrêt
```

---

### 16. 🛢️ Retour d’huile (Aurora I/II et Aurora III)

**ID** : `oil_return_started`, `oil_return_stopped` **Type** : Déclencheur

**ID** : `oil_return_active_modbus`, `oil_return_active_aurora3` **Type** : Condition

De temps en temps, la pompe à chaleur ramène l’huile vers le compresseur. Elle peut alors tourner à plein régime sans que la maison demande de la chaleur. Ces cartes permettent à un flow d’y réagir.

```yaml
WHEN: Le retour d’huile a commencé
WHEN: Le retour d’huile est terminé
IF: Le retour d’huile est/n’est pas en cours
```

#### Exemple de flow

**Ventilateurs éteints pendant un retour d’huile** :

```text
WHEN: Le retour d’huile a commencé
THEN: Éteindre les ventilateurs
WHEN: Le retour d’huile est terminé
THEN: Allumer les ventilateurs
```

Après un redémarrage de l’application ou une interruption de plus d’une minute, le capteur est mis à jour sans démarrer ces flows. Si un retour d’huile se termine entre-temps, *Le retour d’huile est terminé* ne se déclenche donc pas.

---

## Guide de dépannage

### Problèmes généraux

**Les cartes flow ne sont pas visibles dans l'application Homey** :
1. Vérifiez dans le [catalogue des cartes Flow](FLOW_CARDS_CATALOG.fr.md) si la carte est disponible pour votre pilote.
2. Redémarrer l'application Homey
3. Vérifier les paramètres des cartes flow : Paramètres de l'appareil → Contrôle des cartes flow
4. S'assurer que la capability concernée a des données (pas null)

**Les déclencheurs se lancent mais les flows ne s'exécutent pas** :
1. Vérifier que le flow est activé (pas en pause)
2. Vérifier les conditions de logique du flow
3. Vérifier les logs d'exécution des flows de Homey
4. Tester d'abord avec un flow simple (juste notification)

**Les conditions retournent toujours false** :
1. Vérifier que la capability a des données valides (pas null/0)
2. Vérifier que l'appareil est opérationnel (pas hors ligne)
3. Vérifier les exigences spécifiques de la condition (ex : compresseur en marche pour COP)
4. Activer le mode debug et vérifier les logs

### Vérifier les mesures et les notifications

Ouvrez la pompe à chaleur dans Homey et vérifiez que la mesure utilisée par le Flow se met à jour. L’onglet **Live** du tableau de bord local indique par exemple la puissance et les valeurs de COP disponibles. Testez l’action de notification seule pour vérifier que Homey peut envoyer le message.

---

## Bonnes pratiques

### Conception des flows

**1. Utiliser une granularité appropriée** :
- COP temps réel : Pour alertes immédiates
- COP journalier : Pour rapports quotidiens
- COP mensuel : Pour analyse de tendances

**2. Combiner les conditions** :
```
SI : COP en-dessous de 2.0
  ET Puissance au-dessus de 3000W
  ET En fonctionnement depuis > 15 minutes
ALORS : Investiguer (pas normal d'avoir COP bas avec puissance élevée)
```

**3. Ajouter de l'hystérésis dans les flows** :
```
QUAND : Seuil de puissance dépassé
ALORS : Attendre 5 minutes
  ET SI toujours au-dessus du seuil
    ALORS Prendre des mesures
```

**4. Journaliser pour analyse** :
```
QUAND : Tout déclencheur d'efficacité
ALORS : Journaliser dans Insights avec toutes les données pertinentes
  - Horodatage
  - Valeur COP
  - Température extérieure
  - Consommation électrique
```

### Gestion des notifications

**Prévenir le spam** :
- Utiliser la limitation de débit (intégrée pour les déclencheurs puissance/défaut)
- Ajouter des conditions basées sur le temps (pas entre 22:00-08:00)
- Combiner plusieurs vérifications avant de notifier

**Choisir quand recevoir une notification**

Envoyez une notification immédiate pour les codes de défaut que vous souhaitez connaître dès leur apparition. Regroupez des valeurs comme la consommation quotidienne ou le COP moyen dans un récapitulatif.
