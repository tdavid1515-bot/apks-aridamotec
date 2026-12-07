# Guía de Arquitectura y Despliegue — Ecosistema Web Admin + App Android TV (Sin Datos Sensibles)

Esta guía resume la arquitectura, flujo de datos y pasos generales para replicar este ecosistema en otro sector o proyecto propio (catálogo de aplicaciones, portal web administrativo y aplicación Android TV), **sin incluir contraseñas, tokens ni credenciales privadas**.

---

## 1. Visión General de los 4 Componentes

1. **Repositorio y Releases (GitHub / Almacenamiento de Binarios)**
   - Aloja los archivos `.apk`, iconos (`/icons/*.png`), manifiestos (`catalog.json`, `version.json`) y la web estática compilada (`admin.html`, `public/admin.html`).
   - Cada APK oficial se publica en un *Release* (por ejemplo, tag `v1.0.0`).
2. **Backend Sin Servidor (Google Apps Script + Google Sheets)**
   - Funciona como base de datos en tiempo real (*Single Source of Truth*) usando hojas de cálculo de Google (`Catálogo`, `Dispositivos_MAC`, `Config`).
   - Expone una API JSON vía Web App (`doGet`) para:
     - Consultar el catálogo y metadatos (`action=guest`, `action=apks`).
     - Autenticar al administrador (`verifyAuth` con contraseña + 2FA TOTP y tokens temporales de sesión en `CacheService`).
     - Registrar y validar dispositivos por MAC (`action=checkMac`), guardar telemetría y apps instaladas (`action=reportInstalledApps`), y despachar órdenes remotas (`action=sendRemoteCommand`).
3. **Proxy / CDN Edge (Cloudflare Worker — Plan Gratuito)**
   - Enmascara las URLs del repositorio fuente y entrega las APKs a alta velocidad con caché Edge (`cf.cacheTtl`) y soporte de descarga por rangos (`Range`).
   - Sirve directamente el panel web (`/admin`, `/catalog.json`, `/version.json`, `/icons/*`, `/apk/*`).
4. **Aplicación Android TV (`minSdk` compatible con Android TV / TV Box)**
   - Interfaz optimizada para control remoto (DPAD), categorías, buscador, instalación vía `PackageInstaller` / `FileProvider` y código corto web.
   - Incluye servicio permanente en segundo plano (`ForegroundService` + `BootReceiver`) que consulta activación y órdenes remotas periódicamente.

---

## 2. Flujo de Datos en Producción

### A. Catálogo y Actualizaciones
1. Subes las APKs al Release del repositorio y ejecutas tu script de sincronización (`sync_catalog.js` o sincronización desde Web Admin) para generar `catalog.json` con nombre limpio, categoría, tamaño, descripción e icono.
2. Ejecutas `node build.js` para compilar `template_admin.html` en los archivos finales de producción (`admin.html`, `public/admin.html`, `gas/Admin.html`).
3. Subes los cambios a GitHub (`git push`) y a Google Apps Script (`clasp push` + `clasp deploy`).
4. La App Android consulta `/version.json` para auto-actualizarse y `/catalog.json` para mostrar el catálogo sin esperar tiempos de GAS.

### B. Activación por MAC y Asistencia Remota
1. Al abrir la app en un TV Box nuevo, `DeviceActivationManager` obtiene la MAC y consulta `?action=checkMac&mac=...` enviando modelo, almacenamiento libre/total y telemetría.
2. Si la MAC no existe en Google Sheets, el backend la crea automáticamente en estado **`PENDIENTE`**.
3. El administrador ve el equipo en **Web Admin → Dispositivos / MAC**, lo autoriza (`ACTIVO`), asigna vencimiento si aplica o envía órdenes remotas (`install`, `uninstall`, `clear_cache`, ajustes del sistema).
4. El `ForegroundService` del TV Box recibe la orden en su siguiente ciclo de sondeo y la ejecuta secuencialmente en segundo plano.

---

## 3. Pasos Generales para Replicarlo en Otro Sector

1. **Preparar Google Sheets y Apps Script:**
   - Crea una hoja de cálculo nueva y copia la estructura de `gas/Code.gs`.
   - Configura tus propias *Script Properties* en Apps Script (contraseña admin, secreto 2FA, credenciales propias — nunca dentro del código fuente).
   - Publica el Web App (`clasp deploy`) con acceso *"Cualquier usuario"*.
2. **Configurar Repositorio y CDN (Cloudflare Worker):**
   - Crea tu repositorio propio para binarios e iconos.
   - Despliega `cloudflare-worker/worker.js` apuntando a tu usuario/repositorio y a tu propia URL de Web App de Apps Script (`wrangler deploy`).
3. **Personalizar Web Admin:**
   - Ajusta marca, categorías, colores y textos en `template_admin.html` y `build.js`.
   - Compila con `node build.js` y verifica vistas de escritorio y móvil antes de subir a producción.
4. **Compilar la App Android:**
   - Cambia `applicationId` en `app/build.gradle`, nombre de la app, paquete, logo y tus propias URLs (CDN y backend).
   - Genera el APK firmado de `release` e inclúyelo en tu primer Release junto con `version.json`.

---

## 4. Buenas Prácticas de Seguridad y Mantenimiento
- **Nunca subir secretos al repositorio:** contraseñas, API keys, secretos 2FA y hashes deben vivir únicamente en *Script Properties* o variables de entorno (`wrangler secret`).
- **Separación de caché:** cachear binarios (`.apk`) e iconos en el CDN Edge, pero usar `cache: 'no-store'` para endpoints administrativos en vivo (`macList`, `checkMac`, `sendRemoteCommand`).
- **Cola secuencial:** despachar órdenes remotas una por una confirmando la finalización de la operación anterior antes de iniciar la siguiente.
