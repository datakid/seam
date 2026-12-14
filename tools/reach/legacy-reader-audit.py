import json, sys, os, re, statistics, collections, warnings
from multiprocessing import Pool

warnings.filterwarnings('ignore')
WORD = re.compile(r'\w+', re.U)
MAX_BYTES = 40 * 1024 * 1024


def tokens(text):
    return WORD.findall(text.lower())


def docx_words(path):
    from docx import Document
    from docx.oxml.ns import qn
    document = Document(path)
    out = []
    for paragraph in document.element.body.iter(qn('w:p')):
        out.extend(tokens(''.join(t.text or '' for t in paragraph.iter(qn('w:t')))))
    return out


def number_token(value):
    return '%.10g' % float(value)


def xlsx_words(path):
    import openpyxl
    book = openpyxl.load_workbook(path, read_only=True, data_only=True)
    out = []
    for sheet in book.worksheets:
        for row in sheet.iter_rows(values_only=True):
            for value in row:
                if value is None or isinstance(value, bool):
                    continue
                if isinstance(value, (int, float)):
                    out.append(number_token(value))
                elif isinstance(value, str):
                    out.extend(tokens(value))
    book.close()
    return out


def shape_words(shape, out):
    if shape.shape_type == 6:
        for child in shape.shapes:
            shape_words(child, out)
        return
    if getattr(shape, 'has_text_frame', False) and shape.has_text_frame:
        out.extend(tokens(shape.text_frame.text))
    if getattr(shape, 'has_table', False) and shape.has_table:
        for row in shape.table.rows:
            for cell in row.cells:
                out.extend(tokens(cell.text))


def pptx_words(path):
    from pptx import Presentation
    out = []
    for slide in Presentation(path).slides:
        for shape in slide.shapes:
            shape_words(shape, out)
    return out


def txt_words(path):
    with open(path, 'rb') as handle:
        return tokens(handle.read().decode('utf-8', 'replace'))


def extract(path):
    if not os.path.exists(path):
        return None, 'missing'
    if os.path.getsize(path) > MAX_BYTES:
        return None, 'toolarge'
    try:
        if path.endswith('.docx'):
            return docx_words(path), None
        if path.endswith('.xlsx'):
            return xlsx_words(path), None
        if path.endswith('.pptx'):
            return pptx_words(path), None
        return txt_words(path), None
    except Exception as error:
        return None, type(error).__name__


def family(ext):
    return 'doc' if ext in ('doc', 'dot') else ext


def reference_path(refdir, source, ext):
    fam = family(ext)
    suffix = {'doc': 'txt', 'xls': 'xlsx', 'ppt': 'pptx'}[fam]
    return os.path.join(refdir, fam, source.rsplit('.', 1)[0] + '.' + suffix)


def recall(base, got):
    if not base:
        return None
    left = collections.Counter(got)
    hit = 0
    for word, count in collections.Counter(base).items():
        hit += min(count, left.get(word, 0))
    return hit / len(base)


def score(job):
    row, files, refdir, cache = job
    result = {'id': row['id'], 'source': row['source'], 'ext': row['ext'], 'family': family(row['ext']), 'kind': row['kind'], 'outcome': row.get('outcome'), 'codes': row.get('codes', []), 'threw': bool(row.get('threw'))}
    if not row.get('output'):
        return result
    got, error = extract(os.path.join(files, row['output']))
    if error:
        result['unreadable'] = error
        return result
    result['words'] = len(got)
    result['got'] = collections.Counter(got)
    return result


