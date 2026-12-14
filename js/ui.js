import { copy } from './copy.js';
import { groupFindings, evidenceLines } from './core/report.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function lookup(path) {
  return path.split('.').reduce((node, key) => (node === undefined ? undefined : node[key]), copy);
}

export function applyCopy(root) {
  for (const el of root.querySelectorAll('[data-copy]')) {
    const value = lookup(el.getAttribute('data-copy'));
    if (typeof value === 'string') el.textContent = value;
  }
}

export function buildScope(container) {
  container.textContent = '';
  const intro = document.createElement('p');
  intro.textContent = copy.scope.intro;
  container.appendChild(intro);
  for (const section of copy.scope.sections) {
    const heading = document.createElement('h3');
    heading.textContent = section.heading;
    container.appendChild(heading);
    if (section.items) {
      const ul = document.createElement('ul');
      for (const item of section.items) {
        const li = document.createElement('li');
        li.textContent = item;
        ul.appendChild(li);
      }
      container.appendChild(ul);
    } else {
      const p = document.createElement('p');
      p.textContent = section.text;
      container.appendChild(p);
    }
  }
}

export function setupScope(openButton, closeButton, dialog) {
  openButton.addEventListener('click', () => {
    if (!dialog.open) dialog.showModal();
  });
  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

export function formatSize(bytes) {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1000 * 1000) return `${Math.round(bytes / 1000)} KB`;
  if (bytes < 1000 * 1000 * 1000) return `${(bytes / 1000000).toFixed(bytes < 10000000 ? 1 : 1)} MB`;
  return `${(bytes / 1000000000).toFixed(1)} GB`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function downloadIcon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M8 2.5v8m0 0L4.8 7.3M8 10.5l3.2-3.2M3 13h10');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.5');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
  return svg;
}

const BADGE = {
  noProblems: 'b-clean',
  repaired: 'b-ok',
  partial: 'b-partial',
  salvaged: 'b-salvage',
  failed: 'b-fail',
  notSupported: 'b-neutral',
  notProcessed: 'b-neutral'
};

function splitName(name) {
  const keep = Math.min(10, Math.max(0, name.length - 1));
  if (name.length <= 12) return [name, ''];
  return [name.slice(0, name.length - keep), name.slice(name.length - keep)];
}

function extensionChip(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1, dot + 5).toUpperCase() : '—';
}

