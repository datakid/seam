import json, os, re, sys, collections, urllib.request

TAG = sys.argv[1] if len(sys.argv) > 1 else 'score-main-30'
CACHE = os.environ.get('SEAM_CLUSTER_CACHE', f'/tmp/rejected-clusters-{TAG}')
SHOW = int(os.environ.get('SEAM_CLUSTER_SHOW', '14'))
BASE = f'https://github.com/datakid/seam/releases/download/{TAG}'


def fetch(name):
    path = os.path.join(CACHE, name)
    if not os.path.exists(path):
        os.makedirs(CACHE, exist_ok=True)
        try:
            urllib.request.urlretrieve(f'{BASE}/{name}', path)
        except Exception:
            return None
    return json.load(open(path))


board = fetch('scoreboard.json')
healthy = fetch('healthy-oxml.json') or {}
rejected = set(board['damaged']['partialRejected'])
oxml, seam = {}, {}
for i in range(64):
    shard = fetch(f'shard-{i}-oxml.json')
    if shard is None:
        break
    oxml.update(shard)
    cases = fetch(f'shard-{i}-seam.json')
    if cases:
        seam.update(cases['cases'])

clusters = collections.defaultdict(set)
cannot_open = []
for case in sorted(rejected):
    verdict = oxml.get(case)
    if not verdict:
        continue
    if not verdict.get('opens'):
        cannot_open.append(case)
        continue
    source = case.split('__')[0]
    known = {(e['id'], e['part'], e.get('node')) for e in healthy.get(source, {}).get('list', [])}
    for error in verdict.get('list', []):
        if (error['id'], error['part'], error.get('node')) in known:
            continue
        clusters[(error['id'], re.sub(r'\d+', 'N', error['part']), error.get('node'))].add(case)

print(f'{TAG}: {len(rejected)} Partially repaired main files rejected by a judge, {sum(1 for c in rejected if c in oxml)} with SDK results, {len(cannot_open)} the SDK cannot open')
print('files  error id | part | element   (errors the undamaged source does not have)')
for key, cases in sorted(clusters.items(), key=lambda kv: -len(kv[1]))[:SHOW]:
    print(f'{len(cases):5d}  {key[0]} | {key[1]} | {key[2]}')
    print('       ' + ', '.join(sorted(cases)[:3]))
if cannot_open:
    print('cannot open: ' + ', '.join(cannot_open[:5]))
