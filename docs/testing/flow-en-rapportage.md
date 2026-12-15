# Flows en rapportage op een Homey Pro controleren

Gebruik per driver een testapparaat en laat de flows een tijdlijnmelding maken.
Noteer de tijdzone van de Homey en de beginstand van de energiemeter.

1. Maak voor hetzelfde apparaat twee dagverbruikflows, bijvoorbeeld voor 1 en 2 kWh.
   Controleer bij elke grens welke melding binnenkomt en welke drempel het token
   bevat. Herstart de app na de eerste melding. De tweede flow moet die dag nog
   kunnen afgaan. Na lokale middernacht kunnen beide flows opnieuw afgaan.
2. Schakel prijsoptimalisatie in en kies twee bedragen in de dagkostenkaarten.
   Controleer dat elke melding één keer verschijnt zodra de dagkosten het eigen
   bedrag overschrijden. Vergelijk het kostentoken met de dagkosten op het apparaat.
3. Kies een totale mijlpaal boven de huidige meterstand. Controleer dat ook
   250 kWh selecteerbaar is. Bij het passeren komt één melding. Een herstart en
   volgende metingen boven dezelfde grens leveren geen tweede melding op.
4. Maak drie flows voor een COP-trendwissel. Kies verbeterend, verslechterend en
   elke wijziging. Vergelijk de meldingen en de richting in het token. Test de
   COP-trendvoorwaarde met alle drie de richtingen en met een bestaande flow.
5. Start met gebouwinzichten uit en schakel ze in zodra het gebouwmodel gegevens
   heeft. Controleer in het app-log de eerste evaluatie en de volgende evaluatie
   na 50 minuten. Geef via een flow een actuele windsnelheid door en controleer
   dezelfde sessie welke windsnelheid de windcorrectie gebruikt.
6. Laat de prestatierapportkaart het rapport opslaan. Controleer de melding om
   23.00 uur in de ingestelde tijdzone en vergelijk de dagtellers. Bij actieve
   Modbus-storingen moeten de omschrijvingen in het rapport staan.