export function createRenderer(list, actions) {
  const rows = new Map();

  function buildRow(item) {
    const li = el('li', 'item enter');
    li.dataset.id = String(item.id);
    const row = el('div', 'row');
    const main = el('button', 'row-main');
    main.type = 'button';
    main.setAttribute('aria-expanded', 'false');
    main.setAttribute('aria-controls', `report-${item.id}`);
    const chip = el('span', 'chip');
    const name = el('span', 'name');
    const [start, end] = splitName(item.name);
    const nameStart = el('span', 'name-start', start);
    const nameEnd = el('span', 'name-end', end);
    name.append(nameStart, nameEnd);
    const size = el('span', 'size', formatSize(item.size));
    const badge = el('span', 'badge b-neutral');
    const chev = el('span', 'chev');
    chev.setAttribute('aria-hidden', 'true');
    main.append(chip, name, size, badge, chev);
    const dl = el('button', 'dl');
    dl.type = 'button';
    dl.hidden = true;
    dl.appendChild(downloadIcon());
    row.append(main, dl);
    const progress = el('div', 'progress');
    progress.setAttribute('aria-hidden', 'true');
    const report = el('div', 'report');
    report.id = `report-${item.id}`;
    report.hidden = true;
    li.append(row, progress, report);

    const ref = { li, main, chip, badge, dl, progress, report, built: null };
    main.addEventListener('click', () => {
      const open = main.getAttribute('aria-expanded') === 'true';
      main.setAttribute('aria-expanded', open ? 'false' : 'true');
      report.hidden = open;
    });
    dl.addEventListener('click', () => actions.download(ref.item, 'output'));
    li.addEventListener('animationend', () => li.classList.remove('enter'));
    rows.set(item.id, ref);
    return ref;
  }

  function buildViewBlock(view) {
    const box = el('div', 'view');
    if (view.large) {
      box.appendChild(el('p', 'view-more', copy.view.large));
      return box;
    }
    box.appendChild(el('h2', null, copy.view.heading[view.kind]));
    if (view.kind === 'document') {
      const list = el('ul', 'view-lines');
      for (const line of view.lines) list.appendChild(el('li', null, line));
      box.appendChild(list);
    } else if (view.kind === 'workbook') {
      for (const sheet of view.sheets) {
        const table = el('table', 'view-grid');
        table.appendChild(el('caption', null, sheet.name));
        const body = el('tbody');
        const width = Math.max(1, ...sheet.rows.map((row) => row.length));
        for (const row of sheet.rows) {
          const tr = el('tr');
          for (let i = 0; i < width; i++) tr.appendChild(el('td', null, row[i] === undefined ? '' : row[i]));
          body.appendChild(tr);
        }
        table.appendChild(body);
        box.appendChild(table);
      }
    } else {
      const list = el('ol', 'view-slides');
      for (const slide of view.slides) list.appendChild(el('li', slide.title ? null : 'untitled', slide.title || copy.view.untitled));
      box.appendChild(list);
    }
    if (view.more > 0) box.appendChild(el('p', 'view-more', copy.view.more[view.kind](view.more)));
    return box;
  }

  function exportButton(item, kind, label) {
    const button = el('button', 'btn', label);
    button.type = 'button';
    button.addEventListener('click', async () => {
      button.disabled = true;
      const ok = await actions.exportOutput(item, kind);
      button.disabled = false;
      if (ok) return;
      button.textContent = copy.view.exportEmpty;
      setTimeout(() => {
        button.textContent = label;
      }, 1800);
    });
    return button;
  }

  function buildPasswordForm(item) {
    const id = `password-${item.id}`;
    const form = el('form', 'password-form');
    const label = el('label', 'password-label', copy.encrypted.label);
    label.htmlFor = id;
    const input = el('input', 'password-input');
    input.id = id;
    input.type = 'password';
    input.name = id;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('autocapitalize', 'off');
    const button = el('button', 'btn primary', copy.encrypted.open);
    button.type = 'submit';
    form.append(label, input, button);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (input.value.length === 0) {
        input.focus();
        return;
      }
      const value = input.value;
      input.value = '';
      actions.setPassword(item, value);
    });
    return form;
  }

  function buildReport(ref, item) {
    const result = item.result;
    const panel = ref.report;
    panel.textContent = '';
    panel.appendChild(el('p', 'report-file', item.name));
    panel.appendChild(el('p', 'report-summary', result.sentence));
    const evidence = evidenceLines(result);
    if (evidence.length) {
      const grid = el('div', 'evidence');
      for (const line of evidence) grid.appendChild(el('span', null, line));
      panel.appendChild(grid);
    }
    if (result.password) panel.appendChild(buildPasswordForm(item));
    const groups = groupFindings(result.findings);
    for (const key of ['loss', 'repaired', 'noted']) {
      if (groups[key].length === 0) continue;
      panel.appendChild(el('h2', null, copy.report.groups[key]));
      const ul = el('ul');
      for (const f of groups[key]) {
        const li = el('li', key);
        const span = el('span', null, f.text);
        if (f.part) span.appendChild(el('code', null, f.part));
        li.appendChild(span);
        ul.appendChild(li);
      }
      panel.appendChild(ul);
    }
    if (result.preview) {
      const pre = el('pre', 'preview', result.preview);
      pre.tabIndex = 0;
      pre.setAttribute('role', 'region');
      pre.setAttribute('aria-label', copy.report.previewTitle);
      panel.appendChild(pre);
    } else if (result.view) {
      panel.appendChild(buildViewBlock(result.view));
    }
    if (result.output) {
      panel.appendChild(el('p', 'report-note', `${copy.verify.line(result)} ${copy.verify.advice}`));
    }
    if (actions.canAddCopy(item)) panel.appendChild(el('p', 'report-note', copy.report.addCopyHint));
    if (actions.canAddDonor(item)) panel.appendChild(el('p', 'report-note', copy.report.addDonorHint));
    const offered = Boolean(result.offers && result.output && result.extraOutput);
    if (offered) panel.appendChild(el('p', 'report-note', result.offers.extra === 'strict' ? copy.report.offersNoteStrict : copy.report.offersNote));
    const buttons = el('div', 'actions');
    if (result.output) {
      const label = result.outcome === 'salvaged' ? copy.btn.downloadSalvage : offered ? copy.btn.downloadMostComplete : copy.btn.download;
      const primary = el('button', 'btn primary', label);
      primary.type = 'button';
      primary.addEventListener('click', () => actions.download(item, 'output'));
      buttons.appendChild(primary);
    }
    if (result.extraOutput) {
      const extra = el('button', 'btn', offered ? copy.btn.downloadMostLikely : copy.btn.downloadSalvage);
      extra.type = 'button';
      extra.addEventListener('click', () => actions.download(item, 'extraOutput'));
      buttons.appendChild(extra);
    }
    if (result.view && !result.preview) {
      if (result.view.exports.text) buttons.appendChild(exportButton(item, 'text', copy.btn.exportText));
      if (result.view.exports.csv) buttons.appendChild(exportButton(item, 'csv', copy.btn.exportCsv));
      if (result.view.exports.media) buttons.appendChild(exportButton(item, 'media', copy.btn.exportMedia));
    }
    const copyButton = el('button', 'btn', copy.btn.copyReport);
    copyButton.type = 'button';
    copyButton.addEventListener('click', () => actions.copyReport(item, copyButton));
    const saveButton = el('button', 'btn', copy.btn.saveReport);
    saveButton.type = 'button';
    saveButton.addEventListener('click', () => actions.saveReport(item));
    buttons.append(copyButton, saveButton);
    if (actions.canAddCopy(item)) {
      const more = el('button', 'btn', copy.btn.addCopy);
      more.type = 'button';
      more.addEventListener('click', () => actions.addCopy(item));
      buttons.appendChild(more);
    }
    if (actions.canAddDonor(item)) {
      const donor = el('button', 'btn', copy.btn.addDonor);
      donor.type = 'button';
      donor.addEventListener('click', () => actions.addDonor(item));
      buttons.appendChild(donor);
    }
    panel.appendChild(buttons);
  }

  function update(item) {
    const ref = rows.get(item.id) || buildRow(item);
    ref.item = item;
    const result = item.result;
    if (result) {
      ref.chip.textContent = result.detected.chip;
      ref.badge.className = `badge ${BADGE[result.outcome]}`;
      ref.badge.textContent = result.password ? copy.outcomes.passwordNeeded : copy.outcomes[result.outcome];
      const hasOutput = Boolean(result.output);
      ref.dl.hidden = !hasOutput;
      ref.li.classList.toggle('has-output', hasOutput);
      if (hasOutput) {
        const label = result.outcome === 'salvaged' ? copy.btn.downloadSalvage : copy.btn.download;
        ref.dl.setAttribute('aria-label', label);
        ref.dl.dataset.tip = label;
      }
      ref.progress.dataset.p = '100';
      ref.progress.classList.add('done');
      if (ref.built !== result) {
        buildReport(ref, item);
        ref.built = result;
        if (result.password || rows.size === 1) {
          ref.report.hidden = false;
          ref.main.setAttribute('aria-expanded', 'true');
        }
      }
    } else {
      ref.dl.hidden = true;
      ref.li.classList.remove('has-output');
      ref.progress.classList.remove('done');
      ref.built = null;
      ref.report.hidden = true;
      ref.main.setAttribute('aria-expanded', 'false');
      ref.chip.textContent = extensionChip(item.name);
      ref.badge.className = 'badge b-neutral';
      const phase = { identify: 'Identifying', zip: 'Reading archive', xml: 'Checking XML', package: 'Checking links', verify: 'Verifying', write: 'Building copy' };
      ref.badge.textContent = item.status === 'working' ? phase[item.stage] || copy.status.working : copy.status.queued;
      ref.progress.dataset.p = String(Math.min(100, Math.round(item.pct / 5) * 5));
    }
  }

  function sync(items) {
    const ids = new Set(items.map((item) => item.id));
    for (const [id, ref] of rows) {
      if (!ids.has(id)) {
        ref.li.remove();
        rows.delete(id);
      }
    }
    for (const item of items) {
      const existed = rows.has(item.id);
      update(item);
      if (!existed) list.appendChild(rows.get(item.id).li);
    }
  }

  return { sync, update };
}

