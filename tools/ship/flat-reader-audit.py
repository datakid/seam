import json, sys, zipfile, collections, statistics, io, os
from xml.etree import ElementTree as ET

OFFICE = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0'
TEXT = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0'
PARAGRAPH = {'{%s}p' % TEXT, '{%s}h' % TEXT}
SPACING = {'{%s}s' % TEXT, '{%s}tab' % TEXT, '{%s}line-break' % TEXT}
SKIP = {'{%s}binary-data' % OFFICE, '{%s}meta' % OFFICE, '{%s}font-face-decls' % OFFICE, '{%s}automatic-styles' % OFFICE, '{%s}styles' % OFFICE, '{%s}scripts' % OFFICE, '{%s}settings' % OFFICE}


def ptext(el):
    if el.tag in SKIP:
        return ''
    parts = []
    if el.tag in SPACING:
        parts.append(' ')
    if el.text:
        parts.append(el.text)
    for child in el:
        parts.append(ptext(child))
        if child.tail:
            parts.append(child.tail)
    return ''.join(parts)


def words_of(root, skip=frozenset()):
    out = []

    def walk(el):
        if el.tag in SKIP or el.tag in skip:
            return
        for key, value in el.attrib.items():
            if key.startswith('{%s}' % OFFICE) and key.endswith(('}value', '}boolean-value', '}string-value', '}date-value', '}time-value')):
                out.extend(value.split())
        if el.tag in PARAGRAPH:
            out.extend(ptext(el).split())
            return
        if el.text:
            out.extend(el.text.split())
        for child in el:
            walk(child)
            if child.tail:
                out.extend(child.tail.split())

    walk(root)
    return out


def flat_words(data, skip=frozenset()):
    return words_of(ET.fromstring(data), skip)


def zip_words(data, skip=frozenset()):
    z = zipfile.ZipFile(io.BytesIO(data))
    words = []
    for name in ('content.xml', 'styles.xml'):
        if name in z.namelist():
            root = ET.fromstring(z.read(name))
            for el in root:
                if el.tag in (('{%s}body' % OFFICE), ('{%s}master-styles' % OFFICE)):
                    words.extend(words_of(el, skip))
    return words


MASTERS = frozenset({'{%s}master-styles' % OFFICE})


def read_words(path, masters=True):
    data = open(path, 'rb').read()
    skip = frozenset() if masters else MASTERS
    if data[:2] == b'PK':
        return zip_words(data, skip)
    return flat_words(data, skip)


def keeps_masters(source):
    return not source.endswith(('.fodp', '.fodg'))


def edit1(a, b):
    if abs(len(a) - len(b)) > 1:
        return False
    i = 0
    while i < min(len(a), len(b)) and a[i] == b[i]:
        i += 1
    if len(a) == len(b):
        return a[i + 1:] == b[i + 1:]
    if len(a) > len(b):
        return a[i + 1:] == b[i:]
    return a[i:] == b[i + 1:]


def main():
    base, srcdir = sys.argv[1], sys.argv[2]
    rows = []
    for name in sorted(os.listdir(base)):
        if name.startswith('rows-') and name.endswith('.json'):
            rows.extend(json.load(open(os.path.join(base, name))))
    cache = {}
    result = []
    for r in rows:
        src = r['source']
        if src not in cache:
            try:
                cache[src] = collections.Counter(read_words(os.path.join(srcdir, src), keeps_masters(src)))
            except Exception as e:
                cache[src] = None
        orig = cache[src]
        row = {'id': r['id'], 'source': src, 'kind': r['kind'], 'outcome': r.get('outcome'), 'threw': r.get('threw')}
        if orig is None or not r.get('output'):
            result.append(row)
            continue
        try:
            got = collections.Counter(read_words(os.path.join(base, 'files', r['output']), keeps_masters(src)))
        except Exception as e:
            row['unreadable'] = str(e)[:120]
            result.append(row)
            continue
        total = sum(orig.values())
        shared = sum((orig & got).values())
        extra = got - orig
        extra_n = sum(extra.values())
        near = 0
        origwords = [w for w in orig if len(w) > 3]
        sample = []
        for w, n in extra.items():
            if len(w) > 3 and any(edit1(w, o) for o in origwords if abs(len(o) - len(w)) <= 1):
                near += n
            if len(sample) < 4:
                sample.append(w[:40])
        row.update({'orig': total, 'out': sum(got.values()), 'recall': (shared / total) if total else 1.0, 'invented': extra_n, 'nearMiss': near, 'sample': sample, 'ext': r['output'].rsplit('.', 1)[-1]})
        result.append(row)
    json.dump(result, open(os.path.join(base, 'scored.json'), 'w'))
    judged = [x for x in result if 'recall' in x]
    print('rows', len(result), 'scored', len(judged), 'threw', sum(1 for x in result if x.get('threw')), 'unreadable', sum(1 for x in result if x.get('unreadable')))
    healthy = [x for x in result if x['kind'] == 'healthy']
    print('healthy', len(healthy), collections.Counter(x['outcome'] for x in healthy))
    bykind = collections.defaultdict(list)
    for x in judged:
        bykind[x['kind']].append(x)
    print('kind scored medianRecall casesWithInvented totalInvented nearMiss')
    for k, v in sorted(bykind.items()):
        inv = [x for x in v if x['invented'] > 0]
        print(k, len(v), round(statistics.median(x['recall'] for x in v), 3), len(inv), sum(x['invented'] for x in v), sum(x['nearMiss'] for x in v))
    print('outcomes', collections.Counter((x['kind'] != 'healthy', x['outcome']) for x in result))


def seam_loss(base, srcdir):
    result = json.load(open(os.path.join(base, 'scored.json')))
    cache = {}
    rows = []
    for x in result:
        if 'recall' not in x or x['recall'] >= 0.999:
            continue
        raw_path = os.path.join(base, 'raw', x['id'] + '.txt')
        if not os.path.exists(raw_path):
            continue
        if x['source'] not in cache:
            cache[x['source']] = collections.Counter(read_words(os.path.join(srcdir, x['source']), keeps_masters(x['source'])))
        orig = cache[x['source']]
        raw = open(raw_path, encoding='utf8', errors='replace').read()
        rawset = set(raw.split())
        out = collections.Counter(read_words(os.path.join(base, 'files', [n for n in os.listdir(os.path.join(base, 'files')) if n.startswith(x['id'] + '__')][0]), keeps_masters(x['source'])))
        present = {w: n for w, n in orig.items() if w in rawset}
        held = sum(present.values())
        lost = sum(n - min(n, out.get(w, 0)) for w, n in present.items())
        rows.append({'id': x['id'], 'outcome': x['outcome'], 'kind': x['kind'], 'orig': x['orig'], 'inInput': held, 'seamLost': lost, 'ratio': (lost / held) if held else 0.0})
    json.dump(rows, open(os.path.join(base, 'seam-loss.json'), 'w'))
    for outcome in ('repaired', 'partial', 'salvaged'):
        v = [r for r in rows if r['outcome'] == outcome]
        if not v:
            continue
        print(outcome, len(v), 'cases that lost words against the original;', 'Seam dropped words that were in the input in', sum(1 for r in v if r['seamLost'] > 0), 'of them; median share of input words dropped', round(statistics.median(r['ratio'] for r in v), 3), '; over 10%:', sum(1 for r in v if r['ratio'] > 0.1))
    return rows


if len(sys.argv) > 3 and sys.argv[3] == 'loss':
    seam_loss(sys.argv[1], sys.argv[2])
else:
    main()
