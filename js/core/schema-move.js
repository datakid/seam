import { decodeEntities, documentElement, localName, prefixOf, removeNode, createElement } from './xml-repair.js';
import { childEntries, fitChildren } from './schema-fit.js';

const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const LEVELS = 4;
const WORK = 4000000;

function scopeOf(node, parentScope) {
  let scope = parentScope;
  for (const [name, value] of node.attrs) {
    if (name !== 'xmlns' && !name.startsWith('xmlns:')) continue;
    if (scope === parentScope) scope = new Map(parentScope);
    scope.set(name === 'xmlns' ? '' : name.slice(6), decodeEntities(value));
  }
  return scope;
}

function resolve(name, scope) {
  const prefix = prefixOf(name);
  if (!prefix) return scope.get('') || '';
  return scope.has(prefix) ? scope.get(prefix) : null;
}

function ignorableOf(node, scope, inherited) {
  let set = inherited;
  for (const [name, value] of node.attrs) {
    if (localName(name) !== 'Ignorable' || resolve(name, scope) !== MC_NS) continue;
    if (set === inherited) set = new Set(inherited);
    for (const prefix of value.trim().split(/\s+/)) if (scope.has(prefix)) set.add(scope.get(prefix));
  }
  return set;
}

function declares(node) {
  return node.attrs.some(([name]) => name === 'xmlns' || name.startsWith('xmlns:'));
}

function wild(entry) {
  const walk = (items) => items.some((item) => item.any || (item.items && walk(item.items)));
  return walk(entry.items);
}

export function mapTree(table, tree) {
  const map = new Map();
  const loose = [];
  const top = documentElement(tree);
  if (!top) return { map, loose };
  const base = new Map([['xml', XML_NS]]);
  const topScope = scopeOf(top, base);
  const topNs = resolve(top.name, topScope);
  if (topNs === null) return { map, loose };
  const stack = [{ node: top, ns: topNs, scope: topScope, ignorable: ignorableOf(top, topScope, new Set()), entry: table.entryFor(topNs, localName(top.name)) }];
  while (stack.length > 0) {
    const info = stack.pop();
    map.set(info.node, info);
    const open = !info.entry || info.entry.kind === 'open' || wild(info.entry);
    for (const child of info.node.children) {
      if (child.type !== 'el') continue;
      const scope = scopeOf(child, info.scope);
      const ns = resolve(child.name, scope);
      if (ns === null) continue;
      if (ns === '') {
        if (!open) loose.push({ node: child, parent: info.node });
        continue;
      }
      if (table.normalise(ns) === MC_NS || info.ignorable.has(ns)) continue;
      const local = localName(child.name);
      const entry = info.entry ? childEntryOf(table, info.entry, ns, local) : table.entryFor(ns, local);
      stack.push({ node: child, ns, scope, ignorable: ignorableOf(child, scope, info.ignorable), entry });
    }
  }
  return { map, loose };
}

function childEntryOf(table, entry, ns, local) {
  const children = childEntries(table, entry);
  const key = `${table.normalise(ns)}|${local}`;
  if (children.has(key)) return children.get(key);
  return table.entryFor(ns, local);
}

export function holdsText(node, state) {
  const stack = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    state.work++;
    if (current.type === 'text' || current.type === 'cdata') {
      if (/\S/.test(current.raw)) return true;
      continue;
    }
    if (current.type === 'el') for (const child of current.children) stack.push(child);
  }
  return false;
}

function kidsOf(table, state, parent, list) {
  const info = state.map.get(parent);
  if (!info) return null;
  const kids = [];
  for (const child of list) {
    if (child.type !== 'el') continue;
    const scope = scopeOf(child, info.scope);
    const ns = resolve(child.name, scope);
    if (ns !== null && table.normalise(ns) === MC_NS) {
      if (localName(child.name) === 'AlternateContent') return null;
      continue;
    }
    if (ns !== null && info.ignorable.has(ns)) continue;
    kids.push({ node: child, ns, local: localName(child.name) });
  }
  state.work += kids.length;
  return kids;
}

function fit(table, entry, kids) {
  const result = fitChildren(table, entry, kids.map((kid) => ({ ns: kid.ns, local: kid.local })));
  if (result.ok) return result;
  return { ...result, node: result.at >= 0 && result.at < kids.length ? kids[result.at].node : null };
}

function allows(table, entry, kids, moved) {
  const children = childEntries(table, entry);
  return kids.every((kid) => !moved.has(kid.node) || children.has(`${table.normalise(kid.ns || '')}|${kid.local}`));
}

function accepts(table, entry, before, after, kids, moved) {
  if (after.ok) return true;
  if (before.ok || after.kind !== before.kind || after.node !== before.node) return false;
  if (after.node && moved.has(after.node)) return false;
  return allows(table, entry, kids, moved);
}

function blank(node) {
  return (node.type === 'text' || node.type === 'cdata') && !/\S/.test(node.raw);
}

