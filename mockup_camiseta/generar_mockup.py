"""Genera un mockup de camiseta de fútbol en PSD por capas (frontal y espalda)."""
import sys, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from scipy import ndimage
from psd_tools import PSDImage
from psd_tools.api.layers import PixelLayer, Group
from psd_tools.constants import BlendMode

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
W = H = 4000          # tamaño final del lienzo
U = W / 1000.0        # unidades de diseño -> px
LO = 1000             # resolución de trabajo para sombras suaves
FONT_B = "/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf"
FONT_N = "/usr/share/fonts/opentype/inter/InterDisplay-Bold.otf"
rng = np.random.default_rng(7)

# ---------------------------------------------------------------- geometría
def bez(p0, p1, p2, p3, n=60):
    t = np.linspace(0, 1, n)[:, None]
    p0, p1, p2, p3 = map(np.array, (p0, p1, p2, p3))
    return ((1-t)**3*p0 + 3*(1-t)**2*t*p1 + 3*(1-t)*t**2*p2 + t**3*p3)

def path(segs):
    pts = [segs[0][0]]
    for s in segs:
        pts.extend(bez(*s)[1:].tolist())
    return np.array(pts)

def mir(p):
    q = np.array(p, float).copy(); q[..., 0] = 1000 - q[..., 0]; return q

NR, SH, SE, SU, AP, WR, HR, HC = (575,165),(735,205),(892,378),(800,447),(707,388),(692,660),(718,888),(500,906)
right = path([
    (NR, (640,177), (700,189), SH),
    (SH, (792,240), (848,312), SE),
    (SE, (866,402), (832,428), SU),
    (SU, (770,428), (734,404), AP),
    (AP, (699,480), (689,600), WR),
    (WR, (695,760), (712,842), HR),
    (HR, (640,900), (570,906), HC),
])
left = mir(right[::-1])

def outline(view):
    # borde superior visible (por detrás del cuello)
    top = bez((425,165),(455,148),(545,148),(575,165), 40)
    return np.vstack([top, right[1:], left[1:-1]])

def neck_edge(view):
    """Línea del escote por la que se ve el interior."""
    if view == "front":   # cuello en pico
        a = bez((575,165),(562,200),(532,242),(500,272), 40)
        return np.vstack([a, mir(a[::-1])[1:]])[::-1]
    return bez((425,165),(456,190),(544,190),(575,165), 60)  # espalda: cuello redondo

def interior_poly(view):
    top = bez((425,165),(455,148),(545,148),(575,165), 40)
    return np.vstack([top, neck_edge(view)[::-1]])

def to_px(p, s): return [tuple(x) for x in (np.asarray(p) * s)]

def mask(poly, size=W, ss=2):
    s = size / 1000.0 * ss
    im = Image.new("L", (size*ss, size*ss), 0)
    ImageDraw.Draw(im).polygon(to_px(poly, s), fill=255)
    return im.resize((size, size), Image.LANCZOS) if ss > 1 else im

def stroke(curves, width, size=LO, ss=1, fill=255):
    """Dibuja curvas (en unidades) como trazos; width en unidades."""
    s = size / 1000.0 * ss
    im = Image.new("L", (size*ss, size*ss), 0)
    d = ImageDraw.Draw(im)
    for c in curves:
        pts = to_px(c, s)
        d.line(pts, fill=fill, width=max(1, int(width*s)), joint="curve")
        r = width*s/2
        for p in (pts[0], pts[-1]):
            d.ellipse([p[0]-r, p[1]-r, p[0]+r, p[1]+r], fill=fill)
    return im.resize((size, size), Image.LANCZOS) if ss > 1 else im

def taper(c, w, size=LO):
    """Trazo que se estrecha y se desvanece desde el inicio hasta el final."""
    s = size / 1000.0
    im = Image.new("L", (size, size), 0); d = ImageDraw.Draw(im)
    c = np.asarray(c); n = len(c)
    for i in range(n-1, -1, -1):
        t = i / (n-1); r = w*s*(1-.55*t)/2; v = int(255*(1-t)**1.3)
        x, y = c[i]*s
        d.ellipse([x-r, y-r, x+r, y+r], fill=v)
    return im

