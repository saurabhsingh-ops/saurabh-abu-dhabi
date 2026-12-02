"""Mirror the audited, public static archive; fail on changed/missing assets."""
from pathlib import Path, PurePosixPath
import concurrent.futures,hashlib,json,shutil,time,urllib.request,urllib.parse
ROOT=Path(__file__).resolve().parent
def main():
    plan=json.loads((ROOT/'assets-manifest.json').read_text(encoding='utf-8'))
    assert plan['source']=='https://abu-dhabi-urban-heat-observatory.research-sub-5665.chatgpt.site/'
    output=ROOT/'site';output.mkdir(exist_ok=True)
    shutil.copy2(ROOT/'index.html',output/'index.html')
    (output/'.nojekyll').write_text('')
    def fetch(item):
        relative=PurePosixPath(item['path'])
        assert not relative.is_absolute() and '..'not in relative.parts
        target=output.joinpath(*relative.parts);target.parent.mkdir(parents=True,exist_ok=True)
        for attempt in range(4):
            try:
                request=urllib.request.Request(plan['source']+urllib.parse.quote(relative.as_posix(),safe='/'),headers={'User-Agent':'Mozilla/5.0'})
                with urllib.request.urlopen(request,timeout=60)as response:data=response.read(item['size']+1)
                if len(data)!=item['size']or hashlib.sha256(data).hexdigest()!=item['sha256']:
                    raise ValueError('Source bytes differ from the audited snapshot')
                target.write_bytes(data);return relative.as_posix()
            except Exception as exc:
                if attempt==3:raise RuntimeError('Asset failed verification: '+relative.as_posix())from exc
                time.sleep(1+attempt)
    with concurrent.futures.ThreadPoolExecutor(max_workers=8)as pool:
        for count,name in enumerate(pool.map(fetch,plan['files']),1):
            if count%100==0:print('Verified',count,'of',len(plan['files']),'assets',flush=True)
    print('Verified all',len(plan['files']),'assets. No runtime dependency on the old hosting origin.')
if __name__=='__main__':main()
