import { REF_LOSS_NAMES } from './core/data/ref-policy.js';
export function plural(n, one, many) {
  return n === 1 ? one : many;
}

function refRemovedText(d) {
  const names = REF_LOSS_NAMES[d.loss];
  if (!names) return `${d.n} ${plural(d.n, 'reference', 'references')} to content that is no longer in the file ${d.n === 1 ? 'was' : 'were'} removed from this part.`;
  const noun = plural(d.n, names[0], names[1]);
  if (d.loss === 'link') return `Removed ${d.n} ${noun} to missing targets. The link text was kept.`;
  if (d.loss === 'image') return `Removed ${d.n} ${noun} whose data is missing.`;
  return `Removed ${d.n} ${noun} that pointed to content missing from the file.`;
}

function list(parts) {
  return parts.join(', ');
}

function xmlRepairText(d) {
  const parts = [];
  if (d.autoClosed) parts.push(`closed ${d.autoClosed} ${plural(d.autoClosed, 'element', 'elements')} left open`);
  if (d.strayClosed) parts.push(`dropped ${d.strayClosed} stray closing ${plural(d.strayClosed, 'tag', 'tags')}`);
  if (d.dupAttrs) parts.push(`removed ${d.dupAttrs} duplicate ${plural(d.dupAttrs, 'attribute', 'attributes')}`);
  if (d.quotedAttrs) parts.push(`quoted ${d.quotedAttrs} attribute ${plural(d.quotedAttrs, 'value', 'values')}`);
  if (d.droppedAttrs) parts.push(`dropped ${d.droppedAttrs} attribute ${plural(d.droppedAttrs, 'without a value', 'without a value')}`);
  if (d.escaped) parts.push(`escaped ${d.escaped} stray ${plural(d.escaped, 'character', 'characters')}`);
  if (d.dropped) parts.push(`dropped ${d.dropped} unreadable ${plural(d.dropped, 'token', 'tokens')}`);
  if (d.trailingContent) parts.push('dropped content after the root element');
  if (parts.length === 0) parts.push('rewrote the markup');
  return `Repaired the XML structure: ${list(parts)}.`;
}

function copyUnusedText(d) {
  if (d.why === 'unreadable') return `${d.name} could not be read as a package, so nothing was taken from it.`;
  if (d.why === 'different') return `${d.name} does not match this file. Parts that should be identical differ, so nothing was taken from it.`;
  return `Nothing in ${d.name} was more complete than this file, so nothing was taken from it.`;
}

function donorUnusedText(d) {
  if (d.why === 'unreadable') return `${d.name} could not be read as a package, so nothing was taken from it.`;
  if (d.why === 'kind') return `${d.name} is not the same kind of file, so nothing was taken from it.`;
  return `${d.name} had no style, theme or layout part that this file was missing, so nothing was taken from it.`;
}

const STRUCTURAL_OK = 'Passed structural checks.';
const CONTENT_OK = 'Passed structural and content checks.';

