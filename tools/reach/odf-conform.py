import json
import sys
import zipfile
import xml.parsers.expat

MANIFEST_NS = ('urn:oasis:names:tc:opendocument:xmlns:manifest:1.0', 'http://openoffice.org/2001/manifest')
CACHE = ('Thumbnails/', 'Configurations2/', 'layout-cache')


def well_formed(data):
    parser = xml.parsers.expat.ParserCreate()
    parser.SetParamEntityParsing(xml.parsers.expat.XML_PARAM_ENTITY_PARSING_NEVER)
    try:
        parser.Parse(data, True)
        return True
    except xml.parsers.expat.ExpatError:
        return False


def manifest_entries(data):
    entries = []
    parser = xml.parsers.expat.ParserCreate(namespace_separator=' ')

    def start(name, attrs):
        ns, _, local = name.rpartition(' ')
        if ns in MANIFEST_NS and local == 'file-entry':
            entries.append((attrs.get(f'{ns} full-path'), attrs.get(f'{ns} media-type')))

    parser.StartElementHandler = start
    parser.Parse(data, True)
    return entries


def check(path):
    try:
        return inspect(path)
    except Exception as error:
        return ['unreadable: ' + str(error)[:80]]


def inspect(path):
    issues = []
    try:
        z = zipfile.ZipFile(path)
    except Exception:
        return ['not-zip']
    with z:
        infos = z.infolist()
        names = [i.filename for i in infos]
        if len(set(names)) != len(names):
            issues.append('duplicate-zip-entry')
        try:
            if z.testzip() is not None:
                issues.append('crc')
        except Exception:
            issues.append('unreadable-entry')
        files = {n for n in names if not n.endswith('/')}
        dirs = {n for n in names if n.endswith('/')}
        mimetype = z.read('mimetype').decode('latin-1') if 'mimetype' in files else None
        if 'META-INF/manifest.xml' not in files:
            return issues + ['no-manifest']
        try:
            entries = manifest_entries(z.read('META-INF/manifest.xml'))
        except Exception:
            return issues + ['manifest-not-well-formed']
        listed = [p for p, _ in entries]
        if len(set(listed)) != len(listed):
            issues.append('duplicate-manifest-entry')
        root = next((t for p, t in entries if p == '/'), None)
        if mimetype is not None and root != mimetype:
            issues.append('root-type')
        for name in sorted(files):
            if name == 'mimetype' or name.startswith('META-INF/'):
                continue
            if name not in listed:
                issues.append('unlisted')
                break
        for p in listed:
            if p in (None, '/') or p.endswith('/') or p.startswith('META-INF/') or p == 'mimetype' or p.startswith(CACHE):
                continue
            if p not in files and p + '/' not in dirs:
                issues.append('listed-missing')
                break
        for name in sorted(files):
            if not name.endswith('.xml'):
                continue
            try:
                data = z.read(name)
            except Exception:
                issues.append('unreadable-entry')
                break
            if data and not well_formed(data):
                issues.append('xml')
                break
    return issues


def main():
    files = []
    for arg in sys.argv[1:]:
        if arg.startswith('@'):
            with open(arg[1:]) as f:
                files.extend(line.strip() for line in f if line.strip())
        else:
            files.append(arg)
    for path in files:
        print(json.dumps({'file': path, 'issues': check(path)}))


if __name__ == '__main__':
    main()
