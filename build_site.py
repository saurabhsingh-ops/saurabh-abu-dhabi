"""Build and verify the public Abu Dhabi dashboard, including updated repository assets."""
from pathlib import Path, PurePosixPath
import concurrent.futures, hashlib, json, shutil, time, urllib.request, urllib.parse

ROOT = Path(__file__).resolve().parent
SOURCE = 'https://abu-dhabi-urban-heat-observatory.research-sub-5665.chatgpt.site/'


def verified(data, item):
    return len(data) == item['size'] and hashlib.sha256(data).hexdigest() == item['sha256']


def main():
    plan = json.loads((ROOT / 'assets-manifest.json').read_text(encoding='utf-8'))
    if plan['source'] != SOURCE:
        raise ValueError('The audited source URL changed.')
    output = ROOT / 'site'
    output.mkdir(exist_ok=True)
    shutil.copy2(ROOT / 'index.html', output / 'index.html')
    (output / '.nojekyll').write_text('')

    def fetch(item):
        relative = PurePosixPath(item['path'])
        if relative.is_absolute() or '..' in relative.parts:
            raise ValueError('An asset path is outside the dashboard.')
        target = output.joinpath(*relative.parts)
        target.parent.mkdir(parents=True, exist_ok=True)
        if item.get('repository'):
            data = (ROOT / 'site-overlay').joinpath(*relative.parts).read_bytes()
            if not verified(data, item):
                raise ValueError('Repository asset failed verification: ' + relative.as_posix())
            target.write_bytes(data)
            return
        for attempt in range(4):
            try:
                url = SOURCE + urllib.parse.quote(relative.as_posix(), safe='/')
                request = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
                with urllib.request.urlopen(request, timeout=60) as response:
                    data = response.read(item['size'] + 1)
                if not verified(data, item):
                    raise ValueError('Source bytes differ from the audited snapshot.')
                target.write_bytes(data)
                return
            except Exception as exc:
                if attempt == 3:
                    raise RuntimeError('Asset failed verification: ' + relative.as_posix()) from exc
                time.sleep(1 + attempt)

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for count, _ in enumerate(pool.map(fetch, plan['files']), 1):
            if count % 100 == 0:
                print('Verified', count, 'of', len(plan['files']), 'assets', flush=True)
    print('Verified all', len(plan['files']), 'assets.')


if __name__ == '__main__':
    main()
