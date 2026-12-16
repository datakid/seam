# Seam scoreboard

Run `score-main-33-45` on 2026-12-16, commit 60ccb76. Browser: 159.0.8154.6. LibreOffice: LibreOffice 24.2.7.2 420(Build:2).
Healthy files: 318. Damaged cases: 12402.

## 1. Healthy files: false alarms

A false alarm is any label other than No problems found on a healthy file. Total: 0 of 318 (0%). On files LibreOffice also loads: 0 of 316.

| Producer | Files | False alarms | Rate |
|---|---|---|---|
| excel | 55 | 0 | 0% |
| libreoffice | 62 | 0 | 0% |
| other | 60 | 0 | 0% |
| poi | 8 | 0 | 0% |
| powerpoint | 57 | 0 | 0% |
| python | 18 | 0 | 0% |
| word | 56 | 0 | 0% |
| wps | 2 | 0 | 0% |

Findings that appear on false alarms:

| Finding | Files |
|---|---|

Healthy by manifest but confirmed broken, repaired correctly, and not counted above: 4. Each has evidence in `corpus/manifest/triage.json`.

| File | Findings | Open XML SDK on the original |
|---|---|---|
| libreoffice-bad | EXTENSION_CORRECTED | opens, 1 errors |
| libreoffice-bnc591147 | CT_DEFAULT_ADDED | does not open |
| poi-64450 | REL_REMOVED, XLSX_SST_COUNTS | does not open |
| poi-picture | REL_REMOVED, XLSX_SST_COUNTS, CT_OVERRIDE_REMOVED | does not open |

Quarantine candidates (healthy by manifest, not loaded by LibreOffice): libreoffice-comment-in-footnote, libreoffice-tdf173266.

## 2. Damaged files by kind

Pass rate is the share of outputs labelled Repaired that every available judge accepts. Recall is the share of the original text found in the output, as the median over cases. The baseline is LibreOffice opening the damaged file with no help.

| Kind | Cases | No problems | Repaired | Partial | Salvaged | Failed | Not supported | Judge pass (Repaired) | Recall, Seam | Recall, baseline | Seam better |
|---|---|---|---|---|---|---|---|---|---|---|---|
| bitflip | 954 | 36 | 28 | 677 | 47 | 166 | 0 | 28/28 | 1 | 0 | 556/954 |
| concat | 954 | 2 | 952 | 0 | 0 | 0 | 0 | 952/952 | 1 | 0 | 954/954 |
| crlf | 954 | 0 | 909 | 45 | 0 | 0 | 0 | 909/909 | 1 | 0 | 942/954 |
| dropblock | 954 | 0 | 6 | 781 | 54 | 113 | 0 | 6/6 | 1 | 0 | 838/954 |
| head | 954 | 0 | 229 | 474 | 55 | 176 | 20 | 229/229 | 1 | 0 | 725/954 |
| insert | 954 | 18 | 256 | 676 | 2 | 2 | 0 | 256/256 | 1 | 0 | 928/954 |
| losttail | 954 | 0 | 15 | 747 | 23 | 169 | 0 | 15/15 | 1 | 0 | 754/954 |
| padzero | 954 | 0 | 32 | 819 | 10 | 93 | 0 | 32/32 | 1 | 0 | 835/954 |
| prefix | 954 | 0 | 951 | 0 | 0 | 0 | 3 | 951/951 | 1 | 0 | 951/954 |
| suffix | 954 | 942 | 12 | 0 | 0 | 0 | 0 | 12/12 | 1 | 1 | 165/954 |
| truncate | 954 | 0 | 4 | 695 | 28 | 227 | 0 | 4/4 | 1 | 0 | 736/954 |
| zero4096 | 954 | 0 | 0 | 649 | 54 | 218 | 33 | n/a | 1 | 0 | 660/954 |
| zero512 | 954 | 0 | 0 | 818 | 20 | 116 | 0 | n/a | 1 | 0 | 639/954 |

## 2b. Verification tiers

Per tier of the output Seam produced: how many outputs, how many each judge accepted, and the median number of Open XML SDK errors on files it opens.

