# Thumbnail copies for the photos already on the site (Alex, 2026-12-27).
#
# A puppy page's thumbnails take <key>.thumb, at most 320 px, WebP quality 75, at /media/<id>/thumb. The site Worker
# makes one the first time a photo is asked for (lib/images.js saveThumb), at the cost of one Cloudflare
# transformation each. The free plan stops at 5,000 a month, which the phone-sized main photos and breeders' uploads
# share, so this makes the copies for the photos from before with Pillow. New photos need nothing from here.
#
#   python app/ops/thumb_copies.py --list                          write the public photos from the hosted database
#   python app/ops/thumb_copies.py --run [--limit n] [--jobs 6]
#
# It only adds <key>.thumb. Nothing is replaced or deleted, so there is nothing to back up. The card comes from the
# public site. Work goes to app/.state/thumbs (gitignored) or THUMBS_DIR, and done.jsonl lets a second run carry on.
import concurrent.futures as cf, json, os, sys, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from PIL import Image  # noqa: E402
from upload_webp_copies import wrangler, BUCKET, APP  # noqa: E402

WORK = os.environ.get('THUMBS_DIR') or os.path.join(APP, '.state', 'thumbs')
LIST, DONE = os.path.join(WORK, 'photos.json'), os.path.join(WORK, 'done.jsonl')
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36'


def make_list():
    # Puppies still available come first, since those are the pages families open.
    out = json.loads(wrangler('d1', 'execute', 'puppyconnection', '--remote', '--json', '--command',
        "SELECT p.id, p.r2_key FROM photos p JOIN public_puppies pp ON pp.id = p.puppy_id WHERE p.r2_key IS NOT NULL "
        "AND (p.quality IS NULL OR p.quality = 'pass') ORDER BY pp.availability = 'available' DESC, p.puppy_id, p.position"))
    os.makedirs(WORK, exist_ok=True)
    json.dump(out[0]['results'], open(LIST, 'w'))
    print(len(out[0]['results']), 'photos listed')


def one(r):
    try:
        card, thumb = os.path.join(WORK, r['id'] + '.card'), os.path.join(WORK, r['id'] + '.webp')
        if not os.path.exists(card):
            req = urllib.request.Request(f"https://www.puppy-connection.com/media/{r['id']}/card", headers={'User-Agent': UA})
            data = urllib.request.urlopen(req, timeout=30).read()
            open(card, 'wb').write(data)
        im = Image.open(card)
        im.load()
        im = im.convert('RGBA' if 'A' in im.mode else 'RGB')
        im.thumbnail((320, 320), Image.LANCZOS)
        im.save(thumb, 'WEBP', quality=75, method=6)
        a, b = os.path.getsize(card), os.path.getsize(thumb)
        wrangler('r2', 'object', 'put', f"{BUCKET}/{r['r2_key']}.thumb", '--remote', '--file', thumb, '--content-type', 'image/webp')
        return {'id': r['id'], 'card': a, 'thumb': b}
    except Exception as e:  # recorded and retried on the next run
        return {'id': r['id'], 'error': str(e)[-300:]}


if __name__ == '__main__':
    a = sys.argv[1:]
    if '--list' in a:
        make_list()
    elif '--run' in a:
        limit = int(a[a.index('--limit') + 1]) if '--limit' in a else None
        jobs = int(a[a.index('--jobs') + 1]) if '--jobs' in a else 6
        done = set()
        if os.path.exists(DONE):
            done = {d['id'] for d in map(json.loads, open(DONE)) if 'error' not in d}
        todo = [r for r in json.load(open(LIST)) if r['id'] not in done][:limit]
        print(len(todo), 'to do,', len(done), 'done before', flush=True)
        bad = 0
        with cf.ThreadPoolExecutor(jobs) as ex, open(DONE, 'a') as log:
            for k, res in enumerate(ex.map(one, todo), 1):
                log.write(json.dumps(res) + '\n')
                log.flush()
                bad += 'error' in res
                if k % 200 == 0 or 'error' in res:
                    print(k, json.dumps(res), flush=True)
                if bad > 20:
                    print('stopping, more than 20 errors', flush=True)
                    ex.shutdown(cancel_futures=True)
                    break
        print('finished', k if todo else 0, 'errors', bad, flush=True)
    else:
        print('use --list or --run')
