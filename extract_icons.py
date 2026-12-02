import os
import sys
import json
import urllib.request
import subprocess
import re
import zipfile
import io
import shutil
import time
import glob
from PIL import Image, ImageDraw, ImageFont

OUTPUT_DIRS = [
    os.path.join("icons"),
    os.path.join("app", "src", "main", "assets", "icons")
]
METADATA_FILE = os.path.join("app", "src", "main", "assets", "apk_metadata.json")
TEMP_DIR = os.path.join("build", "temp_icons")

for d in OUTPUT_DIRS:
    os.makedirs(d, exist_ok=True)
os.makedirs(TEMP_DIR, exist_ok=True)

def find_aapt():
    """Busca dinámicamente el ejecutable aapt en Windows y Linux (GitHub Actions)"""
    search_patterns = [
        r"C:\Users\Windows 10\AppData\Local\Android\Sdk\build-tools\*\aapt.exe",
        r"C:\Android\build-tools\*\aapt.exe",
        "/usr/local/lib/android/sdk/build-tools/*/aapt",
        "/opt/hostedtoolcache/android/build-tools/*/aapt",
        "/opt/android-sdk/build-tools/*/aapt"
    ]
    for p in search_patterns:
        matches = sorted(glob.glob(p), reverse=True)
        if matches:
            return matches[0]

    android_home = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    if android_home:
        bt = os.path.join(android_home, "build-tools")
        if os.path.exists(bt):
            for v in sorted(os.listdir(bt), reverse=True):
                exe = os.path.join(bt, v, "aapt.exe" if os.name == 'nt' else "aapt")
                if os.path.exists(exe):
                    return exe

    which_aapt = shutil.which("aapt.exe" if os.name == 'nt' else "aapt")
    if which_aapt:
        return which_aapt

    return None

AAPT_EXE = find_aapt()
AAPT2_EXE = None
if AAPT_EXE:
    print(f"🔧 AAPT Tool detectado: {AAPT_EXE}")
    cand2 = os.path.join(os.path.dirname(AAPT_EXE), "aapt2.exe" if os.name == 'nt' else "aapt2")
    if os.path.exists(cand2):
        AAPT2_EXE = cand2
    else:
        AAPT2_EXE = shutil.which("aapt2.exe" if os.name == 'nt' else "aapt2")
else:
    print("⚠️ AAPT Tool no encontrado en el sistema. Se usará el motor nativo de inspección Zip.")

def parse_hex_color(hex_str):
    h = hex_str.strip().lstrip('#')
    if len(h) == 8:
        a, r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), int(h[6:8], 16)
        return (r, g, b, a)
    if len(h) == 6:
        r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
        return (r, g, b, 255)
    return (11, 17, 32, 255)