export function summaryCounts(items) {
  const counts = { n: items.length, r: 0, p: 0, s: 0, f: 0, done: 0, outputs: 0 };
  for (const item of items) {
    const result = item.result;
    if (!result) continue;
    counts.done++;
    if (result.output) counts.outputs++;
    if (result.outcome === 'repaired') counts.r++;
    else if (result.outcome === 'partial') counts.p++;
    else if (result.outcome === 'salvaged') counts.s++;
    else if (result.outcome === 'failed' || result.outcome === 'notSupported' || result.outcome === 'notProcessed') counts.f++;
  }
  return counts;
}

export function setupDrop(parts, onFiles) {
  const { zone, input, button, label, or } = parts;
  let depth = 0;
  let state = 'idle';
  let compact = false;
  let timer = null;

  function refresh() {
    zone.classList.toggle('over', state === 'over');
    zone.classList.toggle('invalid', state === 'invalid');
    zone.classList.toggle('compact', compact);
    if (state === 'invalid') label.textContent = copy.drop.folder;
    else if (state === 'over') label.textContent = copy.drop.over;
    else label.textContent = compact ? copy.drop.compact : copy.drop.idle;
    or.hidden = compact;
  }

  function hasFiles(event) {
    const types = event.dataTransfer && event.dataTransfer.types;
    return Boolean(types) && Array.from(types).includes('Files');
  }

  function collect(dataTransfer) {
    const files = [];
    let folders = 0;
    const items = dataTransfer.items ? Array.from(dataTransfer.items).filter((item) => item.kind === 'file') : [];
    if (items.length > 0) {
      for (const item of items) {
        const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
        if (entry && entry.isDirectory) {
          folders++;
          continue;
        }
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    } else {
      files.push(...Array.from(dataTransfer.files));
    }
    return { files, folders };
  }

  window.addEventListener('dragenter', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth++;
    clearTimeout(timer);
    state = 'over';
    refresh();
  });
  window.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (event) => {
    if (!hasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) {
      state = 'idle';
      refresh();
    }
  });
  window.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth = 0;
    const { files, folders } = collect(event.dataTransfer);
    if (files.length === 0 && folders > 0) {
      state = 'invalid';
      refresh();
      timer = setTimeout(() => {
        state = 'idle';
        refresh();
      }, 3000);
      return;
    }
    state = 'idle';
    refresh();
    if (files.length > 0) onFiles(files);
  });

  button.addEventListener('click', () => input.click());
  zone.addEventListener('click', (event) => {
    if (!event.target.closest('input,button')) input.click();
  });
  input.addEventListener('change', () => {
    const files = Array.from(input.files);
    input.value = '';
    if (files.length > 0) onFiles(files);
  });

  refresh();

  return {
    setCompact(value) {
      compact = value;
      refresh();
    }
  };
}
