import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanDeclarations } from '../js/core/ns-repair.js';

const P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

test('a declaration whose address holds spaces and quotes is removed when its prefix is unused', () => {
  const text = `<p:sld ${P}><p:sld xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/mathd xmlns:a14="><p:cSld/></p:sld></p:sld>`;
  const result = cleanDeclarations(text);
  assert.equal(result.count, 1);
  assert.ok(!result.text.includes('xmlns:m'));
  assert.ok(result.text.includes(P));
});

test('a damaged address whose prefix is listed as ignorable stays declared with a clean address', () => {
  const text = `<p:sld ${P} xmlns:nc="http://schemas.openxmlformats.org/markup-compatibilit3=pw-&lt;p:cSld" mc:Ignorable="nc"><p:cSld/></p:sld>`;
  const result = cleanDeclarations(text);
  assert.equal(result.count, 1);
  assert.match(result.text, /xmlns:nc="http:\/\/schemas\.openxmlformats\.org\/markup-compatibilit3pw-p:cSld"/);
  assert.ok(result.text.includes('mc:Ignorable="nc"'));
});

test('a damaged address whose prefix is still used by an element stays declared', () => {
  const result = cleanDeclarations(`<p:sld ${P} xmlns:nc="http://x.org/a b"><nc:x/></p:sld>`);
  assert.match(result.text, /xmlns:nc="http:\/\/x\.org\/ab"/);
});

test('a damaged address that is a close match of a known one is restored to it', () => {
  const result = cleanDeclarations(`<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/200 6/main"><p:cSld/></p:sld>`);
  assert.ok(result.text.includes(P));
});

test('valid declarations are left alone', () => {
  const text = `<p:sld ${P} xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" xmlns:x="urn:example:x"><p:cSld/></p:sld>`;
  const result = cleanDeclarations(text);
  assert.equal(result.count, 0);
  assert.equal(result.text, text);
});

test('a damaged address that holds a closing angle bracket is cleaned too and the declaration of the part is kept', () => {
  const text = `<?xml version="1.0" encoding="UTF-8"?>\n<p:sld ${P} xmlns:nc="http://schemas.openxmlformats.org/markup-compatibilit3=pw-&lt;p:cSld-&lt;p:nvGrpSpPr>        &lt;p:cNvPr id="><p:cSld/></p:sld>`;
  const result = cleanDeclarations(text);
  assert.equal(result.count, 1);
  assert.ok(result.text.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(!result.text.includes('xmlns:nc'));
  assert.ok(result.text.includes('<p:cSld/></p:sld>'));
});
