/**
 * The type scale.
 *
 * Measured before this existed: 202 of 216 text nodes on the page were 10px or
 * smaller, and there was no body size at all — 9px and 10px carried headings,
 * prose, labels and data alike. A console is dense by nature, but density is
 * achieved by tightening space, not by shrinking past legibility.
 *
 * Five steps, and the names say what each is FOR rather than how big it is, so
 * a component picks by role and the scale can be retuned in one place.
 *
 * `micro` is metadata only — a timestamp, a pid, a count beside a label. If a
 * sentence is set in it, the wrong step was chosen.
 */
export const TYPE = {
  micro: 'text-[12px]',
  small: 'text-[13px]',
  body: 'text-[14px]',
  head: 'text-[15px]',
  stat: 'text-[22px]',
} as const

/**
 * Line height for prose.
 *
 * Only for running text. Data rows and single-line labels stay tight, which is
 * where the density this UI needs actually comes from.
 */
export const LEADING = 'leading-relaxed'

/**
 * Section headings.
 *
 * Not uppercase, and not letter-spaced. The previous `Heading` component
 * uppercased every section title with `tracking-wider`, which put a small
 * tracked eyebrow above FINDINGS, LEARNED FROM USE, LOADED EVERY TURN and
 * HISTORY — the 2023 kicker trope, applied by a component so it appeared
 * everywhere by construction. Sentence case at a larger size separates
 * sections perfectly well and reads as a heading rather than a label.
 */
export const HEADING = `${TYPE.head} font-medium`
