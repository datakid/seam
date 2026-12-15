import { getTree, touch, addFinding, relsTreeFor, relPrefixSet, relAttr, resolveTarget, readRelationships, addRelationship } from '../package.js';
import { documentElement, localName, descendants, elementChildren, removeNode, setAttr, getAttr, createElement, prefixOf } from '../xml-repair.js';
import { REL_BASE } from '../constants.js';

function addSlideBody(ctx, slide) {
  const tree = getTree(ctx, slide.path);
  const root = tree ? documentElement(tree) : null;
  if (!root || localName(root.name) !== 'sld' || elementChildren(root, 'cSld').length > 0) return false;
  const prefix = prefixOf(root.name);
  const name = (local) => (prefix ? `${prefix}:${local}` : local);
  const group = createElement(name('nvGrpSpPr'), [], [createElement(name('cNvPr'), [['id', '1'], ['name', '']]), createElement(name('cNvGrpSpPr')), createElement(name('nvPr'))]);
  const body = createElement(name('cSld'), [], [createElement(name('spTree'), [], [group, createElement(name('grpSpPr'))])]);
  body.parent = root;
  root.children.unshift(body);
  touch(ctx, slide.path);
  return true;
}

export function applyPptx(ctx) {
  const tree = getTree(ctx, ctx.main);
  const root = tree ? documentElement(tree) : null;
  if (!root || localName(root.name) !== 'presentation') return { salvage: 'mainBroken' };
  const prefixes = relPrefixSet(root);
  const { tree: relsTree } = relsTreeFor(ctx, ctx.main);
  const rels = relsTree ? readRelationships(relsTree) : [];
  let changed = false;

  const resolve = (node) => {
    const id = relAttr(node, prefixes);
    const rel = rels.find((r) => r.id === id && !r.external);
    return rel ? ctx.index.canonical(resolveTarget(ctx.main, rel.target)) : null;
  };

  const masterList = elementChildren(root, 'sldMasterIdLst')[0];
  const masters = masterList ? elementChildren(masterList, 'sldMasterId') : [];
  const validMasters = [];
  let removedMasters = 0;
  for (const node of masters) {
    const path = resolve(node);
    if (path) validMasters.push(path);
    else {
      removeNode(node);
      removedMasters++;
      changed = true;
    }
  }
  if (validMasters.length === 0) return { salvage: 'noMaster' };
  if (removedMasters > 0) addFinding(ctx, 'PPTX_MASTER_REMOVED', ctx.main, { n: removedMasters });

  let firstLayout = null;
  for (const master of new Set(validMasters)) {
    const { tree: masterRels } = relsTreeFor(ctx, master);
    if (!masterRels) continue;
    for (const rel of readRelationships(masterRels)) {
      if (!rel.type.endsWith('/slideLayout') || rel.external) continue;
      const path = ctx.index.canonical(resolveTarget(master, rel.target));
      const layout = path && getTree(ctx, path);
      if (!layout || localName(documentElement(layout)?.name || '') !== 'sldLayout') continue;
      const back = relsTreeFor(ctx, path).tree;
      if (!back || !readRelationships(back).some(r => !r.external && r.type.endsWith('/slideMaster') && ctx.index.canonical(resolveTarget(path, r.target)) === master)) continue;
      firstLayout = path;
      break;
    }
    if (firstLayout) break;
  }

  const slideList = elementChildren(root, 'sldIdLst')[0];
  const slideNodes = slideList ? elementChildren(slideList, 'sldId') : [];
  const slides = [];
  slideNodes.forEach((node, index) => {
    const path = resolve(node);
    if (path) slides.push({ node, path, number: index + 1 });
    else {
      removeNode(node);
      changed = true;
      addFinding(ctx, 'PPTX_SLIDE_REMOVED', ctx.main, { number: index + 1 });
    }
  });

  const used = new Set();
  const offenders = [];
  for (const slide of slides) {
    const raw = getAttr(slide.node, 'id');
    const value = raw !== null && /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isInteger(value) || value < 256 || value > 2147483647 || used.has(value)) offenders.push(slide);
    else used.add(value);
  }
  if (offenders.length > 0) {
    let next = 256;
    for (const slide of offenders) {
      while (used.has(next)) next++;
      setAttr(slide.node, 'id', String(next));
      used.add(next);
    }
    changed = true;
    addFinding(ctx, 'PPTX_SLIDE_IDS', ctx.main, { n: offenders.length });
  }
  if (changed) touch(ctx, ctx.main);

  for (const slide of slides) {
    const { path: slideRels, tree: slideRelsTree } = relsTreeFor(ctx, slide.path);
    const list = slideRelsTree ? readRelationships(slideRelsTree) : [];
    const layouts = list.filter((r) => r.type.endsWith('/slideLayout') && !r.external && ctx.index.has(resolveTarget(slide.path, r.target)));
    if (layouts.length === 0) {
      if (!firstLayout) return { salvage: 'noLayout' };
      addRelationship(ctx, slide.path, REL_BASE + 'slideLayout', firstLayout);
      addFinding(ctx, 'PPTX_LAYOUT_RELINKED', slide.path, { number: slide.number });
    }
  }
  let emptied = 0;
  for (const slide of slides) if (addSlideBody(ctx, slide)) emptied++;
  if (emptied > 0) addFinding(ctx, 'PPTX_SLIDE_BODY_ADDED', ctx.main, { n: emptied });
  ctx.slideCount = slides.length;
  ctx.inventory.slides = { expected: slideNodes.length, recovered: slides.length };
  return {};
}