def compose_adaptive_icon_via_aapt2(apk_path, xml_paths, zf, namelist):
    """Compone un Adaptive Icon XML aunque sus capas estén ofuscadas sin extensión (AndResGuard/MT_Bin)."""
    if not AAPT2_EXE:
        return None
    xml_list = [p for p in xml_paths if p and p.endswith('.xml') and p in namelist]
    if not xml_list:
        return None
    try:
        res_dump = subprocess.run([AAPT2_EXE, "dump", "resources", apk_path], capture_output=True, text=True, encoding="utf-8", errors="ignore").stdout
    except Exception:
        return None

    for xml_p in xml_list:
        try:
            tree = subprocess.run([AAPT2_EXE, "dump", "xmltree", apk_path, "--file", xml_p], capture_output=True, text=True, encoding="utf-8", errors="ignore").stdout
            if "adaptive-icon" not in tree:
                continue
            bg_m = re.search(r"E:\s*background[\s\S]*?drawable[^=]*=@(0x[0-9a-fA-F]+)", tree)
            fg_m = re.search(r"E:\s*foreground[\s\S]*?drawable[^=]*=@(0x[0-9a-fA-F]+)", tree)
            if not fg_m:
                continue

            def resolve_res_entries(res_id):
                blk_m = re.search(rf"resource\s+{re.escape(res_id)}\s+[^\r\n]+([\s\S]*?)(?=\n\s*resource\s+0x|\Z)", res_dump, re.I)
                if not blk_m:
                    return None, []
                blk = blk_m.group(1)
                col_m = re.search(r"\(\)\s*(#[0-9a-fA-F]{6,8})", blk)
                files = re.findall(r"\(file\)\s+([^\s\r\n]+)", blk)
                return (col_m.group(1) if col_m else None), files

            bg_col, bg_files = resolve_res_entries(bg_m.group(1)) if bg_m else (None, [])
            _fg_col, fg_files = resolve_res_entries(fg_m.group(1))

            # Elegir la capa foreground de mayor resolución (soportando archivos sin extensión)
            best_fg_im = None
            best_fg_area = 0
            for fp in fg_files:
                if fp in namelist and not fp.lower().endswith('.xml'):
                    try:
                        im = Image.open(io.BytesIO(zf.read(fp))).convert('RGBA')
                        if im.width * im.height > best_fg_area:
                            best_fg_area = im.width * im.height
                            best_fg_im = im
                    except Exception:
                        pass
            if not best_fg_im:
                continue

            # Construir fondo (imagen o color sólido)
            canvas = Image.new('RGBA', (512, 512), parse_hex_color(bg_col) if bg_col else (11, 17, 32, 255))
            best_bg_im = None
            best_bg_area = 0
            for bp in bg_files:
                if bp in namelist and not bp.lower().endswith('.xml'):
                    try:
                        im = Image.open(io.BytesIO(zf.read(bp))).convert('RGBA')
                        if im.width * im.height > best_bg_area:
                            best_bg_area = im.width * im.height
                            best_bg_im = im
                    except Exception:
                        pass
            if best_bg_im:
                canvas = best_bg_im.resize((512, 512), Image.Resampling.LANCZOS)

            # Recortar margen estándar de Adaptive Icon (72/108 -> ~14% por lado) para que el logo llene bien
            margin = int(best_fg_im.width * 0.12)
            if best_fg_im.width > 64 and margin > 0:
                best_fg_im = best_fg_im.crop((margin, margin, best_fg_im.width - margin, best_fg_im.height - margin))
            fg_resized = best_fg_im.resize((512, 512), Image.Resampling.LANCZOS)
            canvas.alpha_composite(fg_resized)
            return canvas
        except Exception:
            pass
    return None

def sanitize_name(filename):
    clean = re.sub(r'\.(apk|xapk)$', '', filename, flags=re.I)
    clean = re.sub(r'[^a-zA-Z0-9_]', '_', clean).lower()
    clean = re.sub(r'_+', '_', clean).strip('_')
    return clean

def get_base_family(sanitized_name):
    """Extrae el nombre base de la aplicación eliminando versiones y sufijos para buscar alias"""
    base = re.sub(r'_(v?\d+[\d_]*).*$', '', sanitized_name)
    base = re.sub(r'_(mod|vip|fix|all|pro|premium|ultra|fczx|tele|universal|flow).*$', '', base)
    return base.strip('_')

def download_file_resilient(url, dest_path, max_retries=3, timeout_seconds=180):
    """Descarga por streaming en bloques con timeout ampliado y reintentos automáticos"""
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    }
    for attempt in range(1, max_retries + 1):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout_seconds) as response, open(dest_path, 'wb') as out_f:
                shutil.copyfileobj(response, out_f, length=64 * 1024)
            if os.path.exists(dest_path) and os.path.getsize(dest_path) > 1024:
                return True
        except Exception as e:
            print(f"   [Intento {attempt}/{max_retries}] Error descargando {url}: {e}")
            time.sleep(2)
    return False