function closeEarly(table, state, child) {
  const holder = child.parent;
  const start = holder.children.indexOf(child);
  const run = holder.children.slice(start);
  if (run.some((node) => node.type === 'el' && !state.map.has(node))) return null;
  let branch = holder;
  for (let level = 0; level < LEVELS; level++) {
    if (declares(branch)) return null;
    const target = branch.parent;
    if (!target || target.type !== 'el') return null;
    const info = state.map.get(target);
    if (!info || !info.entry || info.entry.kind === 'open') return null;
    const before = kidsOf(table, state, target, target.children);
    if (!before) return null;
    const at = target.children.indexOf(branch);
    const after = kidsOf(table, state, target, [...target.children.slice(0, at + 1), ...run, ...target.children.slice(at + 1)]);
    if (!after) return null;
    if (accepts(table, info.entry, fit(table, info.entry, before), fit(table, info.entry, after), after, new Set(run))) {
      holder.children.splice(start);
      target.children.splice(at + 1, 0, ...run);
      for (const node of run) node.parent = target;
      return run;
    }
    if (!target.children.slice(at + 1).every(blank)) return null;
    branch = target;
  }
  return null;
}

function requiredFilled(table, values, node, entry, fillAttributes) {
  fillAttributes(table, values, { node, entry });
  for (const attr of entry.attrs) {
    if (!attr.required) continue;
    if (!node.attrs.some(([name]) => localName(name) === attr.local)) return false;
  }
  return true;
}

function groups(table, state, holder, entry, run) {
  const out = [[]];
  let kids = [];
  for (const node of run) {
    if (node.type !== 'el') {
      out[out.length - 1].push(node);
      continue;
    }
    const kid = kidsOf(table, state, holder, [node]);
    if (!kid || kid.length !== 1) return null;
    const tried = fit(table, entry, [...kids, kid[0]]);
    if (kids.length > 0 && !tried.ok && tried.kind !== 'missing') {
      out.push([]);
      kids = [];
    }
    kids.push(kid[0]);
    out[out.length - 1].push(node);
  }
  for (const group of out) {
    const result = fit(table, entry, kidsOf(table, state, holder, group));
    if (!result.ok && result.kind !== 'missing') return null;
  }
  return out;
}

function split(table, values, state, child, fillAttributes) {
  const holder = child.parent;
  const info = state.map.get(holder);
  const target = holder.parent;
  if (!info || !info.entry || !target || target.type !== 'el' || declares(holder)) return null;
  const outer = state.map.get(target);
  if (!outer || !outer.entry || outer.entry.kind === 'open') return null;
  const start = holder.children.indexOf(child);
  const run = holder.children.slice(start);
  if (run.length > 256) return null;
  const rest = kidsOf(table, state, holder, holder.children.slice(0, start));
  if (!rest) return null;
  const head = fit(table, info.entry, rest);
  if (!head.ok && head.kind !== 'missing') return null;
  const parts = groups(table, state, holder, info.entry, run);
  if (!parts) return null;
  const before = kidsOf(table, state, target, target.children);
  if (!before) return null;
  const twins = parts.map(() => createElement(holder.name));
  const at = target.children.indexOf(holder);
  for (const twin of twins) {
    state.map.set(twin, { ...info, node: twin });
    twin.parent = target;
  }
  const after = kidsOf(table, state, target, [...target.children.slice(0, at + 1), ...twins, ...target.children.slice(at + 1)]);
  const drop = () => {
    for (const twin of twins) state.map.delete(twin);
    return null;
  };
  if (!after || !accepts(table, outer.entry, fit(table, outer.entry, before), fit(table, outer.entry, after), after, new Set(twins))) return drop();
  for (const twin of twins) if (!requiredFilled(table, values, twin, info.entry, fillAttributes)) return drop();
  holder.children.splice(start);
  parts.forEach((group, i) => {
    twins[i].children = group;
    for (const node of group) node.parent = twins[i];
  });
  target.children.splice(at + 1, 0, ...twins);
  return run;
}

function prefixIn(table, scope, ns, preferred) {
  const wanted = table.normalise(ns);
  if (preferred !== null && scope.has(preferred) && table.normalise(scope.get(preferred)) === wanted) return preferred;
  for (const [prefix, value] of scope) if (table.normalise(value) === wanted) return prefix;
  return null;
}

