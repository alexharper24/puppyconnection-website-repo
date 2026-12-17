# WebP copies for breeder uploads that are JPEG or PNG (site audit 2026-12-16).
#
# Safari cannot write WebP, so the portal sent its JPEG redraw, and those photos were served as uploaded: 762 public
# JPEGs averaging about 350 KB in December 2026. Since the audit the portal and the admin make the copies at upload
# with the Images binding (lib/images.js saveWebpCopies). This makes them with Pillow for the uploads from before, to
# the same sizes and quality:
#   <key>.display  at most 1600 px, WebP quality 82, kept only when smaller than the upload (/media/<id>)
#   <key>.card     at most 640 px, WebP quality 82, in place of the JPEG card the browser made (/media/<id>/card)
# The upload stays at its key as the original, and nothing is deleted.
#
#   python -I app/ops/upload_webp_copies.py --list            write the photo list from the hosted database
#   python -I app/ops/upload_webp_copies.py --run [--limit n] [--jobs 6]
#
# Work and backups go to app/.state/webp-backfill (gitignored), or to the folder WEBP_BACKFILL_DIR names when the
# run continues one started from another worktree: the original and the old card copy of every photo are
# downloaded before anything is written (d1-migration skill, the R2 key incident of 2026-11-07), keys come from JSON
# and are passed to wrangler as arguments, never through a shell, and each photo done is recorded in done.jsonl, so a
# second run skips it. Read back a sample at /media/<id> afterwards.
import concurrent.futures as cf, json, os, subprocess, sys, threading

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.dirname(HERE)
sys.path.insert(0, HERE)
from photo_copies import srgb  # noqa: E402

WRANGLER = os.environ.get('WRANGLER_JS', 'C:/Git_Repos/teapup-website-repo/admin/node_modules/wrangler/bin/wrangler.js')
CONFIG = os.path.join(APP, 'portal', 'wrangler.production.jsonc')
BUCKET = 'puppyconnection-files'
WORK = os.environ.get('WEBP_BACKFILL_DIR') or os.path.join(APP, '.state', 'webp-backfill')
FILES = os.path.join(WORK, 'files')
LIST = os.path.join(WORK, 'photos.json')
DONE = os.path.join(WORK, 'done.jsonl')
lock = threading.Lock()


def wrangler(*args):
    r = subprocess.run(['node', WRANGLER, *args, '--config', CONFIG], capture_output=True, text=True, encoding='utf-8', errors='replace', cwd=APP)
    if r.returncode:
        raise RuntimeError((r.stderr or r.stdout).strip()[-400:])
    return r.stdout


def make_list():
    sql = ("SELECT p.id, p.r2_key, p.content_type, p.bytes FROM photos p JOIN puppies pu ON pu.id = p.puppy_id "
           "WHERE p.r2_key IS NOT NULL AND p.external_url IS NULL AND p.content_type IN ('image/jpeg','image/png') "
           "AND pu.publication_state != 'archived' ORDER BY p.created_at")
    out = json.loads(wrangler('d1', 'execute', 'puppyconnection', '--remote', '--json', '--command', sql))
    rows = out[0]['results']
    os.makedirs(WORK, exist_ok=True)
    json.dump(rows, open(LIST, 'w'), indent=0)
    print(f'{len(rows)} photos listed in {LIST}')


def get(key, dst):
    if os.path.exists(dst):
        return True
    try:
        wrangler('r2', 'object', 'get', f'{BUCKET}/{key}', '--remote', '--file', dst + '.tmp')
    except RuntimeError as e:
        # R2 words a missing object as "The specified key does not exist." (three photos failed on it, 2026-12-16).
        if 'not found' in str(e).lower() or 'does not exist' in str(e).lower() or '404' in str(e):
            return False
        raise
    if not os.path.exists(dst + '.tmp'):
        return False
    os.replace(dst + '.tmp', dst)
    return True


def webp(src, edge, dst):
    im = srgb(Image.open(src))
    k = min(1.0, edge / max(im.size))
    if k < 1:
        im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
    if im.mode not in ('RGB', 'RGBA'):
        im = im.convert('RGBA' if 'A' in im.mode else 'RGB')
    im.save(dst + '.tmp', 'WEBP', quality=82, method=6)
    os.replace(dst + '.tmp', dst)
    return os.path.getsize(dst)


def one(row):
    pid, key = row['id'], row['r2_key']
    orig = os.path.join(FILES, f'{pid}.orig')
    if not get(key, orig):
        return {'id': pid, 'error': 'original not in R2'}
    get(f'{key}.card', os.path.join(FILES, f'{pid}.oldcard'))  # the backup of the card about to be replaced, when there is one
    out = {'id': pid, 'orig': os.path.getsize(orig)}
    disp = os.path.join(FILES, f'{pid}.display.webp')
    card = os.path.join(FILES, f'{pid}.card.webp')
    out['display'] = webp(orig, 1600, disp)
    out['card'] = webp(orig, 640, card)
    if out['display'] < out['orig']:
        wrangler('r2', 'object', 'put', f'{BUCKET}/{key}.display', '--remote', '--file', disp, '--content-type', 'image/webp')
    else:
        out['display_skipped'] = True
    wrangler('r2', 'object', 'put', f'{BUCKET}/{key}.card', '--remote', '--file', card, '--content-type', 'image/webp')
    return out


if __name__ == '__main__':
    a = sys.argv[1:]
    if '--list' in a:
        make_list()
    elif '--run' in a:
        limit = int(a[a.index('--limit') + 1]) if '--limit' in a else None
        jobs = int(a[a.index('--jobs') + 1]) if '--jobs' in a else 6
        rows = json.load(open(LIST))
        done = set()
        if os.path.exists(DONE):
            for l in open(DONE):
                if l.strip():
                    d = json.loads(l)
                    if 'error' not in d:
                        done.add(d['id'])
        todo = [r for r in rows if r['id'] not in done][:limit]
        os.makedirs(FILES, exist_ok=True)
        print(f'{len(todo)} to do, {len(done)} done before', flush=True)

        def safe(r):
            try:
                return one(r)
            except Exception as e:  # recorded and retried on the next run
                return {'id': r['id'], 'error': str(e)[-300:]}

        k = 0
        with cf.ThreadPoolExecutor(jobs) as ex:
            for res in ex.map(safe, todo):
                k += 1
                with lock:
                    open(DONE, 'a').write(json.dumps(res) + '\n')
                if k % 25 == 0 or 'error' in res:
                    print(k, json.dumps(res), flush=True)
        print('finished', k, flush=True)
    else:
        print('use --list or --run')
