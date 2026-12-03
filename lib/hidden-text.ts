/**
 * Characters that can carry or reorder words a person can't see: tag characters, bidi embeddings/overrides/
 * isolates, zero-width spaces and word joiners, a BOM mid-text, the soft hyphen, VS1-14 and VS17-256 (the
 * emoji-smuggling channel), Hangul fillers, C0/C1 controls other than tab/LF/CR, and the line/paragraph
 * separators. Let through, because real writing needs them and none can carry a word: ZWNJ and ZWJ (Persian,
 * Indic scripts, emoji sequences), LRM/RLM/ALM (mixed-direction text) and VS15/VS16 (⚠ versus ⚠️).
 * Private-use characters render visibly and are left alone.
 *
 * Used for GitHub imports and fact proposals. A skill drafted in chat keeps part 4's stricter rule
 * (`HIDDEN` in lib/chat/skill-draft.ts); adopting this one there is a one-line swap.
 */
export const HIDES_TEXT = /(?![\t\n\r‌‍‎‏؜︎️])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u

export const hidesText = (s: string) => HIDES_TEXT.test(s)
