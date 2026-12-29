# Save the photo a breeder's card shows (Alex, 2026-12-29), so it never changes with the puppies listed.
#
#   python app/ops/breeder_cards.py <breeder slug> <photo id> [<focus x> <focus y>]
#
# The photo id is the part after media/ in a puppy photo's address, while that puppy is on the site. This copies the
# site's own 640 px card file, unchanged, to img/breeders/<slug>-card.webp and records it in app/build/breeder-cards.json.
# The focus is where the face sits, 0 to 1 across and down. Commit both files. The site picks them up on the next build.
import io, json, os, sys, urllib.request

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36'

if len(sys.argv) not in (3, 5):
    sys.exit('usage: breeder_cards.py <breeder slug> <photo id> [<focus x> <focus y>]')
slug, photo = sys.argv[1:3]
fx, fy = map(float, sys.argv[3:5]) if len(sys.argv) == 5 else (0.5, 0.45)
data = urllib.request.urlopen(urllib.request.Request(f'https://www.puppy-connection.com/media/{photo}/card', headers={'User-Agent': UA}), timeout=30).read()
im = Image.open(io.BytesIO(data))
if len(im.getexif()):
    sys.exit('the photo still carries metadata, so nothing was saved')
with open(os.path.join(ROOT, 'img', 'breeders', f'{slug}-card.webp'), 'wb') as f:
    f.write(data)
where = os.path.join(ROOT, 'app', 'build', 'breeder-cards.json')
cards = json.load(open(where, encoding='utf-8'))
cards[slug] = {'photo': photo, 'puppy': cards.get(slug, {}).get('puppy', '') if cards.get(slug, {}).get('photo') == photo else '', 'w': im.width, 'h': im.height, 'fx': fx, 'fy': fy}
with open(where, 'w', encoding='utf-8', newline='\n') as f:
    f.write('{\n' + ',\n'.join(f'  {json.dumps(k)}: {json.dumps(v)}' for k, v in sorted(cards.items())) + '\n}\n')
print(f'saved {slug}: {im.width}x{im.height}, {len(data) // 1024} KB')