| Tier | Meaning | Outputs | LibreOffice loads | Open XML SDK opens | SDK median errors |
|---|---|---|---|---|---|
| 0 | Fails structural checks | 0 | n/a | n/a | n/a |
| 1 | Structural checks | 1527 | 1495/1497 | 1524/1527 | 2 |
| 2 | Structural and content checks | 8541 | 8469/8472 | 8485/8541 | 0 |

## 2c. Open XML SDK messages by element

Counted over the first 40 messages the SDK reported for each output. Element is the node the message names.

| Element | Messages | Files | Most common message ID | By family |
|---|---|---|---|---|
| rPr | 2921 | 227 | Sch_UnexpectedElementContentExpectingComplex | docx 2537, pptx 206, xlsx 178 |
| font | 1984 | 299 | Sch_UnexpectedElementContentExpectingComplex | xlsx 1805, docx 112, pptx 67 |
| style | 1377 | 90 | Sch_UnexpectedElementContentExpectingComplex | docx 1263, xlsx 78, pptx 36 |
| pPr | 1219 | 203 | Sch_UnexpectedElementContentExpectingComplex | docx 1125, pptx 5, xlsx 89 |
| xf | 990 | 27 | Sch_UndeclaredAttribute | xlsx 952, docx 38 |
| color | 741 | 39 | Sch_AttributeValueDataTypeDetailed | xlsx 657, pptx 82, docx 2 |
| pageSetup | 645 | 281 | Sem_AttributeValueDataTypeDetailed | xlsx 570, docx 37, pptx 38 |
| scrgbClr | 630 | 35 | Sch_AttributeValueDataTypeDetailed | docx 612, xlsx 18 |
| tcPr | 628 | 34 | Sch_UnexpectedElementContentExpectingComplex | docx 608, xlsx 19, pptx 1 |
| tcBorders | 627 | 33 | Sch_UnexpectedElementContentExpectingComplex | docx 608, xlsx 19 |
| settings | 576 | 576 | Sch_InvalidElementContentExpectingComplex | docx 533, pptx 18, xlsx 25 |
| duotone | 404 | 101 | Sch_UndeclaredAttribute | pptx 120, docx 264, xlsx 20 |
| xmlColumnPr | 377 | 24 | Sem_MissingReferenceElement | xlsx 377 |
| pgMar | 245 | 35 | Sch_AttributeValueDataTypeDetailed | docx 238, xlsx 7 |
| axId | 212 | 53 | Sch_AttributeValueDataTypeDetailed | pptx 192, docx 12, xlsx 8 |
| spcPct | 210 | 35 | Sch_AttributeValueDataTypeDetailed | docx 204, xlsx 6 |
| rect | 187 | 71 | Sch_UndeclaredAttribute | docx 176, pptx 9, xlsx 2 |
| cantSplit | 180 | 40 | Sch_AttributeValueDataTypeDetailed | docx 168, xlsx 12 |
| dLbls | 156 | 26 | Sch_UnexpectedElementContentExpectingComplex | docx 12, xlsx 144 |
| name | 124 | 31 | Sch_AttributeValueDataTypeDetailed | docx 112, pptx 12 |
| docGrid | 123 | 97 | Sch_AttributeValueDataTypeDetailed | docx 118, pptx 2, xlsx 3 |
| crossAx | 106 | 53 | Sch_AttributeValueDataTypeDetailed | pptx 96, docx 6, xlsx 4 |
| sdtPr | 93 | 31 | Sch_InvalidElementContentExpectingComplex | docx 84, pptx 9 |
| pPrChange | 91 | 59 | Sch_IncompleteContentExpectingComplex | docx 85, pptx 2, xlsx 4 |
| row | 87 | 24 | Sem_AttributeValueDataTypeDetailed | xlsx 79, docx 4, pptx 4 |

## 2d. Phase exit gates

Phase A: healthy false alarms 0 (gate 0); outputs labelled Repaired that a judge rejects 0 (gate 0), not counting 19 that fail like their original.