export const copy = {
  title: 'Seam',
  headline: 'Repair damaged Office files',
  privacy: 'Recover Word, Excel and PowerPoint files right in your browser.',
  limits: 'Up to 50 files · 200 MB per file',
  drop: {
    idle: 'Drag and drop files here',
    or: 'or',
    button: 'Choose files',
    over: 'Release to add files',
    compact: 'Add more files',
    folder: "Folders aren't supported. Drop files instead."
  },
  summary(c) {
    const parts = [`${c.n} ${plural(c.n, 'file', 'files')}`];
    if (c.r) parts.push(`${c.r} repaired`);
    if (c.p) parts.push(`${c.p} partially repaired`);
    if (c.s) parts.push(`${c.s} salvaged`);
    if (c.f) parts.push(`${c.f} could not be repaired`);
    return parts.join(' · ');
  },
  btn: {
    downloadAll: 'Download all',
    clear: 'Clear',
    download: 'Download repaired file',
    downloadSalvage: 'Download salvaged text',
    downloadMostComplete: 'Download main copy',
    downloadMostLikely: 'Download alternative',
    copyReport: 'Copy report',
    saveReport: 'Save report (.txt)',
    close: 'Close',
    addCopy: 'Add another copy',
    addDonor: 'Use a healthy file from the same source',
    exportText: 'Export text (.txt)',
    exportCsv: 'Export sheets (.csv)',
    exportMedia: 'Export images (.zip)'
  },
  view: {
    heading: { document: 'First paragraphs', workbook: 'First rows of each sheet', presentation: 'Slide titles' },
    more: {
      document(n) {
        return `${n} more ${plural(n, 'paragraph', 'paragraphs')} in the file.`;
      },
      workbook(n) {
        return `${n} more ${plural(n, 'sheet', 'sheets')} in the file.`;
      },
      presentation(n) {
        return `${n} more ${plural(n, 'slide', 'slides')} in the file.`;
      }
    },
    untitled: 'No title',
    large: 'Too large to show a preview.',
    exportEmpty: 'Nothing to export'
  },
  copied: 'Copied',
  status: {
    queued: 'Queued',
    working: 'Checking',
    phase: { identify: 'Identifying', zip: 'Reading archive', xml: 'Checking XML', package: 'Checking links', verify: 'Verifying', write: 'Building copy' }
  },
  link: { scope: 'What Seam can repair', scopeShort: 'What it can repair', github: 'GitHub' },
  local: 'Files stay on your device. Nothing is uploaded.',
  guide: {
    title: 'How it works',
    sample: 'Try a sample file',
    inspect: { title: 'Inspect', text: 'Seam identifies the file type and checks for damage.' },
    repair: { title: 'Repair', text: 'It rebuilds what it can, leaving your original untouched.' },
    review: { title: 'Review', text: 'See what changed and what was lost, then save a copy.' }
  },
  footer: 'Seam · Open source ·',
  footerLicence: 'MIT licence',
  theme: { label: 'Theme', system: 'System', light: 'Light', dark: 'Dark' },
  verify: {
    ok: STRUCTURAL_OK,
    okContent: CONTENT_OK,
    line(result) {
      return result && result.tier >= 2 && result.outcome !== 'salvaged' ? CONTENT_OK : STRUCTURAL_OK;
    },
    advice: 'Seam did not open this in Office. Check the content, layout and formulas before relying on this copy.'
  },
  notice: {
    duplicates(n) {
      return `Skipped ${n} duplicate ${plural(n, 'file', 'files')}.`;
    },
    limit: 'Only the first 50 files were added. Add the rest after these finish.',
    sampleFailed: 'The sample could not be created. Try reloading the page.',
    copiesLimit(n) {
      return `A file can take up to ${n} extra copies.`;
    },
    tooLarge: 'This file is larger than 200 MB. Seam processes files in memory, and very large files can exceed browser limits.',
    tooLargeAny: 'Files larger than 200 MB are not processed. Seam works in memory, and very large files can exceed browser limits.'
  },
  live: {
    processing(n) {
      return `Processing ${n} ${plural(n, 'file', 'files')}.`;
    },
    done(r, p, f) {
      return `Done. ${r} repaired, ${p} partially repaired, ${f} could not be repaired.`;
    }
  },
  outcomes: {
    notSupported: 'Not supported',
    passwordNeeded: 'Password needed',
    notProcessed: 'Not processed',
    noProblems: 'No problems found',
    repaired: 'Repaired',
    partial: 'Partially repaired',
    salvaged: 'Salvaged text',
    failed: 'Could not repair'
  },
  sentences: {
    noProblems: 'No structural problems found. No changes were made.',
    repaired(k) {
      return `Created a checked copy. No content loss was detected.`;
    },
    partial: 'Repaired the file structure. Some content could not be recovered. See Lost below.',
    salvaged: 'The file structure could not be rebuilt. Text was recovered into a new file.',
    legacyText: 'Seam does not repair older .ppt files. The text of the slides was copied into a new .pptx file. Layout, images and formatting were not kept.',
    failed(reason) {
      return `This file could not be repaired. ${reason}`;
    }
  },
  reasons: {
    nothing: 'No readable content was found.',
    ppt95: 'This is a PowerPoint 95 presentation, an older format than Seam reads.',
    verify: 'The repaired file did not pass structural checks and no text could be recovered.',
    noMain: 'The main document part is missing, so there is no content to rebuild.',
    zipKindTypes: 'The content types list is missing and some parts are of a kind Seam does not know, so it could not be rebuilt safely.',
    zipKindVerify: 'The recovered parts did not form a file that passes structural checks.',
    noSheets: 'No readable sheets remain.',
    noMaster: 'No readable slide master remains.',
    noLayout: 'No readable slide layout remains.',
    mainBroken: 'The main document part could not be read as XML.',
    mainTooLarge: (mb, limit) => `The main document part is ${mb} MB, over the ${limit} MB that Seam checks, so this file was not checked. It may be fine. The original is unchanged.`,
    internal: 'Seam hit an unexpected error while processing this file. The original is unchanged.',
    timeout: 'Processing took longer than 120 seconds and was stopped. The original is unchanged.'
  },
  encrypted: {
    needed: 'This file is password-protected. Enter the password to open it. The password is used on this device only and is never sent anywhere.',
    wrong: 'That password did not open this password-protected file. Check it and try again.',
    unsupported: 'This file is password-protected in a way Seam cannot open.',
    damaged: 'This file is password-protected, but the part that holds the password information is damaged. Seam cannot check a password.',
    missing: 'This file is password-protected, but the protected content is missing from it.',
    noCrypto: 'This file is password-protected. This browser does not allow the password check here.',
    label: 'Password',
    open: 'Open with password'
  },
  legacyXls: {
    empty: 'This is an older Excel file (.xls). Its sheets hold no text or numbers, so there was nothing to copy into a new workbook.',
    salvaged: 'This is an older Excel file (.xls). Its text, numbers and the results of its formulas were copied into a new .xlsx workbook. Formatting, formulas, images and charts were not kept.',
    encrypted: 'This is an older Excel file (.xls) that is protected with a password. Seam cannot open this kind of protection.'
  },
  detection: {
    ENCRYPTED_OOXML: 'This file is password-protected. Enter the password to open it. The password is used on this device only and is never sent anywhere.',
    legacy(ext) {
      return `This is an older Office file (${ext}). Seam could not read it, so nothing could be copied into a new file.`;
    },
    CFB_UNKNOWN: 'This is a Microsoft compound file but not a recognised Office document.',
    LEGACY_PPT_ENCRYPTED: 'This is a password-protected older PowerPoint file (.ppt). Seam cannot open it.',
    other(type) {
      return `This file is a ${type}, not an Office document. Its extension may be wrong.`;
    },
    types: {
      PDF: 'PDF document',
      RTF: 'rich text document',
      HTML: 'web page',
      PNG: 'PNG image',
      JPEG: 'JPEG image',
      GIF: 'GIF image'
    },
    FLAT_OPC_XML: "This is a single-file XML Office document. This format isn't supported in this version.",
    EMPTY: "The file contains no data. Every byte is empty, which usually means the contents were never written. It can't be recovered from this file.",
    UNKNOWN: 'Not recognised as an Office document. No ZIP structure was found.'
  },
  formats: {
    docx: 'Word document',
    docm: 'Word macro-enabled document',
    xlsx: 'Excel workbook',
    xlsm: 'Excel macro-enabled workbook',
    pptx: 'PowerPoint presentation',
    pptm: 'PowerPoint macro-enabled presentation',
    dotx: 'Word template',
    dotm: 'Word macro-enabled template',
    xltx: 'Excel template',
    xltm: 'Excel macro-enabled template',
    potx: 'PowerPoint template',
    potm: 'PowerPoint macro-enabled template',
    ppsx: 'PowerPoint show',
    ppsm: 'PowerPoint macro-enabled show',
    xlsb: 'Excel binary workbook',
    vsdx: 'Visio drawing',
    vsdm: 'Visio macro-enabled drawing',
    vssx: 'Visio stencil',
    vssm: 'Visio macro-enabled stencil',
    vstx: 'Visio template',
    vstm: 'Visio macro-enabled template',
    ENCRYPTED_OOXML: 'Password-protected Office file',
    LEGACY_DOC: 'Word 97-2003 document',
    LEGACY_XLS: 'Excel 97-2003 workbook',
    LEGACY_PPT: 'PowerPoint 97-2003 presentation',
    CFB_UNKNOWN: 'Microsoft compound file',
    PDF: 'PDF document',
    RTF: 'RTF document',
    HTML: 'HTML document',
    IMAGE: 'Image',
    FLAT_OPC_XML: 'Single-file XML Office document',
    EMPTY: 'Empty file',
    UNKNOWN: 'Unknown file',
    ZIP: 'ZIP archive'
  },
  report: {
    title: 'Seam repair report',
    file: 'File',
    detected: 'Detected',
    outcome: 'Outcome',
    checked: 'Checked',
    localTime: 'local time',
    output: 'Output',
    bytes: 'bytes',
    groups: { loss: 'Lost', repaired: 'Repaired', noted: 'Noted' },
    previewTitle: 'Recovered text',
    addDonorHint: 'Styles, themes and layouts can come from a healthy file made by the same source, such as another document from the same template. Text, cells, slides and pictures are never taken from it.',
    addCopyHint: 'Have another copy of this file, such as a backup or an earlier download? A part that is damaged here may be intact there.',
    offersNote: 'The alternative is a new file with recovered text or cells. It does not preserve the original design.',
    offersNoteStrict: 'The alternative drops or replaces damaged design or settings parts. Its appearance may differ.'
  },
  findings: {
    ZIP_PREFIX_DATA: (d) => `Removed ${d.bytes} bytes of extra data in front of the file.`,
    TRANSFER_CRLF_REVERSED: (d) => `Removed ${d.n} carriage ${plural(d.n, 'return', 'returns')} that a text-mode transfer added before line feeds${d.restored > 0 ? ` and put back the original ones in ${d.restored} ${plural(d.restored, 'part', 'parts')}` : ''}.`,
    ZIP_ENTRY_CHOSEN: (d) => `The package held ${d.n} different copies of this part. The most complete one was kept.`,
    ZIP_ORPHAN_NAMED: () => 'Found data whose file name was lost. Its content shows which part it is, so it was put back.',
    ZIP_ORPHAN_KEPT: () => 'Found data whose file name was lost and could not tell where it belongs. It was kept in this file, not linked to anything.',
    MULTI_PART_FROM: (d) => `Taken from ${d.from}, where it was more complete.`,
    MULTI_COPY_UNUSED: copyUnusedText,
    DONOR_PART_BORROWED: (d) => `Taken from ${d.from}, because this file's own copy was missing or damaged. Formatting that came from it may differ from the original.`,
    DONOR_UNUSED: donorUnusedText,
    ZIP_DIRECTORY_REBUILT: (d) => `Rebuilt the ZIP directory from ${d.n} recovered ${plural(d.n, 'entry', 'entries')}.`,
    ZIP_ENDS_EARLY: () => 'The file ends inside its ZIP directory, so it was cut short. Data after the cut, if any, is not in the file.',
    ZIP_ENTRY_TRUNCATED: (d) => (d.pct === null || d.pct === undefined ? `This part was cut short. ${d.bytes} bytes were recovered.` : `This part was cut short. ${d.pct}% of it was recovered.`),
    SIDE_SIMPLIFIED: () => 'Removed or replaced a damaged design or settings part to produce a simpler copy.',
    ZIP_XML_BIT: d => `Corrected one bit at XML byte offset ${d.offset}. The new XML passed syntax checks and matched both ZIP checksums. Check the affected content.`,
    ZIP_DATA_BIT: (d) => `Corrected one damaged bit in the stored data of this part, at file byte offset ${d.offset}. The result matches the size and checksum recorded twice in the ZIP.`,
    ZIP_ENTRY_CRC: () => 'The checksum of this part does not match. It was kept and may contain damaged data.',
    ZIP_ENTRY_STORED_LENGTH: () => 'A block length inside the compressed data of this part was damaged. The content was readable and was compressed again.',
    ZIP_ENTRY_UNREADABLE: () => 'This part could not be read and was removed.',
    ZIP_UNSUPPORTED_METHOD: (d) => `This part uses compression method ${d.method}, which Seam can't read. It was removed.`,
    ZIP_PATH_DROPPED: () => 'A part with an unsafe path was dropped.',
    XML_REENCODED: () => 'Converted this part from UTF-16 to UTF-8.',
    XML_INVALID_BYTES: (d) => `Replaced ${d.n} invalid byte ${plural(d.n, 'sequence', 'sequences')} with the replacement character.`,
    XML_CHARS_REMOVED: (d) => `Removed or escaped ${d.n} invalid ${plural(d.n, 'character', 'characters')}.`,
    XML_REPAIRED: xmlRepairText,
    XML_TRUNCATED_CLOSED: () => 'Content after this point was lost. The open elements were closed.',
    XML_NAMESPACE_FIXED: (d) => `Repaired ${d.n} damaged namespace ${plural(d.n, 'declaration', 'declarations')}.`,
    XML_DECLARATION_FIXED: () => 'Corrected the text encoding named in the XML declaration to UTF-8.',
    XML_UNRECOVERABLE: () => 'This part could not be read as XML and was removed.',
    XML_HOLE_DROPPED: (d) => `About ${d.bytes} bytes of this part could not be read. The content around them was removed.`,
    CT_REBUILT: () => 'Rebuilt the content types list.',
    CT_DEFAULT_ADDED: (d) => `Added the content type for .${d.ext} files.`,
    CT_MAIN_FIXED: (d) => `Set the content type of the main part to ${d.type}.`,
    CT_OVERRIDE_REMOVED: (d) => `Removed ${d.n} content type ${plural(d.n, 'entry', 'entries')} for missing parts.`,
    CT_OVERRIDE_ADDED: (d) => `Added ${d.n} content type ${plural(d.n, 'entry', 'entries')} for existing parts.`,
    CT_OVERRIDE_FIXED: (d) => `Corrected ${d.n} content type ${plural(d.n, 'entry', 'entries')} to match the parts they describe.`,
    CT_COPY_REMOVED: (d) => `Removed ${d.n} damaged ${plural(d.n, 'copy', 'copies')} of the content types list.`,
    PART_COPY_REMOVED: (d) => `Removed ${d.n} damaged ${plural(d.n, 'copy', 'copies')} of a part that is also in the file under its correct name.`,
    PART_NAME_CASE_FIXED: (d) => `Corrected the spelling of ${d.n} part ${plural(d.n, 'name', 'names')} to match the references to ${d.n === 1 ? 'it' : 'them'}.`,
    XML_TOO_LARGE_UNCHECKED: (d) => `This part is ${d.mb} MB, too large to check. It was kept as it is.`,
    SCHEMA_REORDERED: (d) => `Put ${d.n} ${plural(d.n, 'element', 'elements')} back in the order the format requires.`,
    SCHEMA_NAMES_FIXED: (d) => `Corrected ${d.n} damaged element ${plural(d.n, 'name', 'names')} to the name the format allows at that place.`,
    ATTR_NAMES_FIXED: (d) => `Corrected ${d.n} damaged attribute ${plural(d.n, 'name', 'names')} to the name the format allows on that element.`,
    ATTR_VALUES_FIXED: (d) => `Corrected ${d.n} damaged attribute ${plural(d.n, 'value', 'values')} to the nearest value the format allows.`,
    TEXT_VALUES_FIXED: (d) => `Corrected ${d.n} damaged ${plural(d.n, 'text value', 'text values')} to the nearest value the format allows.`,
    TEXT_RESET: (d) => `Reset or removed ${d.n} ${plural(d.n, 'text value', 'text values')} that could not be recovered.`,
    EXTENSION_DROPPED: (d) => `Removed ${d.n} optional extension ${plural(d.n, 'element', 'elements')} whose damaged ${d.n === 1 ? 'value' : 'values'} could not be recovered.`,
    ATTR_DROPPED: (d) => `Removed or reset ${d.n} ${plural(d.n, 'attribute', 'attributes')} whose damaged ${d.n === 1 ? 'value' : 'values'} could not be recovered.`,
    SCHEMA_PRUNED: (d) => `Removed ${d.n} ${plural(d.n, 'element', 'elements')} that the format does not allow at their place, and that held no text.`,
    SCHEMA_FILLED: (d) => `Added ${d.n} ${plural(d.n, 'element or attribute', 'elements or attributes')} the format requires and the damage had removed.`,
    SCHEMA_MOVED: (d) => `Put ${d.n} ${plural(d.n, 'element', 'elements')} back where the format allows ${d.n === 1 ? 'it' : 'them'}, after a damaged tag had placed ${d.n === 1 ? 'it' : 'them'} inside the wrong element.`,
    SCHEMA_PREFIX_FIXED: (d) => `Restored the namespace prefix of ${d.n} ${plural(d.n, 'element', 'elements')} whose name the damage had cut.`,
    PART_REGENERATED: (d) => `Rebuilt ${d.n} damaged ${plural(d.n, 'part', 'parts')} from scratch with the format's required content only, because ${d.n === 1 ? 'it' : 'they'} could not be repaired in place.`,
    SCHEMA_COMPLETED: (d) => `Added ${d.n} required ${plural(d.n, 'element', 'elements')} that ${plural(d.parts, 'a damaged part was', 'damaged parts were')} missing.`,
    SCHEMA_UNRESOLVED: (d) => `${d.n} required ${plural(d.n, 'element', 'elements')} in damaged parts could not be rebuilt.`,
    CT_VALUES_FIXED: (d) => `Corrected ${d.n} damaged ${plural(d.n, 'value', 'values')} in the content types list, so each part is typed again.`,
    RELS_VALUES_FIXED: (d) => `Corrected ${d.n} damaged ${plural(d.n, 'attribute or relationship type', 'attributes or relationship types')} in a relationships list.`,
    ROOT_FIXED: (d) => `Corrected the damaged first tag of this part (its name or namespace), so the part can be read again.`,
    CT_ENTRIES_CLEANED: (d) => `Cleaned ${d.n} damaged content type ${plural(d.n, 'entry', 'entries')}.`,
    CT_PART_TYPED: (d) => `Gave this part the generic content type ${d.type}, so the package stays valid. Its data was not changed.`,
    CT_UNKNOWN_PART: () => 'This part has no known content type. It was left as it is.',
    ROOT_RELS_REBUILT: () => 'Rebuilt the package relationships.',
    RELS_ROOT_FIXED: () => 'Corrected the damaged first tag of a relationships list, so its relationships can be read again.',
    RELS_ELEMENT_FIXED: (d) => `Corrected ${d.n} damaged ${plural(d.n, 'entry', 'entries')} in a relationships list, so the list can be read again.`,
    XLSX_WORKBOOK_REBUILT: (d) => `The workbook part was lost. A new one lists the ${d.n} ${plural(d.n, 'sheet', 'sheets')} that remain, named Sheet1, Sheet2 and so on. The original sheet names and any defined names are gone.`,
    PPTX_PRESENTATION_REBUILT: (d) => `The presentation part was lost. A new one lists the slide masters and ${d.n} ${plural(d.n, 'slide', 'slides')} that remain, in file order. The slide size was estimated as ${d.cx} by ${d.cy}, and sections and notes settings are gone.`,
    XLSX_CHARTSHEET_RELINKED: (d) => `Connected ${d.n} chart ${plural(d.n, 'sheet', 'sheets')} to ${plural(d.n, 'its', 'their')} chart again.`,
    XLSX_CHARTSHEET_EMPTIED: (d) => `Kept ${d.n} chart ${plural(d.n, 'sheet', 'sheets')} with no chart in ${plural(d.n, 'it', 'them')}, because the chart data is missing.`,
    PIVOT_CACHE_RELINKED: (d) => `Connected ${d.n} ${plural(d.n, 'pivot table', 'pivot tables')} to ${plural(d.n, 'its', 'their')} data cache again, so the workbook lists ${plural(d.n, 'it', 'them')}.`,
    RELS_REBUILT: (d) => `Rebuilt ${d.n} ${plural(d.n, 'relationship', 'relationships')} of a part whose relationships were lost, from the names of the parts that remain.`,
    PPTX_SLIDE_ORDER_GUESSED: (d) => `The order of ${d.n} slides follows their file names, because the list that gave their order was lost.`,
    ROOT_RELS_FIXED: () => 'Pointed the main document relationship at the real main part.',
    REL_REMOVED: (d) => `Removed ${d.n} ${plural(d.n, 'relationship', 'relationships')} pointing to missing parts.`,
    REL_FILE_REMOVED: () => 'Removed a relationships file whose source part is missing.',
    REL_ID_RENAMED: (d) => `Renamed ${d.n} duplicate relationship ${plural(d.n, 'ID', 'IDs')}.`,
    REL_DUPLICATE_DROPPED: (d) => `Dropped ${d.n} duplicate relationship ${plural(d.n, 'ID', 'IDs')} that the document refers to.`,
    EXTENSION_CORRECTED: (d) => (d.from ? `The file was named .${d.from} but is a .${d.to} file. The output uses .${d.to}.` : `The file had no extension. The output uses .${d.to}.`),
    REF_REMOVED: (d) => refRemovedText(d),
    REF_DANGLING: (d) => `${d.n} ${plural(d.n, 'reference', 'references')} in this part point to content that is no longer in the file. They were left in place.`,
    NO_MAIN_PART: () => 'The main document part is missing, so there is no content to rebuild.',
    DOCX_BODY_ADDED: () => 'Added the missing document body element around the existing content.',
    DOCX_REL_ADDED: (d) => `Added ${d.n} missing ${plural(d.n, 'relationship', 'relationships')} to existing parts.`,
    DOCX_NUMBERING_MISSING: () => 'The numbering part is missing. List formatting may look different.',
    DOCX_NOTE_REFS_REMOVED: (d) => `Removed ${d.n} ${d.kind} ${plural(d.n, 'reference', 'references')} that pointed to ${d.kind}s no longer in the file.`,
    XLSX_SHEET_REMOVED: (d) => `Sheet "${d.name}" was removed because its data part was unreadable.`,
    XLSX_NAMES_ADJUSTED: (d) => `Adjusted defined names and sheet indexes after removing ${d.n} ${plural(d.n, 'sheet', 'sheets')}.`,
    XLSX_SHEET_RENAMED: (d) => `Renamed sheet "${d.from}" to "${d.to}" to keep sheet names unique and within 31 characters.`,
    XLSX_CALCCHAIN_REMOVED: () => 'Removed the calculation chain. Excel rebuilds it on open.',
    XLSX_SST_COUNTS: (d) => `Set the shared string count to ${d.n}.`,
    XLSX_CELL_CLEARED: (d) => `Cleared ${d.n} ${plural(d.n, 'cell', 'cells')} that pointed to missing shared strings.`,
    CORE_DATE_FITTED: (d) => `Corrected ${d.n} ${plural(d.n, 'date', 'dates')} in the document properties that had stray characters in ${plural(d.n, 'it', 'them')}.`,
    CORE_DATE_REMOVED: (d) => `Removed ${d.n} unreadable ${plural(d.n, 'date', 'dates')} from the document properties. The file does not need ${plural(d.n, 'it', 'them')}.`,
    XLSX_VALUE_CLEARED: (d) => `Cleared ${d.n} ${plural(d.n, 'cell value', 'cell values')} that held text where a number belongs.`,
    XLSX_CELL_REF_FITTED: (d) => `Corrected ${d.n} ${plural(d.n, 'cell or row address', 'cell or row addresses')} that had stray characters in it.`,
    XLSX_CELL_REF_DROPPED: (d) => `${d.n} ${plural(d.n, 'cell or row address', 'cell or row addresses')} could not be read. ${plural(d.n, 'It was', 'They were')} placed right after the previous one, so ${plural(d.n, 'the cell', 'the cells')} may have moved.`,
    XLSX_DIMENSION_REMOVED: () => 'Removed the stored sheet dimension. Excel recalculates it.',
    XLSX_STYLE_CLEARED: (d) => `${d.n} ${plural(d.n, 'cell, row or column format', 'cell, row or column formats')} pointed at a style that no longer exists. The format was reset.`,
    XLSX_STYLE_INDEX_CLEARED: (d) => `Cleared ${d.n} ${plural(d.n, 'reference', 'references')} to a style, font, fill, border or format that no longer exists.`,
    XLSX_METADATA_INDEX_CLEARED: (d) => `Cleared ${d.n} ${plural(d.n, 'cell reference', 'cell references')} to metadata (such as a data model link) that no longer exists.`,
    XLSX_PIVOT_REMOVED: (d) => `Removed ${d.n} ${plural(d.n, 'pivot table', 'pivot tables')} whose source data is missing.`,
    XLSX_DRAWING_REMOVED: (d) => `Removed ${d.n} ${plural(d.n, 'drawing', 'drawings')} whose data is missing.`,
    PPTX_SLIDE_REMOVED: (d) => `Slide ${d.number} was removed because its part was unreadable.`,
    PPTX_SLIDE_IDS: (d) => `Renumbered ${d.n} slide ${plural(d.n, 'ID', 'IDs')}.`,
    PPTX_LAYOUT_RELINKED: (d) => `Slide ${d.number} pointed to a missing layout. Seam linked it to a readable layout with a matching master. Its appearance may differ.`,
    PPTX_SLIDE_BODY_ADDED: (d) => `${d.n} ${plural(d.n, 'slide', 'slides')} had no content left. Seam added an empty slide body so the file opens.`,
    PPTX_MASTER_REMOVED: (d) => `Removed ${d.n} slide ${plural(d.n, 'master', 'masters')} whose part is missing.`,
    PARTS_MISSING: (d) => `${d.n} linked ${plural(d.n, 'part is', 'parts are')} missing from the file. The ${plural(d.n, 'link was', 'links were')} removed.`,
    ENCRYPTED_OPENED: (d) => (d.byDefault ? 'The file was protected with the default password, so Seam opened it without asking.' : 'Opened with the password you entered.'),
    ENCRYPTED_OUTPUT_OPEN: () => 'The repaired file is not password-protected. Anyone who has the file can open it.',
    ENCRYPTED_PART_LOST: (d) => `${d.n} ${plural(d.n, 'section', 'sections')} of the protected content could not be read and ${d.n === 1 ? 'was' : 'were'} replaced with empty data.`,
    ENCRYPTED_SHORT: () => 'The protected content ends before the size recorded in the file. Everything that could be read was kept.',
    ENCRYPTED_INTEGRITY: () => 'The integrity check stored in the file does not match its content. The file may have been changed or damaged.',
    VERIFY_FAILED: (d) => `The repaired file failed structural check ${d.check}. It was discarded.`,
    PPT_VERSION_95: () => 'This is a PowerPoint 95 presentation. Seam reads PowerPoint 97 and later files.',
    PPT_NO_RECORDS: () => 'No readable PowerPoint records were found in this file.',
    PPT_NO_DOCUMENT: () => 'The part of the file that lists the slides was not found.',
    PPT_TRUNCATED: () => 'The file ends inside a record. Text after that point is lost.',
    PPT_HOLE_SKIPPED: (d) => `${d.n} ${plural(d.n, 'record', 'records')} in a damaged area ${d.n === 1 ? 'was' : 'were'} skipped.`,
    PPT_TEXT_CUT: (d) => `${d.n} ${plural(d.n, 'text block', 'text blocks')} ended early and ${d.n === 1 ? 'was' : 'were'} cut short.`,
    PPT_READ_ERROR: () => 'An error stopped the reading of this presentation part way. The text read until then was kept.',
    PPT_SLIDE_LIST_MISSING: (d) => `The list of slides was lost, so ${d.n} ${plural(d.n, 'slide was', 'slides were')} rebuilt from the slide records.`,
    PPT_ENCRYPTED: () => 'This presentation is password-protected.',
    PPT_RESYNC: (d) => `Skipped ${d.n} ${plural(d.n, 'byte', 'bytes')} in ${d.count} ${plural(d.count, 'place', 'places')} to find the next readable record.`,
    PPT_SLIDES_PAIRED_BY_ORDER: () => 'The table that links slides to their text could not be read. Text boxes were matched to slides by their order.',
    PPT_SLIDES_ADDED: (d) => `${d.n} more ${plural(d.n, 'slide', 'slides')} found outside the slide list and added at the end.`,
    PPT_EARLIER_SAVES_IGNORED: (d) => `The file holds ${d.n} earlier ${plural(d.n, 'save', 'saves')} of the presentation. Only the latest was read.`,
    SALVAGE_TEXT_ONLY: () => 'Only text could be recovered. Formatting, images, formulas and layout were not kept.',
    XLS_NO_BOF: () => 'No Excel workbook data was found at the start of the file.',
    XLS_ENCRYPTED: () => 'The workbook is protected with a password in the older Excel scheme. Seam cannot open it.',
    XLS_VERSION: () => 'The workbook was saved in an Excel format that is too old for Seam to read.',
    XLS_READ_FAILED: () => 'The workbook could not be read to the end.',
    XLS_SHEETS_LOST: () => 'The list of sheets is damaged. The sheets were found by scanning the file and are named Sheet1, Sheet2 and so on.',
    XLS_SHEET_MOVED: () => 'The list of sheets pointed at the wrong place in the file. The sheets were found by scanning for them.',
    XLS_SHEET_LOST: (d) => (d.name ? `Sheet "${d.name}" could not be found in the file and is not in the new workbook.` : 'A sheet could not be found in the file and is not in the new workbook.'),
    XLS_SHEET_CUT: (d) => (d.name ? `Sheet "${d.name}" is cut short. The rest of it could not be told apart from the sheets around it and was left out.` : 'A sheet is cut short. The rest of it could not be told apart from the sheets around it and was left out.'),
    XLS_SHEET_UNSURE: (d) => (d.name ? `Sheet "${d.name}" lies across damage and could not be matched to its place in the file. It was left out so that cells of other sheets do not end up in it.` : 'A sheet lies across damage and could not be matched to its place in the file. It was left out so that cells of other sheets do not end up in it.'),
    XLS_SHEET_NAME_FIXED: (d) => (d.name ? `A sheet name was not valid in Excel. It is now "${d.name}".` : 'A sheet name was not valid in Excel and was changed.'),
    XLS_RECORD_IN_HOLE: () => 'Some data lies in damaged parts of the file and could not be read. The cells stored there are missing.',
    XLS_RECORD_BAD: () => 'Some damaged records were skipped. The cells stored in them are missing.',
    XLS_TRUNCATED: () => 'The file ends early. Everything before the end was read.',
    XLS_STRINGS_SHORT: () => 'The table that holds the text of the workbook is damaged. The text before the damage was kept.',
    XLS_STRING_MISSING: (d) => (d.name ? `Text cells in sheet "${d.name}" pointed at text that is no longer in the file and were left out.` : 'Text cells pointed at text that is no longer in the file and were left out.'),
    XLS_CELL_BAD: (d) => (d.name ? `Some cells in sheet "${d.name}" held values that could not be used and were left out.` : 'Some cells held values that could not be used and were left out.'),
    XLS_CHARS_REMOVED: () => 'Control characters that a workbook cannot store were removed from the text.',
    XLS_DATES_UNSURE: () => 'The date setting or the cell formats are damaged, so dates in this workbook may be off by four years.',
    INTERNAL_ERROR: () => 'Seam hit an unexpected error while processing this file. The original is unchanged.',
    TIMEOUT: () => 'Processing took longer than 120 seconds and was stopped. The original is unchanged.'
  },
  scope: {
    title: 'What Seam can repair',
    intro: 'Seam repairs the structure of Office files: Word, Excel and PowerPoint (.docx, .xlsx, .pptx, with their macro-enabled and template versions), Excel binary and Visio, and OpenDocument. These files are ZIP archives of XML parts, and most damage happens to that structure. Older .doc, .xls and .ppt files are different, see below.',
    sections: [
      {
        heading: 'Usually repairable',
        items: [
          'Interrupted downloads, copies or saves. Seam attempts to keep readable parts before the cut.',
          'A damaged or missing ZIP directory.',
          'Extra data in front of the file.',
          'XML with invalid characters, unclosed elements or broken escaping.',
          'Missing or wrong content types and internal links.',
          'Excel calculation chain errors and shared string mismatches.',
          'Wrong file extension.'
        ]
      },
      {
        heading: 'Sometimes repairable',
        items: [
          'Single-bit errors in small XML parts when both stored ZIP checksums agree. A checksum match is evidence, not proof of the original content.',
          'Files with damaged data in the middle. Seam keeps undamaged parts and tells you which parts were affected.',
          'Files where only text can be recovered. Seam puts the text into a new file and says so.',
          'OpenDocument files (.odt, .ods, .odp, .odg and their templates). Seam repairs the package, or puts the text into a new document when the package cannot be rebuilt. Single-file OpenDocument XML (.fodt, .fods, .fodp, .fodg) is repaired as one XML file, or its text is put into a new document.',
          'Password-protected Word, Excel and PowerPoint files, when you enter the password. Seam opens them on this device and repairs what is inside.',
          'Older Word (.doc), Excel (.xls) and PowerPoint (.ppt) files. Seam cannot repair these formats. It reads the text, the cell values or the slide text and writes them into a new .docx, .xlsx or .pptx, and lists what was lost. Formatting is not kept.',
          'Excel binary (.xlsb) and Visio (.vsdx, .vsdm, .vssx, .vssm, .vstx, .vstm) files. Seam repairs the ZIP structure, the package links and the XML text. It does not check or repair their sheet or drawing data.'
        ]
      },
      {
        heading: 'Not repairable',
        items: [
          'Password-protected files when the password is not known, and password-protected older .doc, .xls and .ppt files.',
          'Files overwritten with zeros or other data.',
          'Files encrypted by ransomware.',
          "Content that is not in the file anymore. Seam can't restore lost data, only what is still there."
        ]
      },
      {
        heading: 'How to read the result',
        text: 'Structural checks test the file structure Seam can read. Content checks also review supported XML rules and references. These checks cannot confirm the original wording, calculations, layout or whether Office will open the file without a prompt. Keep your original.'
      },
      {
        heading: 'Limits',
        text: 'Up to 50 files at a time, each up to 200 MB. Seam works in memory: a file of that size can use about 1 GB, so large files need a computer with free memory. A file that takes more than 120 seconds is stopped and the original is left unchanged.'
      },
      {
        heading: 'Privacy',
        text: 'Everything happens in this browser tab. The page has no network access to send files anywhere. Seam is open source, so you can check this.'
      }
    ]
  }
};

