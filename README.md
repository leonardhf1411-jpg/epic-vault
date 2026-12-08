# 🎮 EpicVault — Tu App Personal de Juegos Gratis de Epic Games

App móvil instalable (**PWA**) 100% gratuita que consulta los juegos gratis de Epic Games Store en la nube mediante **GitHub Actions**, guarda un **historial permanente** en `data/games.json` y se aloja gratis en **GitHub Pages** (funciona incluso con tu PC apagada).

---

## ✨ Qué incluye

- **Gratis Hoy:** Portadas HD, precio original tachado, cuenta regresiva en vivo, enlace directo para reclamar en Epic Games y botón para marcarlo como **Reclamado ✓**.
- **Próximos:** Muestra los juegos confirmados y **Juegos Misteriosos** (como el evento de Navidad) con temporizador hasta que se desbloqueen.
- **Historial completo:** Archivo acumulativo que **nunca borra juegos pasados**. Incluye buscador, filtros (*Reclamados*, *Sin reclamar*, *Repetidos 2x+*, *Añadidos por mí*), filtro por año, orden por fecha/valor, notas personales, línea de tiempo de cuántas veces fue regalado cada juego y botón **"+ Registrar"** para añadir manualmente juegos antiguos de tu biblioteca.
- **Mi Bóveda (Estadísticas):** Total ahorrado en USD, progreso de tu colección, gráfica anual y respaldo/importación en JSON.
- **Modo offline e instalable:** Se instala en Android e iOS como una app nativa en tu pantalla de inicio.
- **Alertas push opcionales:** Si quieres, puede avisarte automáticamente al celular cuando salga un juego nuevo (vía **ntfy.sh**, **Telegram** o **WhatsApp CallMeBot**).

---

## 🚀 Cómo ponerla en la nube gratis (5 minutos)

### Paso 1: Subir el proyecto a GitHub
1. Crea una cuenta gratuita en [github.com](https://github.com) (si no tienes una).
2. Crea un nuevo repositorio público llamado, por ejemplo, `epic-vault`.
3. Sube todos los archivos de esta carpeta al repositorio (puedes arrastrarlos desde la web de GitHub o usar Git: `git init`, `git add .`, `git commit -m "init"`, `git push`).

### Paso 2: Activar el alojamiento gratis (GitHub Pages)
1. En tu repositorio de GitHub, ve a **Settings → Pages**.
2. En **Build and deployment → Source**, elige **Deploy from a branch**.
3. Selecciona la rama **`main`** y la carpeta **`/ (root)`**, luego haz clic en **Save**.
4. Tu app queda publicada en:
   `https://leonardhf1411-jpg.github.io/epic-vault/`

### Paso 3: Activar la actualización automática (GitHub Actions)
1. Ve a la pestaña **Actions** de tu repositorio y habilita los workflows si GitHub te lo pide.
2. Verifica en **Settings → Actions → General → Workflow permissions** que esté marcada la opción **Read and write permissions** (para que el bot pueda guardar el historial en `data/games.json`).
3. ¡Listo! Se ejecutará automáticamente **4 veces al día** (incluyendo 10 minutos después del cambio oficial de Epic Games a las 16:00 UTC). También puedes correrlo manualmente en **Actions → Sincronizar Juegos Gratis de Epic Games → Run workflow**.

---

## 📱 Instalar en tu celular

- **Android (APK nativa):** Descarga e instala directamente el APK desde [GitHub Releases](https://github.com/leonardhf1411-jpg/epic-vault/releases/latest/download/EpicVault.apk).
- **Android (Chrome PWA):** Abre la URL de tu GitHub Pages → pulsa el botón **Instalar** arriba a la derecha (o menú `⋮` → *Añadir a pantalla de inicio*).
- **iPhone (Safari):** Abre la URL → pulsa el botón **Compartir** (cuadrado con flecha hacia arriba) → *Añadir a pantalla de inicio*.

---

## 🔔 Activar notificaciones push al celular (Opcional)

Cuando **GitHub Actions** detecte un juego gratis nuevo, puede enviarte una notificación instantánea. Solo añade los secretos que prefieras en **Settings → Secrets and variables → Actions → New repository secret**:

### Opción recomendada (más fácil y 100% gratis): **ntfy.sh**
1. Instala la app gratis **ntfy** (Android / iOS).
2. Suscríbete a un tema privado inventado por ti (ej. `epic-juegos-mi-nombre-9482`).
3. En GitHub Secrets agrega:
   - `NTFY_TOPIC` = `epic-juegos-mi-nombre-9482`

### Alternativa: **WhatsApp (CallMeBot)**
1. Activa tu API Key gratuita en [callmebot.com/blog/free-api-whatsapp-messages](https://www.callmebot.com/blog/free-api-whatsapp-messages/).
2. En GitHub Secrets agrega:
   - `CALLMEBOT_PHONE` = tu número con código de país (ej. `+5215512345678`)
   - `CALLMEBOT_APIKEY` = tu clave de CallMeBot

### Alternativa: **Telegram**
1. Crea un bot con `@BotFather` y obtén tu `chat_id` con `@userinfobot`.
2. En GitHub Secrets agrega:
   - `TELEGRAM_BOT_TOKEN` = tu token
   - `TELEGRAM_CHAT_ID` = tu chat ID

---

## 💻 Probarlo ahora mismo en tu PC o celular (Wi-Fi local)

```bash
# Actualizar los juegos desde Epic Games manualmente
npm run sync

# Levantar el servidor local (abre la URL en tu PC o en tu celular por Wi-Fi)
npm run dev
```
