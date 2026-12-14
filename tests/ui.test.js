import { test, assert, eq } from './harness.js';
import { docx, xlsx, pptx } from './fixtures.js';
import { deleteDirectory, truncate, zeroMain, hollowMain } from './corrupt.js';
import { unzipSync } from '../vendor/fflate.module.js';
import { agileFile } from './crypt-fixtures.js';
import { copy } from '../js/copy.js';

const encode = (text) => new TextEncoder().encode(text);

async function waitFor(check, ms = 20000, label = 'condition') {
  const started = performance.now();
  for (;;) {
    const value = check();
    if (value) return value;
    if (performance.now() - started > ms) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function openApp(search = '') {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'width:900px;height:700px;position:absolute;left:-9999px;top:0';
  frame.src = `../index.html${search}`;
  document.body.appendChild(frame);
  await new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  const w = frame.contentWindow;
  const doc = w.document;
  await waitFor(() => doc.getElementById('drop-label') && doc.getElementById('drop-label').textContent !== '', 5000, 'app start');
  const violations = [];
  doc.addEventListener('securitypolicyviolation', (event) => violations.push(event.violatedDirective));
  const captured = [];
  w.URL.createObjectURL = (blob) => {
    captured.push(blob);
    return 'blob:captured';
  };
  w.URL.revokeObjectURL = () => {};
  return {
    w,
    doc,
    violations,
    captured,
    close() {
      w.localStorage.removeItem('seam-theme');
      frame.remove();
    }
  };
}

function add(app, files) {
  const transfer = new app.w.DataTransfer();
  for (const file of files) transfer.items.add(new app.w.File([file.bytes], file.name, { lastModified: file.modified || 1700000000000 }));
  const input = app.doc.getElementById('file-input');
  input.files = transfer.files;
  input.dispatchEvent(new app.w.Event('change'));
}

function rows(app) {
  return Array.from(app.doc.querySelectorAll('#list .item'));
}

function badges(app) {
  return rows(app).map((row) => row.querySelector('.badge').textContent);
}

const busy = new Set(['Queued', 'Checking', ...Object.values(copy.status.phase)]);

async function settled(app, count) {
  await waitFor(() => rows(app).length === count && badges(app).every((b) => !busy.has(b)), 30000, 'rows to settle');
}

const PDF = encode(`%PDF-1.7\n${'x'.repeat(200)}`);

function mixed() {
  return [
    { name: 'Letter.docx', bytes: deleteDirectory(docx()) },
    { name: 'Budget.xlsx', bytes: truncate(xlsx(), 0.5) },
    { name: 'Ledger.xlsx', bytes: hollowMain(xlsx(), 'xlsx') },
    { name: 'Scan.docx', bytes: PDF },
    { name: 'Clean.pptx', bytes: pptx() },
    { name: 'Broken.docx', bytes: zeroMain(docx(), 'docx') }
  ];
}

test('ui: a mixed batch gets the right outcome, chip and summary per row', async () => {
  const app = await openApp();
  try {
    add(app, mixed());
    await settled(app, 6);
    eq(badges(app), ['Repaired', 'Partially repaired', 'Salvaged text', 'Not supported', 'No problems found', 'Could not repair']);
    eq(rows(app).map((row) => row.querySelector('.chip').textContent), ['DOCX', 'XLSX', 'XLSX', 'PDF', 'PPTX', 'DOCX']);
    eq(app.doc.getElementById('summary').textContent, '6 files · 1 repaired · 1 partially repaired · 1 salvaged · 2 could not be repaired');
    eq(app.violations, []);
  } finally {
    app.close();
  }
});

test('ui: the download button sits outside the expand button and appears only with an output', async () => {
  const app = await openApp();
  try {
    add(app, mixed());
    await settled(app, 6);
    const list = rows(app);
    for (const row of list) assert(!row.querySelector('.row-main .dl'), 'download inside expand button');
    eq(list.map((row) => !row.querySelector('.dl').hidden), [true, true, true, false, false, false]);
    for (const row of list) {
      const main = row.querySelector('.row-main');
      eq(main.tagName, 'BUTTON');
      assert(main.getAttribute('aria-controls') === row.querySelector('.report').id, 'aria-controls');
    }
  } finally {
    app.close();
  }
});

test('ui: expanding a row shows the report with grouped findings and actions', async () => {
  const app = await openApp();
  try {
    add(app, mixed());
    await settled(app, 6);
    const row = rows(app)[1];
    const main = row.querySelector('.row-main');
    eq(main.getAttribute('aria-expanded'), 'false');
    assert(row.querySelector('.report').hidden, 'collapsed');
    main.click();
    eq(main.getAttribute('aria-expanded'), 'true');
    const report = row.querySelector('.report');
    assert(!report.hidden, 'expanded');
    const headings = Array.from(report.querySelectorAll('h2')).map((h) => h.textContent);
    assert(headings.includes('Lost') && headings.includes('Repaired'), headings.join(','));
    assert(report.textContent.includes('Passed structural and content checks.'), 'verify line');
    assert(report.textContent.includes('The alternative is a new file with recovered text or cells.'), 'offers note');
    const buttons = Array.from(report.querySelectorAll('.btn')).map((b) => b.textContent);
    eq(buttons, ['Download main copy', 'Download alternative', 'Export text (.txt)', 'Export sheets (.csv)', 'Copy report', 'Save report (.txt)', 'Add another copy', 'Use a healthy file from the same source']);
    const grid = report.querySelector('.view-grid');
    assert(grid && grid.querySelector('caption').textContent !== '' && grid.querySelectorAll('td').length > 0, 'workbook preview shows a grid');
    const widths = new Set(Array.from(grid.querySelectorAll('tr')).map((tr) => tr.children.length));
    eq(widths.size, 1);
    assert(Array.from(report.querySelectorAll('h2')).some((h) => h.textContent === 'First rows of each sheet'), 'preview heading');
  } finally {
    app.close();
  }
});

test('ui: the salvaged row offers the salvaged text download and shows a preview', async () => {
  const app = await openApp();
  try {
    add(app, [mixed()[2]]);
    await settled(app, 1);
    const report = rows(app)[0].querySelector('.report');
    assert(report.querySelector('.preview').textContent.includes('Item'), 'preview');
    assert(Array.from(report.querySelectorAll('.btn')).some((b) => b.textContent === 'Download salvaged text'), 'salvage button');
    assert(report.textContent.includes('Passed structural checks.') && !report.textContent.includes('content checks.'), 'salvaged text keeps the structural phrase');
  } finally {
    app.close();
  }
});

test('ui: downloading a row gives the repaired bytes under the specified name', async () => {
  const app = await openApp();
  try {
    add(app, [{ name: 'Budget 2026.xlsx', bytes: deleteDirectory(xlsx()) }]);
    await settled(app, 1);
    const clicked = [];
    app.doc.addEventListener('click', (event) => {
      if (event.target.tagName === 'A') {
        clicked.push(event.target.download);
        event.preventDefault();
      }
    });
    rows(app)[0].querySelector('.dl').click();
    eq(clicked, ['Budget 2026 (repaired).xlsx']);
    const parts = unzipSync(new Uint8Array(await app.captured[0].arrayBuffer()));
    assert(parts['xl/workbook.xml'], 'a real xlsx came back');
  } finally {
    app.close();
  }
});

test('ui: Download all zips only the outputs and numbers name collisions', async () => {
  const app = await openApp();
  try {
    add(app, [
      { name: 'Same.docx', bytes: deleteDirectory(docx()), modified: 1 },
      { name: 'Same.docx', bytes: deleteDirectory(docx()), modified: 2 },
      { name: 'Scan.docx', bytes: PDF }
    ]);
    await settled(app, 3);
    const button = app.doc.getElementById('download-all');
    assert(!button.disabled, 'enabled');
    app.doc.addEventListener('click', (event) => {
      if (event.target.tagName === 'A') event.preventDefault();
    });
    button.click();
    await waitFor(() => app.captured.length > 0, 10000, 'zip');
    const names = Object.keys(unzipSync(new Uint8Array(await app.captured[0].arrayBuffer()))).sort();
    eq(names, ['Same (repaired) (2).docx', 'Same (repaired).docx']);
  } finally {
    app.close();
  }
});

test('ui: Download all stays disabled while no output exists', async () => {
  const app = await openApp();
  try {
    add(app, [{ name: 'Scan.docx', bytes: PDF }]);
    await settled(app, 1);
    assert(app.doc.getElementById('download-all').disabled, 'disabled');
  } finally {
    app.close();
  }
});

test('ui: duplicate files are skipped with one line under the drop zone', async () => {
  const app = await openApp();
  try {
    const file = { name: 'Same.docx', bytes: PDF, modified: 5 };
    add(app, [file]);
    await settled(app, 1);
    add(app, [file]);
    await waitFor(() => !app.doc.getElementById('notice').hidden, 3000, 'notice');
    eq(app.doc.getElementById('notice').textContent, 'Skipped 1 duplicate file.');
    eq(rows(app).length, 1);
  } finally {
    app.close();
  }
});

test('ui: only the first 50 files are added and the limit line appears', async () => {
  const app = await openApp();
  try {
    const files = [];
    for (let i = 0; i < 55; i++) files.push({ name: `file-${i}.docx`, bytes: encode(`plain text number ${i}`) });
    add(app, files);
    await waitFor(() => !app.doc.getElementById('notice').hidden, 5000, 'notice');
    eq(app.doc.getElementById('notice').textContent, 'Only the first 50 files were added. Add the rest after these finish.');
    await settled(app, 50);
    eq(app.doc.getElementById('summary').textContent.startsWith('50 files'), true);
  } finally {
    app.close();
  }
});

test('ui: a file over 200 MB is Not processed with the size sentence and never read', async () => {
  const app = await openApp();
  try {
    const chunk = new Blob([new Uint8Array(64 * 1024 * 1024)]);
    const huge = new Blob([chunk, chunk, chunk, chunk]);
    const transfer = new app.w.DataTransfer();
    transfer.items.add(new app.w.File([huge], 'Huge.docx'));
    const input = app.doc.getElementById('file-input');
    input.files = transfer.files;
    input.dispatchEvent(new app.w.Event('change'));
    await settled(app, 1);
    eq(badges(app), ['Not processed']);
    assert(rows(app)[0].querySelector('.report').textContent.includes('larger than 200 MB'), 'sentence');
  } finally {
    app.close();
  }
});

test('ui: Clear empties the list, hides the results and restores the large drop zone', async () => {
  const app = await openApp();
  try {
    add(app, [{ name: 'a.docx', bytes: PDF }]);
    await settled(app, 1);
    assert(app.doc.getElementById('drop').classList.contains('compact'), 'compact with files');
    eq(app.doc.getElementById('drop-label').textContent, 'Add more files');
    app.doc.getElementById('clear').click();
    await waitFor(() => rows(app).length === 0, 3000, 'empty list');
    assert(app.doc.getElementById('results').hidden, 'results hidden');
    assert(!app.doc.getElementById('drop').classList.contains('compact'), 'large again');
    eq(app.doc.getElementById('drop-label').textContent, 'Drag and drop files here');
    add(app, [{ name: 'b.docx', bytes: PDF }]);
    await settled(app, 1);
  } finally {
    app.close();
  }
});

test('ui: Save report downloads the text report and Copy report writes it to the clipboard', async () => {
  const app = await openApp();
  try {
    add(app, [mixed()[0]]);
    await settled(app, 1);
    const report = rows(app)[0].querySelector('.report');
    let copied = null;
    Object.defineProperty(app.w.navigator, 'clipboard', { value: { writeText: async (text) => { copied = text; } }, configurable: true });
    app.doc.addEventListener('click', (event) => {
      if (event.target.tagName === 'A') event.preventDefault();
    });
    const buttons = Array.from(report.querySelectorAll('.btn'));
    const copyButton = buttons.find((b) => b.textContent === 'Copy report');
    copyButton.click();
    await waitFor(() => copied !== null, 3000, 'clipboard');
    assert(copied.startsWith('Seam repair report\nFile: Letter.docx ('), copied);
    await waitFor(() => copyButton.textContent === 'Copied', 3000, 'copied label');
    buttons.find((b) => b.textContent === 'Save report (.txt)').click();
    const text = await app.captured[app.captured.length - 1].text();
    assert(text.includes('Outcome: Repaired') && text.includes('Rebuilt the ZIP directory'), text);
  } finally {
    app.close();
  }
});

test('ui: the page has landmarks, hidden pickers, an unbroken heading order and keyboard-reachable scroll areas', async () => {
  const app = await openApp();
  try {
    add(app, mixed());
    await settled(app, 6);
    for (const main of app.doc.querySelectorAll('.row-main')) main.click();
    const pickers = Array.from(app.doc.querySelectorAll('input[type=file]'));
    assert(pickers.length === 2, 'two pickers');
    for (const input of pickers) {
      assert(input.getAttribute('aria-hidden') === 'true' && input.tabIndex === -1, 'picker hidden from assistive technology');
      assert(input.closest('main'), 'picker inside a landmark');
    }
    const levels = Array.from(app.doc.querySelectorAll('h1, h2, h3, h4')).filter((h) => h.offsetParent !== null || h.closest('dialog[open]')).map((h) => Number(h.tagName[1]));
    assert(levels[0] === 1, 'starts at h1');
    for (let i = 1; i < levels.length; i++) assert(levels[i] - levels[i - 1] <= 1, `heading jump at ${i}: ${levels.join(',')}`);
    const pre = app.doc.querySelector('.preview');
    assert(pre && pre.tabIndex === 0 && pre.getAttribute('role') === 'region' && pre.getAttribute('aria-label') === 'Recovered text', 'preview is a focusable named region');
    const body = app.doc.getElementById('scope-body');
    assert(body.tabIndex === 0 && body.getAttribute('role') === 'region' && body.getAttribute('aria-labelledby') === 'scope-title', 'scope body is a focusable named region');
  } finally {
    app.close();
  }
});

test('ui: the scope sheet opens as a modal dialog and closes again', async () => {
  const app = await openApp();
  try {
    const dialog = app.doc.getElementById('scope');
    assert(!dialog.open, 'closed at start');
    app.doc.getElementById('open-scope').click();
    assert(dialog.open, 'open');
    assert(dialog.textContent.includes('Usually repairable') && dialog.textContent.includes('Privacy'), 'content');
    app.doc.getElementById('close-scope').click();
    assert(!dialog.open, 'closed');
  } finally {
    app.close();
  }
});

test('ui: the theme control is a custom menu that sets and stores light, dark and system', async () => {
  const app = await openApp();
  try {
    const button = app.doc.getElementById('theme-button');
    const list = app.doc.getElementById('theme-list');
    const items = Array.from(list.querySelectorAll('[role="menuitemradio"]'));
    eq(items.map((i) => i.textContent), ['System', 'Light', 'Dark']);
    eq(app.doc.getElementById('theme-current').textContent, 'System');
    assert(list.hidden, 'closed at start');
    const pick = (label) => {
      button.click();
      assert(!list.hidden, 'opens');
      eq(button.getAttribute('aria-expanded'), 'true');
      items.find((i) => i.textContent === label).click();
      assert(list.hidden, 'closes after a choice');
    };
    pick('Dark');
    eq(app.doc.documentElement.getAttribute('data-theme'), 'dark');
    eq(app.w.localStorage.getItem('seam-theme'), 'dark');
    eq(items.map((i) => i.getAttribute('aria-checked')), ['false', 'false', 'true']);
    pick('Light');
    eq(app.doc.documentElement.getAttribute('data-theme'), 'light');
    pick('System');
    const expected = app.w.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    eq(app.doc.documentElement.getAttribute('data-theme'), expected);
  } finally {
    app.close();
  }
});

test('ui: the theme menu works from the keyboard and Escape returns focus to the button', async () => {
  const app = await openApp();
  try {
    const button = app.doc.getElementById('theme-button');
    const list = app.doc.getElementById('theme-list');
    const key = (target, name) => target.dispatchEvent(new app.w.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    button.focus();
    key(button, 'ArrowDown');
    assert(!list.hidden, 'opened by ArrowDown');
    eq(app.doc.activeElement.textContent, 'System');
    key(app.doc.activeElement, 'ArrowDown');
    eq(app.doc.activeElement.textContent, 'Light');
    key(app.doc.activeElement, 'End');
    eq(app.doc.activeElement.textContent, 'Dark');
    key(app.doc.activeElement, 'ArrowDown');
    eq(app.doc.activeElement.textContent, 'System');
    key(app.doc.activeElement, 'Escape');
    assert(list.hidden, 'closed by Escape');
    eq(app.doc.activeElement, button);
    button.click();
    app.doc.body.dispatchEvent(new app.w.Event('pointerdown', { bubbles: true }));
    assert(list.hidden, 'closed by an outside press');
  } finally {
    app.close();
  }
});

test('ui: no browser-native controls are shown (no select, no title tooltips, file input hidden)', async () => {
  const app = await openApp();
  try {
    add(app, mixed().slice(0, 2));
    await settled(app, 2);
    eq(app.doc.querySelectorAll('select, option, datalist, progress, meter').length, 0);
    eq(app.doc.querySelectorAll('[title]').length, 0);
    const input = app.doc.getElementById('file-input');
    eq(input.getAttribute('tabindex'), '-1');
    assert(app.w.getComputedStyle(input).opacity === '0', 'file input invisible');
    const dl = rows(app)[0].querySelector('.dl');
    assert(dl.dataset.tip && dl.getAttribute('aria-label'), 'custom tooltip text and accessible name');
    assert(rows(app)[0].querySelector('.report-file').textContent === 'Letter.docx', 'full file name in the report');
  } finally {
    app.close();
  }
});

test('ui: a stored theme choice is applied before the app starts', async () => {
  localStorage.setItem('seam-theme', 'dark');
  const app = await openApp();
  try {
    eq(app.doc.documentElement.getAttribute('data-theme'), 'dark');
    eq(app.doc.getElementById('theme-current').textContent, 'Dark');
  } finally {
    localStorage.removeItem('seam-theme');
    app.close();
  }
});

test('ui: demo mode injects three results only with the query parameter', async () => {
  const plain = await openApp();
  try {
    eq(rows(plain).length, 0);
  } finally {
    plain.close();
  }
  const demo = await openApp('?demo=1');
  try {
    eq(rows(demo).length, 3);
    eq(badges(demo), ['Repaired', 'Partially repaired', 'Not supported']);
  } finally {
    demo.close();
  }
});

test('ui: the live region announces the start and the end of a batch', async () => {
  const app = await openApp();
  try {
    const live = app.doc.getElementById('live');
    const announced = [];
    const observer = new app.w.MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) announced.push(node.textContent);
    });
    observer.observe(live, { childList: true, characterData: true, subtree: true });
    add(app, mixed().slice(0, 2));
    await settled(app, 2);
    await waitFor(() => live.textContent.startsWith('Done.'), 3000, 'end announcement');
    await new Promise((resolve) => setTimeout(resolve, 0));
    observer.disconnect();
    assert(announced.includes('Processing 2 files.'), `start announcement missing: ${JSON.stringify(announced)}`);
    eq(live.textContent, 'Done. 1 repaired, 1 partially repaired, 0 could not be repaired.');
  } finally {
    app.close();
  }
});

