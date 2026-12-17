"""
preparar_disenos_reales.py — Prepara los archivos que usa scripts/datos_prueba_disenos_reales.mjs.

Lee el manifiesto (por omisión Disenos_Extraidos/manifiesto_demo.json) y, para cada archivo
que menciona, deja en <carpeta>/_preparado/ una copia lista para subir a Storage:

  "ruta/diseño.cdr"           → la miniatura que CorelDRAW guarda dentro del .cdr (PNG)
  "ruta/logo.ai"              → la miniatura que Illustrator guarda en sus metadatos (JPG)
  "ruta/foto.png|jpg|jfif"    → la imagen reducida a 1600 px (JPG; PNG si tiene transparencia)
  "ruta/archivo.ext@original" → el archivo tal cual (CDR, AI, PDF, TTF… para descargar)
  "repo:ruta/archivo"         → igual, pero la ruta es relativa a la raíz del proyecto

De las vistas de los logos mide además la cobertura (qué parte del rectángulo ocupa el
dibujo, para el estimado de puntadas) y sus colores principales.

Escribe <carpeta>/_preparado/archivos.json: { referencia: {archivo, tipo, bytes, ...} }.

Los diseños son trabajos reales de clientes: la carpeta está en .gitignore y nada de esto
se sube al repositorio (es público).

Uso, desde la raíz del proyecto:
  python scripts/preparar_disenos_reales.py                  # carpeta Disenos_Extraidos
  python scripts/preparar_disenos_reales.py --carpeta OTRA
Requiere Pillow (pip install pillow).
"""
import argparse
import base64
import hashlib
import io
import json
import os
import re
import shutil
import sys
import zipfile

from PIL import Image

Image.MAX_IMAGE_PIXELS = None
LADO_MAX = 1600
RAIZ_REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TIPOS = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".pdf": "application/pdf",
    ".svg": "image/svg+xml", ".ttf": "font/ttf", ".otf": "font/otf", ".cdr": "application/octet-stream",
    ".ai": "application/postscript", ".txt": "text/plain",
}


def referencias(manifiesto):
    """Todas las cadenas del manifiesto que parecen rutas de archivo."""
    vistas = set()

    def recorrer(x, clave=None):
        if isinstance(x, dict):
            for k, v in x.items():
                recorrer(v, k)
        elif isinstance(x, list):
            for v in x:
                recorrer(v, clave)
        elif isinstance(x, str) and re.search(r"\.(cdr|ai|png|jpe?g|jfif|pdf|svg|ttf|otf)(@original)?$", x, re.I):
            vistas.add((x, clave))

    recorrer(manifiesto)
    return vistas


def miniatura_cdr(ruta):
    with zipfile.ZipFile(ruta) as z:
        nombres = z.namelist()
        if "previews/thumbnail.png" not in nombres:
            raise ValueError("el .cdr no trae miniatura (¿versión anterior a X4?)")
        return Image.open(io.BytesIO(z.read("previews/thumbnail.png")))


def miniatura_ai(ruta):
    with open(ruta, "rb") as f:
        datos = f.read()
    m = re.search(rb"<xmpGImg:image>(.*?)</xmpGImg:image>", datos, re.S)
    if not m:
        raise ValueError("el .ai no trae miniatura en sus metadatos")
    b64 = m.group(1).replace(b"&#xA;", b"").replace(b"\n", b"").replace(b"\r", b"")
    return Image.open(io.BytesIO(base64.b64decode(b64)))


def abrir_imagen(ruta):
    im = Image.open(ruta)
    im.draft("RGB", (LADO_MAX, LADO_MAX))  # JPEG grandes: decodifica ya reducido
    return im


def tiene_transparencia(im):
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        alfa = im.convert("RGBA").getchannel("A")
        return alfa.getextrema()[0] < 250
    return False


def guardar(im, destino_sin_ext):
    im.thumbnail((LADO_MAX, LADO_MAX), Image.LANCZOS)
    if tiene_transparencia(im):
        im = im.convert("RGBA")
        ruta = destino_sin_ext + ".png"
        im.save(ruta, optimize=True)
        return ruta, "image/png", im
    im = im.convert("RGB")
    ruta = destino_sin_ext + ".jpg"
    im.save(ruta, quality=86, optimize=True)
    return ruta, "image/jpeg", im


