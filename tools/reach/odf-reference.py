import json
import threading
import os
import signal
import subprocess
import sys
import tempfile
import time
import zipfile

import uno
import unohelper
from com.sun.star.beans import PropertyValue
from com.sun.star.task import XInteractionHandler

PORT = int(os.environ.get('LO_PORT', '2083'))


def prop(name, value):
    p = PropertyValue()
    p.Name = name
    p.Value = value
    return p


class Recorder(unohelper.Base, XInteractionHandler):
    def __init__(self):
        self.requests = []

    def handle(self, request):
        req = request.getRequest()
        name = getattr(req, 'typeName', None) or type(req).__name__
        detail = ''
        try:
            detail = str(req.Message)[:200]
        except Exception:
            pass
        self.requests.append({'type': str(name), 'message': detail})
        conts = request.getContinuations()
        for cont in conts:
            text = repr(cont)
            if 'Abort' in text or 'Disapprove' in text:
                cont.select()
                return
        if conts:
            conts[-1].select()


def start_office(profile):
    args = ['soffice', f'-env:UserInstallation=file://{profile}', '--headless', '--norestore', '--nolockcheck', '--invisible',
            f'--accept=socket,host=127.0.0.1,port={PORT};urp;StarOffice.ComponentContext']
    proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    local = uno.getComponentContext()
    resolver = local.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver', local)
    for _ in range(120):
        try:
            ctx = resolver.resolve(f'uno:socket,host=127.0.0.1,port={PORT};urp;StarOffice.ComponentContext')
            desktop = ctx.ServiceManager.createInstanceWithContext('com.sun.star.frame.Desktop', ctx)
            return proc, desktop
        except Exception:
            time.sleep(0.5)
    kill_office(proc)
    raise RuntimeError('office did not start')


def kill_office(proc):
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except Exception:
        pass
    try:
        proc.wait(timeout=30)
    except Exception:
        pass


def package_facts(path):
    facts = {'zip': False}
    try:
        with zipfile.ZipFile(path) as z:
            infos = z.infolist()
            facts['zip'] = True
            facts['first'] = infos[0].filename if infos else None
            facts['firstStored'] = bool(infos) and infos[0].compress_type == 0
            facts['bad'] = z.testzip()
            names = [i.filename for i in infos]
            facts['entries'] = len(names)
            facts['encrypted'] = False
            if 'META-INF/manifest.xml' in names:
                facts['encrypted'] = b'encryption-data' in z.read('META-INF/manifest.xml')
            if 'mimetype' in names:
                facts['mimetype'] = z.read('mimetype').decode('latin-1')[:100]
    except Exception as error:
        facts['error'] = str(error)[:200]
    return facts


LIMIT = 180


def judge(desktop, path):
    recorder = Recorder()
    url = uno.systemPathToFileUrl(os.path.abspath(path))
    args = (prop('Hidden', True), prop('ReadOnly', True), prop('RepairPackage', False), prop('InteractionHandler', recorder), prop('MacroExecutionMode', 0), prop('UpdateDocMode', 0))
    out = {'load': False}
    try:
        doc = desktop.loadComponentFromURL(url, '_blank', 0, args)
        out['load'] = doc is not None
        if doc is not None:
            try:
                out['service'] = next((s for s in ('com.sun.star.text.TextDocument', 'com.sun.star.sheet.SpreadsheetDocument', 'com.sun.star.presentation.PresentationDocument', 'com.sun.star.drawing.DrawingDocument', 'com.sun.star.formula.FormulaProperties', 'com.sun.star.chart2.ChartDocument') if doc.supportsService(s)), None)
            except Exception:
                pass
            doc.close(True)
    except Exception as error:
        if 'disposed' in str(error) or 'DisposedException' in type(error).__name__:
            raise
        out['error'] = str(error)[:200]
    out['requests'] = recorder.requests
    return out


def main():
    if len(sys.argv) < 3:
        print('usage: odf-reference.py <out.jsonl> <file|@list>...', file=sys.stderr)
        sys.exit(2)
    out_path = sys.argv[1]
    files = []
    for arg in sys.argv[2:]:
        if arg.startswith('@'):
            with open(arg[1:]) as f:
                files.extend(line.strip() for line in f if line.strip())
        else:
            files.append(arg)
    done = set()
    if os.path.exists(out_path):
        with open(out_path) as f:
            for line in f:
                try:
                    done.add(json.loads(line)['file'])
                except Exception:
                    pass
    profile = tempfile.mkdtemp(prefix='seam-ref-')
    proc, desktop = start_office(profile)
    count = 0
    with open(out_path, 'a') as out:
        for path in files:
            if path in done:
                continue
            row = {'file': path, **package_facts(path)}
            for attempt in range(2):
                fired = threading.Event()
                timer = threading.Timer(LIMIT, lambda p=proc: (fired.set(), kill_office(p)))
                timer.start()
                try:
                    row.update(judge(desktop, path))
                    row.pop('crash', None)
                except Exception as error:
                    row['crash'] = str(error)[:200]
                finally:
                    timer.cancel()
                if fired.is_set():
                    row = {'file': path, **package_facts(path), 'load': None, 'timeout': LIMIT}
                if fired.is_set() or 'crash' in row:
                    kill_office(proc)
                    proc, desktop = start_office(profile)
                if fired.is_set() or 'crash' not in row:
                    break
            out.write(json.dumps(row) + '\n')
            out.flush()
            count += 1
            if count % 200 == 0:
                try:
                    desktop.terminate()
                except Exception:
                    pass
                time.sleep(1)
                kill_office(proc)
                proc, desktop = start_office(profile)
    try:
        desktop.terminate()
    except Exception:
        pass
    time.sleep(1)
    kill_office(proc)


if __name__ == '__main__':
    main()