test('ui: no user-facing copy comes from outside copy.js (no hard-coded sentences in the markup)', async () => {
  const html = await (await fetch('../index.html')).text();
  const visible = html.replace(/<head>[\s\S]*<\/head>/, '').replace(/<[^>]+>/g, '|').split('|').map((s) => s.trim()).filter(Boolean);
  eq(visible, []);
});

test('ui: motion is switched off for reduced motion through the duration tokens', async () => {
  const css = await (await fetch('../css/tokens.css')).text();
  assert(css.includes('prefers-reduced-motion: reduce'), 'reduced motion rule');
});

test('ui: a file name with markup is shown as text, not as HTML', async () => {
  const app = await openApp();
  try {
    add(app, [{ name: '<img src=x onerror=alert(1)>.docx', bytes: PDF }]);
    await settled(app, 1);
    eq(app.doc.querySelectorAll('#list img').length, 0);
    assert(rows(app)[0].querySelector('.name').textContent.includes('<img src=x'), 'name shown as text');
  } finally {
    app.close();
  }
});

test('ui: only rows below Repaired offer another copy, and a good copy turns the row into Repaired', async () => {
  const app = await openApp();
  try {
    add(app, mixed());
    await settled(app, 6);
    const labels = rows(app).map((row) => Array.from(row.querySelectorAll('.report .btn')).some((b) => b.textContent === 'Add another copy'));
    eq(labels, [false, true, true, false, false, true]);
    const row = rows(app)[1];
    assert(row.querySelector('.report').textContent.includes('Have another copy of this file'), 'hint');
    const picker = Array.from(app.doc.querySelectorAll('input[type=file]')).find((input) => input.id !== 'file-input');
    assert(picker, 'second file picker');
    eq(picker.getAttribute('tabindex'), '-1');
    assert(app.w.getComputedStyle(picker).opacity === '0', 'picker invisible');
    Array.from(row.querySelectorAll('.report .btn')).find((b) => b.textContent === 'Add another copy').click();
    const transfer = new app.w.DataTransfer();
    transfer.items.add(new app.w.File([xlsx()], 'Budget backup.xlsx', { lastModified: 1700000000001 }));
    picker.files = transfer.files;
    picker.dispatchEvent(new app.w.Event('change'));
    await waitFor(() => rows(app)[1].querySelector('.badge').textContent === 'Repaired', 30000, 'row to become Repaired');
    const text = rows(app)[1].querySelector('.report').textContent;
    assert(text.includes('Budget backup.xlsx'), 'names the copy');
    assert(!Array.from(rows(app)[1].querySelectorAll('.report .btn')).some((b) => b.textContent === 'Add another copy'), 'no more copies once repaired');
    assert(!rows(app)[1].querySelector('.dl').hidden, 'download button back');
    eq(app.violations, []);
  } finally {
    app.close();
  }
});

