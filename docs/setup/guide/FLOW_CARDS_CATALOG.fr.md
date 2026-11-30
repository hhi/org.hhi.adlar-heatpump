# Catalogue des cartes Flow

[Nederlands](FLOW_CARDS_CATALOG.nl.md) · [English](FLOW_CARDS_CATALOG.en.md) · [Deutsch](FLOW_CARDS_CATALOG.de.md) · **Français**

[Guides utilisateur](../../README.fr.md) · [Référence des cartes Flow Adlar](FLOW_CARDS_REFERENCE.fr.md)

Choisissez votre pilote, puis **Quand** pour les déclencheurs, **Et** pour les conditions ou **Alors** pour les actions. Chaque carte renvoie à sa capture dans l’interface Homey en néerlandais.

[Catalogue HTML avec recherche (en néerlandais)](flow-catalog/index.html). Ouvrez le fichier HTML depuis une copie locale pour chercher par nom de carte ou identifiant de capability.

| Pilote | Quand | Et | Alors |
| --- | ---: | ---: | ---: |
| Intelligent Heat Pump (Tuya) | [124](flow-catalog/tuya.fr.md#quand) | [203](flow-catalog/tuya.fr.md#et) | [29](flow-catalog/tuya.fr.md#alors) |
| Aurora I/II Modbus | [198](flow-catalog/aurora-i-ii.fr.md#quand) | [262](flow-catalog/aurora-i-ii.fr.md#et) | [32](flow-catalog/aurora-i-ii.fr.md#alors) |
| Aurora III Modbus | [158](flow-catalog/aurora-iii.fr.md#quand) | [228](flow-catalog/aurora-iii.fr.md#et) | [27](flow-catalog/aurora-iii.fr.md#alors) |

## Exemples

**Quand** · Le dégivrage reste actif pendant une durée définie

![Le dégivrage reste actif pendant une durée définie](flow-catalog/images/als-ontdooien-actief.jpg)

**Et** · Comparer le nombre de cycles de dégivrage des 24 dernières heures

![Comparer le nombre de cycles de dégivrage des 24 dernières heures](flow-catalog/images/en-ontdooicycli.jpg)

**Alors** · Régler le mode de fonctionnement

![Régler le mode de fonctionnement](flow-catalog/images/dan-bedrijfsmodus.jpg)

## Origine et disponibilité

- Le catalogue contient 1 261 cartes relevées dans Homey pour les trois pilotes le 29 novembre 2026. Leur disponibilité varie selon la version de Homey et l’appareil.
- Les noms, descriptions et options des cartes Adlar proviennent des définitions de l’application utilisées pour ce catalogue. Les entrées Homey et Homey Logic proviennent des définitions du pilote et de Homey.
- **Homey Logic** compare un tag de l’appareil sélectionné. Pour **Cycles de dégivrage (24h)**, ce tag est `adlar_defrost_count_24h`.
- Le **filtre de visibilité** indique les capabilities requises pour afficher une carte Adlar. Un tiret indique qu’aucune correspondance n’a été établie.