def arr(im): return np.asarray(im, np.float32) / 255.0
def blur(a, sig): return ndimage.gaussian_filter(a, sig)
def up(a): return np.asarray(Image.fromarray(np.clip(a*65535,0,65535).astype(np.uint16)).resize((W, H), Image.BICUBIC), np.float32)/65535 if False else \
    np.asarray(Image.fromarray(a.astype(np.float32), "F").resize((W, H), Image.BICUBIC), np.float32)

def offset_curve(c, d):
    c = np.asarray(c, float)
    t = np.gradient(c, axis=0); t /= np.linalg.norm(t, axis=1, keepdims=True) + 1e-9
    n = np.stack([-t[:, 1], t[:, 0]], 1)
    return c + n * d

# ---------------------------------------------------------------- sombreado
FOLDS_R = [  # (curva, ancho, fuerza)  lado derecho de la imagen
    (bez((704,398),(680,420),(650,445),(612,468)), 9, .55),
    (bez((702,425),(676,455),(650,490),(628,525)), 8, .45),
    (bez((697,470),(680,495),(664,520),(652,548)), 6, .30),
    (bez((690,630),(672,650),(655,672),(640,700)), 8, .35),
    (bez((694,700),(676,722),(662,745),(652,772)), 7, .30),
    (bez((752,300),(770,330),(790,370),(805,410)), 9, .35),
    (bez((780,280),(805,310),(830,345),(850,385)), 6, .20),
    (bez((735,215),(722,270),(708,330),(707,388)), 10, .40),   # unión manga
]
FOLDS_FREE = [
    (bez((605,902),(600,860),(596,810),(592,750)), 12, .28),
    (bez((420,904),(424,860),(428,820),(436,770)), 12, .25),
    (bez((520,906),(516,880),(514,850),(512,820)), 8, .15),
]

def shading(view, sil_lo, inter_lo):
    folds = []
    for c, w, k in FOLDS_R:
        folds.append((c, w, k)); folds.append((mir(c) + [rng.uniform(-4,4), rng.uniform(-6,6)], w, k*rng.uniform(.8,1.1)))
    for c, w, k in FOLDS_FREE:
        folds.append((mir(c) if view == "back" else c, w, k))

    dark = np.zeros((LO, LO), np.float32)
    light = np.zeros((LO, LO), np.float32)
    for c, w, k in folds:
        dark += blur(arr(taper(c, w*1.6)), w*1.3) * k * 1.35
        light += blur(arr(taper(offset_curve(c, w*1.5), w*1.3)), w*1.3) * k * .9

    # oscurecimiento en bordes (volumen)
    dist = ndimage.distance_transform_edt(sil_lo > .5)
    edge = np.exp(-dist / 22.0) * .42 + np.exp(-dist / 70.0) * .12
    # volumen cilíndrico del torso
    yy, xx = np.mgrid[0:LO, 0:LO].astype(np.float32)
    cyl = np.clip(np.abs(xx - 500) / 230.0, 0, 1) ** 3 * .16
    torso = ((yy > 380) & (np.abs(xx-500) < 215)).astype(np.float32)
    cyl *= blur(torso, 25)
    # sombra bajo las mangas
    arm = np.zeros((LO, LO), np.float32)
    for p in ((707,395), (293,395)):
        arm += np.exp(-(((xx-p[0])/28)**2 + ((yy-p[1])/40)**2)) * .45
    # sombra del cuello sobre el pecho / espalda
    ne = neck_edge(view)
    col_sh = blur(arr(stroke([ne + [0, 14]], 10)), 9) * .35
    # interior del cuello
    inter = inter_lo * (.55 + .25 * np.clip((yy - 150) / 120, 0, 1))
    inter = blur(inter, 1.2)
    # sombra de la costura del bajo
    hem = blur(arr(stroke([path([(HR,(640,900),(570,906),HC)]) - [0,4], mir(path([(HR,(640,900),(570,906),HC)]))[::-1] - [0,4]], 6)), 5) * .15

    d = np.clip(edge + cyl + arm + col_sh + dark + hem, 0, .85)
    shade = (1 - d) * (1 - inter)
    shade = blur(shade, .8)

    # luces amplias
    hi = np.zeros((LO, LO), np.float32)
    for cx, cy, rx, ry, k in ((420,330,110,90,.20),(585,320,110,90,.22),(500,520,170,150,.10),
                              (640,200,70,18,.20),(360,200,70,18,.18),(805,300,40,70,.18),(195,300,40,70,.16)):
        hi += np.exp(-(((xx-cx)/rx)**2 + ((yy-cy)/ry)**2)) * k
    hi += light
    hi *= blur(sil_lo, 2) * (1 - inter_lo)
    return np.clip(shade, 0, 1), np.clip(hi, 0, .6)

