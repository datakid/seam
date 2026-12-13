import json, os, sys, zipfile, collections, statistics, re, warnings, resource, signal, html

resource.setrlimit(resource.RLIMIT_AS, (3 * 1024 ** 3, 3 * 1024 ** 3))

warnings.filterwarnings('ignore')


def norm(value):
    if value is None:
        return []
    if isinstance(value, bool):
        return [str(value).upper()]
    if isinstance(value, float) and value == int(value):
        value = int(value)
    return str(value).split()


def docx_words(path):
    import docx
    document = docx.Document(path)
    words = []
    for paragraph in document.paragraphs:
        words.extend(paragraph.text.split())
    for table in document.tables:
        for row in table.rows:
            for cell in row.cells:
                for paragraph in cell.paragraphs:
                    words.extend(paragraph.text.split())
    return words


def xlsx_words(path):
    import openpyxl
    book = openpyxl.load_workbook(path, data_only=False, read_only=True)
    words = []
    for sheet in book.worksheets:
        for row in sheet.iter_rows(values_only=True):
            for value in row:
                words.extend(norm(value))
    return words


def pptx_words(path):
    import pptx
    deck = pptx.Presentation(path)
    words = []

    def shape_words(shape):
        if shape.has_text_frame:
            for paragraph in shape.text_frame.paragraphs:
                words.extend(''.join(run.text for run in paragraph.runs).split())
        if getattr(shape, 'has_table', False) and shape.has_table:
            for row in shape.table.rows:
                for cell in row.cells:
                    words.extend(cell.text.split())
        if shape.shape_type == 6:
            for inner in shape.shapes:
                shape_words(inner)

    for slide in deck.slides:
        for shape in slide.shapes:
            shape_words(shape)
    return words


READERS = {'docx': docx_words, 'dotx': docx_words, 'docm': docx_words, 'xlsx': xlsx_words, 'xlsm': xlsx_words, 'xltx': xlsx_words, 'pptx': pptx_words, 'potx': pptx_words, 'ppsx': pptx_words}


TEXT_NODE = re.compile(r'>([^<>]+)<')
MARKUP = re.compile(r'="|/>|</?[A-Za-z][\w]*:')


def universe(path):
    words = set()
    try:
        with zipfile.ZipFile(path) as archive:
            for name in archive.namelist():
                if name.endswith('.xml'):
                    for chunk in TEXT_NODE.findall(archive.read(name).decode('utf-8', 'replace')):
                        for word in html.unescape(chunk).split():
                            words.add(word)
                            if re.fullmatch(r'-?\d+\.0+', word):
                                words.add(word.split('.')[0])
    except Exception:
        return None
    return words


def on_alarm(signum, frame):
    raise TimeoutError('library read took over 25 s')


signal.signal(signal.SIGALRM, on_alarm)


def read(path):
    ext = path.rsplit('.', 1)[-1].lower()
    reader = READERS.get(ext)
    if reader is None:
        return None, f'no reader for .{ext}'
    signal.alarm(25)
    try:
        return collections.Counter(reader(path)), None
    except (Exception, MemoryError) as error:
        return None, f'{type(error).__name__}: {str(error)[:90]}'
    finally:
        signal.alarm(0)


def main():
    base, srcdir = sys.argv[1], sys.argv[2]
    rows = []
    for name in sorted(os.listdir(base)):
        if name.startswith('rows-') and name.endswith('.json'):
            rows.extend(json.load(open(os.path.join(base, name))))
    cache = {}
    universes = {}
    triaged = set(json.load(open('corpus/manifest/triage.json')).keys()) if os.path.exists('corpus/manifest/triage.json') else set()
    result = []
    for number, r in enumerate(rows):
        if number % 200 == 0:
            print('progress', number, len(rows), file=sys.stderr, flush=True)
        src = r['source']
        if src not in cache:
            cache[src] = read(os.path.join(srcdir, src))
        orig, orig_error = cache[src]
        row = {'id': r['id'], 'source': src, 'kind': r['kind'], 'outcome': r.get('outcome'), 'family': src.rsplit('.', 1)[-1]}
        if r['kind'] == 'healthy':
            row['triaged'] = src.rsplit('.', 1)[0] in triaged
            row['origError'] = orig_error
            result.append(row)
            continue
        if not r.get('output') or orig is None:
            result.append(row)
            continue
        out_path = os.path.join(base, 'files', r['output'])
        row['outExt'] = r['output'].rsplit('.', 1)[-1]
        got, error = read(out_path)
        if got is None:
            row['openError'] = error
            result.append(row)
            continue
        total = sum(orig.values())
        shared = sum((orig & got).values())
        extra = got - orig
        if src not in universes:
            universes[src] = universe(os.path.join(srcdir, src))
        known = universes[src] or set()
        foreign = {w: n for w, n in extra.items() if w not in known}
        row.update({'orig': total, 'out': sum(got.values()), 'recall': (shared / total) if total else 1.0, 'invented': sum(foreign.values()), 'notInReaderView': sum(extra.values()) - sum(foreign.values()), 'markup': sum(n for w, n in foreign.items() if MARKUP.search(w)), 'sample': [w[:30] for w in list(foreign)[:4]]})
        result.append(row)
    json.dump(result, open(os.path.join(base, 'scored.json'), 'w'))
    hb = [x for x in result if x['kind'] == 'healthy']
    clean = [x for x in hb if not x.get('triaged')]
    print('healthy', len(hb), 'of which triaged as defective originals', len(hb) - len(clean), collections.Counter(x['outcome'] for x in clean), 'original not readable by the library:', sum(1 for x in hb if x.get('origError')))
    for outcome in ('repaired', 'partial', 'salvaged'):
        v = [x for x in result if x['outcome'] == outcome and x['kind'] != 'healthy']
        opened = [x for x in v if 'recall' in x]
        failed = [x for x in v if 'openError' in x]
        if not v:
            continue
        print(f'{outcome}: {len(v)} outputs, library opens {len(opened)}, fails {len(failed)}; median recall {round(statistics.median(x["recall"] for x in opened), 3) if opened else None}; with words found nowhere in the original {sum(1 for x in opened if x["invented"] > 0)} (total {sum(x["invented"] for x in opened)}), of which markup-like {sum(x["markup"] for x in opened)}; words the original holds but the library does not read there {sum(x["notInReaderView"] for x in opened)}')
        errs = collections.Counter(re.sub(r"[0-9]+", "N", x['openError'])[:80] for x in failed)
        for e, n in errs.most_common(4):
            print('   ', n, e)
    print('outcomes', collections.Counter((x['kind'] != 'healthy', x['outcome']) for x in result))


main()