def generate_branded_fallback_icon(clean_name, category, target_png_path):
    """Generador prémium de icono de emergencia (Pillow) para garantizar 100% de disponibilidad"""
    try:
        img = Image.new('RGBA', (512, 512), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)

        colors = {
            'Deportes': ((0, 140, 255), (0, 70, 180)),
            'Películas': ((229, 9, 20), (140, 10, 15)),
            'Cine': ((229, 9, 20), (140, 10, 15)),
            'Series': ((229, 9, 20), (140, 10, 15)),
            'TV': ((124, 77, 255), (74, 20, 140)),
            'Música': ((255, 64, 129), (194, 24, 91)),
            'Juegos': ((255, 171, 0), (255, 111, 0)),
            'Utilitarios': ((0, 200, 83), (0, 120, 50))
        }
        c_start, c_end = ((40, 44, 52), (18, 20, 24))
        for k, v in colors.items():
            if k.lower() in (category or '').lower():
                c_start, c_end = v
                break

        # Gradiente vertical
        for y in range(512):
            ratio = y / 512.0
            r = int(c_start[0] * (1 - ratio) + c_end[0] * ratio)
            g = int(c_start[1] * (1 - ratio) + c_end[1] * ratio)
            b = int(c_start[2] * (1 - ratio) + c_end[2] * ratio)
            draw.line([(0, y), (512, y)], fill=(r, g, b, 255))

        # Máscara de esquinas redondeadas modernas (squircle)
        mask = Image.new('L', (512, 512), 0)
        mask_draw = ImageDraw.Draw(mask)
        mask_draw.rounded_rectangle([(0, 0), (512, 512)], radius=100, fill=255)
        img.putalpha(mask)

        # Borde sutil
        draw = ImageDraw.Draw(img)
        draw.rounded_rectangle([(8, 8), (504, 504)], radius=92, outline=(255, 255, 255, 40), width=4)

        # Iniciales
        clean = (clean_name or 'APK').strip()
        words = [w for w in clean.split() if w and w[0].isalnum()]
        initials = ''.join([w[0].upper() for w in words[:3]]) or 'APK'

        font = None
        for font_candidate in ['arial.ttf', 'DejaVuSans-Bold.ttf', 'Roboto-Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf']:
            try:
                font = ImageFont.truetype(font_candidate, 130)
                break
            except Exception:
                pass
        if not font:
            font = ImageFont.load_default()

        bbox = draw.textbbox((0, 0), initials, font=font)
        w = bbox[2] - bbox[0]
        h = bbox[3] - bbox[1]
        draw.text(((512 - w) / 2, (512 - h) / 2 - 25), initials, fill=(255, 255, 255, 240), font=font)

        # Etiqueta inferior del nombre
        try:
            sub_font = None
            for sf_c in ['arial.ttf', 'DejaVuSans.ttf', 'Roboto-Regular.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf']:
                try:
                    sub_font = ImageFont.truetype(sf_c, 32)
                    break
                except Exception:
                    pass
            if sub_font:
                sub_text = clean[:22]
                s_bbox = draw.textbbox((0, 0), sub_text, font=sub_font)
                sw = s_bbox[2] - s_bbox[0]
                draw.text(((512 - sw) / 2, 405), sub_text, fill=(255, 255, 255, 210), font=sub_font)
        except Exception:
            pass

        img.save(target_png_path, format='PNG', optimize=True)
        return True
    except Exception as e:
        print(f"Error generando fallback de emergencia: {e}")
        return False

