# Guides utilisateur de la pompe à chaleur Adlar

[Nederlands](README.nl.md) · [English](README.en.md) · [Deutsch](README.de.md) · **Français** · [Tous les guides par langue](TRANSLATIONS.md)

## Commencez par votre pilote

Cette application prend en charge trois pilotes. Choisissez les instructions adaptées à votre modèle et à votre connexion. Tuya et Modbus nécessitent des informations d'appairage différentes.

| Pilote | Installation | Port par défaut du tableau de bord |
| --- | --- | --- |
| Aurora I/II via Tuya | [Clé locale et informations de l'appareil](setup/Tuya_LocalKey_Homey_Guide_FR.pdf), [version du protocole](setup/PROTOCOL_VERSION_GUIDE.fr.md) | `8092` |
| Aurora I/II via Modbus | [RS485 et passerelle Modbus TCP](setup/modbus-elfin-ew11-setup.md) (néerlandais), suivre les réglages Aurora I/II | `8090` |
| Aurora III via Modbus | [RS485 et passerelle Modbus TCP](setup/modbus-elfin-ew11-setup.md) (néerlandais), suivre les réglages Aurora III | `8091` |

## Associer la pompe à chaleur et vérifier la connexion

1. **Installez l’application** depuis le [Homey App Store](https://homey.app/a/org.hhi.adlar-heatpump).
2. **Préparez la connexion.** Suivez le guide d’installation de votre pilote. Pour Tuya, relevez l’identifiant de l’appareil, la clé locale, l’adresse IP locale et la version du protocole. Pour Modbus, raccordez la passerelle et relevez son adresse IP, le port TCP et l’identifiant d’unité Modbus.
3. **Ajoutez la pompe à chaleur dans Homey.** Dans **Appareils**, ajoutez un appareil, choisissez votre pilote et saisissez les informations d’appairage.
4. **Vérifiez la connexion.** Ouvrez l’appareil et vérifiez que des mesures s’affichent, par exemple la température de l’eau ou de l’air extérieur. Au besoin, consultez le [dépannage Tuya](setup/USER_QUICK_FIX.fr.md) ou le [diagnostic Modbus](setup/MODBUS_DASHBOARD_GUIDE.fr.md).
5. **Ouvrez le tableau de bord.** Cliquez sur la roue dentée et copiez l’URL complète du champ **Adresse de la surveillance en direct**, port inclus. Ouvrez-la dans un navigateur sur votre réseau domestique. Pour changer de port, modifiez **Port de la surveillance en direct**, enregistrez et copiez l’URL mise à jour.
6. **Ajoutez des données externes si nécessaire.** Le [guide de configuration des sources externes](setup/guide/EXTERNAL_SOURCES_SETUP.nl.md) (en néerlandais) présente des exemples avec un wattmètre, des données météo ou des tarifs d’électricité pour Tuya et Aurora I/II Modbus.

## Trouvez le bon guide

| Votre question | Documentation |
| --- | --- |
| Réglages de l’appareil | [Captures des réglages par pilote](setup/guide/SETTINGS_CATALOG.fr.md) · [Guide de configuration](setup/advanced-settings/CONFIGURATION_GUIDE.fr.md) |
| Tableau de bord local | [Catalogue des tableaux de bord par pilote](setup/guide/DASHBOARD_CATALOG.nl.md) (néerlandais) · [Guide des tableaux de bord Modbus](setup/MODBUS_DASHBOARD_GUIDE.fr.md) |
| Cartes Flow Homey | [Catalogue des cartes par pilote](setup/guide/FLOW_CARDS_CATALOG.fr.md) · [Référence des cartes Adlar](setup/guide/FLOW_CARDS_REFERENCE.fr.md) · [Guide des Flows](setup/guide/FLOW_CARDS_GUIDE.fr.md) · [cartes Flow avancées](setup/advanced-control/ADVANCED_FLOWCARDS_GUIDE.fr.md) |
| Connecter des sources externes | [Configuration et exemples de Flows pour Tuya et Aurora I/II Modbus](setup/guide/EXTERNAL_SOURCES_SETUP.nl.md) (néerlandais) |
| Courbes de chauffe et régulation adaptative | [Choisir le mode de régulation et la courbe de chauffe](setup/guide/CONTROL_SETTINGS_GUIDE.fr.md) · [Fonctions avancées](setup/advanced-control/Advanced_Features_Intro.fr.md), [présentation de la régulation](ADAPTIVE_CONTROL_OVERVIEW.fr.md), [guide pratique](setup/guide/ADAPTIVE_CONTROL_GUIDE.fr.md) |
| COP, SCOP et analyse du bâtiment | [Configurer le COP](setup/COP%20flow-card-setup.fr.md), [méthodes de calcul](COP%20calculation/), [modèle du bâtiment](BUILDINGMODEL_INSIGHTS_OVERVIEW.fr.md), [utiliser les analyses du bâtiment](setup/guide/BUILDING_INSIGHTS_GUIDE.fr.md) |
| Problèmes ou migration | [Dépannage Tuya](setup/USER_QUICK_FIX.fr.md), [Diagnostic Modbus](setup/MODBUS_DASHBOARD_GUIDE.fr.md), [migration Aurora III](setup/MIGRATION_AURORA3.fr.md) |

Le catalogue montre les cartes qui s’affichent dans Homey pour votre pilote. La référence détaille les arguments et les tags des cartes fournies par l’application.
