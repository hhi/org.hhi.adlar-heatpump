# Application Pompe à Chaleur Adlar - Guide de Configuration

Ce guide décrit tous les paramètres configurables de l'application Homey Adlar Heat Pump. Chaque paramètre est expliqué avec des exemples pratiques et des recommandations.

---

## 🔗 Groupes de Paramètres & Dépendances

| # | Groupe | Requis | Optionnel |
|---|--------|--------|-----------|
| 1 | **Paramètres de Connexion** | - | - |
| 2 | **Paramètres COP** | - | Mesure de puissance (pour précision) |
| 3 | **Paramètres de Fonctionnalités** | Redémarrage app | - |
| 4 | **Gestion des Cartes de Flux** | Redémarrage app | - |
| 5 | **Contrôle adaptatif** (six groupes ; facteurs de pondération : ligne 10) | Température intérieure via carte de flux, Température Intérieure Souhaitée | - |
| 6 | **Apprentissage du Modèle de Bâtiment** | - | - |
| 7 | **Aperçus du Bâtiment** | Modèle Bâtiment ON | Confiance min. |
| 8 | **Optimisation du Prix de l'Énergie** | Contrôle Adaptatif ON, Internet | Tarif dynamique |
| 9 | **Optimisation COP** | Calcul COP ON, Contrôle Adaptatif | 1+ semaine données |
| 10 | **Contrôle adaptatif : facteurs de pondération** | Contrôle adaptatif activé | - |
| 11 | **Diagnostics** | - | - |
| 12 | **Gestion de l'Énergie** | - | Mesure de puissance |

```
┌──────────────────┐
│ 1. Connexion     │  Base - toujours nécessaire
└────────┬─────────┘
         │
         ▼
┌──────────────────┐     ┌──────────────────┐
│ 2. COP Settings  │────▶│ 9. COP Optimizer │
└──────────────────┘     └──────────────────┘
         │                        ▲
         │                        │
         ▼                        │
┌──────────────────┐              │
│ 5. Adaptive Temp │──────────────┤
│    Control       │              │
└────────┬─────────┘              │
         │                        │
    ┌────┴────┬───────────────────┤
    ▼         ▼                   │
┌────────┐ ┌────────────────┐     │
│ 10.    │ │ 8. Price       │─────┘
│Weights │ │    Optimizer   │
└────────┘ └────────────────┘

┌──────────────────┐     ┌──────────────────┐
│ 6. Building      │────▶│ 7. Building      │
│    Model         │     │    Insights      │
└──────────────────┘     └──────────────────┘
```

---

## 📖 Table des Matières

