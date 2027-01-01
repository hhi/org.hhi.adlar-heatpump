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
| `/grafieken` | **Graphiques** | Valeurs mesurées des 31 derniers jours avec zoom, totaux par période et par jour, et enregistrement en CSV. | ✓ | ✓ |
| `/heating-curve` | **Éditeur de courbe de chauffe** | Simulateur et outil de configuration pour courbes personnalisées. | ✓ | — |

### La barre en haut à droite

Chaque page a la même barre en haut à droite, y compris celles d'Aurora I/II via Tuya :

- **Dark**, **Light** ou **Auto**. Auto suit le mode de votre appareil. Votre navigateur retient le choix par tableau de
  bord.
- La connexion avec la pompe à chaleur : connectée, instable ou non connectée. **Homey injoignable** signifie que
  l'application elle-même ne répond pas.
- **Mis à jour** : l'heure de la dernière mesure. Si elle date de plus d'une minute, la barre indique **Obsolète**.
- La version de l'application.

Sur un écran étroit, la barre n'affiche que les icônes de Dark, Light et Auto.

### Graphiques (Aurora I/II et Aurora III)

La page `/grafieken` montre ce que l’application a enregistré elle-même, avec un point toutes les 5 minutes.

- L’enregistrement commence à l’installation de la version 3.20.0. Les anciennes valeurs de Homey Insights n’y
  figurent pas.
- Faites glisser sur le graphique pour zoomer. **Revenir** rétablit pas à pas la période précédente.
- Cliquez ou touchez le graphique pour marquer l’instant A, puis l’instant B. Sous le graphique, les valeurs mesurées
  et les réglages des deux instants sont côte à côte.
- Les boutons au-dessus du graphique sont des réglages modifiés. Choisissez-en un pour comparer la période avant et
  après : des périodes de même durée, 3 jours au maximum.
- La liste **Réglages modifiés** indique l’ancienne et la nouvelle valeur et l’auteur de la modification.
  L’application suit les réglages qu’elle lit régulièrement : 57 pour Aurora I/II et 16 pour Aurora III. Les autres
  valeurs P ne figurent pas dans la liste.
- L’heure dans la liste est le moment où l’application a vu la modification. Une modification sur le panneau de
  commande apparaît en 5 minutes environ, une modification pendant l’arrêt de l’application dès que la connexion est
  rétablie.
- Les ajustements automatiques de la température de consigne sont d’abord masqués ; une case à cocher les affiche.
- **Réglages actuels** montre chaque réglage suivi par l’application, avec sa valeur, le nom donné par le fabricant,
  l’adresse, la plage autorisée si elle est connue, et la dernière modification. Cherchez par numéro, nom ou adresse.
  Cliquez sur un réglage pour voir son évolution sous les graphiques, quatre au maximum. Pour le modifier, utilisez la
  page **Expert**.
- **Choisir les séries** ne propose que les valeurs fournies par votre pompe à chaleur.
- Aurora III transmet le ventilateur en tours par minute et la pression en kPa. L’échelle de la pression n’a pas encore
  été confirmée par une mesure : utilisez ces courbes pour l’évolution, pas pour la valeur exacte.
- Le COP d’une période est la somme de la chaleur divisée par la somme de l’électricité. La ligne n’indique un COP que
  si au moins 20 Wh d’électricité ont été consommés dans ce point.
- Si Homey ou l’application était arrêté, il reste un trou. **Mesuré** indique la part du temps qui a été mesurée.
- Les heures suivent le fuseau horaire de Homey, y compris dans le fichier CSV.
- Le réglage **Enregistrer les valeurs mesurées** arrête l’enregistrement. L’application supprime alors les valeurs et
  les modifications conservées.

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
