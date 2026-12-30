# Tiny symbols (72 px) for the tables of "Slots Live". Run after changing the symbols of a slot:  python3 scripts/miniSymbols.py
import glob, os
from PIL import Image
for d in glob.glob('public/slots/sym/*/'):
    gid = os.path.basename(d[:-1])
    for p in glob.glob(d + '*.webp'):
        k = os.path.basename(p)
        if k in ('bg.webp', 'logo.webp'): continue
        i = Image.open(p).convert('RGBA'); i.thumbnail((72, 72), Image.LANCZOS)
        os.makedirs('public/slots/mini/' + gid, exist_ok=True); i.save(f'public/slots/mini/{gid}/{k}', quality=78, method=6)
