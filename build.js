const fs = require('fs');

const b64 = fs.readFileSync('public/logo_thumb_b64.txt', 'utf8').trim();

// Cargar metadatos dinámicos de versión oficial de la App TV desde version.json
let tvVersionName = '1.4.6';
let tvDownloadUrl = `https://aridamotec-cdn.aridamotec.workers.dev/apk/ARIDAMOTEC_TV_${tvVersionName}.apk`;

try {
  if (fs.existsSync('version.json')) {
    const vInfo = JSON.parse(fs.readFileSync('version.json', 'utf8'));
    if (vInfo.latestVersionName) tvVersionName = vInfo.latestVersionName;
    if (vInfo.downloadUrl) tvDownloadUrl = vInfo.downloadUrl;
  }
} catch (e) {
  console.warn('Aviso: no se pudo leer version.json en build.js:', e.message);
}

// 1. ELIMINACIÓN DE WEB VISITANTE: REDIRECCIÓN INSTANTÁNEA A WEB ADMIN
const redirectHtml = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="refresh" content="0; url=admin.html">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>ARIDAMOTEC | Panel de Administración</title>
  <meta name="description" content="ARIDAMOTEC: Panel de administración en la nube para gestionar APKs de Android TV, códigos Browsy y control remoto de dispositivos.">
  <meta property="og:title" content="ARIDAMOTEC | Panel de Administración">
  <meta property="og:description" content="ARIDAMOTEC: Panel de administración en la nube para gestionar APKs de Android TV, códigos Browsy y control remoto de dispositivos.">
  <meta property="og:image" content="https://aridamotec-cdn.aridamotec.workers.dev/og.jpg">
  <meta property="og:url" content="https://aridamotec-cdn.aridamotec.workers.dev/admin">
  <meta property="og:type" content="website">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="alternate icon" href="/favicon.png" type="image/png">
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
  <script>window.location.replace("admin.html" + window.location.hash);</script>
</head>
<body style="background:#05070e;color:#00e5ff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
  <h1 style="font-size:1.1rem;letter-spacing:0.5px;">Redirigiendo al Panel de Administración ARIDAMOTEC...</h1>
</body>
</html>`;

fs.writeFileSync('index.html', redirectHtml, 'utf8');
fs.writeFileSync('public/index.html', redirectHtml, 'utf8');

// Eliminar archivos obsoletos de modo invitado
if (fs.existsSync('invitado.html')) {
  fs.unlinkSync('invitado.html');
  console.log(' - invitado.html eliminado.');
}
if (fs.existsSync('gas/Index.html')) {
  fs.unlinkSync('gas/Index.html');
  console.log(' - gas/Index.html eliminado.');
}
console.log('Web Visitante eliminada exitosamente. index.html configurado como redirección a admin.html.');

function minifyCssSafe(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s*([{}:;,>~])\s*/g, '$1')
    .replace(/;}/g, '}')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// 2. COMPILAR PANEL DE ADMINISTRADOR
const adminTemplate = fs.readFileSync('template_admin.html', 'utf8');
let adminOutput = adminTemplate
  .split('{{LOGO_B64}}').join(b64)
  .split('{{TV_APP_VERSION}}').join(tvVersionName)
  .split('{{TV_APP_DOWNLOAD_URL}}').join(tvDownloadUrl);

// Minificar CSS inline de forma segura para mejorar PageSpeed Insights
adminOutput = adminOutput.replace(/<style>([\s\S]*?)<\/style>/g, (_, css) => '<style>' + minifyCssSafe(css) + '</style>');

fs.writeFileSync('admin.html', adminOutput, 'utf8');
fs.writeFileSync('gas/Admin.html', adminOutput, 'utf8');
fs.writeFileSync('public/admin.html', adminOutput, 'utf8');
console.log('\nPanel de Administrador generado (TV App v' + tvVersionName + '):');
console.log(' - admin.html (GitHub Pages):', adminOutput.length, 'bytes');
console.log(' - gas/Admin.html (Google Apps Script):', adminOutput.length, 'bytes');
console.log(' - public/admin.html (Servidor local):', adminOutput.length, 'bytes');