def extract_icon_from_apk(apk_path, target_png_path, clean_name="", category=""):
    pkg_name = ""
    ver_name = ""
    ver_code = ""
    icon_paths = []
    tv_banners = []

    # ESTRATEGIA 1: AAPT Badging & Resource Dump
    if AAPT_EXE:
        try:
            res = subprocess.run([AAPT_EXE, "dump", "badging", apk_path], capture_output=True, text=True, encoding="utf-8", errors="ignore")
            out = res.stdout

            m_pkg = re.search(r"package:\s+name='([^']+)'", out)
            if m_pkg: pkg_name = m_pkg.group(1)
            m_vc = re.search(r"versionCode='([^']+)'", out)
            if m_vc: ver_code = m_vc.group(1)
            m_vn = re.search(r"versionName='([^']+)'", out)
            if m_vn: ver_name = m_vn.group(1)

            # Iconos y banners específicos de Android TV
            tv_banners = re.findall(r"banner='([^']+)'", out)
            icon_paths = re.findall(r"application-icon-[0-9]+:'([^']+)'", out)
            m_app = re.search(r"application:\s+label='[^']*'\s+icon='([^']+)'", out)
            if m_app: icon_paths.append(m_app.group(1))

            # ESTRATEGIA 2: Si el icono devuelto es un XML adaptativo o AndResGuard (ej: res/BW.xml o anydpi-v26)
            has_xml = any(p.endswith('.xml') for p in (icon_paths + tv_banners))
            if has_xml:
                res_values = subprocess.run([AAPT_EXE, "dump", "--values", "resources", apk_path], capture_output=True, text=True, encoding="utf-8", errors="ignore")
                val_out = res_values.stdout
                # Extraer todas las imágenes referenciadas en mipmap y drawable
                xml_image_refs = re.findall(r'\(string8\)\s+\"([^\"]+\.(?:webp|png|jpg|jpeg))\"', val_out)
                for img_ref in xml_image_refs:
                    if any(k in img_ref.lower() for k in ['launcher', 'banner', 'home', 'round', 'foreground', 'res/']):
                        icon_paths.append(img_ref)
        except Exception as e:
            print(f"   Aviso en inspección AAPT: {e}")

    try:
        zf = zipfile.ZipFile(apk_path, 'r')
    except Exception as e:
        print(f"   Error abriendo archivo ZIP del APK: {e}")
        return False, pkg_name, ver_name, ver_code, None

    namelist = zf.namelist()
    valid_icons = []

    # Revisar banners de TV prioritarios (priorizando los de mayor resolución, ignorando XML)
    for b in tv_banners:
        if b in namelist and not b.lower().endswith('.xml'):
            try:
                raw_b = zf.read(b)
                im_b = Image.open(io.BytesIO(raw_b))
                bw, bh = im_b.size
                valid_icons.append((1000 + bw, b))
            except Exception:
                pass

    # ESTRATEGIA 2B: Composición de Adaptive Icon XML vía aapt2 (soporta recursos ofuscados sin extensión como res/M5)
    adaptive_img = compose_adaptive_icon_via_aapt2(apk_path, icon_paths + tv_banners, zf, namelist)
    if adaptive_img is not None:
        try:
            adaptive_img.save(target_png_path, format='PNG', optimize=True)
            for d in OUTPUT_DIRS:
                copy_path = os.path.join(d, os.path.basename(target_png_path))
                if copy_path != target_png_path:
                    shutil.copyfile(target_png_path, copy_path)
            return True, pkg_name, ver_name, ver_code, "adaptive-icon:aapt2"
        except Exception as e:
            print(f"   Aviso guardando adaptive icon: {e}")

    # Revisar rutas encontradas por AAPT puntuando por dimensión real en píxeles (evita elegir iconos miniatura 48x48)
    for ip in icon_paths:
        if ip in namelist and not ip.endswith('.xml'):
            try:
                raw_ip = zf.read(ip)
                header = raw_ip[:16]
                if header.startswith(b'\x89PNG\r\n\x1a\n') or (header.startswith(b'RIFF') and b'WEBP' in header) or header.startswith(b'\xff\xd8\xff'):
                    im_ip = Image.open(io.BytesIO(raw_ip))
                    iw, ih = im_ip.size
                    valid_icons.append((200 + max(iw, ih), ip))
            except Exception:
                pass

    # ESTRATEGIA 3: Búsqueda heurística por nombres estándar y específicos de Android TV
    if not valid_icons:
        for n in namelist:
            nl = n.lower()
            if (nl.endswith('.png') or nl.endswith('.webp')) and not nl.endswith('.9.png'):
                score = 0
                if 'television' in nl or 'leanback' in nl: score += 120
                if 'ic_launcher_home' in nl or 'home_round' in nl: score += 110
                if 'ic_banner' in nl or 'banner' in nl: score += 105
                if 'ic_launcher' in nl: score += 90
                if 'app_icon' in nl or 'logo' in nl: score += 70
                if 'xxxhdpi' in nl: score += 30
                elif 'xxhdpi' in nl: score += 25
                elif 'xhdpi' in nl: score += 20
                if 'round' in nl: score -= 10
                if 'foreground' in nl: score -= 15
                if 'background' in nl: score -= 25

                if score > 0:
                    valid_icons.append((score, n))

    # ESTRATEGIA 4: APKs Ofuscadas (AndResGuard / Proguard) - Escaneo de ratio 1:1
    if not valid_icons:
        square_candidates = []
        for n in namelist:
            if n.startswith('lib/') or n.startswith('META-INF/') or n.endswith('.9.png'):
                continue
            nl = n.lower()
            if nl.endswith('.png') or nl.endswith('.webp') or nl.endswith('.jpg') or nl.endswith('.jpeg'):
                try:
                    header = zf.read(n)[:16]
                    if header.startswith(b'\x89PNG\r\n\x1a\n') or (header.startswith(b'RIFF') and b'WEBP' in header) or header.startswith(b'\xff\xd8\xff'):
                        data = zf.read(n)
                        im = Image.open(io.BytesIO(data))
                        w, h = im.size
                        if w == h and 96 <= w <= 4096:
                            square_candidates.append((w, n))
                except Exception:
                    pass
        if square_candidates:
            # Seleccionar la imagen cuadrada de mayor resolución
            square_candidates.sort(key=lambda x: x[0], reverse=True)
            for w, n in square_candidates[:5]:
                valid_icons.append((w, n))

    # Si encontramos alguna imagen válida dentro del APK (probar en orden de mayor resolución)
    if valid_icons:
        valid_icons.sort(key=lambda x: x[0], reverse=True)
        for _score, best_entry in valid_icons:
            try:
                raw_data = zf.read(best_entry)
                im = Image.open(io.BytesIO(raw_data)).convert('RGBA')
                # Normalizar a 512x512 para máxima nitidez en TV
                if im.size != (512, 512):
                    im = im.resize((512, 512), Image.Resampling.LANCZOS)
                im.save(target_png_path, format='PNG', optimize=True)
                for d in OUTPUT_DIRS:
                    copy_path = os.path.join(d, os.path.basename(target_png_path))
                    if copy_path != target_png_path:
                        shutil.copyfile(target_png_path, copy_path)
                return True, pkg_name, ver_name, ver_code, best_entry
            except Exception as e:
                print(f"   Aviso procesando imagen extraída {best_entry}: {e}")

    # ESTRATEGIA 5: Búsqueda de alias de versión hermana en carpeta icons/
    sanitized = sanitize_name(os.path.basename(target_png_path))
    family = get_base_family(sanitized)
    if family and len(family) >= 4:
        for d in OUTPUT_DIRS:
            if os.path.exists(d):
                for existing_icon in os.listdir(d):
                    if existing_icon.endswith('.png') and family in existing_icon.lower():
                        src_icon = os.path.join(d, existing_icon)
                        if os.path.getsize(src_icon) > 500:
                            print(f"   🔁 Alias reutilizado de versión hermana: {existing_icon} -> {os.path.basename(target_png_path)}")
                            shutil.copyfile(src_icon, target_png_path)
                            for out_d in OUTPUT_DIRS:
                                copy_path = os.path.join(out_d, os.path.basename(target_png_path))
                                if copy_path != target_png_path:
                                    shutil.copyfile(target_png_path, copy_path)
                            return True, pkg_name, ver_name, ver_code, f"alias:{existing_icon}"

    # ESTRATEGIA 6: Generación automática de Icono Prémium Fallback
    print(f"   ✨ Generando icono corporativo prémium automático para: {clean_name or sanitized}")
    success_fallback = generate_branded_fallback_icon(clean_name or sanitized, category, target_png_path)
    if success_fallback:
        for d in OUTPUT_DIRS:
            copy_path = os.path.join(d, os.path.basename(target_png_path))
            if copy_path != target_png_path:
                shutil.copyfile(target_png_path, copy_path)
        return True, pkg_name, ver_name, ver_code, "generated:branded_fallback"

    return False, pkg_name, ver_name, ver_code, None

