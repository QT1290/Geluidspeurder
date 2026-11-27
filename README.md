# Geluidspeurder

Een webapp waarmee je met de microfoon van je telefoon opspoort waar een geluid vandaan komt: een brom achter de koelkast, een piepende oplader, een zoemende trafo, de warmtepomp van de buren.

Ontstaan uit een concrete vraag: *"In de keuken klinkt een diep, constant hmmm. Komt het van achter de koelkast?"*

## Wat hij doet

**Live**
- Live spectrum en spectrogram (waterval) in een instelbaar bereik: *Brom* (20–400 Hz), *Algemeen* (50–4000 Hz) of *Fluittoon* (1–20 kHz)
- Vindt de sterkste toon tot op ongeveer 1,5 Hz nauwkeurig
- **Volg deze toon**: de meter toont alleen nog de sterkte van die ene frequentie, met piekwaarde en *warmer/kouder*. Loop rond en zoek waar het luidst is
- Meetpunten opslaan ("achter koelkast links", "stopcontact") en vergelijken in een ranglijst
- Duiding van de toon: veelvoud van de netfrequentie (elektrisch), lage motortoon, fluittoon van elektronica
- Scherm blijft aan tijdens het meten

**Opnames**
- Upload opnames van een dictafoon-app (m4a, wav, mp3, …). De app zoekt de toon die in alle opnames zit en rangschikt de plekken op hoeveel die toon boven het achtergrondgeluid uitsteekt

Alles draait lokaal in de browser. Er gaat geen geluid naar een server.

## Gebruiken

Open de GitHub Pages-link op je telefoon, tik op **Microfoon starten** en geef toestemming. Via *Delen → Zet op beginscherm* (iOS) of *App installeren* (Android/Chrome) staat hij als app op je telefoon.

De microfoon werkt alleen via `https` of `localhost`.

## Lokaal draaien

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

Geen build-stap en geen afhankelijkheden.

## Tests

```sh
node test/analysis.test.mjs
```

## Opbouw

| Bestand | Wat |
|---|---|
| `index.html` | Interface (Live, Opnames, Uitleg) |
| `app.js` | Microfoon, live meter, meetpunten, opname-vergelijking, tekenen |
| `analysis.js` | FFT, Welch-spectrum, piekzoeker, duiding. Zonder DOM, dus herbruikbaar en testbaar |
| `style.css` | Opmaak, licht en donker |
| `sw.js`, `manifest.webmanifest` | Installeerbaar en offline bruikbaar |

## Beperkingen

- Telefoonmicrofoons zijn weinig gevoelig onder ongeveer 50 Hz
- dB-waarden zijn relatief (niet geijkt). Vergelijk plekken met elkaar, niet met geluidsnormen
- Sommige telefoons passen ondanks de instellingen toch automatische versterking toe. Houd de telefoon steeds op dezelfde manier vast

## Ideeën voor later

- Meerdere tonen tegelijk volgen (grondtoon + harmonischen)
- Lange meting met grafiek over de tijd (wanneer slaat het aan en af?)
- Export van meetpunten als CSV
- Kalibratie met een referentiegeluid
