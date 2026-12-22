# Guide des Diagnostics et Tableaux de Bord Modbus (Adlar Castra Aurora)

Ce guide décrit les outils intégrés de diagnostic et de maintenance des **pilotes Modbus** dans l'application Homey Adlar Castra : le pilote Aurora I/II et le pilote Aurora III.

---

## 1. Vue d'ensemble

Chaque pilote dispose de son propre tableau de bord sur Homey Pro. Ouvrez-le sur votre réseau local pour consulter les mesures, modifier les réglages pris en charge ou examiner les registres Modbus.

### Points forts

- **100 % local** : Aucune connexion cloud externe requise.
- **Surveillance en temps réel** : Affichage en direct des températures, pressions, vitesses de ventilateur et états du compresseur.
- **Éditeur de courbe de chauffe** (Aurora I/II uniquement) : Ajustement visuel et simulation de votre courbe de chauffe.
- **Inspection des registres** : Vue détaillée des registres Modbus (paramètres P et L sur Aurora I/II, registres d'entrée et de maintien sur Aurora III).

---

## 2. Accès et Configuration

### Ouvrir le tableau de bord

1. Ouvrez votre pompe à chaleur Modbus dans Homey et cliquez sur la roue dentée.
2. Dans **Surveillance en direct**, copiez l’URL complète du champ **Adresse de la surveillance en direct**, port inclus.
3. Ouvrez l’URL dans un navigateur sur le même réseau local que votre Homey Pro.

### Configuration du port

| Modèle | Port par défaut |
| --- | --- |
| Aurora I/II | `8090` |
| Aurora III | `8091` |

Si un port est déjà utilisé, modifiez le **Port de la surveillance en direct**, enregistrez le réglage et copiez la nouvelle URL. Utilisez deux ports distincts si vous utilisez les deux pilotes.

---

## 3. Vues et Points de Terminaison Disponibles

| Point d'accès | Description | Objectif | Aurora I/II | Aurora III |
|---|---|---|---|---|
| `/` | **Aperçu en direct** | Vue principale avec état en temps réel, températures, puissance et COP. | ✓ | ✓ |
| `/interactive` | **Commandes interactives** | Aperçu avec réglage direct des consignes et modes de fonctionnement. Sur Aurora III également la fonction eau chaude, le mode silencieux, l'appoint électrique et (expérimental) marche/arrêt. | ✓ | ✓ |
| `/live` | **Capacités par catégorie** | Toutes les capacités Homey actives regroupées par catégorie. | ✓ | ✓ |
| `/expert` | **Vue expert des registres** | Tableau complet des registres Modbus avec outils de lecture et d'écriture. | ✓ | ✓ |
| `/changelog` | **Journal des registres** | Historique des modifications de registres et conseils d'interrogation. | ✓ | ✓ |
| `/heating-curve` | **Éditeur de courbe de chauffe** | Simulateur et outil de configuration pour courbes personnalisées. | ✓ | — |

---

## 4. Consignes de Sécurité pour les Outils Experts

> [!WARNING]
> **Prudence lors de l'écriture dans les registres** La modification manuelle des registres Modbus via la vue `/expert` affecte directement le contrôleur de la pompe à chaleur.
>
> - Ne modifiez des registres que si vous connaissez les spécifications techniques du fabricant Adlar.
> - Notez systématiquement la valeur d'origine avant toute modification.
> - Le mappage de registres du pilote Aurora I/II est principalement optimisé pour la série R32.

<!-- aparte callouts -->

> [!IMPORTANT]
> **Code d'accès pour les modifications** La consultation est possible sans connexion depuis tout appareil de votre réseau local. Pour modifier des valeurs, le tableau de bord demande le code d'accès une fois par navigateur. Vous le trouverez dans Homey, dans les réglages de la pompe à chaleur, sous **Code d'accès de la surveillance en direct**. **Créer un nouveau code d'accès** rend l'ancien code inutilisable dans tous les navigateurs. Après cinq codes incorrects, le tableau de bord attend une minute. Utilisez les tableaux de bord uniquement sur un réseau de confiance et ne les exposez pas à Internet.