# ---------------------------------------------------------------- texturas
def mesh_texture():
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    p = 9.0
    gx = (xx + (np.floor(yy / p) % 2) * p / 2) % p - p/2
    gy = yy % p - p/2
    holes = np.exp(-(gx**2 + gy**2) / 4.0)
    n = blur(rng.standard_normal((H, W)).astype(np.float32), .7)
    tex = 128 - holes * 34 + n * 7
    # leve irregularidad del tejido a gran escala
    tex += blur(rng.standard_normal((H//10, W//10)).astype(np.float32), 3).repeat(10, 0).repeat(10, 1) * 18
    return np.clip(tex, 0, 255).astype(np.uint8)

def rib_texture():
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    return (np.sin((xx + yy * .35) * 2*np.pi / 7) * 18 + 128).astype(np.uint8)

# ---------------------------------------------------------------- diseño ejemplo
NAVY = np.array([12, 32, 74]); GOLD = np.array([232, 178, 48]); SKY = np.array([30, 110, 200])

def design_bg():
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32) / W
    g = np.clip(yy * 1.1, 0, 1)[..., None]
    img = NAVY * (1-g) + np.array([6, 18, 46]) * g
    # rayas finas diagonales tono sobre tono
    pin = ((xx*1000 - yy*1000*.6) % 34 < 2.2)[..., None]
    img = np.where(pin, img * 1.35, img)
    return np.dstack([np.clip(img, 0, 255), np.full((H, W), 255)]).astype(np.uint8)

def design_sash(back=False):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    poly = [(0, 520), (0, 640), (1000, 1000), (1000, 880)]
    d.polygon([(x*U, y*U) for x, y in [(290, 1000), (420, 1000), (1000, 420), (1000, 290)]], fill=tuple(GOLD)+(255,))
    d.polygon([(x*U, y*U) for x, y in [(420, 1000), (442, 1000), (1000, 442), (1000, 420)]], fill=tuple(SKY)+(255,))
    return im.transpose(Image.FLIP_LEFT_RIGHT) if back else im

def crest():
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    cx, cy, r = 590*U, 330*U, 34*U
    shield = [(cx-r, cy-r*1.05), (cx+r, cy-r*1.05), (cx+r, cy+r*.2), (cx, cy+r*1.3), (cx-r, cy+r*.2)]
    d.polygon(shield, fill=tuple(GOLD)+(255,))
    s2 = [(x*.82+cx*.18, y*.82+cy*.18) for x, y in shield]
    d.polygon(s2, fill=tuple(NAVY)+(255,))
    f = ImageFont.truetype(FONT_B, int(10.5*U))
    d.text((cx, cy+r*.02), "TU\nESCUDO", font=f, fill=tuple(GOLD)+(255,), anchor="mm", align="center", spacing=0)
    return im

def sponsor():
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    f = ImageFont.truetype(FONT_B, int(62*U))
    d.text((500*U, 470*U), "SPONSOR", font=f, fill=(255, 255, 255, 255), anchor="mm")
    f2 = ImageFont.truetype(FONT_N, int(17*U))
    d.text((500*U, 522*U), "TU MARCA AQUÍ", font=f2, fill=tuple(GOLD)+(255,), anchor="mm")
    return im

def back_text():
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    f = ImageFont.truetype(FONT_B, int(52*U))
    d.text((500*U, 290*U), "NOMBRE", font=f, fill=(255, 255, 255, 255), anchor="mm")
    fn = ImageFont.truetype(FONT_N, int(280*U))
    d.text((500*U, 530*U), "10", font=fn, fill=(255, 255, 255, 255), anchor="mm",
           stroke_width=int(7*U), stroke_fill=tuple(GOLD)+(255,))
    return im

# ---------------------------------------------------------------- construcción
def rgba(rgb, alpha):
    a = np.clip(alpha * 255 if alpha.dtype != np.uint8 else alpha, 0, 255).astype(np.uint8)
    rgb = np.broadcast_to(np.asarray(rgb, np.uint8), (H, W, 3)) if np.ndim(rgb) == 1 else rgb.astype(np.uint8)
    return Image.fromarray(np.dstack([rgb, a]), "RGBA")

from psd_tools.constants import Compression
def addc(img, parent, name):
    bb = img.getchannel("A").getbbox() or (0, 0, 1, 1)
    return PixelLayer.frompil(img.crop(bb), parent, name, top=bb[1], left=bb[0], compression=Compression.ZIP)

def build(view):
    print("vista", view)
    sil = arr(mask(outline(view)))
    sil_lo = arr(mask(outline(view), LO, 4))
    inter_hi = arr(mask(interior_poly(view)))
    inter_lo = arr(mask(interior_poly(view), LO, 4))

    shade_lo, hi_lo = shading(view, sil_lo, inter_lo)
    shade, hi = up(shade_lo), up(hi_lo)
    # detalle fino de costuras (alta resolución)
    ne = neck_edge(view)
    seam_curves = [bez((735,207),(722,270),(708,330),(707,388)), mir(bez((735,207),(722,270),(708,330),(707,388)))]
    seam = arr(stroke(seam_curves, 1.6, W, 2))
    hemc = path([(HR,(640,900),(570,906),HC)]) - [0, 16]
    stitch_curves = [hemc, mir(hemc)[::-1]] + [offset_curve(c, s*5) for c, s in ((seam_curves[0], -1), (seam_curves[1], 1))]
    stitches = np.zeros((H, W), np.float32)
    for c in stitch_curves:
        c = np.asarray(c); seg = np.cumsum(np.r_[0, np.linalg.norm(np.diff(c, axis=0), axis=1)])
        fine = np.interp(np.arange(0, seg[-1], .8), seg, np.arange(len(c)))
        pts = np.array([np.interp(fine, np.arange(len(c)), c[:, i]) for i in (0, 1)]).T
        dashes = [pts[i:i+5] for i in range(0, len(pts)-5, 9)]
        stitches = np.maximum(stitches, arr(stroke(dashes, 1.1, W, 1)))
    shade = shade * (1 - seam * .55) * (1 - stitches * .35)
    hi = hi + up(blur(arr(stroke([offset_curve(c, 3) for c in seam_curves], 2.5)), 1.5)) * .18

    # cuello (ribete) y puños
    col = np.zeros((H, W), np.float32)
    if view == "front":
        col = arr(stroke([ne], 46, W, 2))          # la mitad superior queda tapada por el interior
        col_back = arr(stroke([bez((425,165),(455,148),(545,148),(575,165))], 30, W, 2)) * inter_hi
    else:
        col = arr(stroke([ne], 46, W, 2))
        col_back = arr(stroke([bez((425,165),(455,148),(545,148),(575,165))], 24, W, 2)) * inter_hi
    cuff_poly = lambda a, b, n: [a, b, (b[0]+n[0]*30, b[1]+n[1]*30), (a[0]+n[0]*30, a[1]+n[1]*30)]
    n = np.array([-70, -90.]); n /= np.linalg.norm(n)
    cr = cuff_poly((905, 368), (790, 458), n)
    cuffs = arr(mask(np.array([(cr[0][0]+12, cr[0][1]), cr[1], cr[2], cr[3]])))
    cuffs = np.maximum(cuffs, arr(mask(mir(np.array(cr)))))
    # costura de puño
    cuff_edges = [np.array([cr[3], cr[2]]), mir(np.array([cr[3], cr[2]]))]
    shade *= 1 - arr(stroke(cuff_edges, 2.0, W, 2)) * .4
    hi += arr(stroke([e + [ -n[0]*-3, -n[1]*-3] for e in cuff_edges], 2.5, W, 2)) * .05
    hi = np.clip(hi, 0, 1)

    # ------------------------------------------------ PSD
    psd = PSDImage.new("RGBA", (W, H), color=(255, 255, 255, 0))
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    r = np.sqrt(((xx - W/2)/W)**2 + ((yy - H*.45)/H)**2)
    bg = np.clip(236 - r * 70, 0, 255)
    bg_rgb = np.dstack([bg, bg, bg*1.01])
    addc(rgba(np.clip(bg_rgb, 0, 255), np.ones((H, W))), psd, "Fondo")

    sh = blur(sil_lo, 1)
    shp = np.roll(np.roll(sh, 14, 0), 6, 1)
    shp = up(blur(shp, 16)) * .55 + up(blur(sh, 4)) * .25
    addc(rgba([20, 22, 30], np.clip(shp, 0, 1)), psd, "Sombra proyectada")
    psd[-1].blend_mode = BlendMode.MULTIPLY; psd[-1].opacity = 200

    g = Group.new(psd, "CAMISETA")
    def add(img, name, blend=BlendMode.NORMAL, opacity=255, clip=True, visible=True):
        L = addc(img, g, name)
        L.blend_mode = blend; L.opacity = opacity; L.clipping = clip; L.visible = visible
        return L

    add(rgba([255, 255, 255], sil), "BASE - Color camiseta (cambia el color aquí)", clip=False)
    add(Image.fromarray(design_bg()), ">> TU DISEÑO AQUÍ - Fondo ejemplo (sustituir)")
    add(design_sash(view == "back"), ">> Diseño ejemplo - Franja")
    if view == "front":
        add(crest(), ">> Escudo (placeholder)")
        add(sponsor(), ">> Patrocinador (placeholder)")
    else:
        add(back_text(), ">> Nombre y dorsal (placeholder)")

    rib = rib_texture()
    rib_rgb = (GOLD[None, None, :] * (rib[..., None] / 128.0)).clip(0, 255)
    add(rgba(rib_rgb, cuffs), "Puños (color)")
    add(rgba(rib_rgb, col * (1 - inter_hi)), "Cuello (color)")
    add(rgba([220, 220, 225], inter_hi), "Interior cuello (color)")
    add(rgba(rib_rgb, col_back), "Cuello interior (color)")

    tex = mesh_texture()
    add(rgba(np.dstack([tex]*3), sil), "Textura tejido malla (Superponer)", BlendMode.OVERLAY, 150)
    s8 = (np.clip(shade, 0, 1) * 255).astype(np.uint8)
    add(rgba(np.dstack([s8]*3), np.clip(sil*1.02,0,1)), "SOMBRAS (Multiplicar)", BlendMode.MULTIPLY)
    h8 = (np.clip(hi, 0, 1) * 255).astype(np.uint8)
    add(rgba(np.dstack([h8]*3), np.clip(sil*1.02,0,1)), "LUCES (Trama)", BlendMode.SCREEN)

    psd.save(os.path.join(OUT, f"mockup_camiseta_{'frontal' if view=='front' else 'espalda'}.psd"))

    # mapa de desplazamiento (para Filtro > Distorsionar > Desplazar)
    disp = blur(shade_lo, 3)
    disp = (disp - disp[sil_lo > .5].min()) / (np.ptp(disp[sil_lo > .5]) + 1e-6)
    disp = np.where(sil_lo > .5, disp, .5)
    d8 = (up(disp).clip(0, 1) * 255).astype(np.uint8)
    dp = PSDImage.new("L", (W, H), color=128)
    PixelLayer.frompil(Image.fromarray(d8, "L"), dp, "Desplazamiento", compression=Compression.ZIP)
    dp.save(os.path.join(OUT, f"mapa_desplazamiento_{'frontal' if view=='front' else 'espalda'}.psd"))
    Image.fromarray(d8, "L").save(os.path.join(OUT, f"mapa_desplazamiento_{'frontal' if view=='front' else 'espalda'}.png"))

    # preview compuesta propia
    def over(dst, src):
        a = src[..., 3:4] / 255.0
        return dst * (1 - a) + src[..., :3] * a
    img = bg_rgb * (1 - shp[..., None] * (200/255)) + bg_rgb * shp[..., None] * (200/255) * (np.array([20,22,30])/255)
    shirt = np.full((H, W, 3), 255.0)
    for L in list(g)[1:]:
        if L.blend_mode != BlendMode.NORMAL or not L.visible: continue
        shirt = over(shirt, _place(L))
    t = tex[..., None] / 255.0; o = 150/255
    base = shirt / 255.0
    ov = np.where(base < .5, 2*base*t, 1 - 2*(1-base)*(1-t))
    base = base * (1-o) + ov * o
    base = base * shade[..., None]
    base = 1 - (1 - base) * (1 - hi[..., None])
    a = sil[..., None]
    img = img * (1 - a) + base * 255 * a
    out = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))
    out.save(os.path.join(OUT, f"preview_{'frontal' if view=='front' else 'espalda'}.jpg"), quality=92)

def _place(L):
    canvas = np.zeros((H, W, 4), np.float32)
    im = np.asarray(L.topil(), np.float32)
    canvas[L.top:L.top+im.shape[0], L.left:L.left+im.shape[1]] = im
    return canvas

for v in sys.argv[2:] or ["front", "back"]:
    build(v)