copy.odf = {
  formats: {
    odt: 'OpenDocument text',
    ott: 'OpenDocument text template',
    odm: 'OpenDocument master document',
    ods: 'OpenDocument spreadsheet',
    ots: 'OpenDocument spreadsheet template',
    odp: 'OpenDocument presentation',
    otp: 'OpenDocument presentation template',
    odg: 'OpenDocument drawing',
    otg: 'OpenDocument drawing template',
    fodt: 'Flat OpenDocument text',
    fods: 'Flat OpenDocument spreadsheet',
    fodp: 'Flat OpenDocument presentation',
    fodg: 'Flat OpenDocument drawing',
    unknown: 'OpenDocument file'
  },
  detection: {
    encrypted: "This OpenDocument file is password-protected. Seam can't open encrypted files. If you know the password, open it in LibreOffice and save an unprotected copy, then try again.",
    unsupported: 'This is an OpenDocument chart, formula, image or database file. This version of Seam repairs OpenDocument text, spreadsheet, presentation and drawing files.'
  },
  reasons: {
    noContent: 'The content part (content.xml) is missing or unreadable, so there is no content to rebuild.',
    flatUnreadable: 'The document body of this single-file OpenDocument is missing or unreadable, so there is no content to rebuild.'
  },
  zipIssues: {
    duplicate: 'two entries share the same name',
    name: 'an entry name is not a plain relative path',
    header: 'entry headers disagree with the ZIP directory',
    descriptor: 'size records do not match the data',
    overlap: 'entries overlap each other',
    archives: 'a second ZIP archive is inside the file',
    other: 'the ZIP structure is irregular'
  },
  findings: {
    ODF_MIMETYPE_FIXED: (d) =>
      d.why === 'missing'
        ? 'The mimetype entry was missing. It was added as the first entry.'
        : d.why === 'wrong'
          ? 'The mimetype entry named a different kind of document than the content. It was corrected to match the content.'
          : d.why === 'compressed'
            ? 'The mimetype entry was compressed. It is now stored uncompressed, as OpenDocument requires.'
            : d.why === 'position'
              ? 'The mimetype entry was not the first entry in the file. It was moved to the front.'
              : 'The mimetype entry could not be read. It was rewritten.',
    ODF_MANIFEST_REBUILT: (d) => `The manifest (META-INF/manifest.xml) was missing or unreadable. It was rebuilt with ${d.n} ${plural(d.n, 'entry', 'entries')}.`,
    ODF_MANIFEST_ENTRY_REMOVED: (d) => `Removed ${d.n} manifest ${plural(d.n, 'entry', 'entries')} for preview or cache files that are not in the package. Nothing in the document depends on them.`,
    ODF_LISTED_MISSING: (d) => `${d.n} ${plural(d.n, 'file listed', 'files listed')} in the manifest ${plural(d.n, 'is', 'are')} not in the package (${d.names}). What ${plural(d.n, 'it', 'they')} held is lost, and ${plural(d.n, 'its entry was', 'their entries were')} removed.`,
    ODF_MANIFEST_ENTRY_ADDED: (d) => `Added ${d.n} manifest ${plural(d.n, 'entry', 'entries')} for files in the package that were not listed.`,
    ODF_MANIFEST_ROOT_FIXED: () => 'The manifest entry for the whole document was missing or named the wrong document type. It was corrected.',
    ODF_MANIFEST_VERSION_FIXED: (d) => `The manifest said the document uses OpenDocument ${d.from}, but the content uses ${d.to}. LibreOffice refuses files where these differ. The manifest now says ${d.to}.`,
    ODF_NAMESPACE_FIXED: (d) => `${d.n} ${plural(d.n, 'namespace name', 'namespace names')} in this part had a damaged character. Each was restored to the one OpenDocument name it differs from by at most two characters.`,
    ODF_IMAGE_DROPPED: (d) => `${d.n} ${plural(d.n, 'picture', 'pictures')} in this part ${plural(d.n, 'is', 'are')} no longer in the file. ${plural(d.n, 'Its place was', 'Their places were')} removed so nothing points at a missing file.`,
    ODF_MANIFEST_DUPLICATE_REMOVED: (d) => `Removed ${d.n} duplicate manifest ${plural(d.n, 'entry', 'entries')}.`,
    ODF_ZIP_IRREGULAR: (d) =>
      `The ZIP structure had problems that stop some apps, including LibreOffice, from opening the file: ${(Array.isArray(d.issues) ? d.issues : [d.issues])
        .map((issue) => copy.odf.zipIssues[issue] || copy.odf.zipIssues.other)
        .join('; ')}. The package was rewritten cleanly.`,
    ODF_TYPE_FROM_CONTENT: (d) => `The document type was not recorded in the file. Its content shows it is an ${d.label}.`,
    ODF_STYLES_MISSING: () => 'The styles part (styles.xml) is not in the file. Styles, headers, footers and master pages may be lost. The text of the document is not affected.',
    ODF_SIGNATURE_REMOVED: () => 'Removed the digital signature. It no longer matches the repaired content.',
    ODF_NO_CONTENT: () => 'The content part (content.xml) is missing or unreadable.',
    ODF_FLAT_TYPE_FIXED: (d) =>
      d.why === 'missing'
        ? `The file did not record its document type. The type that matches its content (${d.label}) was written into it.`
        : `The file named a different kind of document than its content. It was corrected to match the content (${d.label}).`,
    ODF_FLAT_NO_BODY: () => 'The document body of this single-file OpenDocument is missing or unreadable.',
    ODF_FLAT_NO_CHECKSUM: () => 'A single-file OpenDocument has no checksum, and the XML of this file was broken. Seam repaired it, but text or data next to the damage may be missing.',
    ODF_FLAT_PREFIX_REMOVED: (d) => `Removed ${d.n} ${plural(d.n, 'byte', 'bytes')} of extra data in front of the document.`
  }
};

