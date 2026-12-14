import json
import sys

rows = []
for line in open(sys.argv[1]):
    try:
        d = json.loads(line)
    except Exception:
        rows.append('unparsed: ' + line[:120].strip())
        continue
    rows.append(' | '.join([d['file'], d['label'], str(d['seconds']) + ' s', str(d['peakBrowserMB']) + ' MB', 'crashed ' + str(d['crashed'])]))
print('::notice title=' + sys.argv[2] + '::' + '%0A'.join(rows))
