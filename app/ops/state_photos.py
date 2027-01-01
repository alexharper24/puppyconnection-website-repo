"""Cut the state page photos: python app/ops/state_photos.py <folder of originals>

One photo per state, chosen by Alex 2026-12-28, beside the opening of the state's puppies and breeders pages.
Writes img/states/<state>-720.webp and -1360.webp at 3:2 in sRGB, with no EXIF. The page asks for at most about
680 px, so 1360 covers a 2x screen. Sources, authors and licenses are in STATE_PHOTOS in app/build/generate.mjs.
"""
import io, os, sys
from PIL import Image, ImageCms, ImageOps

HERE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FOCUS = {'indiana': (.5, .5), 'illinois': (.5, .5), 'michigan': (.5, .5), 'missouri': (.5, .5), 'pennsylvania': (.5, .5),
         'ohio': (.5, .5), 'kentucky': (.5, .5), 'wisconsin': (.5, .5)}

out = os.path.join(HERE, 'img', 'states')
os.makedirs(out, exist_ok=True)
for state, focus in FOCUS.items():
    src = os.path.join(sys.argv[1], state + '.jpg')
    if not os.path.exists(src):  # cut only the states whose original is in the folder
        continue
    im = Image.open(src)
    icc = im.info.get('icc_profile')
    im = ImageOps.exif_transpose(im).convert('RGB')
    if icc:
        im = ImageCms.profileToProfile(im, io.BytesIO(icc), ImageCms.createProfile('sRGB'), outputMode='RGB')
    for w in (720, 1360):
        f = os.path.join(out, f'{state}-{w}.webp')
        ImageOps.fit(im, (w, w * 2 // 3), Image.LANCZOS, centering=focus).save(f, 'WEBP', quality=80 if w == 720 else 66, method=6)
        print(f'{state}-{w}.webp', os.path.getsize(f) // 1024, 'KB', len(Image.open(f).getexif()), 'EXIF')
