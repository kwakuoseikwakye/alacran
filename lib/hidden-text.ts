/** The marks real writing needs and a reader can't see: ZWNJ, ZWJ, LRM, RLM, ALM, VS15 and VS16. */
const ALLOWED_INVISIBLE = "\u200c\u200d\u200e\u200f\u061c\ufe0e\ufe0f"

/**
 * Characters that can carry or reorder words a person can't see: tag characters, bidi embeddings/overrides/
 * isolates, zero-width spaces and word joiners, a BOM mid-text, the soft hyphen, VS1-14 and VS17-256 (the
 * emoji-smuggling channel), Hangul fillers, C0/C1 controls other than tab/LF/CR, and the line/paragraph
 * separators. Let through, because real writing needs them: ZWNJ and ZWJ (Persian, Indic scripts, emoji
 * sequences), LRM/RLM/ALM (mixed-direction text) and VS15/VS16 (⚠ versus ⚠️). Private-use characters render
 * visibly and are left alone.
 *
 * Known residual channel: those allowed marks can still encode bits between visible characters (the usual
 * zero-width steganography). Using it takes a visible "decode this" instruction in the same text, which a person
 * reading it would see. Runs of three or more are refused, since no writing system or emoji sequence needs them,
 * which cuts that channel to at most two marks per gap.
 *
 * Used for GitHub imports and fact proposals. A name or path segment is an identifier, not prose, and uses the
 * stricter `HIDDEN`, which is also what a skill drafted in chat keeps.
 */
export const HIDES_TEXT = new RegExp(
  `(?![\\t\\n\\r${ALLOWED_INVISIBLE}])[\\p{Cc}\\p{Cf}\\p{Cs}\\p{Zl}\\p{Zp}\\p{Default_Ignorable_Code_Point}]|[${ALLOWED_INVISIBLE}]{3,}`,
  "u"
)

export const hidesText = (s: string) => HIDES_TEXT.test(s)

/**
 * The strict rule, by Unicode category rather than a list of ranges (a list misses the next one): controls (Cc),
 * format characters (Cf: bidi marks, zero-width, joiners, soft hyphen, tags, BOM), private use (Co), lone
 * surrogates (Cs), line and paragraph separators, and the default-ignorables (variation selectors, Hangul fillers).
 * Tab, LF and CR are let back in. For identifiers (skill names and path segments, where `pdf` with a ZWNJ inside
 * must not pass as `pdf`) and for skills drafted in chat. Refuses everything `HIDES_TEXT` refuses; a test pins that.
 */
export const HIDDEN = /(?![\t\n\r])[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u