Phase B: `crlf` cases that reach Repaired with recall of at least 0.99: 909 of 954 (95.3%; gate 90%). The plan's +15 point median gate cannot be met because the median was already 1.000 before Phase B; the owner replaced it on 2026-11-25 with the share of outputs at recall 0.99 and the Repaired count per kind below, and no case losing more than 0.02 of recall without an explanation.

| Kind | Cases | Recall at least 0.99 | Repaired |
|---|---|---|---|
| bitflip | 954 | 67.7% | 28 |
| concat | 954 | 100% | 952 |
| crlf | 954 | 98.7% | 909 |
| dropblock | 954 | 76.3% | 6 |
| head | 954 | 74.4% | 229 |
| insert | 954 | 95.5% | 256 |
| losttail | 954 | 69.1% | 15 |
| padzero | 954 | 80.1% | 32 |
| prefix | 954 | 99.7% | 951 |
| suffix | 954 | 100% | 12 |
| truncate | 954 | 71.4% | 4 |
| zero4096 | 954 | 70.2% | 0 |
| zero512 | 954 | 79.1% | 0 |

Against the end of Phase A (1139 cases): 32 gain more than 0.02 of recall, 4 lose more than 0.02, 0 of those without an explanation.

- oxml-sdk-TimeSheetBreaks_TP10196205__head__2 (head): 0.419 to 0.279. Not a loss. The extractor merged a cell with the self-closing cell before it (issue 7, fixed in 6e46f69), so text was missing from the count on both sides; the end-of-Phase-A baseline was measured before the fix. The same output scores 0.419 with the old extractor and 0.279 with the fixed one.
- poi-CustomXMLMappings-complex-type__bitflip__2 (bitflip): 0.814 to 0.718. Not a loss. The extractor merged a cell with the self-closing cell before it (issue 7, fixed in 6e46f69), so text was missing from the count on both sides; the end-of-Phase-A baseline was measured before the fix. The same output scores 0.814 with the old extractor and 0.718 with the fixed one.
- oxml-sdk-Bug539654_529755__losttail__2 (losttail): 0.817 to 0.674. Not a loss. The extractor merged a cell with the self-closing cell before it (issue 7, fixed in 6e46f69), so text was missing from the count on both sides; the end-of-Phase-A baseline was measured before the fix. The same output scores 0.817 with the old extractor and 0.674 with the fixed one.
- poi-52348__padzero__0 (padzero): 0.286 to 0.196. Not a loss. After the first zero run the old decoder replayed earlier text out of the zero bits, 533 cells of which 56 differed; the new output holds the 56 real cells. See docs/PHASE-B-NOTES.md, B8.

Phase C: Repaired outputs that every judge accepts, by family, and the median Open XML SDK errors on tier 2 outputs the SDK opens. Gate: xlsx and pptx within 2 points of docx, and median 0 for each family.

| Family | Repaired judged | Accepted | Rate | Tier 2 outputs judged | SDK median errors |
|---|---|---|---|---|---|
| docx | 1145 | 1145 | 100% | 2636 | 0 |
| pptx | 1116 | 1116 | 100% | 3179 | 0 |
| xlsx | 1133 | 1133 | 100% | 2670 | 0 |

## 3. Over-labels

Outputs labelled Repaired that a judge rejects: 0 of 3394 judged.

Outputs labelled Repaired that the Open XML SDK cannot open, with the same message as the original they were repaired from (the SDK cannot read that original, so it is blind on them; listed, not gated): 19.