1. [Paramètres de Connexion](#1-paramètres-de-connexion)
2. [Paramètres COP (Coefficient de Performance)](#2-paramètres-cop-coefficient-de-performance)
3. [Paramètres de Fonctionnalités](#3-paramètres-de-fonctionnalités)
4. [Gestion des Cartes de Flux](#4-gestion-des-cartes-de-flux)
5. [Contrôle adaptatif](#5-contrôle-adaptatif)
6. [Apprentissage du Modèle de Bâtiment](#6-apprentissage-du-modèle-de-bâtiment)
7. [Aperçus et Recommandations du Bâtiment](#7-aperçus-et-recommandations-du-bâtiment)
8. [Optimisation du Prix de l'Énergie](#8-optimisation-du-prix-de-lénergie)
9. [Optimisation COP](#9-optimisation-cop)
10. [Contrôle adaptatif : facteurs de pondération](#10-contrôle-adaptatif--facteurs-de-pondération)
11. [Diagnostics](#11-diagnostics)
12. [Gestion de l'Énergie](#12-gestion-de-lénergie)

---

## 1. Paramètres de Connexion

Ces paramètres sont nécessaires pour connecter votre pompe à chaleur Adlar via le protocole Tuya local.

### ID de l'Appareil
- **Fonction** : Identification unique de votre pompe à chaleur
- **Format** : Code alphanumérique (ex. : `bf1234567890abcdef`)
- **Comment l'obtenir** : Via Tuya IoT Platform ou pendant le processus d'appairage
- **Remarque** : La modification déclenche une reconnexion automatique

### Clé Locale
- **Fonction** : Clé de sécurité pour la communication chiffrée
- **Format** : Chaîne hexadécimale (ex. : `a1b2c3d4e5f6g7h8`)
- **Comment l'obtenir** : Via Tuya IoT Platform ou pendant le processus d'appairage
- **Sécurité** : Stockée chiffrée dans Homey

### Adresse IP
- **Fonction** : Adresse réseau local de votre pompe à chaleur
- **Valeur** : Format IPv4 (ex. : `192.168.1.100`)
- **Recommandation** : Définissez une adresse IP statique via votre routeur (réservation DHCP)
- **Pourquoi IP statique** : Évite les problèmes de connexion après redémarrage du routeur

### Version du Protocole
- **Fonction** : Version du protocole de communication Tuya
- **Options** :
  - **3.3** (par défaut) - Le plus courant pour les appareils plus anciens
  - **3.4** - Appareils plus récents à partir de 2020
  - **3.5** - Dernier protocole avec sécurité améliorée
- **Comment choisir** : Vérifiez dans Tuya IoT Platform ou utilisez 3.3 par défaut
- **Reconnexion automatique** : L'appareil se reconnecte automatiquement après modification

---

## 2. Paramètres COP (Coefficient de Performance)

Le COP mesure l'efficacité de votre pompe à chaleur : combien de chaleur (kW) vous obtenez par électricité consommée (kW). Par exemple : COP 4.0 signifie 4 kW de chaleur à partir de 1 kW d'électricité.

### Activer le Calcul COP
- **Par défaut** : Activé
- **Fonction** : Calcule automatiquement l'efficacité de votre pompe à chaleur
- **Pourquoi utile** :
  - Aperçu des performances
  - Détection précoce des problèmes (COP < 2.0 peut indiquer un dysfonctionnement)
  - Base pour les algorithmes d'optimisation
- **Recommandation** : Toujours garder activé

### Méthode de Calcul COP

**Aurora I/II via Tuya.** Ce pilote permet de choisir la méthode de calcul du COP. Avec Aurora I/II via Modbus et Aurora III via Modbus, vous pouvez activer ou désactiver le calcul du COP.

L'application prend en charge 6 méthodes de calcul différentes avec une précision variable :

| Méthode | Précision | Capteurs Requis | Quand Utiliser |
|---------|-----------|-----------------|----------------|
| **Auto** (recommandé) | Meilleure disponible | Automatique | Par défaut - choisit la meilleure méthode |
| Thermique direct | ±5% | Capteur de puissance thermique | Plus précis, si disponible |
| Module de puissance | ±8% | Compteur de puissance externe | Avec prise intelligente ou compteur kWh |
| Circuit réfrigérant | ±12% | Capteurs de température + pression | Capteurs internes standard |
| Estimation Carnot | ±15% | Températures entrée/sortie | Approximation théorique |
| Corrélation vanne | ±20% | Positions des vannes | Basé sur le comportement du système |
| Différence de température | ±30% | Températures uniquement | Moins précis, estimation de base |

### Détection des Valeurs Aberrantes COP
- **Par défaut** : Activé
- **Fonction** : Détecte les valeurs COP irréalistes indiquant :
  - Dysfonctionnements de capteurs
  - Mesures incorrectes
  - Déviations temporaires du système
- **Pourquoi important** : Empêche les données erronées de fausser vos moyennes et optimisations

### COP Valide Minimum
- **Par défaut** : 0.5
- **Plage** : 0.1 - 2.0
- **Fonction** : Les valeurs en dessous de ce seuil sont marquées comme aberrantes

### COP Valide Maximum
- **Par défaut** : 8.0
- **Plage** : 4.0 - 15.0
- **Fonction** : Les valeurs au-dessus de ce seuil sont marquées comme aberrantes

---

## 3. Paramètres de Fonctionnalités

Ces paramètres déterminent quelles fonctionnalités sont visibles dans l'interface de l'application Homey. **Remarque : Les modifications nécessitent un redémarrage et la fermeture de l'application.**

### Afficher les Paramètres de Contrôle de Courbe
- **Par défaut** : Désactivé
- **Fonction** : Affiche/masque les contrôles d'ajustement pour les courbes de chauffage et d'eau chaude
- **Cartes de flux** : Fonctionnent toujours, quel que soit ce paramètre

### Capacités de Mesure de Puissance Interne
- **Par défaut** : Désactivé
- **Fonction** : Affiche/masque 9 mesures de puissance DPS (consommation, tension, courant)
- **Quand activer** : Votre pompe à chaleur a une mesure de puissance intégrée

### Capacités de Gestion des Curseurs
- **Par défaut** : Désactivé
- **Fonction** : Affiche/masque 3 curseurs (température eau chaude, mode eau, volume)

### Suivi Intelligent de l'Énergie
- **Par défaut** : Activé
- **Fonction** : Sélection intelligente de la source de mesure de puissance
- **Fonctionnement** :
  1. **Priorité 1** : Mesure de puissance externe (via carte de flux)
  2. **Priorité 2** : Capteurs internes (si disponibles)
- **Tableau de Bord Énergie Homey** : L'appareil apparaît automatiquement avec des données précises

### Compteurs du compresseur : valeurs de départ (v3.18.0+)

La pompe à chaleur n'indique pas combien de fois le compresseur a démarré ni combien de temps il a fonctionné. L'application compte donc à partir du moment où les capteurs **Démarrages du compresseur (total)** et **Heures de marche du compresseur (total)** ont été ajoutés. Les deux capteurs figurent aussi dans Insights.

- **Démarrages du compresseur avant l'application** et **Heures de marche du compresseur avant l'application** : indiquez ce que la pompe à chaleur avait déjà effectué
- **Par défaut** : 0
- **Vous connaissez le total actuel ?** Indiquez ce total moins ce que l'application a compté elle-même
- **Corriger** : possible à tout moment ; le comptage propre à l'application ne change pas
- **Insights** : l'augmentation apparaît comme un saut unique
- **Pas de connexion** : le temps sans mesures ne compte pas comme temps de marche ; l'application peut donc afficher un peu moins que la pompe à chaleur elle-même

---

## 4. Gestion des Cartes de Flux

Détermine quelles cartes de flux sont visibles dans l'éditeur de flux Homey. **Redémarrage recommandé après modifications.**

### Options Générales (pour toutes les catégories) :
- **Désactivé** : Cartes de flux toujours masquées
- **Auto** (recommandé) : Afficher uniquement si les capteurs pertinents sont disponibles
- **Forcer l'activation** : Toujours afficher, même sans capteurs

### Catégories Disponibles :
| Catégorie | Par défaut | Description |
|-----------|------------|-------------|
| Alarmes liées à la température | Auto | Déclencheurs pour seuils de température |
| Alarmes liées à la tension | Auto | Déclencheurs pour déviations de tension |
| Alarmes liées au courant | Auto | Déclencheurs pour déviations de courant |
| Alarmes liées à la puissance | Auto | Déclencheurs pour déviations de puissance |
| Alarmes liées aux impulsions | Auto | Déclencheurs pour positions vanne/compresseur |
| Alarmes de changement d'état | Auto | Déclencheurs pour changements d'état opérationnel |
| Alarmes d'efficacité (S)COP | Auto | Déclencheurs pour efficacité COP et SCOP |

### Cartes de Fonction Expert HVAC
- **Par défaut** : Activé
- **Fonction** : Déclencheurs de diagnostic avancés (compresseur, ventilateur, débit d'eau)
- **Public cible** : Professionnels HVAC, utilisateurs avancés

### Compteur de Déconnexions Quotidien
- **Par défaut** : Désactivé
- **Fonction** : Compte combien de fois la connexion a été perdue
- **Capacité** : Lorsqu'il est activé, ajoute le capteur `adlar_daily_disconnect_count` à votre appareil
- **Persistance** : Le paramètre persiste après les mises à jour de l'app et les redémarrages de Homey
- **Valeur normale** : 0-2 par jour
- **Problématique** : > 5 par jour → améliorer le signal WiFi ou définir une IP statique

---

## 5. Contrôle adaptatif

Calcule toutes les 5 minutes une recommandation de température d'eau
(Température Cible Simulée). L'app ne modifie pas elle-même la consigne : seul
un flow avec la carte **Contrôle adaptatif recommande un ajustement de
température** applique la recommandation. Une explication pas à pas se trouve
dans le [guide des réglages de régulation](../guide/CONTROL_SETTINGS_GUIDE.fr.md).

Depuis 3.6.2, les réglages sont répartis en six groupes. Homey les affiche
toujours tous ; le titre du groupe indique dans quel mode de régulation ils
comptent.

| Groupe | Réglages | Compte dans |
| --- | --- | --- |
| Contrôle adaptatif | Contrôle adaptatif activé, mode de régulation, température d'eau la plus basse et la plus haute | Tous les modes |
| Contrôle adaptatif : courbe de chauffe (Positionnel) | Base de la recommandation, copier une fois, eau à −15 °C et +15 °C | Positionnel |
| Contrôle adaptatif : réglage fin (Positionnel – Manuel) | Kp, Ti | Positionnel – Manuel |
| Contrôle adaptatif : réglage fin (Classique) | Kp, Ki, zone morte | Classique |
| Contrôle adaptatif : coast (Classique, Positionnel – Manuel) | Coast activé, recommandation sous la température d'eau, seuil de démarrage, part, durée maximale | Classique, Positionnel – Manuel |
| Contrôle adaptatif : facteurs de pondération | Voir [section 10](#10-contrôle-adaptatif--facteurs-de-pondération) | Voir par facteur |

### Contrôle adaptatif activé

- **Par défaut** : Désactivé
- **Fonction** : Active le calcul de la recommandation
- **Prérequis** :
  - Température intérieure via la carte **Envoyer la température intérieure à
    la pompe à chaleur**
  - Une valeur pour **Température Intérieure Souhaitée** ; sans elle, chaque
    cycle est ignoré (visible seulement dans le journal de débogage)
  - Un flow qui applique la recommandation, si l'app doit réellement réguler
- **Modèle du bâtiment** : a son propre interrupteur et apprend aussi quand la
  régulation est désactivée

### Réglage fin (Classique)

Groupe **Contrôle adaptatif : réglage fin (Classique)**. Compte uniquement dans
le mode de régulation Classique.

#### Kp : gain proportionnel

- **Par défaut** : 5.0
- **Plage** : 0.5 - 10.0
- **Fonction** : Détermine la rapidité de réponse du système à l'erreur actuelle
- **Valeur plus élevée** : Correction plus rapide, risque de dépassement
- **Valeur plus basse** : Contrôle plus stable, correction plus lente

#### Ki : gain intégral

- **Par défaut** : 1.5
- **Plage** : 0.1 - 5.0
- **Fonction** : Élimine les déviations persistantes (erreur à l'état stable)

#### Zone morte

- **Par défaut** : 0.3°C
- **Plage** : 0.1 - 1.0°C
- **Fonction** : Tolérance avant que les ajustements soient effectués
- **Quand** : Ne compte que si le modèle de bâtiment est désactivé ; avec le
  modèle activé, l'app calcule la zone morte à partir des pertes thermiques
  (0,3–0,8 °C).

### Température d'eau la plus basse et la plus haute recommandée (v3.4.3+)

Groupe **Contrôle adaptatif**. Compte dans tous les modes de régulation.


- **Minimum — par défaut** : 18°C, **plage** : 15 - 30°C
- **Maximum — par défaut** : 60°C (Tuya : 65°C), **plage** : 25 - 60°C (Tuya :
  25 - 65°C)
- **Fonction** : Température d'eau la plus basse et la plus haute que la
  régulation adaptative peut recommander
- **Règle** : Le maximum doit être au moins 2°C au-dessus du minimum ; sinon la
  modification est refusée
- **Limites de la pompe à chaleur (v3.4.4+)** : La recommandation reste aussi
  dans les limites de chauffage réglées dans la pompe à chaleur (Aurora I/II :
  P110/P111, Aurora III : limites de la zone 1). Le diagnostic de la régulation
  adaptative indique quelle limite s'applique
- **Chauffage au sol** : Réglez les deux autour de la plage de votre propre
  courbe de chauffe (p. ex. 2°C en dessous et 3°C au-dessus) et laissez de la
  marge pour le temps froid

### Mode de régulation et courbe de chauffe (v3.5.0+)

- **Mode de régulation — par défaut** : Classique
  - **Classique** : un petit pas vers le haut ou le bas à chaque cycle ; les pas
    s'additionnent (comportement existant)
  - **Positionnel – Radiateurs** (expérimental) : Kp 3, Ti 3 h, coast désactivé
  - **Positionnel – Plancher chauffant** (expérimental) : Kp 3, Ti 6 h, coast
    désactivé
  - **Positionnel – Manuel** (expérimental) : Kp et Ti du groupe réglage fin
    (Positionnel – Manuel) et l'interrupteur **Coast activé**
  - Positionnel : recommandation = courbe de chauffe + correction PI avec une
    vraie intégrale, sans large zone morte ; la consigne reste stable, même avec
    un flow qui applique chaque recommandation
- **Coast** : en mode Classique et Positionnel – Manuel, l'interrupteur **Coast activé**
  s'applique ; Radiateurs et Plancher chauffant désactivent coast
- **Base de la recommandation — par défaut** : Courbe de l'app
  - **Courbe de l'app** : température d'eau à −15 °C et à +15 °C extérieur.
    Valeurs de départ : Radiateurs 50 / 35, Plancher chauffant 35 / 27, sinon 45
    / 30 ; préremplies au choix du mode de régulation, tant que vous ne les avez
    pas modifiées
  - **Courbe de la pompe à chaleur (suivie en continu)** (Aurora I/II : courbe DIY, uniquement si
    DIY est activé ; Aurora III : courbe climatique) : uniquement si vous l'avez
    réglée vous-même ; si DIY est désactivé ou si la courbe n'est pas
    utilisable, la courbe de l'app s'applique. Tuya n'a pas ce choix
- **Diagnostic** : `adaptive_control_diagnostics` affiche le mode, le système
  d'émission, Kp et Ti avec leur source, la base avec sa source et les termes P
  et I

#### Ajuster la courbe de chauffe

| Ce que vous constatez | Ajustement |
| --- | --- |
| Trop froid par gel, bien par temps doux | Valeur à −15 °C +1–2 |
| Trop froid par temps doux | Valeur à +15 °C +1–2 |
| Un peu trop froid partout | Les deux valeurs +1 |
| Trop chaud | À l'inverse : baisser |

- Modifiez une valeur à la fois et attendez un jour (plancher chauffant : deux
  jours). Dans le diagnostic, un terme I qui reste au-dessus de 0 indique une
  courbe trop basse, en dessous de 0 une courbe trop haute

#### Passer d'une courbe fixe

Vous utilisiez une courbe fixe de la pompe à chaleur (Aurora I/II : sélection de
courbe HH1–HH8 ou HL1–HL8 ; Tuya : courbe de chauffage H1–H8 ou L1–L8) ? Notez
cette courbe et choisissez-la dans **Copier une fois dans la courbe de
l'app** : après l'enregistrement, l'app remplit les deux valeurs du
tableau. Mettez ensuite la sélection de courbe sur OFF. Après OFF, l'app ne
peut plus lire la courbe.

| Courbe | −15 °C | +15 °C | Courbe | −15 °C | +15 °C |
| --- | --- | --- | --- | --- | --- |
| HH1 | 54 | 51 | HL1 | 37 | 33 |
| HH2 | 54 | 46 | HL2 | 34 | 31 |
| HH3 | 53 | 42 | HL3 | 32 | 30 |
| HH4 | 49 | 46 | HL4 | 34 | 29 |
| HH5 | 49 | 41 | HL5 | 32 | 29 |
| HH6 | 44 | 41 | HL6 | 30 | 27 |
| HH7 | 44 | 36 | HL7 | 28 | 27 |
| HH8 | 39 | 36 | HL8 | 28 | 25 |

- Chaque courbe est un escalier de marches de 1 °C ; les valeurs suivent le
  milieu de cet escalier dans les graphiques du manuel de la pompe à chaleur,
  arrondies au degré près
- Les nouvelles valeurs apparaissent quand vous rouvrez les paramètres
- Aurora I/II avec une courbe de chauffe DIY : choisissez **Courbe de chauffe
  DIY de la pompe à chaleur (L28/L29)**. L'app reprend L29 comme valeur à
  −15 °C et L29 + 30 × L28 comme valeur à +15 °C (p. ex. L28 = −0,5 et L29 = 55
  donne 55 / 40). Une pente qui n'est pas négative, ou des valeurs hors de la
  courbe de l'app, sont refusées

**Quel mode de régulation choisir ?**

| Situation | Choix |
| --- | --- |
| Aucun flow n'applique la recommandation | Peu importe : simple conseil |
| La régulation actuelle fonctionne bien | Classique |
| Consigne qui dérive, radiateurs | Positionnel – Radiateurs |
| Consigne qui dérive, plancher chauffant | Positionnel – Plancher chauffant |
| Mixte : plancher et radiateurs | Voir ci-dessous |
| Ventilo-convecteurs | Positionnel – Radiateurs |
| Courbe de chauffe inconnue | Valeurs de départ, puis ajuster |

- **Mixte ou ventilo-convecteurs** : non testé. Avec des émetteurs mixtes,
  Positionnel – Plancher chauffant si le plancher est l'émetteur le plus grand
  ou le plus lent, sinon Positionnel – Radiateurs
- **Aurora I/II et Tuya** : la pompe à chaleur ne conserve une nouvelle consigne
  que si la sélection de courbe de chauffe (Tuya : courbe de chauffe) est sur
  OFF ; sinon aucun des deux modes n'applique la recommandation. L'app calcule
  alors elle-même la courbe de chauffe
- **Courbe de la pompe à chaleur** uniquement avec votre propre courbe DIY :
  si DIY est désactivé, l'app calcule avec la courbe de l'app. Reprenez une
  courbe fixe avec le tableau ci-dessus
- **Essayer sans risque** : désactivez le flow qui applique la recommandation,
  choisissez un mode de régulation positionnel et comparez pendant une journée
  la cible simulée (`adlar_simulated_target`) avec la courbe de chauffe
- **Revenir en arrière** est toujours possible ; l'intégrale et la correction
  cumulée repartent alors de 0
- **Réduit de nuit et programme du thermostat** : une pompe à chaleur a besoin
  de plusieurs heures pour réchauffer la maison, dans tous les modes de
  régulation. Avec des radiateurs, faites monter le programme 2 à 4 heures avant
  l'heure souhaitée. Avec un plancher chauffant, gardez-le constant ou baissez
  d'au plus 1 °C ; sinon le mode Positionnel réchauffe le matin, avec plus de
  démarrages du compresseur
- **Optimiseurs** (prix, COP) : décalent la consigne de la pièce en mode
  Positionnel, d'au plus 1,5 °C ; la courbe de chauffe suit. Avec
  l'optimisation COP active, la maison peut rester en moyenne un peu sous la
  consigne. La composante thermique du modèle du bâtiment ne participe pas en
  mode Positionnel
- **Expérimental** : le mode Positionnel a encore peu été testé en pratique

### Réglage fin (Positionnel – Manuel)

Groupe **Contrôle adaptatif : réglage fin (Positionnel – Manuel)**. Compte
uniquement en Positionnel – Manuel ; Radiateurs et Plancher chauffant utilisent
des valeurs fixes.

#### Kp : degrés d'eau par degré intérieur

- **Par défaut** : 3, **plage** : 1 - 8
- **Fonction** : La recommandation monte d'autant de degrés par degré manquant à
  l'intérieur

#### Ti : temps d'intégration

- **Par défaut** : 3 heures, **plage** : 1 - 12 heures
- **Fonction** : Vitesse à laquelle un écart intérieur persistant est corrigé ;
  plus court est plus rapide

### Coast (Classique, Positionnel – Manuel)

Groupe **Contrôle adaptatif : coast (Classique, Positionnel – Manuel)**.
Radiateurs et Plancher chauffant n'utilisent pas le coast.

#### Coast activé

- **Par défaut** : Activé
- **Fonction** : Lorsqu'il fait trop chaud à l'intérieur, le coast place la
  recommandation sous la température d'eau actuelle, pour que le compresseur
  reste arrêté et que la maison se refroidisse d'elle-même

#### Coast : recommandation sous la température d'eau (v2.8.0+)

- **Par défaut** : 1,0°C
- **Plage** : 0,5 - 5,0°C
- **Fonction** : Degrés en dessous de la température de sortie pour la valeur cible coast
- **Plus bas** : Compresseur s’arrête plus tôt, moins de chauffage
- **Plus haut** : Coast plus prudent, plus de marge

#### Coast : seuil de démarrage au-dessus du souhaité (v2.8.0+)

- **Par défaut** : 0,3°C
- **Plage** : 0,1 - 1,0°C
- **Fonction** : Marge de dépassement au-dessus de la consigne pour l’activation du mode coast

#### Coast : part dans la recommandation (v2.8.0+)

- **Par défaut** : 0,80
- **Plage** : 0,60 - 0,95
- **Fonction** : Part de poids du coast dans la décision pondérée (dominant lors de l’activation)

#### Coast : durée maximale (Aurora)

- **Par défaut** : 24 cycles de 5 minutes (2 heures), **plage** : 6 - 48
- **Fonction** : Le coast s'arrête au plus tard après ce nombre de cycles, même
  s'il fait encore trop chaud à l'intérieur. Tuya n'a pas ce réglage

---

## 6. Apprentissage du Modèle de Bâtiment

Algorithme d'apprentissage automatique qui apprend les propriétés thermiques de votre maison.

### Activer l'Apprentissage du Modèle de Bâtiment
- **Par défaut** : Désactivé
- **Fonction** : Apprend 4 paramètres thermiques (C, UA, g, P_int)
- **Temps d'apprentissage** : 24-72 heures pour le modèle de base, 2-4 semaines pour un modèle précis
- **Algorithme** : Moindres carrés récursifs (RLS) avec facteur d'oubli

### Facteur d'Oubli (Expert)
- **Par défaut** : 0.999
- **Plage** : 0.9985 - 0.9995
- **Fonction** : Rapidité d'adaptation du modèle aux changements. Plus haut = plus stable, meilleure confiance (~75%). Plus bas = adaptation plus rapide aux changements saisonniers.
- **Effet** : Immédiat (v3.5.0+) ; le modèle appris est conservé
- **Migration (v3.6.2)** : Une valeur inférieure à 0.9985 d'une ancienne version
  est remplacée par 0.999. Depuis v3.4.2, une telle valeur bloquait
  l'enregistrement de tout réglage sur cet appareil

### Type de Bâtiment
- **Par défaut** : Moyen (maison NL typique)
- **Options** :
  - **Léger** : Bois/préfabriqué, isolation de base, changements de temp rapides
  - **Moyen** : Brique, murs creux, double vitrage (maison NL typique)
  - **Lourd** : Béton/pierre, bonne isolation, verre HR++, stable
  - **Passif** : Maison passive, verre HR+++, étanche à l'air, récupération de chaleur
- **Modification** : Prend effet immédiatement ; l'apprentissage reprend à partir des valeurs du nouveau profil, avec la moitié des échantillons collectés

### Système d'Émission et Ballon Tampon (v3.7.0+)

- **Fonction** : Valeur initiale du retard d'émission, le temps entre la chaleur
  fournie par la pompe à chaleur et la chaleur qui atteint la pièce. Sans ce
  retard, le modèle ne voit la chaleur d'un ballon tampon ou d'un plancher que
  plus tard, et surestime la masse thermique (C), les pertes (UA) et les gains
  internes
- **Système d'émission** : Automatique (par défaut), Radiateurs / convecteurs ou
  Plancher chauffant. Les radiateurs commencent à 30 min, le plancher chauffant
  à 180 min. Automatique prend le mode de régulation (Positionnel –
  Radiateurs/Plancher chauffant), sinon le mode de la pompe à chaleur s'il
  distingue plancher et radiateurs ; sinon 60 min
- **Ballon tampon** : Volume en litres (0–2000, par défaut 0). Saisissez le
  volume en litres uniquement si l'eau chaude de la pompe à chaleur passe
  d'abord par le ballon tampon, et seulement ensuite par les radiateurs ou le
  plancher chauffant. C'est souvent le cas avec une régulation par zones.
  Laissez 0 si l'eau va d'abord vers les radiateurs ou le plancher chauffant, si
  vous n'avez pas de ballon tampon ou si vous ne le savez pas.

  ```text
  Saisir les litres :  pompe à chaleur → ballon tampon → radiateurs ou plancher → retour
  Laisser 0 :          pompe à chaleur → radiateurs ou plancher → ballon tampon → retour
  ```

  Avec un ballon entre les deux, la chaleur met plus de temps à arriver dans la
  pièce. L'app compte d'abord 1 minute de plus par litre. Si « Activer
  l'apprentissage du modèle de bâtiment » est activé, elle apprend ensuite
  elle-même le temps réel.
- **Exemple** : Radiateurs et un ballon de 120 litres que l'eau chaude traverse
  d'abord : 30 + 120 = 150 min. Si l'eau va d'abord vers les radiateurs, on
  reste à 30 min
- **Apprentissage** : Si « Activer l'apprentissage du modèle de bâtiment » est
  activé, après environ 3 jours de chauffage, le modèle choisit le retard qui
  explique le mieux les mesures (15–360 min). Si la valeur
  initiale correspond aussi bien aux mesures, elle est conservée. Voir « ML Retard d'Émission » ; le
  titre indique si la valeur est apprise ou la valeur initiale
- **Modification** : Prend effet immédiatement ; l'application évalue
  aussitôt la nouvelle valeur initiale avec les mesures des 7 derniers jours. Si le retard change de
  60 minutes ou plus, le modèle du bâtiment repart du type de bâtiment choisi (en
  gardant la moitié des échantillons)
- **Lors de la mise à jour vers 3.7.0** : Un modèle bloqué (masse thermique à
  40 kWh/°C, constante de temps au-delà de 500 heures ou gains internes
  au-delà de 1 kW) repart du type de bâtiment. Renseignez le ballon tampon avant
  la mise à jour ; il n'y aura alors qu'un seul redémarrage

### Réinitialiser l'Apprentissage du Modèle de Bâtiment
- **Par défaut** : Désactivé
- **Type** : Action unique (case à cocher)
- **Fonction** : Réinitialise tous les paramètres de bâtiment appris (C, UA, τ, g, P_int) ainsi que le retard d'émission appris, et redémarre avec le profil de bâtiment sélectionné
- **Réinitialisation automatique** : Se désactive automatiquement après la réinitialisation
- **Quand utiliser** : Les diagnostics montrent un état corrompu (valeurs négatives, 0% de confiance avec beaucoup d'échantillons)

### Gains de Chaleur Internes Dynamiques
- **Par défaut** : Activé
- **Fonction** : Prend en compte la chaleur variable des personnes/appareils selon l'heure
- **Modèle journalier** (heures dans le fuseau horaire du Homey, v3.5.0+) :
  - Nuit (23h00-06h00) : 40% (sommeil)
  - Jour (06h00-18h00) : 100% (normal)
  - Soir (18h00-23h00) : 180% (cuisine, TV)
- **Amélioration de la précision** : ~10-15%
- **Effet** : Immédiat (v3.5.0+) ; l'apprentissage reprend à partir des valeurs
  du profil de bâtiment, avec la moitié des échantillons collectés

---

## 7. Aperçus et Recommandations du Bâtiment

Analyse automatisée du modèle thermique du bâtiment avec recommandations d'économie d'énergie et estimations de ROI.

### Activer les Aperçus du Bâtiment
- **Par défaut** : Désactivé
- **Fonction** : Analyse le modèle thermique du bâtiment et fournit des recommandations d'économie d'énergie
- **Temps d'apprentissage** : Les aperçus apparaissent après environ 1 à 2 jours d'apprentissage
- **Prérequis** : L'apprentissage du modèle de bâtiment doit être activé

### Confiance Minimum
- **Par défaut** : 70%
- **Plage** : 50% - 90%
- **Fonction** : Affiche les aperçus uniquement lorsque la confiance du modèle de bâtiment dépasse ce seuil
- **70%** : environ 1 à 2 jours d'apprentissage
- **Valeurs inférieures** : Aperçus plus tôt, moins de précision

---

## 8. Optimisation du Prix de l'Énergie

Optimisation automatique basée sur les prix de l'énergie day-ahead (contrat dynamique requis).

### Activer l'Optimisation des Prix
- **Par défaut** : Désactivé
- **Fonction** : Utilise les prix bas, évite les prix élevés
- **Source de données** : API EnergyZero (gratuit, pas de compte nécessaire)

### Prix fournis
- **Période** : Par heure (par défaut) ou par quart d'heure ; l'app calcule la moyenne par heure
- **Type** : Prix de marché brut (par défaut) ou all-in (TVA, frais fournisseur et taxe énergie compris)
- **All-in** : L'app déduit d'abord les suppléments ci-dessous afin qu'ils ne soient pas comptés deux fois
- **Premier prix** : Correspond au début de l'heure en cours ; omettez les heures passées
- **Notification** : Apparaît si le nombre de prix ne correspond pas à la période choisie ; les prix sont tout de même utilisés

### Mode de Calcul des Prix
- **Par défaut** : Prix tout compris (coûts complets)
- **Options** :
  - **Prix du marché** : Prix spot + TVA
  - **Prix du marché+** : Prix spot + marge fournisseur + TVA
  - **Prix tout compris** : Coûts complets incluant taxe énergétique

### Marge Fournisseur (€/kWh TTC)
- **Par défaut** : 0.0182€/kWh
- **Plage** : 0€ - 0.50€/kWh
- **Fonction** : Votre marge fournisseur par kWh, TVA incluse
- **Conseil** : Vérifiez votre contrat d'énergie pour cette valeur

### Taxe Énergétique (€/kWh TTC)
- **Par défaut** : 0.11085€/kWh
- **Plage** : 0€ - 0.50€/kWh
- **Fonction** : Taxe énergétique par kWh, TVA incluse
- **Pays-Bas 2024** : ~0.11085€

### Pourcentage TVA
- **Par défaut** : 21%
- **Plage** : 0 - 30%
- **Fonction** : Pourcentage de TVA appliqué au prix du marché
- **Pays-Bas** : 21% (standard), 9% (taux réduit)

### Seuils de Prix

Les seuils sont basés sur les percentiles des prix spot 2024 :

| Seuil | Par défaut | Percentile | Action |
|-------|------------|------------|--------|
| Très Bas | 0.04€/kWh | P10 | Préchauffage maximum (+1.5°C) |
| Bas | 0.06€/kWh | P30 | Préchauffage modéré (+0.75°C) |
| Normal | 0.10€/kWh | P70 | Maintenir (0°C ajustement) |
| Élevé | 0.12€/kWh | P90 | Légère réduction (-0.5°C) |

> [!NOTE]
> Les prix au-dessus du seuil "Élevé" déclenchent l'action "Très élevé" avec réduction de -1.0°C.

### Offset Maximum de Préchauffage
- **Par défaut** : 1.5°C
- **Plage** : 0.0 - 3.0°C
- **Fonction** : Limite combien plus chaud que souhaité pendant les périodes de prix très bas

### Seuil d'Avertissement de Coût Quotidien
- **Par défaut** : 10€/jour
- **Plage** : 1€ - 50€/jour
- **Fonction** : Déclenche la carte de flux en cas de dépassement

### Taille du Bloc de Prix
- **Par défaut** : 4 heures
- **Plage** : 1 - 12 heures
- **Fonction** : Taille des blocs les moins chers/plus chers pour la planification day-ahead
- **Utilisé par** : Déclencheur 'Bloc le moins cher démarré' et détection de bloc

### Temps d'Avertissement Bloc Cher
- **Par défaut** : 2 heures
- **Plage** : 1 - 4 heures
- **Fonction** : Déclenche le flux 'période chère approche' N heures avant le début du bloc cher
- **Utilisation** : Pour préchauffer le bâtiment

### Fenêtre d'Analyse de Tendance des Prix
- **Par défaut** : 6 heures
- **Plage** : 3 - 24 heures
- **Fonction** : Nombre d'heures futures à analyser pour la détection de tendance (hausse/baisse/stable)
- **Utilisé par** : Déclencheur 'Tendance des prix changée'

---

## 9. Optimisation COP

Optimisation automatique de la température de départ pour une efficacité maximale.

### Activer l'Optimisation COP
- **Par défaut** : Désactivé
- **Fonction** : Apprend la température de départ optimale par température extérieure
- **Prérequis** :
  - Calcul COP actif
  - Minimum 1 semaine de données
  - Contrôle adaptatif activé
- **Temps d'apprentissage** : 2-4 semaines pour une optimisation fiable

### COP Minimum Acceptable
- **Par défaut** : 2.5
- **Plage** : 1.5 - 4.0
- **Fonction** : Déclencheur pour action d'optimisation lorsque le COP tombe en dessous de la valeur

### COP Cible
- **Par défaut** : 3.5
- **Plage** : 2.0 - 5.0
- **Fonction** : Valeur cible pour l'algorithme d'optimisation

### Stratégie d'Optimisation
- **Par défaut** : Équilibré (recommandé)
- **Options** :
  - **Conservateur** : Lent, sûr - petites étapes, longue observation
  - **Équilibré** : Étapes modérées, observation normale (recommandé)
  - **Agressif** : Rapide, expérimental - grandes étapes, itération rapide

---

## 10. Contrôle adaptatif : facteurs de pondération

Ces quatre facteurs de pondération déterminent ensemble comment la régulation prend des décisions. **Les valeurs sont automatiquement normalisées à 100% au total.** Modèle du bâtiment ne compte qu'en Classique. En Positionnel, Efficacité et Coût décalent seulement la température intérieure visée, d'au plus 1,5 °C ensemble ; Confort y détermine la marge qui leur est laissée. En mode coast actif, le composant coast domine (80% par défaut).

### Confort

- **Par défaut** : 50%
- **Plage** : 0 - 100%
- **Fonction** : Poids pour le contrôle de température PI
- **Confort élevé** (70-80%) : Température toujours stable dans ±0.3°C
- **En Positionnel** : détermine la marge laissée à Efficacité et Coût pour décaler la température intérieure visée ; une valeur plus basse leur laisse plus de marge (50/15/15 → 37,5%, 100/15/15 → 23%)

### Efficacité

- **Par défaut** : 15%
- **Plage** : 0 - 100%
- **Fonction** : Poids pour l'optimisation COP
- **Haute efficacité** (30-40%) : Focus sur le COP maximum

### Coût

- **Par défaut** : 15%
- **Plage** : 0 - 100%
- **Fonction** : Poids pour l'optimisation des prix
- **Multiplicateur dynamique** (v2.6.0) :
  - Prix ÉLEVÉS (réduire) : poids ×2.0 à ×3.0
  - Prix BAS (préchauffer) : poids ×1.2 à ×1.5
- **Coût élevé** (25-35%) : Économies maximales sur les coûts énergétiques

### Modèle du bâtiment — Classique uniquement

- **Par défaut** : 20%
- **Plage** : 0 - 50%
- **Fonction** : Poids pour les prédictions thermiques (τ/C/UA)
- **Prérequis** : Confiance du modèle de bâtiment ≥50%
- **0%** : Désactivé (pas d'influence du modèle de bâtiment)

**Profils Pratiques** :

| Profil | Confort | Efficacité | Coût | Thermique | Cas d'Utilisation |
|--------|---------|------------|------|-----------|-------------------|
| Famille avec Bébé | 80% | 5% | 5% | 10% | Max confort |
| Télétravailleur | 50% | 15% | 15% | 20% | Équilibré (défaut) |
| Focus Budget | 35% | 10% | 35% | 20% | Contrat dynamique |
| Souvent Absent | 30% | 40% | 10% | 20% | Max efficacité |

---

## 11. Diagnostics

Outils pour le dépannage et l'analyse du système.

### Forcer la Reconnexion
- **Type** : Action unique (case à cocher)
- **Fonction** : Reconnexion immédiate à l'appareil Tuya
- **Quand utiliser** :
  - Le statut affiche "Déconnecté"
  - Après redémarrage du routeur WiFi
  - Après mise à jour du firmware de la pompe à chaleur

### Générer le Rapport de Diagnostic des Capacités
- **Type** : Action unique (case à cocher)
- **Fonction** : Aperçu détaillé de l'état de toutes les capacités
- **Sortie** : Enregistré dans les logs de l'application Homey

### Niveau de Log
- **Par défaut** : ERROR (recommandé en production)
- **Options** :
  - **ERROR** : Uniquement les erreurs critiques (recommandé)
  - **WARN** : Erreurs + avertissements
  - **INFO** : Erreurs + avertissements + événements importants
  - **DEBUG** : Tous les logs (dépannage) - utiliser temporairement !

---

## 12. Gestion de l'Énergie

Gestion des compteurs d'énergie pour le suivi et les rapports.

### Réinitialiser le Compteur Total d'Énergie Externe
- **Type** : Action unique (case à cocher)
- **Fonction** : Met le compteur d'énergie cumulé à zéro
- **Source de données** : Mesures via carte de flux "Entrer mesure de puissance externe"
- **Remarque** : L'action est irréversible, les données seront perdues

### Réinitialiser le Compteur Quotidien d'Énergie Externe
- **Type** : Action unique (case à cocher)
- **Fonction** : Met le compteur d'énergie quotidien à zéro
- **Réinitialisation automatique** : Se produit normalement automatiquement à 00:00

---

## 💡 Scénarios de Configuration Courants

### Scénario 1 : "Je veux juste une température de pièce stable"
```
✅ Contrôle Adaptatif de Température : ON
   - Kp : 5.0, Ki : 1.5, Bande morte : 0.3°C
✅ Apprentissage du Modèle de Bâtiment : ON
   - Type de bâtiment : Moyen (ou votre type)
   - P_int dynamique : ON
   - g saisonnier : ON
❌ Optimisation des Prix : OFF (d'abord maîtriser le confort)
❌ Optimisation COP : OFF (d'abord laisser le système se stabiliser)

Priorités :
- Confort : 80%
- Efficacité : 5%
- Coût : 5%
- Thermique : 10%
```

### Scénario 2 : "Économies maximales, j'ai un contrat dynamique"
```
✅ Contrôle Adaptatif de Température : ON
✅ Apprentissage du Modèle de Bâtiment : ON
✅ Optimisation des Prix : ON
   - Mode de calcul des prix : Prix tout compris
   - Seuils : Vérifiez les pourcentages de votre contrat
   - Max préchauffage : 1.5°C
✅ Optimisation COP : ON (après 2 semaines)
   - Min COP : 2.5
   - Cible : 3.5
   - Stratégie : Équilibré

Priorités :
- Confort : 35%
- Efficacité : 10%
- Coût : 35%
- Thermique : 20%
```

### Scénario 3 : "Maison passive, l'efficacité est clé"
```
✅ Contrôle Adaptatif de Température : ON
   - Kp : 2.0 (plus bas pour masse thermique lente)
   - Ki : 1.0
   - Bande morte : 0.5°C (plus de tolérance)
✅ Apprentissage du Modèle de Bâtiment : ON
   - Type de bâtiment : Passif
   - Facteur d'oubli : 0.999 (adaptation lente)
✅ Optimisation COP : ON
   - Stratégie : Agressif (maison passive tolère les expériences)

Priorités :
- Confort : 25%
- Efficacité : 40%
- Coût : 10%
- Thermique : 25%
```

### Scénario 4 : "Souvent absent, supervision minimale"
```
✅ Suivi intelligent de l'énergie : ON
✅ Calcul COP : ON
   - Détection des valeurs aberrantes : ON
✅ Modèle de bâtiment : ON (pour les aperçus)
❌ Toute optimisation : OFF (configurer et oublier)
✅ Alertes de flux : Auto
✅ Seuil de coût quotidien : 10€ (notification en cas de coûts élevés)

Utiliser les flux pour :
- Notification lorsque COP < 2.0 (problème possible)
- Notification lorsque déconnexion > 5/jour
- Notification lorsque coût quotidien > 10€
```

---
