import { getTree, touch, addFinding } from './package.js';
import { documentElement, elementChildren, localName, removeNode, textOf, escapeText } from './xml-repair.js';

const DATE_ELEMENTS = new Set(['created', 'modified', 'lastPrinted']);
const WHOLE = /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?)?)?$/;
const LEAD = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})?/;

function inRange(month, day, hour, minute, second) {
  const within = (value, low, high) => value === undefined || (Number(value) >= low && Number(value) <= high);
  return within(month, 1, 12) && within(day, 1, 31) && within(hour, 0, 23) && within(minute, 0, 59) && within(second, 0, 60);
}

function validDate(value) {
  const found = WHOLE.exec(value);
  return found !== null && inRange(found[2], found[3], found[4], found[5], found[6]);
}

function fitDate(value) {
  const found = LEAD.exec(value);
  if (!found || !inRange(found[2], found[3], found[4], found[5], found[6])) return null;
  return `${found[1]}-${found[2]}-${found[3]}T${found[4]}:${found[5]}:${found[6]}${found[7] || ''}${found[8] || 'Z'}`;
}

export function fitCoreDates(ctx) {
  let fitted = 0;
  let removed = 0;
  for (const name of ctx.parts.keys()) {
    if (!/^docprops\/core\.xml$/i.test(name)) continue;
    const tree = getTree(ctx, name);
    const root = tree ? documentElement(tree) : null;
    if (!root) continue;
    let changed = false;
    for (const node of elementChildren(root)) {
      if (!DATE_ELEMENTS.has(localName(node.name))) continue;
      const value = textOf(node).trim();
      if (validDate(value)) continue;
      const fit = fitDate(value);
      if (fit) {
        node.children = [{ type: 'text', raw: escapeText(fit), parent: node }];
        fitted++;
      } else {
        removeNode(node);
        removed++;
      }
      changed = true;
    }
    if (changed) touch(ctx, name);
  }
  if (fitted > 0) addFinding(ctx, 'CORE_DATE_FITTED', null, { n: fitted });
  if (removed > 0) addFinding(ctx, 'CORE_DATE_REMOVED', null, { n: removed });
}
