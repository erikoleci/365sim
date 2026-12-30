# Small covers for the lobby (420 px webp, about 25 KB instead of 100). Run after adding or changing a cover:  python3 scripts/coverThumbs.py
import glob, os
from PIL import Image
for folder in ('public/slots', 'public/casino'):
    os.makedirs(folder + '/sm', exist_ok=True)
    for p in glob.glob(folder + '/*.jpg'):
        i = Image.open(p).convert('RGB'); r = 420 / min(i.size)
        if r < 1: i = i.resize((round(i.width * r), round(i.height * r)), Image.LANCZOS)
        i.save(folder + '/sm/' + os.path.basename(p)[:-4] + '.webp', quality=80, method=6)
