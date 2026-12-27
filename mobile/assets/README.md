# Icona dell'app (sorgenti per `@capacitor/assets`)

Da qui `npm run generate:assets` (cioè `capacitor-assets generate --android`)
genera le icone Android (legacy + **adaptive**) dentro `android/app/src/main/res/`
**dopo** `npx cap add android`. In CI lo fa lo step "Generate app icon" del
workflow `mobile-android.yml`; in locale lancia `npm run generate:assets`.

## File (PNG quadrati 1024×1024)

`@capacitor/assets` per l'icona **adattiva** Android vuole **tre** sorgenti:

| File | Cosa | Note |
|---|---|---|
| `icon-only.png` | Il logo su sfondo (es. bianco), centrato | Icone "legacy"/tonde dei launcher più vecchi. Margine ~10–15%. |
| `icon-foreground.png` | Il logo (idealmente sfondo trasparente), centrato nel ~66% | Layer *foreground* dell'icona adattiva. |
| `icon-background.png` | Sfondo pieno (es. quadrato bianco) | Layer *background* dell'icona adattiva. **Obbligatorio**: senza, l'XML adattivo referenzia `@mipmap/ic_launcher_background` e la build (AAPT) fallisce con *"resource mipmap/ic_launcher_background not found"*. |

**Flusso istanza (CI):** basta caricare l'icona dal pannello **ELEFIX** (sezione
"App Android"). La CI la scarica in `icon-only.png` e **deriva automaticamente**
`icon-foreground.png` (copia) e `icon-background.png` (quadrato bianco, via
`sharp`), poi lancia `generate:assets`. Nessun file va messo qui a mano.

**Flusso locale:** metti i tre PNG sopra in questa cartella e lancia
`npm run generate:assets` (dopo `npx cap add android`). Se hai solo l'immagine su
sfondo bianco, copiala come `icon-only.png` e `icon-foreground.png` e crea un
`icon-background.png` bianco.

## Splash (`splash.png` / `splash-dark.png`, 2732×2732)

Lo splash **si genera sempre**, anche senza icona (PIG §26.8): lo shell parte
con `launchAutoHide: false` e senza splash l'avvio a freddo è una schermata
bianca finché il sito remoto non arriva. In CI lo produce lo step «Generate app
icon + splash»: fondo scuro `#17171c` (= fondo del pannello)
con il logo dell'istanza centrato se c'è, tinta unita altrimenti. In locale
metti qui i due PNG (o lascia che lo step di CI li faccia) prima di
`npm run generate:assets`.