function wrap(table, values, state, child, fillAttributes) {
  const holder = child.parent;
  const info = state.map.get(holder);
  if (!info || !info.entry || info.entry.kind === 'open') return null;
  const allowed = childEntries(table, info.entry);
  const all = kidsOf(table, state, holder, holder.children);
  if (!all) return null;
  const first = all.findIndex((kid) => kid.node === child);
  if (first === -1) return null;
  const run = [];
  for (let i = first; i < all.length; i++) {
    if (i > first && allowed.has(`${table.normalise(all[i].ns || '')}|${all[i].local}`)) break;
    run.push(all[i]);
  }
  const before = fit(table, info.entry, all);
  if (!before.ok && before.node && before.node !== child && all.findIndex((kid) => kid.node === before.node) < first) return null;
  let best = null;
  let order = 0;
  for (const [key, entry] of allowed) {
    order++;
    if (!entry || entry.kind === 'open') continue;
    const inner = childEntries(table, entry);
    if (!run.every((kid) => inner.has(`${table.normalise(kid.ns || '')}|${kid.local}`))) continue;
    const inside = fit(table, entry, run);
    if (!inside.ok && inside.kind !== 'missing') continue;
    const cut = key.lastIndexOf('|');
    const ns = key.slice(0, cut);
    const local = key.slice(cut + 1);
    const prefix = prefixIn(table, info.scope, ns, prefixOf(holder.name));
    if (prefix === null) continue;
    const probe = { type: 'el', name: prefix ? `${prefix}:${local}` : local, attrs: [], children: [] };
    const kids = [...all.slice(0, first), { node: probe, ns, local }, ...all.slice(first + run.length)];
    state.work += kids.length;
    const after = fit(table, info.entry, kids);
    const later = after.node && after.node !== probe && kids.findIndex((kid) => kid.node === after.node) > first;
    if (!after.ok && after.kind !== 'missing' && !later) continue;
    const rank = [entry.attrs.filter((attr) => attr.required).length, inside.ok ? 0 : 1, order];
    if (best === null || rank[0] < best.rank[0] || (rank[0] === best.rank[0] && (rank[1] < best.rank[1] || (rank[1] === best.rank[1] && rank[2] < best.rank[2])))) best = { name: probe.name, entry, ns, rank };
  }
  if (!best) return null;
  const made = createElement(best.name);
  made.parent = holder;
  if (!requiredFilled(table, values, made, best.entry, fillAttributes)) return null;
  const nodes = holder.children;
  const startAt = nodes.indexOf(run[0].node);
  const taken = nodes.slice(startAt, nodes.indexOf(run[run.length - 1].node) + 1);
  nodes.splice(startAt, taken.length, made);
  made.children = taken;
  for (const node of taken) node.parent = made;
  state.map.set(made, { node: made, ns: best.ns, scope: info.scope, ignorable: info.ignorable, entry: best.entry });
  return taken;
}

function mark(state, nodes) {
  const stack = [...nodes];
  while (stack.length > 0) {
    const current = stack.pop();
    state.work++;
    state.moved.add(current);
    if (current.type === 'el') for (const child of current.children) stack.push(child);
  }
}

export function relocate(table, values, state, child, fillAttributes) {
  if (!child || !child.parent || state.work > WORK) return 0;
  if (state.moved.has(child) || state.moved.has(child.parent)) return 0;
  if (!state.map.has(child) || !state.map.has(child.parent)) return 0;
  const run = closeEarly(table, state, child) || split(table, values, state, child, fillAttributes) || wrap(table, values, state, child, fillAttributes);
  if (!run) return 0;
  mark(state, run);
  return run.filter((node) => node.type === 'el').length;
}

export function misfit(table, state, holder) {
  if (state.work > WORK || state.moved.has(holder)) return null;
  const info = state.map.get(holder);
  if (!info || !info.entry || info.entry.kind === 'open') return null;
  const kids = kidsOf(table, state, holder, holder.children);
  if (!kids) return null;
  const result = fit(table, info.entry, kids);
  if (result.ok || (result.kind !== 'unexpected' && result.kind !== 'repeat') || !result.node) return null;
  return result.node;
}

function candidates(table, scope, name) {
  const out = [];
  for (const [prefix, ns] of scope) {
    if (!prefix || prefix === 'xml' || !table.known.has(table.normalise(ns))) continue;
    const locals = [[name, 0]];
    if (name.length > prefix.length + 1 && name.startsWith(prefix)) {
      locals.push([name.slice(prefix.length), 1]);
      if (name.length > prefix.length + 2) locals.push([name.slice(prefix.length + 1), 2]);
    }
    for (const [local, rank] of locals) if (/^[A-Za-z_][\w.-]*$/.test(local)) out.push({ prefix, ns, local, rank });
  }
  return out;
}

export function renameLoose(table, state, loose) {
  let renamed = 0;
  let removed = 0;
  for (const { node, parent } of loose) {
    if (state.work > WORK || node.parent !== parent) continue;
    const info = state.map.get(parent);
    if (!info) continue;
    const found = candidates(table, info.scope, node.name);
    let best = null;
    let tie = false;
    for (const candidate of found) {
      let level = -1;
      let up = parent;
      for (let depth = 0; depth <= LEVELS && up && state.map.has(up); depth++) {
        const entry = state.map.get(up).entry;
        if (entry && childEntries(table, entry).has(`${table.normalise(candidate.ns)}|${candidate.local}`)) {
          level = depth;
          break;
        }
        up = up.parent;
      }
      state.work += LEVELS;
      if (level === -1) continue;
      const score = level * 4 + candidate.rank;
      if (best === null || score < best.score) {
        best = { ...candidate, score };
        tie = false;
      } else if (score === best.score && candidate.local !== best.local) tie = true;
    }
    if (best && !tie) {
      node.name = `${best.prefix}:${best.local}`;
      mark(state, [node]);
      renamed++;
      continue;
    }
    if (!holdsText(node, state)) {
      removeNode(node);
      removed++;
    }
  }
  return { renamed, removed };
}

export function moveState() {
  return { map: null, moved: new Set(), work: 0 };
}
