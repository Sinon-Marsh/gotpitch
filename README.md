# GotPitch

GotPitch es un entrenador de oído absoluto que enseña **una nota a la vez**: practicas tus notas ancla (las que ya reconoces) junto con una sola nota nueva, hasta dominarla.

## Qué hace (v0.1)

- **Aprender**: suena una nota de tu grupo de práctica (ancla + la nota en aprendizaje) y la tocas en el teclado. La nota nueva sale ~40 % de las veces; las ancla que fallas salen más seguido. Al acertar **18 de las últimas 20** de la nota nueva, pasa a ser ancla y eliges la siguiente. Si fallas, vuelve a sonar la nota correcta.
- **Cantar**: la app muestra un nombre de nota, la cantas **sin escucharla antes** y el micrófono toma la primera nota estable (medio segundo). Se compara en cualquier octava y se mide la desviación en cents. Después suena la referencia y puedes practicar con una aguja en vivo.
- **Progreso**: estado y precisión por nota, desviación media al cantar, últimos 14 días, confusiones frecuentes y notas desbloqueadas.
- **Ajustes**: estado de cada nota, timbre (piano, senoidal, órgano, cuerda o aleatorio), rango de octavas, La de referencia, notación Do-Re-Mi o C-D-E, ruido previo para borrar la memoria de la nota anterior, exportar e importar datos.

Notas ancla iniciales: Re, Mi, Fa, Sol, La, Si♭.

## Estructura

```
www/                 la app (HTML, CSS y JS sin compilar)
  index.html
  css/app.css
  js/app.js          interfaz y navegación
  js/audio.js        síntesis con Web Audio
  js/pitch.js        detección de tono (YIN) desde el micrófono
  js/store.js        estado, estadísticas y lógica de desbloqueo
  js/notes.js        nombres de notas y frecuencias
  manifest.webmanifest, sw.js, icons/
resources/icon.png   ícono de 1024 px para las tiendas
capacitor.config.json
.github/workflows/pages.yml
```

## Probar en local

```bash
npm run serve        # abre http://localhost:5173
```

El micrófono solo funciona en `localhost` o con HTTPS.

## Publicar en GitHub Pages

1. En el repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Cada push a `main` publica `www/` en `https://<usuario>.github.io/gotpitch/`.
3. En el celular, abre esa dirección y usa **Agregar a pantalla de inicio** (Safari en iPhone, Chrome en Android).

Cuando publiques cambios, sube `VERSION` en `www/sw.js` para que los teléfonos tomen los archivos nuevos.

## App de Android (APK)

Cada push a `main` compila la app en GitHub Actions (`.github/workflows/android.yml`) y publica `GotPitch.apk` en **Releases**. En el teléfono: abre la release más reciente, descarga `GotPitch.apk` y ábrelo; Android pedirá permitir la instalación desde el navegador la primera vez. La tipografía Sora va incluida, así que la app funciona sin conexión.

## Empaquetar para App Store y Play Store (Capacitor)

```bash
npm install
npm run cap:add:android     # crea android/
npm run cap:add:ios         # crea ios/  (requiere Mac con Xcode)
npm run cap:sync            # copia www/ a los proyectos nativos
npm run cap:android         # abre Android Studio
npm run cap:ios             # abre Xcode
```

**Permiso de micrófono** (después de `cap add`):

- iOS, `ios/App/App/Info.plist`:
  ```xml
  <key>NSMicrophoneUsageDescription</key>
  <string>Se usa para escuchar la nota que cantas y medir tu afinación.</string>
  ```
- Android, `android/app/src/main/AndroidManifest.xml`:
  ```xml
  <uses-permission android:name="android.permission.RECORD_AUDIO" />
  <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
  ```

**Íconos**: `npx @capacitor/assets generate` usa `resources/icon.png`.

**Cuentas necesarias**: Apple Developer Program (USD 99/año) y Google Play Console (pago único de USD 25).
