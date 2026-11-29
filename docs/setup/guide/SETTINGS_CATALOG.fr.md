# Catalogue des réglages de l’appareil

[Nederlands](SETTINGS_CATALOG.nl.md) · [English](SETTINGS_CATALOG.en.md) · [Deutsch](SETTINGS_CATALOG.de.md) · **Français**

[Guides utilisateur](../../README.fr.md) · [Guide de configuration](../advanced-settings/CONFIGURATION_GUIDE.fr.md)

Dans Homey, ouvrez **Appareils**, sélectionnez votre pompe à chaleur et cliquez sur la roue dentée. Choisissez votre pilote ci-dessous, puis ouvrez le sujet recherché. La deuxième colonne indique les réglages visibles. Les captures suivent l’ordre de défilement des réglages dans Homey.

- [Aurora I et II via Tuya](#aurora-i-et-ii-via-tuya)
- [Aurora I et II via Modbus](#aurora-i-et-ii-via-modbus)
- [Aurora III via Modbus](#aurora-iii-via-modbus)

Les captures montrent l’interface Homey en néerlandais. Les adresses locales, les données de localisation, l’identifiant de l’appareil et la clé locale sont masqués. Les captures datent du 29 novembre 2026.

## Aurora I et II via Tuya

### Appareil, connexion et mesures

| Ouvrir la capture | Réglages visibles |
| --- | --- |
| [Appareil dans Homey](settings-catalog/images/tuya/01-instellingen.jpg) | Nom, icône, indicateur d’état, action rapide et zone. |
| [Connexion Tuya](settings-catalog/images/tuya/02-instellingen.jpg) | Identifiant de l’appareil, clé locale, adresse IP locale et version du protocole. |
| [Adresse du tableau de bord et méthode de calcul du COP](settings-catalog/images/tuya/03-instellingen.jpg) | Adresse et port de la surveillance en direct, calcul du COP, méthode et détection des valeurs aberrantes. |
| [Limites du COP et commandes de l’appareil](settings-catalog/images/tuya/04-instellingen.jpg) | Plage de COP valide, réglage de la courbe de chauffe, mesure interne de la puissance et curseurs. |
| [Alertes Flow liées aux mesures](settings-catalog/images/tuya/05-instellingen.jpg) | Gestion des alertes de température, de tension, de courant, de puissance et de pas d’impulsion. |
| [Alertes Flow liées à l’état et au COP](settings-catalog/images/tuya/06-instellingen.jpg) | Changements d’état, alertes de COP et de SCOP, cartes expertes et diagnostic de la connexion. |

### Régulation, bâtiment et météo

| Ouvrir la capture | Réglages visibles |
| --- | --- |
| [Activer la régulation adaptative](settings-catalog/images/tuya/07-instellingen.jpg) | Mode de régulation et températures d’eau minimale et maximale recommandées. |
| [Courbe de chauffe de l’application et régulation positionnelle](settings-catalog/images/tuya/08-instellingen.jpg) | Importer une courbe, régler les températures d’eau pour −15 °C et +15 °C à l’extérieur et commencer le réglage manuel. |
| [Ajuster la régulation classique](settings-catalog/images/tuya/09-instellingen.jpg) | Gains Kp et Ki, zone morte et activation du mode Coast. |
| [Mode Coast et pondération](settings-catalog/images/tuya/10-instellingen.jpg) | Seuil de déclenchement, abaissement de la température et part du mode Coast dans la recommandation. Premiers réglages de confort et d’efficacité. |
| [Objectifs de régulation et apprentissage du bâtiment](settings-catalog/images/tuya/11-instellingen.jpg) | Pondération de l’efficacité, du coût et du modèle du bâtiment. Activation de l’apprentissage et facteur d’oubli. |
| [Type de bâtiment et émetteurs de chaleur](settings-catalog/images/tuya/12-instellingen.jpg) | Type de bâtiment, émetteurs de chaleur, ballon tampon, réinitialisation du modèle et apports internes de chaleur dynamiques. |
| [Indicateurs du bâtiment et prévisions météo](settings-catalog/images/tuya/13-instellingen.jpg) | Activation des indicateurs, seuil de confiance et réglages des prévisions et de la localisation. |

### Prix de l’énergie, optimisation et diagnostic

| Ouvrir la capture | Réglages visibles |
| --- | --- |
| [Localisation et composition du prix de l’énergie](settings-catalog/images/tuya/14-instellingen.jpg) | Coordonnées, optimisation des prix, mode de calcul, frais de fourniture et taxe sur l’énergie. |
| [TVA et seuils de prix](settings-catalog/images/tuya/15-instellingen.jpg) | Taux de TVA, mode de détermination des seuils et trois seuils de prix les plus bas. |
| [Préchauffage et plages tarifaires](settings-catalog/images/tuya/16-instellingen.jpg) | Seuil de prix élevé, hausse maximale de température pour le préchauffage, alerte de coût journalier et durée des plages tarifaires. |
| [Tendance des prix et objectifs de COP](settings-catalog/images/tuya/17-instellingen.jpg) | Fenêtre d’analyse des prix, activation de l’optimisation du COP, COP minimal, COP cible et stratégie. |
| [Correction liée au vent et panneaux solaires](settings-catalog/images/tuya/18-instellingen.jpg) | Correction liée au vent et ajustement maximal de la température. Puissance crête et facteur de rendement des panneaux. |
| [Reconnexion, diagnostic et compteur d’énergie](settings-catalog/images/tuya/19-instellingen.jpg) | Reconnexion forcée, rapport de diagnostic, niveau de journalisation et remise à zéro du total d’énergie externe. |
| [Compteurs d’énergie externe et version de l’application](settings-catalog/images/tuya/20-instellingen.jpg) | Remise à zéro du cumul journalier ou total d’énergie externe, version et identifiant de l’application. |
| [Version de Homey et plateforme](settings-catalog/images/tuya/21-instellingen.jpg) | Nom de l’application, version de Homey et version de la plateforme pour le diagnostic. |
| [Informations système et puissances fixes](settings-catalog/images/tuya/22-instellingen.jpg) | Système d’exploitation, architecture et durée de fonctionnement. Puissances configurées en marche et à l’arrêt dans Homey Energy. |
| [Homey Energy et note de l’appareil](settings-catalog/images/tuya/23-instellingen.jpg) | Puissances fixes en marche et à l’arrêt, exclusion de Homey Energy et champ de note. |

## Aurora I et II via Modbus

### Appareil, connexion et mesures

| Ouvrir la capture | Réglages visibles |
| --- | --- |
| [Appareil dans Homey](settings-catalog/images/aurora-i-ii/01-instellingen.jpg) | Nom, icône, indicateur d’état, action rapide et zone. |
| [Connexion Modbus](settings-catalog/images/aurora-i-ii/02-instellingen.jpg) | Adresse IP de la passerelle, port TCP et identifiant d’unité Modbus. Le port distinct du tableau de bord figure en bas. |
| [Adresse du tableau de bord et intervalles rapides](settings-catalog/images/aurora-i-ii/03-instellingen.jpg) | URL complète et port de la surveillance en direct, puis intervalles Modbus ultra-rapide et rapide. |
| [Intervalles de lecture, COP et puissance](settings-catalog/images/aurora-i-ii/04-instellingen.jpg) | Intervalles de lecture rapide, moyen et lent, calcul du COP et mesure interne de la puissance. |

### Régulation, bâtiment et météo

| Ouvrir la capture | Réglages visibles |
| --- | --- |
| [Activer la régulation adaptative](settings-catalog/images/aurora-i-ii/05-instellingen.jpg) | Mode de régulation et températures d’eau minimale et maximale recommandées. |
| [Courbe de chauffe utilisée pour les recommandations](settings-catalog/images/aurora-i-ii/06-instellingen.jpg) | Source des recommandations en mode positionnel, importation de la courbe et températures d’eau pour −15 °C et +15 °C à l’extérieur. |
| [Ajuster les régulations positionnelle et classique](settings-catalog/images/aurora-i-ii/07-instellingen.jpg) | Gain et temps d’intégration en mode positionnel. Kp, Ki et zone morte en mode classique. |
| [Ajuster le mode Coast](settings-catalog/images/aurora-i-ii/08-instellingen.jpg) | Activation, abaissement de la température, seuil de déclenchement, part de la recommandation et durée maximale. |
| [Pondérer le confort, l’efficacité et le coût](settings-catalog/images/aurora-i-ii/09-instellingen.jpg) | Poids du confort, de l’efficacité, du coût et du modèle du bâtiment dans la recommandation. |
| [Apprentissage du modèle du bâtiment](settings-catalog/images/aurora-i-ii/10-instellingen.jpg) | Activation, facteur d’oubli, type de bâtiment, émetteurs de chaleur et ballon tampon. |
| [Indicateurs du bâtiment et données d’apprentissage](settings-catalog/images/aurora-i-ii/11-instellingen.jpg) | Réinitialisation du modèle, apports internes de chaleur et seuil de confiance des indicateurs du bâtiment. |
| [Prévisions météo et optimisation des prix](settings-catalog/images/aurora-i-ii/12-instellingen.jpg) | Prévisions météo et localisation, activation de l’optimisation des prix et mode de calcul. |

### Prix de l’énergie, optimisation et diagnostic

| Ouvrir la capture | Réglages visibles |
| --- | --- |
| [Composition du prix de l’énergie](settings-catalog/images/aurora-i-ii/13-instellingen.jpg) | Frais de fourniture, taxe sur l’énergie, TVA et mode de détermination des seuils de prix. |
| [Seuils de prix et préchauffage](settings-catalog/images/aurora-i-ii/14-instellingen.jpg) | Quatre seuils de prix, hausse maximale de température pour le préchauffage et seuil d’alerte de coût. |
| [Plages tarifaires et alertes](settings-catalog/images/aurora-i-ii/15-instellingen.jpg) | Durée des plages, délai d’alerte, fenêtre d’analyse des prix et activation de l’optimisation du COP. |
| [Objectifs de COP et correction liée au vent](settings-catalog/images/aurora-i-ii/16-instellingen.jpg) | COP minimal, COP cible et stratégie. Activation de la correction liée au vent et ajustement maximal de la température. |
| [Panneaux solaires et niveau de journalisation](settings-catalog/images/aurora-i-ii/17-instellingen.jpg) | Puissance crête et facteur de rendement des panneaux, niveau de journalisation pour le diagnostic et exclusion de Homey Energy. |
| [Homey Energy et note de l’appareil](settings-catalog/images/aurora-i-ii/18-instellingen.jpg) | Exclusion de Homey Energy et champ de note en bas des réglages de l’appareil. |

## Aurora III via Modbus

### Appareil, connexion et mesures

| Ouvrir la capture | Réglages visibles |
| --- | --- |
| [Appareil dans Homey](settings-catalog/images/aurora-iii/01-instellingen.jpg) | Nom, icône, indicateur d’état, action rapide et zone. |
| [Connexion Modbus et délai d’attente TCP](settings-catalog/images/aurora-iii/02-instellingen.jpg) | Adresse IP de la passerelle, port TCP, identifiant d’unité Modbus et délai d’attente d’une réponse TCP. |
| [Adresse du tableau de bord et intervalle ultra-rapide](settings-catalog/images/aurora-iii/03-instellingen.jpg) | URL complète et port de la surveillance en direct. L’intervalle de lecture Modbus ultra-rapide figure en bas. |
| [Intervalles de lecture et COP](settings-catalog/images/aurora-iii/04-instellingen.jpg) | Lecture ultra-rapide adaptative, intervalles de lecture standard et activation du calcul du COP. |

### Régulation, bâtiment et météo

| Ouvrir la capture | Réglages visibles |
| --- | --- |
| [Mesure de puissance et régulation adaptative](settings-catalog/images/aurora-iii/05-instellingen.jpg) | Mesure interne de la puissance, activation et mode de la régulation adaptative, température d’eau minimale recommandée. |
| [Températures d’eau et courbe de chauffe de l’application](settings-catalog/images/aurora-iii/06-instellingen.jpg) | Limites de la température recommandée, source de la recommandation et températures d’eau pour −15 °C et +15 °C à l’extérieur. |
| [Ajuster les régulations positionnelle et classique](settings-catalog/images/aurora-iii/07-instellingen.jpg) | Gain et temps d’intégration en mode positionnel. Kp et Ki en mode classique. |
| [Zone morte et réglages du mode Coast](settings-catalog/images/aurora-iii/08-instellingen.jpg) | Zone morte, activation du mode Coast, abaissement de la température, seuil de déclenchement et part de la recommandation. |
| [Durée du mode Coast et pondération](settings-catalog/images/aurora-iii/09-instellingen.jpg) | Durée maximale du mode Coast et poids du confort, de l’efficacité et du coût. |
| [Apprentissage du modèle du bâtiment](settings-catalog/images/aurora-iii/10-instellingen.jpg) | Poids du modèle en mode classique, activation de l’apprentissage, facteur d’oubli, type de bâtiment et émetteurs. |
| [Ballon tampon, apports de chaleur et indicateurs du bâtiment](settings-catalog/images/aurora-iii/11-instellingen.jpg) | Ballon tampon, réinitialisation du modèle, apports internes de chaleur et activation des indicateurs du bâtiment. |
| [Indicateurs du bâtiment et prévisions météo](settings-catalog/images/aurora-iii/12-instellingen.jpg) | Seuil de confiance des indicateurs du bâtiment, prévisions météo et champs de localisation. |

### Prix de l’énergie, optimisation et diagnostic

| Ouvrir la capture | Réglages visibles |
| --- | --- |
| [Composition du prix de l’énergie](settings-catalog/images/aurora-iii/13-instellingen.jpg) | Activation de l’optimisation des prix, mode de calcul, frais de fourniture, taxe sur l’énergie et TVA. |
| [Seuils de prix bas et élevés](settings-catalog/images/aurora-iii/14-instellingen.jpg) | Mode de détermination et quatre seuils de prix. |
| [Préchauffage, coûts et plages tarifaires](settings-catalog/images/aurora-iii/15-instellingen.jpg) | Hausse maximale de température pour le préchauffage, alerte de coût, durée des plages, délai d’alerte et fenêtre d’analyse des prix. |
| [Optimisation et objectifs de COP](settings-catalog/images/aurora-iii/16-instellingen.jpg) | Activation de l’optimisation, COP minimal, COP cible et stratégie. |
| [Correction liée au vent et panneaux solaires](settings-catalog/images/aurora-iii/17-instellingen.jpg) | Correction liée au vent, ajustement maximal de la température, puissance crête et facteur de rendement des panneaux. |
| [Commande de zone expérimentale et journalisation](settings-catalog/images/aurora-iii/18-instellingen.jpg) | Mise en marche ou à l’arrêt par la zone, niveau de journalisation pour le diagnostic et exclusion de Homey Energy. |
| [Homey Energy et note de l’appareil](settings-catalog/images/aurora-iii/19-instellingen.jpg) | Exclusion de Homey Energy et champ de note en bas des réglages de l’appareil. |