copy.legacy = {
  salvaged: 'This is an older Word file (.doc). Its text was copied into a new .docx document. Footnotes, endnotes and text boxes follow the body text. Formatting, numbering, pictures, headers and footers, comments and macros were not kept, and each table cell became its own paragraph.',
  failed: (ext, reason) => `This older Office file (${ext}) could not be turned into a new file. ${reason}`,
  detection: {
    encrypted: (ext) => `This ${ext} file is password-protected. Seam can't open encrypted files. If you know the password, open it in Word and save an unprotected copy, then try again.`
  },
  reasons: {
    noText: 'No readable text was found in the document stream of this file.',
    verify: 'The new file did not pass the structural checks, so it is not offered.'
  },
  findings: {
    LEGACY_CONTAINER_DAMAGED: (d) => `The file's container had ${d.n} ${plural(d.n, 'problem', 'problems')}. Text in the damaged parts could not be read.`,
    DOC_TEXT_LOST: (d) => `${d.chars} ${plural(d.chars, 'character', 'characters')} of text ${plural(d.chars, 'was', 'were')} in damaged parts of the file and could not be read.`,
    DOC_TEXT_SCANNED: (d) => (d.mode === 'table' ? 'The start of the Word stream, which says how the file is laid out, was damaged. The text was found through the table that says where it is stored, so footnotes, headers and similar text may be mixed in.' : d.mode === 'fixed' ? 'The table that says where the text is stored was missing or damaged. The text was read from the place the file header points to. Some of it may be out of order or missing.' : 'The table that says where the text is stored was missing or damaged. Seam searched the file for runs of text instead. Some of it may be out of order, repeated or missing, and text that was deleted or replaced in an earlier save may be among it.'),
    DOC_TEXT_SHORT: () => 'The file ends before all of its text. Text after that point could not be read.',
    DOC_CODEPAGE_GUESSED: () => 'The part of the file that names the character set of its text was damaged, so Seam read the text as Western European. Letters outside basic English, such as accents or Cyrillic, may be wrong.',
    DOC_TABLE_OTHER: () => 'The table that says where the text is stored was damaged. Seam used the other copy kept in the file.',
    DOC_NO_TEXT: () => 'No readable text was found in this file.',
    DOC_TEXT_TOO_LARGE: () => 'The text of this file is more than Seam can write into one document. The text after that point was left out.',
    LEGACY_PREFIX_REMOVED: (d) => `Skipped ${d.bytes} ${plural(d.bytes, 'byte', 'bytes')} of extra data in front of the file.`,
    LEGACY_HEADER_REBUILT: () => 'The start of the file was damaged, so the index of where its parts are stored was rebuilt from what was left. Some parts may be missing or out of place.'
  }
};

export const FINDING_CODES = Object.keys(copy.findings);
