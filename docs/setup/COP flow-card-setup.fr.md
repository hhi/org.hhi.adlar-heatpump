# Utiliser des mesures externes pour le calcul du COP

Le COP indique la quantité de chaleur fournie par rapport à l’électricité consommée. Un wattmètre dédié à la pompe à chaleur transmet sa puissance électrique actuelle à l’application. Le calcul du COP disponible dépend aussi du pilote et des autres mesures reçues.

## Connecter un wattmètre

1. Ajoutez le wattmètre à Homey. Vérifiez qu’il affiche la puissance actuelle en watts (W).
2. Créez un Flow. Dans **Quand**, choisissez la carte du wattmètre qui se déclenche lorsque la puissance change.
3. Dans **Alors**, sélectionnez votre pompe à chaleur et recherchez **puissance**. Choisissez la carte qui transmet la puissance en W pour le calcul du COP. Placez le tag de puissance de la carte Quand dans le champ de saisie et enregistrez le Flow.
4. Attendez une nouvelle mesure. Dans l’onglet **Live** du tableau de bord, vérifiez que le champ **Mesure de puissance externe** affiche la valeur.

## Autres mesures externes

| Mesure | Valeur à transmettre à la pompe à chaleur |
| --- | --- |
| Débit d’eau | Débit actuel en litres par minute (L/min). |
| Température extérieure | Température extérieure actuelle en degrés Celsius (°C). |

Lorsque la température extérieure reste stable, une carte de changement de température n’envoie aucune nouvelle valeur. Ajoutez un déclencheur horaire pour transmettre régulièrement la mesure actuelle, par exemple toutes les 15 minutes. Consultez [Température extérieure pour la régulation adaptative](guide/CONTROL_SETTINGS_GUIDE.fr.md#température-extérieure) pour choisir la source.

## Si une mesure manque

- Vérifiez que la source affiche une mesure actuelle et que le Flow est activé.
- Vérifiez que la carte Alors utilise la bonne pompe à chaleur et le bon tag. La carte de puissance attend des watts (W). Un compteur en kWh indique l’énergie consommée depuis le début du comptage.
- Si la mesure externe arrive et que le COP reste vide, vérifiez les mesures du débit d’eau et des températures de départ et de retour pendant le chauffage.

Le [guide des sources externes](guide/EXTERNAL_SOURCES_SETUP.nl.md) (en néerlandais) contient des exemples illustrés. Consultez le [catalogue des cartes Flow](guide/FLOW_CARDS_CATALOG.fr.md) pour trouver les cartes de votre pilote.
