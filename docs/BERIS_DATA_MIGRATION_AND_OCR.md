# Beris V2.0 — Data Migration & OCR Pipeline

## Existing Foundations
- **Document Review Queue & OCR Extraction (`src/engine/policies.ts`, `WorkPodBoardView`):**
  - Supports Persian/English digit normalization, Jalali dates, Rial/Toman integer validation, bounding-box field metadata, and confidence scoring.
  - Fields with confidence `< 0.85` lock automatic handoff (`requiresManualLock = true`) until a human reviewer explicitly verifies or corrects them.
- **CSV / Excel Import Safety Principles:**
  - All monetary values normalized to safe integer Rials (zero floating-point math).
  - Duplicate signatures checked prior to committing records.
  - Historical records stay separated from opening balances and active operational transactions.
  - Imported documents carry `SourceTrace` metadata pointing back to the source file/row/confidence.

## Limitations & External Dependencies
- Handwritten Persian OCR and scanned multi-page PDF accuracy vary with image quality; human verification remains mandatory before financial posting.
- Direct automated sync from external legacy accounting platforms (e.g., Sepidar, Holoo) requires authorized customer exports or official API credentials — no unsupported scraping is implemented.