def main():
    print("🚀 Iniciando Motor Resiliente de Extracción y Garantía de Iconos...")
    catalog = []
    for local_cat in ["catalog.json", "data/catalog.json", "io_catalog.json", "app/src/main/assets/catalog_seed.json"]:
        if os.path.exists(local_cat):
            try:
                with open(local_cat, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                    if isinstance(data, dict) and "catalog" in data:
                        catalog = data["catalog"]
                    elif isinstance(data, list):
                        catalog = data
                if catalog:
                    print(f"📋 Cargadas {len(catalog)} apps del catálogo local: {local_cat}")
                    break
            except Exception as e:
                print(f"Aviso leyendo {local_cat}: {e}")

    if not catalog:
        gas_url = "https://script.google.com/macros/s/AKfycbx_z7mqkuftzUnC8a4cHRfuApHsoMoqQDT6kC85yDCeuf7H6YUw2gbehvU0jSdwOmKenA/exec?action=guest"
        try:
            req = urllib.request.Request(gas_url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode('utf-8'))
            catalog = data.get("catalog", [])
        except Exception as e:
            print(f"Aviso consultando Google Sheets: {e}")

    print(f"🎯 Total de aplicaciones a evaluar: {len(catalog)}")

    metadata = {}
    if os.path.exists(METADATA_FILE):
        try:
            with open(METADATA_FILE, 'r', encoding='utf-8') as f:
                metadata = json.load(f)
        except Exception:
            metadata = {}

    new_icons_count = 0

    for idx, item in enumerate(catalog):
        fn = item.get("fileName")
        if not fn:
            continue
        clean_name = item.get("cleanName") or ""
        category = item.get("category") or ""
        url = item.get("directDownloadUrl") or item.get("directUrl")
        sanitized = sanitize_name(fn)
        target_png = os.path.join(OUTPUT_DIRS[0], f"{sanitized}.png")
        copy_root = os.path.join(OUTPUT_DIRS[1], f"{sanitized}.png")

        # Verificar si el icono ya existe y es válido (> 500 bytes)
        has_main = os.path.exists(target_png) and os.path.getsize(target_png) > 500
        has_copy = os.path.exists(copy_root) and os.path.getsize(copy_root) > 500

        if has_main or has_copy:
            if has_main and not has_copy:
                shutil.copyfile(target_png, copy_root)
            elif has_copy and not has_main:
                shutil.copyfile(copy_root, target_png)
            continue

        if not url:
            continue

        print(f"\n[{idx+1}/{len(catalog)}] 🔍 APK sin icono detectada: {fn}")
        temp_apk = os.path.join(TEMP_DIR, f"temp_{idx}.apk")
        try:
            t0 = time.time()
            print(f"   ⬇️ Descargando binario ({url})...")
            download_ok = download_file_resilient(url, temp_apk, max_retries=3, timeout_seconds=180)
            if not download_ok:
                print(f"   ⚠️ No se pudo descargar la APK tras 3 intentos. Pasando a generador de fallback directo.")
                generate_branded_fallback_icon(clean_name, category, target_png)
                new_icons_count += 1
                continue

            success, pkg, vn, vc, entry = extract_icon_from_apk(temp_apk, target_png, clean_name=clean_name, category=category)
            if success:
                print(f"   ✅ ÉXITO: Icono asegurado ({entry}) en {time.time()-t0:.1f}s | Pkg: {pkg} | Ver: {vn}")
                new_icons_count += 1
            else:
                print(f"   ⚠️ No se pudo extraer imagen, aplicando generador prémium...")
                generate_branded_fallback_icon(clean_name, category, target_png)
                new_icons_count += 1

            metadata[fn] = {
                "cleanName": clean_name,
                "packageName": pkg,
                "versionName": vn,
                "versionCode": vc,
                "iconAsset": f"icons/{sanitized}.png"
            }

            with open(METADATA_FILE, 'w', encoding='utf-8') as f_meta:
                json.dump(metadata, f_meta, indent=2, ensure_ascii=False)

        except Exception as e:
            print(f"   ❌ Excepción al procesar {fn}: {e}")
            # Garantía final de emergencia
            generate_branded_fallback_icon(clean_name, category, target_png)
            new_icons_count += 1
        finally:
            if os.path.exists(temp_apk):
                try: os.remove(temp_apk)
                except Exception: pass

    print(f"\n🎉 Proceso completado. Iconos nuevos asegurados: {new_icons_count}")

if __name__ == "__main__":
    main()