def main():
    audit, refdir = sys.argv[1], sys.argv[2]
    rows = []
    for name in sorted(os.listdir(audit)):
        if name.startswith('rows-') and name.endswith('.json'):
            rows.extend(json.load(open(os.path.join(audit, name))))
    files = os.path.join(audit, 'files')
    with Pool(2) as pool:
        scored = pool.map(score, [(row, files, refdir, None) for row in rows], chunksize=16)
    healthy = {}
    refs = {}
    for item in scored:
        if item['kind'] == 'healthy' and 'got' in item:
            healthy[item['source']] = item
    for source, item in healthy.items():
        words, error = extract(reference_path(refdir, source, item['ext']))
        if not error:
            refs[source] = words
    table = collections.defaultdict(list)
    worst_invented = []
    worst_loss = []
    unreadable = collections.Counter()
    intact = {'bitflip', 'insert', 'padzero', 'prefix', 'suffix', 'zero512'}
    out_rows = []
    for item in scored:
        source = item['source']
        if source not in healthy or source not in refs:
            continue
        base = healthy[source]
        reference = refs[source]
        if base['outcome'] != 'salvaged':
            continue
        key = (item['family'], item['kind'])
        entry = {'id': item['id'], 'outcome': item['outcome'], 'codes': item['codes'], 'threw': item['threw'], 'extra': sorted(set(item['codes']) - set(base['codes']))}
        if 'unreadable' in item:
            unreadable[(item['family'], item['kind'], item['unreadable'])] += 1
            entry['unreadable'] = item['unreadable']
        if 'got' in item:
            got = item['got']
            base_counter = base['got']
            base_list = list(base_counter.elements())
            got_list = list(got.elements())
            entry['recall_ref'] = recall(reference, got_list)
            entry['recall_own'] = recall(base_list, got_list)
            foreign = [w for w in got if w not in base_counter and w not in set(reference)]
            entry['invented'] = len(foreign)
            entry['sample'] = foreign[:6]
            entry['words'] = item['words']
            if foreign:
                worst_invented.append((len(foreign), item['id'], foreign[:6]))
            if item['kind'] in intact and entry['recall_own'] is not None and entry['recall_own'] < 1:
                worst_loss.append((entry['recall_own'], item['id'], item['outcome']))
        table[key].append(entry)
        out_rows.append(entry)
    def q(values, p):
        values = sorted(values)
        return values[min(len(values) - 1, int(p * len(values)))]
    print('family kind: reads | outcomes | with output: identical-to-own recall<1 recall<0.5 median p10 | invented reads/words | unreadable')
    for key in sorted(table):
        items = table[key]
        outcomes = collections.Counter(i['outcome'] for i in items)
        with_out = [i for i in items if 'recall_own' in i and i['recall_own'] is not None]
        if with_out:
            own = [i['recall_own'] for i in with_out]
            ref = [i['recall_ref'] for i in with_out if i['recall_ref'] is not None]
            line = 'out %d same %d lt1 %d lt.5 %d med %.3f p10 %.3f refmed %.3f' % (len(with_out), sum(1 for v in own if v == 1), sum(1 for v in own if v < 1), sum(1 for v in own if v < 0.5), statistics.median(own), q(own, 0.1), statistics.median(ref) if ref else float('nan'))
        else:
            line = 'out 0'
        inv = [i for i in items if i.get('invented')]
        unread = sum(1 for i in items if 'unreadable' in i)
        threw = sum(1 for i in items if i['threw'])
        silent_inv = sum(1 for i in inv if not i['extra'])
        silent_low = sum(1 for i in with_out if i['recall_own'] < 0.5 and not i['extra'])
        print('%s %s: %d | %s | %s | invented %d/%d silent %d | silent lt.5 %d | unreadable %d threw %d' % (key[0], key[1], len(items), dict(outcomes), line, len(inv), sum(i['invented'] for i in inv), silent_inv, silent_low, unread, threw))
    print('unreadable', dict(unreadable))
    print('worst invented')
    for n, ident, sample in sorted(worst_invented, reverse=True)[:10]:
        print(' ', n, ident[-70:], sample)
    print('silent invented reads (no finding beyond the healthy read) by family and kind')
    silent = collections.Counter(i['id'].split('__')[1] for i in out_rows if i.get('invented') and not i['extra'])
    print(dict(silent))
    print('worst loss in kinds that should stay intact')
    for r, ident, outcome in sorted(worst_loss)[:10]:
        print(' ', '%.3f' % r, ident[-70:], outcome)
    json.dump(out_rows, open(os.path.join(audit, 'scored.json'), 'w'))


if __name__ == '__main__':
    main()