def medir_logo(im):
    """Cobertura (0–1) y hasta 4 colores del dibujo, sin el fondo (transparente o el color de las esquinas)."""
    im = im.convert("RGBA")
    im.thumbnail((300, 300))
    px = list(im.getdata())
    w, h = im.size
    esquinas = [im.getpixel((0, 0)), im.getpixel((w - 1, 0)), im.getpixel((0, h - 1)), im.getpixel((w - 1, h - 1))]
    fondo = max(set(esquinas), key=esquinas.count)

    def es_fondo(p):
        if p[3] < 40:
            return True
        return fondo[3] >= 40 and sum(abs(p[i] - fondo[i]) for i in range(3)) < 60

    dibujo = [p for p in px if not es_fondo(p)]
    cobertura = round(max(0.01, min(1.0, len(dibujo) / max(1, len(px)))), 3)
    colores = []
    if dibujo:
        muestra = Image.new("RGB", (len(dibujo), 1))
        muestra.putdata([p[:3] for p in dibujo])
        q = muestra.quantize(colors=6, method=Image.Quantize.MEDIANCUT)
        paleta = q.getpalette()
        cuentas = sorted(q.getcolors(), reverse=True)
        for n, i in cuentas:
            if n / len(dibujo) < 0.04:
                continue
            r, g, b = paleta[i * 3: i * 3 + 3]
            hx = "#%02x%02x%02x" % (r, g, b)
            if all(sum(abs(int(hx[k:k + 2], 16) - int(c[k:k + 2], 16)) for k in (1, 3, 5)) > 60 for c in colores):
                colores.append(hx)
            if len(colores) == 4:
                break
    return cobertura, colores


def preparar(ref, clave, carpeta, salida):
    original = ref.endswith("@original")
    limpio = ref[: -len("@original")] if original else ref
    ruta = os.path.join(RAIZ_REPO, limpio[5:]) if limpio.startswith("repo:") else os.path.join(carpeta, limpio)
    if not os.path.isfile(ruta):
        raise FileNotFoundError(f"no existe {ruta}")
    nombre = os.path.basename(limpio)
    ext = os.path.splitext(nombre)[1].lower()
    destino = os.path.join(salida, hashlib.sha1(ref.encode("utf8")).hexdigest()[:14])
    info = {"nombre": nombre}
    if original:
        tamano = os.path.getsize(ruta)
        if tamano > 48 * 1024 * 1024:
            raise ValueError(f"{nombre} pesa {tamano // 1048576} MB; Storage acepta hasta 50 MB")
        shutil.copyfile(ruta, destino + ext)
        info.update(archivo=os.path.basename(destino + ext), tipo=TIPOS.get(ext, "application/octet-stream"), bytes=tamano)
        return info
    if ext == ".cdr":
        im = miniatura_cdr(ruta)
    elif ext == ".ai":
        im = miniatura_ai(ruta)
    elif ext in (".png", ".jpg", ".jpeg", ".jfif"):
        im = abrir_imagen(ruta)
    else:
        raise ValueError(f"no sé hacer vista de {ext}; usa @original")
    final, tipo, im = guardar(im, destino)
    info.update(archivo=os.path.basename(final), tipo=tipo, bytes=os.path.getsize(final), ancho=im.width, alto=im.height)
    if clave == "vista":  # logos: cobertura y colores
        info["cobertura"], info["colores"] = medir_logo(im)
    return info


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--carpeta", default=os.path.join(RAIZ_REPO, "Disenos_Extraidos"))
    ap.add_argument("--manifiesto", default=None)
    a = ap.parse_args()
    manif_ruta = a.manifiesto or os.path.join(a.carpeta, "manifiesto_demo.json")
    with open(manif_ruta, encoding="utf8") as f:
        manifiesto = json.load(f)
    salida = os.path.join(a.carpeta, "_preparado")
    os.makedirs(salida, exist_ok=True)
    resultado, errores = {}, []
    refs = sorted(referencias(manifiesto))
    for ref, clave in refs:
        llave = ref if clave != "vista" else ref  # la misma ref puede ser vista de logo y versión
        if llave in resultado and "cobertura" in resultado[llave]:
            continue
        try:
            resultado[llave] = preparar(ref, clave, a.carpeta, salida)
        except Exception as e:  # sigue con los demás y avisa al final
            errores.append(f"  {ref}: {e}")
    with open(os.path.join(salida, "archivos.json"), "w", encoding="utf8") as f:
        json.dump(resultado, f, ensure_ascii=False, indent=1)
    total = sum(v["bytes"] for v in resultado.values())
    print(f"Preparados {len(resultado)} archivos ({total / 1048576:.1f} MB) en {salida}")
    if errores:
        print("No se pudieron preparar:\n" + "\n".join(errores))
        sys.exit(1)


if __name__ == "__main__":
    main()