test('ui: the donor button is offered on Partially repaired and Salvaged rows only and keeps the row open to more help', async () => {
  const app = await openApp();
  try {
    add(app, mixed());
    await settled(app, 6);
    const donors = rows(app).map((row) => Array.from(row.querySelectorAll('.report .btn')).some((b) => b.textContent === 'Use a healthy file from the same source'));
    eq(donors, [false, true, true, false, false, false]);
    const row = rows(app)[1];
    assert(row.querySelector('.report').textContent.includes('Text, cells, slides and pictures are never taken from it'), 'hint');
    Array.from(row.querySelectorAll('.report .btn')).find((b) => b.textContent === 'Use a healthy file from the same source').click();
    const picker = Array.from(app.doc.querySelectorAll('input[type=file]')).find((input) => input.id !== 'file-input');
    eq(picker.multiple, false);
    const transfer = new app.w.DataTransfer();
    transfer.items.add(new app.w.File([xlsx()], 'Last month.xlsx', { lastModified: 1700000000002 }));
    picker.files = transfer.files;
    picker.dispatchEvent(new app.w.Event('change'));
    await waitFor(() => rows(app)[1].querySelector('.report') && rows(app)[1].querySelector('.report').textContent.includes('Last month.xlsx'), 30000, 'report to name the donor');
    eq(app.violations, []);
  } finally {
    app.close();
  }
});

