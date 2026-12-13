# New avatar frames — inventory

Extracted 2026-11-27 from the owner's two collages. Output: `frames_new/` (512×512 PNG, transparent).
Non-selected extractions are preserved in `frames_new/skipped/` under their cell names.

## Method
- Grid: sheet 1 = 4 rows (3/3/3/4) with detected row boundaries y=201/395/568 and column boundaries x=245/490 (row 4: 182/368/547); sheet 2 = 13 rows × 7 cols, even split (row drift ≤ ~8 px at the bottom).
- Black background keyed to alpha via max-channel luminance (soft glow-preserving curve, black-despill); the inner disc was then punched fully transparent (dim interior glow removed, bright protruding ornaments kept).
- Aperture measured on the alpha channel with a 720-ray radial inner-edge scan (25th-percentile radius) around the best-fit centre.
- Verdicts per owner rule: KEEP ≥ 0.44, BORDERLINE 0.38–0.44, SKIP < 0.38 (aperture diameter as fraction of frame width).

## Counts
- Found: 104 frames (sheet 1: 13, sheet 2: 91)
- By verdict: KEEP 70, BORDERLINE 23, SKIP 11
- Selected into `frames_new/`: 28 (22 KEEP + 6 BORDERLINE — all six are the high-resolution sheet-1 frames, flagged below)
- In `skipped/`: 76 files (every non-selected extraction, incl. unselected KEEP/BORDERLINE and all SKIP verdicts)

## Selected frames

| file | source | cx | cy | aperture Ø | glow | verdict | style |
|---|---|---|---|---|---|---|---|
| frame_new_01.png | sheet 1 (168511), row 4, col 3 | 0.497 | 0.447 | 0.503 | #fceec2 | KEEP | gold/silver wings, crescent moon & stars, blue gem |
| frame_new_02.png | sheet 1 (168511), row 2, col 1 | 0.498 | 0.536 | 0.449 | #fbe3a3 | KEEP | twin gold dragons, green gems |
| frame_new_03.png | sheet 1 (168511), row 4, col 4 | 0.497 | 0.495 | 0.434 | #f8eaa4 | BORDERLINE | gold laurel wreath, green gems |
| frame_new_04.png | sheet 1 (168511), row 4, col 1 | 0.497 | 0.497 | 0.429 | #fddcb0 | BORDERLINE | ornate gold ring, purple gem accents |
| frame_new_05.png | sheet 1 (168511), row 4, col 2 | 0.497 | 0.497 | 0.419 | #e0ead3 | BORDERLINE | gold wings with blue lightning, blue gem |
| frame_new_06.png | sheet 1 (168511), row 3, col 1 | 0.498 | 0.533 | 0.416 | #fee6a2 | BORDERLINE | gold laurel wreath, red gem |
| frame_new_07.png | sheet 1 (168511), row 2, col 3 | 0.498 | 0.537 | 0.390 | #b5eaff | BORDERLINE | ice-blue wings, silver |
| frame_new_08.png | sheet 1 (168511), row 1, col 3 | 0.498 | 0.537 | 0.382 | #bbecfe | BORDERLINE | ice-blue wings with crown |
| frame_new_09.png | sheet 2 (168512), row 1, col 3 | 0.495 | 0.495 | 0.542 | #fde0f2 | KEEP | pink/silver ornate ring |
| frame_new_10.png | sheet 2 (168512), row 1, col 4 | 0.491 | 0.495 | 0.523 | #fedba1 | KEEP | gold & red wings |
| frame_new_11.png | sheet 2 (168512), row 1, col 7 | 0.495 | 0.495 | 0.598 | #fdddc1 | KEEP | gold/red ornate |
| frame_new_12.png | sheet 2 (168512), row 2, col 1 | 0.491 | 0.445 | 0.491 | #fee6ab | KEEP | gold crown ring |
| frame_new_13.png | sheet 2 (168512), row 2, col 4 | 0.495 | 0.495 | 0.566 | #f9f6e7 | KEEP | silver wings, "NO.1" banner |
| frame_new_14.png | sheet 2 (168512), row 3, col 2 | 0.495 | 0.545 | 0.561 | #fff1cc | KEEP | white/gold ornate |
| frame_new_15.png | sheet 2 (168512), row 3, col 4 | 0.491 | 0.445 | 0.598 | #feecc6 | KEEP | gold ornate (TOP style) |
| frame_new_16.png | sheet 2 (168512), row 4, col 2 | 0.491 | 0.495 | 0.453 | #fdd89b | KEEP | gold ring |
| frame_new_17.png | sheet 2 (168512), row 4, col 5 | 0.491 | 0.495 | 0.528 | #fcf5bb | KEEP | gold/yellow ornate |
| frame_new_18.png | sheet 2 (168512), row 5, col 1 | 0.495 | 0.445 | 0.505 | #f1f58d | KEEP | yellow-green ornate |
| frame_new_19.png | sheet 2 (168512), row 5, col 6 | 0.446 | 0.495 | 0.523 | #fee9c1 | KEEP | gold ornate |
| frame_new_20.png | sheet 2 (168512), row 6, col 3 | 0.491 | 0.495 | 0.566 | #f8b0fe | KEEP | purple/pink ornate |
| frame_new_21.png | sheet 2 (168512), row 6, col 6 | 0.491 | 0.445 | 0.472 | #bbebfe | KEEP | ice-blue ring |
| frame_new_22.png | sheet 2 (168512), row 7, col 2 | 0.495 | 0.495 | 0.486 | #fde49e | KEEP | gold & green ornate |
| frame_new_23.png | sheet 2 (168512), row 7, col 5 | 0.446 | 0.495 | 0.523 | #f6ccbf | KEEP | rose-gold/pink |
| frame_new_24.png | sheet 2 (168512), row 8, col 1 | 0.491 | 0.445 | 0.585 | #a0eefe | KEEP | ice-blue crystal wings |
| frame_new_25.png | sheet 2 (168512), row 9, col 2 | 0.495 | 0.445 | 0.523 | #eef6fe | KEEP | silver-blue ring |
| frame_new_26.png | sheet 2 (168512), row 10, col 3 | 0.491 | 0.495 | 0.547 | #fdeaaf | KEEP | gold ornate |
| frame_new_27.png | sheet 2 (168512), row 11, col 4 | 0.491 | 0.495 | 0.579 | #fde1ba | KEEP | gold ring, purple crown tops (TOP style) |
| frame_new_28.png | sheet 2 (168512), row 13, col 6 | 0.495 | 0.445 | 0.467 | #effee6 | KEEP | pale green/white wreath |

