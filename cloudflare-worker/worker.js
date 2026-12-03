/**
 * CLOUDFLARE WORKER: ARIDAMOTEC SECURE EDGE CDN & PROXY
 * 
 * 100% Gratuito (Cloudflare Workers Free Plan: 100,000 peticiones/día).
 * 
 * Propósito:
 * 1. Enmascarar y ocultar totalmente el repositorio GitHub (tdavid1515-bot/apks-aridamotec).
 * 2. Ninguna URL, IP ni encabezado HTTP revelará jamás a GitHub.
 * 3. Cachear las APKs en los más de 300 centros de datos de Cloudflare para descargas a máxima velocidad.
 * 4. Streaming directo de archivos sin límites de tamaño.
 * 5. Soporte opcional para firmas / tokens anti-robo de enlaces.
 */

const CONFIG = {
  // Configuración privada interna (oculta en el servidor edge)
  GITHUB_OWNER: 'tdavid1515-bot',
  GITHUB_REPO: 'apks-aridamotec',
  RELEASE_TAG: 'v1.0.0',
  DEFAULT_BRANCH: 'main',
  
  // Nombre público y marca
  BRAND_NAME: 'ARIDAMOTEC CDN Gateway',
  SERVER_HEADER: 'Aridamotec-Edge-Vault/1.0',
  
  // URL de la API de Google Apps Script (Single Source of Truth para descripciones y metadatos editados en Web Admin)
  GAS_API_URL: 'https://script.google.com/macros/s/AKfycbx_z7mqkuftzUnC8a4cHRfuApHsoMoqQDT6kC85yDCeuf7H6YUw2gbehvU0jSdwOmKenA/exec',

  // Cache TTL en segundos (7 días para APKs inmutables)
  CACHE_TTL: 604800,
  
  // Token de seguridad opcional (dejar vacío si es público para clientes de la app)
  // Si se define un token, se requerirá ?auth=<TOKEN> en la URL
  OPTIONAL_ACCESS_TOKEN: ''
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    // Redirección permanente (301) de HTTP a HTTPS
    if (url.protocol === 'http:') {
      const httpsUrl = new URL(request.url);
      httpsUrl.protocol = 'https:';
      return Response.redirect(httpsUrl.toString(), 301);
    }

    // Manejar CORS para la Web Admin y Web Visitantes
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Range, Authorization',
          'Access-Control-Max-Age': '86400',
        }
      });
    }

    // Archivos estáticos de marca y privacidad (/og.jpg, /favicon.svg, /favicon.png, /apple-touch-icon.png, /robots.txt)
    const staticAssetMap = {
      '/og.jpg': { path: 'public/og.jpg', type: 'image/jpeg', cache: 'public, max-age=86400' },
      '/favicon.svg': { path: 'public/favicon.svg', type: 'image/svg+xml; charset=utf-8', cache: 'public, max-age=604800' },
      '/favicon.png': { path: 'public/favicon.png', type: 'image/png', cache: 'public, max-age=604800' },
      '/apple-touch-icon.png': { path: 'public/apple-touch-icon.png', type: 'image/png', cache: 'public, max-age=604800' },
      '/robots.txt': { path: 'public/robots.txt', type: 'text/plain; charset=utf-8', cache: 'public, max-age=3600' }
    };
    if (staticAssetMap[pathname]) {
      const asset = staticAssetMap[pathname];
      const rawAssetUrl = `https://raw.githubusercontent.com/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/${CONFIG.DEFAULT_BRANCH}/${asset.path}`;
      try {
        const assetRes = await fetch(rawAssetUrl, {
          headers: { 'User-Agent': 'Aridamotec-CDN/1.0' },
          cf: { cacheEverything: true, cacheTtl: 3600 }
        });
        if (assetRes.ok) {
          return new Response(assetRes.body, {
            status: 200,
            headers: {
              'Content-Type': asset.type,
              'Server': CONFIG.SERVER_HEADER,
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': asset.cache,
              'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
              'X-Content-Type-Options': 'nosniff'
            }
          });
        }
      } catch (e) {}
    }

    // Ruta de estado / Ping
    if (pathname === '/status' || pathname === '/health' || pathname === '/ping' || pathname === '/api') {
      return new Response(JSON.stringify({
        status: 'online',
        service: CONFIG.BRAND_NAME,
        version: '1.0.0',
        timestamp: new Date().toISOString()
      }, null, 2), {
        headers: {
          'Content-Type': 'application/json',
          'Server': CONFIG.SERVER_HEADER,
          'Access-Control-Allow-Origin': '*'
        }
      });
    }

    // Redirección definitiva: Eliminación de Web Visitante (El sistema opera exclusivamente con Web Admin y Android TV)
    // Ejemplo: / o /index.html o /catalogo o /cliente o /invitado.html
    if (pathname === '/' || pathname === '/index.html' || pathname === '/catalogo' || pathname === '/cliente' || pathname === '/invitado.html') {
      const hostBase = `${url.protocol}//${url.host}`;
      return Response.redirect(`${hostBase}/admin`, 302);
    }

    // Ruta Web Administrador / Panel de Control Maestro
    // Ejemplo: /admin o /admin.html o /panel
    if (pathname === '/admin' || pathname === '/admin.html' || pathname === '/panel') {
      return handleServeHtml(request, 'admin.html');
    }

    // Validar token de acceso si está configurado
    if (CONFIG.OPTIONAL_ACCESS_TOKEN) {
      const auth = url.searchParams.get('auth');
      if (auth !== CONFIG.OPTIONAL_ACCESS_TOKEN) {
        return new Response(JSON.stringify({ error: 'Acceso no autorizado' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json', 'Server': CONFIG.SERVER_HEADER }
        });
      }
    }

    // Ruta 1: Descarga directa de APK por nombre de archivo
    // Ejemplo: /apk/ARIDAMOTEC_TV_1.4.1.apk o /download/Projectivy_Launcher.apk
    if (pathname.startsWith('/apk/') || pathname.startsWith('/download/')) {
      const rawFileName = pathname.replace(/^\/(apk|download)\//, '').trim();
      const fileName = decodeURIComponent(rawFileName);

      if (!fileName) {
        return new Response(JSON.stringify({ error: 'Nombre de archivo no especificado' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      return handleApkDownload(request, fileName, ctx);
    }

    // Ruta 2: Consulta del catálogo sanitizado (sin enlaces de GitHub)
    // Ejemplo: /catalog o /catalog.json o /api/catalog
    if (pathname === '/catalog' || pathname === '/catalog.json' || pathname === '/api/catalog') {
      return handleSanitizedCatalog(request, url);
    }

    // Ruta 3: Consulta de la última versión de la TV App
    // Ejemplo: /version o /version.json
    if (pathname === '/version' || pathname === '/version.json') {
      return handleVersionCheck(request);
    }

    // Ruta 4: Consulta de Releases enmascarada (para sincronización de Web Admin)
    // Ejemplo: /releases o /api/releases
    if (pathname === '/releases' || pathname === '/api/releases') {
      return handleSanitizedReleases(request, url);
    }

    // Ruta 5: Iconos enmascarados
    // Ejemplo: /icons/ak47sports_v1_6.png
    if (pathname.startsWith('/icons/')) {
      const rawIconName = pathname.replace(/^\/icons\//, '').split('?')[0].trim();
      const iconName = decodeURIComponent(rawIconName);
      const candidates = [
        iconName,
        iconName.toLowerCase(),
        iconName.replace(/-/g, '_'),
        iconName.replace(/_/g, '-')
      ];
      const uniqueCandidates = Array.from(new Set(candidates));

      for (const cand of uniqueCandidates) {
        const iconUrl = `https://raw.githubusercontent.com/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/${CONFIG.DEFAULT_BRANCH}/icons/${encodeURIComponent(cand)}?cv=3`;
        try {
          let iconRes = await fetch(iconUrl, {
            headers: { 'User-Agent': 'Aridamotec-CDN-Client/1.1', 'Accept': '*/*' },
            cf: {
              cacheEverything: true,
              cacheTtlByStatus: { '200-299': 300, '404': 0, '500-599': 0 }
            }
          });
          if (!iconRes.ok) {
            // Reintento fresco sin caché por si el icono fue recién subido a GitHub
            iconRes = await fetch(`${iconUrl}?t=${Date.now()}`, {
              headers: { 'User-Agent': 'Aridamotec-CDN-Client/1.1', 'Accept': '*/*' },
              cf: { cacheTtl: 0, cacheEverything: false }
            });
          }
          if (iconRes.ok) {
            const cleanH = new Headers();
            cleanH.set('Content-Type', iconRes.headers.get('content-type') || 'image/png');
            const cl = iconRes.headers.get('content-length');
            if (cl) cleanH.set('Content-Length', cl);
            cleanH.set('Server', CONFIG.SERVER_HEADER);
            cleanH.set('Access-Control-Allow-Origin', '*');
            cleanH.set('Cache-Control', 'public, max-age=300');
            return new Response(iconRes.body, { status: 200, headers: cleanH });
          }
        } catch (e) {}
      }

      // Fallback de ultra-resiliencia en el Edge (Garantía Cero 404)
      const svg = generateEdgeSvgIcon(iconName);
      return new Response(svg, {
        status: 200,
        headers: {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Server': CONFIG.SERVER_HEADER,
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=60'
        }
      });
    }

    // 404 para cualquier otra ruta
    return new Response(JSON.stringify({ error: 'Recurso no encontrado' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json', 'Server': CONFIG.SERVER_HEADER }
    });
  }
};

/**
 * Descarga y streaming de APK enmascarado
 */
async function handleApkDownload(request, fileName, ctx) {
  const hostBase = `${new URL(request.url).protocol}//${new URL(request.url).host}`;
  const candidates = [fileName];
  if (fileName.includes(' ')) {
    candidates.push(fileName.replace(/ /g, '.'));
    candidates.push(fileName.replace(/ /g, '_'));
  }
  if (fileName.includes('.')) {
    candidates.push(fileName.replace(/\./g, ' ').replace(/ apk$/i, '.apk'));
  }

  let originResponse = null;
  let matchedName = fileName;

  // 1. Probar en releases por tag configurado (v1.0.0)
  for (const cand of candidates) {
    const rUrl = `https://github.com/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/releases/download/${CONFIG.RELEASE_TAG}/${encodeURIComponent(cand)}`;
    try {
      const res = await fetch(rUrl, {
        method: request.method,
        headers: { 'User-Agent': 'Aridamotec-CDN-Client/1.0', 'Accept': '*/*' },
        redirect: 'follow',
        cf: { cacheEverything: true, cacheTtl: CONFIG.CACHE_TTL }
      });
      if (res.ok) {
        originResponse = res;
        matchedName = cand;
        break;
      }
    } catch (e) {}
  }

  // 2. Probar en releases/latest
  if (!originResponse || !originResponse.ok) {
    for (const cand of candidates) {
      const latestUrl = `https://github.com/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/releases/latest/download/${encodeURIComponent(cand)}`;
      try {
        const res = await fetch(latestUrl, {
          method: request.method,
          headers: { 'User-Agent': 'Aridamotec-CDN-Client/1.0', 'Accept': '*/*' },
          redirect: 'follow',
          cf: { cacheEverything: true, cacheTtl: CONFIG.CACHE_TTL }
        });
        if (res.ok) {
          originResponse = res;
          matchedName = cand;
          break;
        }
      } catch (e) {}
    }
  }

  // 3. Fallback a rama principal raw
  if (!originResponse || !originResponse.ok) {
    for (const cand of candidates) {
      const rawUrl = `https://raw.githubusercontent.com/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/${CONFIG.DEFAULT_BRANCH}/${encodeURIComponent(cand)}`;
      try {
        const res = await fetch(rawUrl, {
          method: request.method,
          headers: { 'User-Agent': 'Aridamotec-CDN-Client/1.0', 'Accept': '*/*' },
          cf: { cacheEverything: true, cacheTtl: CONFIG.CACHE_TTL }
        });
        if (res.ok) {
          originResponse = res;
          matchedName = cand;
          break;
        }
      } catch (e) {}
    }
  }

  if (!originResponse || !originResponse.ok) {
    return new Response(JSON.stringify({
      error: 'Archivo APK no encontrado',
      file: fileName,
      status: originResponse ? originResponse.status : 404
    }), {
      status: originResponse ? originResponse.status : 404,
      headers: {
        'Content-Type': 'application/json',
        'Server': CONFIG.SERVER_HEADER
      }
    });
  }

  // Clonar y limpiar cabeceras de respuesta para eliminar CUALQUIER rastro de GitHub
  const cleanHeaders = new Headers();
  
  // Establecer cabeceras MIME y de descarga limpia
  cleanHeaders.set('Content-Type', 'application/vnd.android.package-archive');
  cleanHeaders.set('Content-Disposition', `attachment; filename="${fileName}"`);
  cleanHeaders.set('Server', CONFIG.SERVER_HEADER);
  cleanHeaders.set('Cache-Control', `public, max-age=${CONFIG.CACHE_TTL}, s-maxage=${CONFIG.CACHE_TTL}, immutable`);
  cleanHeaders.set('Access-Control-Allow-Origin', '*');

  // Conservar tamaño de contenido si existe
  const contentLength = originResponse.headers.get('content-length');
  if (contentLength) {
    cleanHeaders.set('Content-Length', contentLength);
  }

  // Conservar ETag o Last-Modified si están presentes
  const etag = originResponse.headers.get('etag');
  if (etag) cleanHeaders.set('ETag', etag);

  // Retornar stream directo de bytes (sin buffer intermedio, ultra rápido y sin límite de RAM)
  return new Response(originResponse.body, {
    status: originResponse.status,
    statusText: originResponse.statusText,
    headers: cleanHeaders
  });
}

// Caché en memoria perimetral para ultra-alta velocidad y resiliencia (TTL 10 segundos)
let edgeCatalogCache = {
  data: null,
  timestamp: 0
};

/**
 * Obtiene la lista de releases y assets desde GitHub API, con respaldo automático
 * al endpoint HTML expanded_assets cuando la IP compartida de Cloudflare alcanza el rate-limit de api.github.com.
 */
async function fetchGitHubReleasesReliable() {
  const originReleasesUrl = `https://api.github.com/repos/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/releases`;
  try {
    const res = await fetch(originReleasesUrl, {
      headers: {
        'User-Agent': 'Aridamotec-CDN/1.0',
        'Accept': 'application/vnd.github.v3+json'
      },
      cf: { cacheTtl: 0, cacheEverything: false }
    });
    if (res && res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) return data;
    }
  } catch (e) {
    console.warn('Aviso: GitHub API releases falló, usando fallback expanded_assets:', e);
  }

  // Fallback sin límite de rate-limit: expanded_assets HTML de GitHub Releases
  try {
    const expandedUrl = `https://github.com/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/releases/expanded_assets/${CONFIG.RELEASE_TAG}?t=${Date.now()}`;
    const resExp = await fetch(expandedUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Aridamotec-CDN/1.0)' },
      cf: { cacheTtl: 0, cacheEverything: false }
    });
    if (!resExp || !resExp.ok) return null;
    const html = await resExp.text();
    const assets = [];
    const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
    let liMatch;
    while ((liMatch = liRegex.exec(html)) !== null) {
      const block = liMatch[1];
      const hrefMatch = block.match(/href="\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/([^"]+)"/);
      if (!hrefMatch) continue;
      const name = decodeURIComponent(hrefMatch[1]).trim();
      if (!name) continue;

      let sizeBytes = 0;
      const sizeMatch = block.match(/>([\d.]+)\s*(Bytes|KB|MB|GB)<\/span>/i);
      if (sizeMatch) {
        const val = parseFloat(sizeMatch[1]);
        const unit = sizeMatch[2].toUpperCase();
        if (unit === 'GB') sizeBytes = Math.round(val * 1024 * 1024 * 1024);
        else if (unit === 'MB') sizeBytes = Math.round(val * 1024 * 1024);
        else if (unit === 'KB') sizeBytes = Math.round(val * 1024);
        else sizeBytes = Math.round(val);
      }

      const timeMatch = block.match(/datetime="([^"]+)"/);
      const updatedAt = timeMatch ? timeMatch[1] : new Date().toISOString();

      // Generar ID numérico determinista a partir del nombre para evitar colisiones
      let hash = 0;
      for (let i = 0; i < name.length; i++) {
        hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
      }
      assets.push({
        id: Math.abs(hash) + 100000000,
        name: name,
        size: sizeBytes,
        updated_at: updatedAt
      });
    }
    if (assets.length > 0) {
      return [{
        id: 1,
        tag_name: CONFIG.RELEASE_TAG,
        name: CONFIG.RELEASE_TAG,
        published_at: assets[0].updated_at,
        assets: assets
      }];
    }
  } catch (eExp) {
    console.warn('Error en fallback expanded_assets:', eExp);
  }
  return null;
}

/**
 * Retorna el catálogo sanitizado con URLs enmascaradas, sincronización en tiempo real
 * con Google Sheets (descripciones y categorías editadas en Web Admin) y GitHub Releases.
 */
async function handleSanitizedCatalog(request, currentUrl) {
  const hostBase = `${currentUrl.protocol}//${currentUrl.host}`;
  const now = Date.now();

  // Si la caché perimetral está fresca (menos de 30 segundos) y no se pide ?fresh=1, retornarla de inmediato (0ms de latencia)
  const forceFresh = currentUrl && currentUrl.searchParams && currentUrl.searchParams.get('fresh') === '1';
  if (!forceFresh && edgeCatalogCache.data && (now - edgeCatalogCache.timestamp < 30000)) {
    return new Response(JSON.stringify(edgeCatalogCache.data, null, 2), {
      headers: {
        'Content-Type': 'application/json',
        'Server': CONFIG.SERVER_HEADER,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0'
      }
    });
  }

  const originGasUrl = `${CONFIG.GAS_API_URL}?action=guest&_t=${now}`;
  const originCatalogUrl = `https://raw.githubusercontent.com/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/${CONFIG.DEFAULT_BRANCH}/catalog.json?t=${now}`;

  try {
    // Consultar GAS (Google Sheets SSOT), GitHub Releases (con fallback sin rate-limit) y catalog.json en paralelo
    const [resGas, releasesData, resCatalog] = await Promise.all([
      fetch(originGasUrl, {
        headers: { 'User-Agent': 'Aridamotec-CDN/1.0' },
        cf: { cacheTtl: 0, cacheEverything: false }
      }).catch(e => { console.warn('Aviso: GAS timeout o error:', e); return null; }),
      fetchGitHubReleasesReliable().catch(e => { console.warn('Aviso: Releases error:', e); return null; }),
      fetch(originCatalogUrl, {
        headers: { 'User-Agent': 'Aridamotec-CDN/1.0' },
        cf: { cacheTtl: 0, cacheEverything: false }
      }).catch(e => { console.warn('Aviso: Catalog fallback error:', e); return null; })
    ]);

    let baseItems = [];
    let gasCatalogWorked = false;

    // 1. Intentar primero con GAS (contiene las descripciones y categorías reales de Google Sheets)
    if (resGas && resGas.ok) {
      try {
        const gasData = await resGas.json();
        if (gasData && Array.isArray(gasData.catalog) && gasData.catalog.length > 0) {
          baseItems = gasData.catalog;
          gasCatalogWorked = true;
        }
      } catch (eGas) {
        console.warn('Error parseando JSON de GAS:', eGas);
      }
    }

    // 2. Respaldo a catalog.json si GAS no respondió o falló
    if (!gasCatalogWorked && resCatalog && resCatalog.ok) {
      try {
        const catData = await resCatalog.json();
        if (catData && Array.isArray(catData.catalog)) {
          baseItems = catData.catalog;
        }
      } catch (eCat) {
        console.warn('Error parseando catalog.json:', eCat);
      }
    }

    // 3. Crear mapa base indexado por nombre de archivo minúscula
    const catalogMap = new Map();
    for (const item of baseItems) {
      if (!item || !item.fileName) continue;
      const lower = String(item.fileName).trim().toLowerCase();
      const cleanItem = { ...item };

      // Enmascarar URLs de descarga y de iconos a través de este CDN
      const directUrl = `${hostBase}/apk/${encodeURIComponent(cleanItem.fileName)}`;
      cleanItem.downloadUrl = directUrl;
      cleanItem.directUrl = directUrl;
      cleanItem.directDownloadUrl = directUrl;

      const rawIcon = cleanItem.iconUrl || cleanItem.icon || '';
      if (rawIcon && String(rawIcon).includes('github')) {
        const parts = String(rawIcon).split('/');
        cleanItem.iconUrl = `${hostBase}/icons/${parts[parts.length - 1]}`;
        if (cleanItem.icon) cleanItem.icon = cleanItem.iconUrl;
      } else if (!cleanItem.iconUrl) {
        const iconName = lower.replace(/\.(apk|xapk)$/i, '').replace(/[^a-z0-9_]/g, '_') + '.png';
        cleanItem.iconUrl = `${hostBase}/icons/${iconName}`;
      }
      if (cleanItem.iconUrl && !String(cleanItem.iconUrl).includes('?')) {
        cleanItem.iconUrl = `${cleanItem.iconUrl}?v=3`;
        if (cleanItem.icon) cleanItem.icon = cleanItem.iconUrl;
      }

      catalogMap.set(lower, cleanItem);
    }

    // 4. Sincronización en vivo contra GitHub Releases (SSOT de archivos binarios reales)
    let liveReleaseSet = new Set();
    if (releasesData && Array.isArray(releasesData) && releasesData.length > 0) {
      try {
        const releaseList = releasesData;
        for (const rel of releaseList) {
          if (rel && Array.isArray(rel.assets)) {
            for (const a of rel.assets) {
              const fname = (a.name || '').trim();
              const lower = fname.toLowerCase();
              if ((lower.endsWith('.apk') || lower.endsWith('.xapk')) && !lower.startsWith('aridamotec_tv')) {
                liveReleaseSet.add(lower);

                if (!catalogMap.has(lower)) {
                  // Nueva APK en Releases que aún no estaba en el catálogo: incorporarla de inmediato
                  const cleanName = fname.replace(/\.(apk|xapk)$/i, '').replace(/[-_.]+/g, ' ').replace(/\b(v?\d+(\.\d+)+)\b/gi, '').trim() || fname;
                  const directUrl = `${hostBase}/apk/${encodeURIComponent(fname)}`;
                  const iconName = lower.replace(/\.(apk|xapk)$/i, '').replace(/[^a-z0-9_]/g, '_') + '.png';
                  catalogMap.set(lower, {
                    id: String(a.id || Date.now()),
                    cleanName: cleanName,
                    fileName: fname,
                    iconUrl: `${hostBase}/icons/${iconName}`,
                    downloadUrl: directUrl,
                    directUrl: directUrl,
                    directDownloadUrl: directUrl,
                    size: a.size || 0,
                    sizeFormatted: a.size ? (a.size / 1048576).toFixed(1) + ' MB' : '0 MB',
                    status: 'active',
                    createdAt: a.updated_at || new Date().toISOString(),
                    aiDescription: `${cleanName}: Aplicación oficial disponible en catálogo.`,
                    category: '🎮 Juegos',
                    author: 'Oficial'
                  });
                } else {
                  // Actualizar tamaño exacto de bytes desde GitHub Releases
                  const existing = catalogMap.get(lower);
                  if (a.size) {
                    existing.size = a.size;
                    existing.sizeFormatted = (a.size / 1048576).toFixed(1) + ' MB';
                  }
                  if (a.updated_at && !existing.createdAt) {
                    existing.createdAt = a.updated_at;
                  }
                }
              }
            }
          }
        }

        // Si tenemos un set confiable de releases en vivo, excluir las APKs que fueron borradas de GitHub Releases
        if (liveReleaseSet.size > 0) {
          for (const [key] of catalogMap) {
            if (!liveReleaseSet.has(key)) {
              catalogMap.delete(key);
            }
          }
        }
      } catch (eRel) {
        console.warn('Error fusionando releases en catálogo edge:', eRel);
      }
    }

    const finalCatalog = Array.from(catalogMap.values());
    if (finalCatalog.length === 0 && edgeCatalogCache.data) {
      return new Response(JSON.stringify(edgeCatalogCache.data, null, 2), {
        headers: {
          'Content-Type': 'application/json',
          'Server': CONFIG.SERVER_HEADER,
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0'
        }
      });
    }

    const finalData = {
      success: true,
      count: finalCatalog.length,
      total: finalCatalog.length,
      catalog: finalCatalog
    };

    // Actualizar caché perimetral fresca
    edgeCatalogCache = {
      data: finalData,
      timestamp: Date.now()
    };

    return new Response(JSON.stringify(finalData, null, 2), {
      headers: {
        'Content-Type': 'application/json',
        'Server': CONFIG.SERVER_HEADER,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0'
      }
    });
  } catch (err) {
    if (edgeCatalogCache.data) {
      return new Response(JSON.stringify(edgeCatalogCache.data, null, 2), {
        headers: {
          'Content-Type': 'application/json',
          'Server': CONFIG.SERVER_HEADER,
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0'
        }
      });
    }
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
}

/**
 * Consulta de versión sanitizada
 */
async function handleVersionCheck(request) {
  const originVersionUrl = `https://raw.githubusercontent.com/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/${CONFIG.DEFAULT_BRANCH || 'main'}/version.json?t=${Date.now()}`;
  
  try {
    const res = await fetch(originVersionUrl, {
      headers: { 'User-Agent': 'Aridamotec-CDN/1.0' },
      cf: { cacheTtl: 0, cacheEverything: false }
    });

    if (!res.ok) {
      return new Response(JSON.stringify({ error: 'Error verificando versión' }), { status: 502 });
    }

    const data = await res.json();
    const hostBase = `${new URL(request.url).protocol}//${new URL(request.url).host}`;
    if (data.downloadUrl) {
      const parts = data.downloadUrl.split('/');
      const apkName = parts[parts.length - 1];
      data.downloadUrl = `${hostBase}/apk/${apkName}`;
    }

    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        'Content-Type': 'application/json',
        'Server': CONFIG.SERVER_HEADER,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0'
      }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
}

/**
 * Consulta de releases sanitizada (elimina URLs de GitHub para sincronización en Web Admin)
 * Sincronización en tiempo real directo con GitHub Releases API
 */
async function handleSanitizedReleases(request, currentUrl) {
  try {
    const releases = await fetchGitHubReleasesReliable();

    if (!releases) {
      return new Response(JSON.stringify({ error: 'Error consultando releases' }), { status: 502 });
    }

    const hostBase = `${currentUrl.protocol}//${currentUrl.host}`;

    const sanitized = (Array.isArray(releases) ? releases : [releases]).map(rel => {
      const cleanRel = {
        id: rel.id,
        tag_name: rel.tag_name,
        name: rel.name,
        published_at: rel.published_at,
        assets: (rel.assets || []).map(a => ({
          id: a.id,
          name: a.name,
          size: a.size,
          updated_at: a.updated_at,
          browser_download_url: `${hostBase}/apk/${encodeURIComponent(a.name)}`
        }))
      };
      return cleanRel;
    });

    return new Response(JSON.stringify(sanitized, null, 2), {
      headers: {
        'Content-Type': 'application/json',
        'Server': CONFIG.SERVER_HEADER,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0'
      }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
}

/**
 * Sirve páginas web HTML completas directamente desde el CDN Gateway de Cloudflare
 */
async function handleServeHtml(request, filename) {
  const originHtmlUrl = `https://raw.githubusercontent.com/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/${CONFIG.DEFAULT_BRANCH}/${filename}?t=${Date.now()}`;
  try {
    const res = await fetch(originHtmlUrl, {
      headers: {
        'User-Agent': 'Aridamotec-CDN/1.0',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache'
      },
      cf: {
        cacheTtl: 0,
        cacheEverything: false
      }
    });
    if (!res.ok) {
      return new Response('Error cargando página web desde origen', { status: 502 });
    }
    const html = await res.text();
    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Server': CONFIG.SERVER_HEADER,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
        'Pragma': 'no-cache',
        'Expires': '0',
        'Clear-Site-Data': '"cache"',
        'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN',
        'Referrer-Policy': 'strict-origin-when-cross-origin'
      }
    });
  } catch (e) {
    return new Response('Error interno al servir página: ' + e.message, { status: 500 });
  }
}

/**
 * Generador ultra-resiliente de iconos vectoriales SVG en el Edge
 * Garantiza que jamás un dispositivo o cliente reciba un HTTP 404 para un icono
 */
function generateEdgeSvgIcon(iconName) {
  const clean = (iconName || 'App').replace(/\.(png|webp|svg|jpg)$/i, '').replace(/[-_.]+/g, ' ').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  const initials = (words.slice(0, 3).map(w => w[0].toUpperCase()).join('')) || 'APK';
  const title = clean.length > 18 ? clean.substring(0, 18) + '...' : clean;
  
  let hash = 0;
  for (let i = 0; i < clean.length; i++) hash = clean.charCodeAt(i) + ((hash << 5) - hash);
  const hues = [210, 340, 260, 150, 35, 180, 280, 20];
  const hue = hues[Math.abs(hash) % hues.length];
  
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="hsl(${hue}, 85%, 35%)" />
        <stop offset="100%" stop-color="hsl(${hue}, 95%, 15%)" />
      </linearGradient>
      <filter id="shadow" x="-10%" y="-10%" width="120%" height="120%">
        <feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000" flood-opacity="0.4"/>
      </filter>
    </defs>
    <rect width="512" height="512" rx="96" fill="url(#bg)"/>
    <rect x="8" y="8" width="496" height="496" rx="88" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="4"/>
    <circle cx="256" cy="210" r="115" fill="rgba(255,255,255,0.06)"/>
    <text x="256" y="255" font-family="system-ui, -apple-system, Roboto, sans-serif" font-weight="900" font-size="115" fill="#FFFFFF" text-anchor="middle" filter="url(#shadow)" letter-spacing="2">${initials}</text>
    <text x="256" y="420" font-family="system-ui, -apple-system, Roboto, sans-serif" font-weight="700" font-size="28" fill="rgba(255,255,255,0.85)" text-anchor="middle" text-transform="capitalize">${title}</text>
  </svg>`;
}