| File | Kind | Same message as | Findings |
|---|---|---|---|
| libreoffice-tdf148478_transitionMusic__prefix__2 | prefix | libreoffice-tdf148478_transitionMusic | ZIP_PREFIX_DATA |
| libreoffice-tdf125300__concat__2 | concat | libreoffice-tdf148478_transitionMusic | ZIP_PREFIX_DATA, EXTENSION_CORRECTED |
| poi-58760__crlf__2 | crlf | poi-58760 | TRANSFER_CRLF_REVERSED |
| poi-58760__prefix__1 | prefix | poi-58760 | ZIP_PREFIX_DATA |
| libreoffice-tdf125298_crossreflink_nonascii_charlimit__concat__2 | concat | poi-58760 | ZIP_PREFIX_DATA, EXTENSION_CORRECTED |
| libreoffice-n777345__concat__0 | concat | libreoffice-tdf148478_transitionMusic | ZIP_PREFIX_DATA, EXTENSION_CORRECTED |
| poi-58760__crlf__0 | crlf | poi-58760 | TRANSFER_CRLF_REVERSED |
| libreoffice-tdf148478_transitionMusic__prefix__1 | prefix | libreoffice-tdf148478_transitionMusic | ZIP_PREFIX_DATA |
| libreoffice-threadedComment__concat__1 | concat | libreoffice-tdf148478_transitionMusic | ZIP_PREFIX_DATA, EXTENSION_CORRECTED |
| poi-58760__insert__1 | insert | poi-58760 | ZIP_PREFIX_DATA |
| libreoffice-fdo63053__concat__2 | concat | poi-58760 | ZIP_PREFIX_DATA, EXTENSION_CORRECTED |
| poi-58760__prefix__0 | prefix | poi-58760 | ZIP_PREFIX_DATA |
| poi-picture__concat__2 | concat | poi-58760 | ZIP_PREFIX_DATA |
| libreoffice-tdf148478_transitionMusic__prefix__0 | prefix | libreoffice-tdf148478_transitionMusic | ZIP_PREFIX_DATA |
| poi-58760__crlf__1 | crlf | poi-58760 | TRANSFER_CRLF_REVERSED |
| poi-58760__prefix__2 | prefix | poi-58760 | ZIP_PREFIX_DATA |
| oxml-sdk-Document__concat__2 | concat | poi-58760 | ZIP_PREFIX_DATA, EXTENSION_CORRECTED |
| poi-58760__insert__2 | insert | poi-58760 | ZIP_PREFIX_DATA |
| poi-52348__concat__2 | concat | poi-58760 | ZIP_PREFIX_DATA |

Outputs labelled Partially repaired that a judge rejects (tracked, not gated): 121.

## 3b. Second offer for Partial results

Partial results: 6381. With a second, clean text file offered: 4934. Judged: 4934; accepted by every judge that ran: 4933, of which 58 carry Open XML SDK errors that their source file has as well, and no more.

Partial results whose main file a judge rejects and that have a second file: 98. Of those, the second file is accepted: 97; rejected too: 1.

Median text recall, main file 1, second file 1; second file at least as complete as the main file: 4612 of 4934. Tracked, not gated.

Second files a judge rejects: 1.

| File | Kind | LibreOffice loads | Open XML SDK opens | SDK errors |
|---|---|---|---|---|
| libreoffice-group-shadow__bitflip__1 | bitflip | true | false | -1 |

## 3c. Phase E: OpenDocument and older binary files

Cases: 1444. Labels: doc:salvaged 426, doc:unrecoverable 61, ppt:salvaged 163, ppt:unrecoverable 57, xls:salvaged 644, xls:unrecoverable 93.

| Kind | Cases | Healthy | Median text recall |
|---|---|---|---|
| doc | 487 | 0 | 1 |
| ppt | 220 | 0 | 1 |
| xls | 737 | 0 | 1 |

OpenDocument: healthy false alarms 0 of 0 (gate 0); Repaired outputs LibreOffice rejects 0 of 0 (gate 0); Partially repaired outputs LibreOffice rejects 0 (tracked, not gated).

Older binary files: salvaged outputs 1233, judged 1233; salvaged outputs a judge rejects 0 (gate 0).

## 4. Time and memory

Median 73 ms, 95th percentile 367 ms, slowest 20732 ms. Highest heap growth 1387.5 MB. Method: js-heap-sampled (Chromium performance.memory, sampled at stage boundaries).

## 5. Browsers

588 cases across chromium, firefox, webkit: 0 differences


## 6. Gaps

- Google: 0 of 5 files
- Apple: 0 of 5 files
- WPS: 2 of 5 files
- Office judge: not run
- 99 cases derived from files LibreOffice cannot load were not judged by LibreOffice