## Not selected — SKIP verdict (< 0.38)

- A01_01 (sheet 1 (168511), row 1, col 1): Ø 0.376, glow #feecc3
- B01_01 (sheet 2 (168512), row 1, col 1): Ø 0.374, glow #fdca79
- B03_03 (sheet 2 (168512), row 3, col 3): Ø 0.374, glow #fec5d6
- A01_02 (sheet 1 (168511), row 1, col 2): Ø 0.367, glow #ffe5af
- A02_02 (sheet 1 (168511), row 2, col 2): Ø 0.367, glow #febb6b
- B10_01 (sheet 2 (168512), row 10, col 1): Ø 0.358, glow #e0b7fd
- B12_01 (sheet 2 (168512), row 12, col 1): Ø 0.340, glow #fde56c
- A03_02 (sheet 1 (168511), row 3, col 2): Ø 0.337, glow #fae6cd
- A03_03 (sheet 1 (168511), row 3, col 3): Ø 0.325, glow #fef2d3
- B12_02 (sheet 2 (168512), row 12, col 2): Ø 0.321, glow #fedd82
- B12_03 (sheet 2 (168512), row 12, col 3): Ø 0.321, glow #fde46a

## Notes & quality issues
- **Near-miss hero frames (in `skipped/`, one step below the line):** A01_01 gold/purple winged crown Ø 0.376 and A01_02 black/gold winged crown Ø 0.367, plus A02_02 fire phoenix Ø 0.367. Their circles are large in absolute pixels (245 px-wide cells) — the fraction is small only because the wings spread so wide. They can be reinstated from `skipped/` unchanged if the owner prefers them.
- The 6 BORDERLINE selections are frame_new_03–frame_new_08 (sheet-1 cells A04_04, A04_01, A04_02, A03_01, A02_03, A01_03) — highest source resolution; the renderer may extend the photo disc slightly under the ring for these.
- Sheet-2 frames come from ~105 px cells upscaled to 512 — visibly softer than sheet-1 frames; a few lower-row sheet-2 frames may have glow tips clipped by a few px (grid drift).
- Some selected sheet-2 frames carry rank banners baked into the source art (frame_new_13 "NO.1", frame_new_15 / frame_new_27 TOP-style crowns) — kept as-is from the owner's sheets.
- frame_new_22 has a tiny white JPEG sparkle remnant inside the ring (harmless, 1–2 px at 512).
- B06_05 (green "New User" text wreath, Ø 0.623 — the largest aperture measured) was NOT selected because of the baked-in English text; it is in `skipped/` if wanted.
- Verification: every selected PNG has alpha = 0 at the aperture centre; opaque pixels inside 90% of the aperture are ≤ 9% and are design ornaments (crowns/gems dipping over the ring), confirmed visually on samples with the measured aperture overlaid.