test('ui: the export buttons hand over a text file and a sheet file made from the repaired output', async () => {
  const app = await openApp();
  try {
    add(app, mixed());
    await settled(app, 6);
    const row = rows(app)[1];
    row.querySelector('.row-main').click();
    const button = (label) => Array.from(row.querySelectorAll('.report .btn')).find((b) => b.textContent === label);
    button('Export text (.txt)').click();
    await waitFor(() => app.captured.length >= 1, 20000, 'text export');
    eq(app.captured[0].type, 'text/plain;charset=utf-8');
    assert(app.captured[0].size > 0, 'text has content');
    button('Export sheets (.csv)').click();
    await waitFor(() => app.captured.length >= 2, 20000, 'csv export');
    assert(app.captured[1].type.startsWith('text/csv') || app.captured[1].type === 'application/zip', app.captured[1].type);
    eq(app.violations, []);
  } finally {
    app.close();
  }
});

test('ui: a password-protected row asks for the password, refuses a wrong one, and opens with the right one without keeping it', async () => {
  const app = await openApp();
  try {
    const file = await agileFile(docx(), 'open-sesame', { spin: 20 });
    add(app, [{ name: 'Locked.docx', bytes: file.bytes }]);
    await waitFor(() => rows(app)[0] && rows(app)[0].querySelector('.badge').textContent === 'Password needed', 30000, 'password prompt');
    const row = rows(app)[0];
    const input = row.querySelector('.report input[type=password]');
    assert(input, 'password field');
    eq(row.querySelector('.row-main').getAttribute('aria-expanded'), 'true');
    eq(row.querySelector('.report label').htmlFor, input.id);
    eq(app.doc.querySelectorAll('input[type=password]').length, 1);
    assert(row.querySelector('.report').textContent.includes('never sent anywhere'), 'says where the password goes');
    const form = input.closest('form');
    form.requestSubmit();
    eq(app.doc.activeElement, input);
    input.value = 'nope';
    form.requestSubmit();
    eq(input.value, '');
    await waitFor(() => rows(app)[0].querySelector('.report') && rows(app)[0].querySelector('.report').textContent.includes('did not open'), 30000, 'refusal');
    eq(rows(app)[0].querySelector('.badge').textContent, 'Password needed');
    const again = rows(app)[0].querySelector('.report input[type=password]');
    assert(again, 'the field stays for another try');
    again.value = 'open-sesame';
    again.closest('form').requestSubmit();
    await waitFor(() => rows(app)[0].querySelector('.badge').textContent === 'No problems found', 30000, 'file to open');
    assert(!rows(app)[0].querySelector('input[type=password]'), 'no field once opened');
    assert(!app.doc.body.innerHTML.includes('open-sesame'), 'password left in the page');
    eq(app.violations, []);
  } finally {
    app.close();
  }
});
