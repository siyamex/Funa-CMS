import type { AstDoc, AstNode } from '@funa-cms/shared'

export type Verdict = 'good' | 'fair' | 'poor'

/** One thing checked about a post, and what would make it better. */
export interface Finding {
  id: string
  verdict: Verdict
  /** What was found, in a sentence. */
  text: string
}

export interface Analysis {
  findings: Finding[]
  /** Out of 100: good findings count fully, fair ones half. */
  score: number
  verdict: Verdict
  /** What a search result would show. */
  preview: { title: string; description: string }
  words: number
}

/** What the analysis reads of a post. */
export interface Draft {
  title: string
  contentAst: AstDoc
  meta: Readonly<Record<string, unknown>>
}

const TITLE = { min: 30, max: 60 }
const DESCRIPTION = { min: 70, max: 160 }
const MIN_WORDS = 300

const textOf = (node: AstNode): string => {
  if (node.type === 'text') return node.text ?? ''
  // Widgets keep their words in their settings.
  const attrs = node.attrs ?? {}
  const own = ['title', 'text', 'label']
    .map((key) => (typeof attrs[key] === 'string' ? (attrs[key] as string) : ''))
    .filter(Boolean)
    .join(' ')
  const inner = (node.content ?? []).map(textOf).join(node.type === 'paragraph' ? '' : ' ')
  return [own, inner].filter(Boolean).join(' ')
}

/** Every node, depth first. */
function* walk(nodes: readonly AstNode[]): Generator<AstNode> {
  for (const node of nodes) {
    yield node
    yield* walk(node.content ?? [])
  }
}

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) ?? []

/** How often a phrase's words appear, in order, in a run of words. */
function occurrences(haystack: readonly string[], phrase: readonly string[]): number {
  if (phrase.length === 0) return 0
  let count = 0
  for (let at = 0; at + phrase.length <= haystack.length; at++) {
    if (phrase.every((word, index) => haystack[at + index] === word)) count++
  }
  return count
}

const contains = (text: string, phrase: readonly string[]) => occurrences(words(text), phrase) > 0

const seoOf = (meta: Readonly<Record<string, unknown>>) => {
  const seo = meta['seo']
  if (!seo || typeof seo !== 'object') return { title: '', description: '' }
  const { title, description } = seo as { title?: unknown; description?: unknown }
  return {
    title: typeof title === 'string' ? title.trim() : '',
    description: typeof description === 'string' ? description.trim() : '',
  }
}

/**
 * A post read the way search engines weigh it: its title and description, how long it is, its
 * headings, its images' alternative text and its links, and, with a focus keyphrase, where that
 * appears. Each finding says what's good or what to change.
 */
export function analyse(draft: Draft, focus: string, siteName = ''): Analysis {
  const nodes = [...walk(draft.contentAst.content)]
  const body = draft.contentAst.content.map(textOf).join(' ')
  const bodyWords = words(body)
  const seo = seoOf(draft.meta)
  const title = seo.title || draft.title.trim()
  const firstParagraph = nodes.find(
    (node) => node.type === 'paragraph' && textOf(node).trim() !== '',
  )
  const description = seo.description
  const headings = nodes.filter(
    (node) => node.type === 'heading' && (node.attrs?.['level'] ?? 2) !== 1,
  )
  const images = nodes.filter((node) => node.type === 'image' && node.attrs?.['src'])
  const links = nodes.flatMap((node) =>
    (node.marks ?? []).flatMap((mark) =>
      mark.type === 'link' && typeof mark.attrs?.['href'] === 'string'
        ? [mark.attrs['href'] as string]
        : [],
    ),
  )
  const findings: Finding[] = []
  const add = (id: string, verdict: Verdict, text: string) => findings.push({ id, verdict, text })

  // The title.
  if (title === '')
    add('title', 'poor', 'Give it a title: it’s the line search results show first.')
  else if (title.length < TITLE.min) {
    add(
      'title',
      'fair',
      `The title is short, ${title.length} characters. Around ${TITLE.min}–${TITLE.max} gives searchers more to go on.`,
    )
  } else if (title.length > TITLE.max) {
    add(
      'title',
      'fair',
      `The title is ${title.length} characters, so results may cut it off. Keep it under ${TITLE.max}.`,
    )
  } else add('title', 'good', `The title is a good length, ${title.length} characters.`)

  // The description.
  if (description === '') {
    add(
      'description',
      'fair',
      'Write a description under Search engines. Without one, results show the start of the post instead.',
    )
  } else if (description.length < DESCRIPTION.min) {
    add(
      'description',
      'fair',
      `The description is short, ${description.length} characters. Aim for ${DESCRIPTION.min}–${DESCRIPTION.max}.`,
    )
  } else if (description.length > DESCRIPTION.max) {
    add(
      'description',
      'fair',
      `The description is ${description.length} characters, so results may cut it off. Keep it under ${DESCRIPTION.max}.`,
    )
  } else
    add(
      'description',
      'good',
      `The description is a good length, ${description.length} characters.`,
    )

  // Length.
  if (bodyWords.length < MIN_WORDS / 2) {
    add(
      'length',
      'poor',
      `It’s ${bodyWords.length} words. Posts of ${MIN_WORDS} words or more tend to do better.`,
    )
  } else if (bodyWords.length < MIN_WORDS) {
    add(
      'length',
      'fair',
      `It’s ${bodyWords.length} words. A little more, to ${MIN_WORDS}, would help.`,
    )
  } else add('length', 'good', `It’s ${bodyWords.length} words: plenty to go on.`)

  // Headings.
  if (bodyWords.length >= MIN_WORDS && headings.length === 0) {
    add(
      'headings',
      'fair',
      'Break it up with a heading or two, so readers and search engines can see its parts.',
    )
  } else if (headings.length > 0)
    add(
      'headings',
      'good',
      `It has ${headings.length} subheading${headings.length === 1 ? '' : 's'}.`,
    )

  // Images.
  const withoutAlt = images.filter((node) => !String(node.attrs?.['alt'] ?? '').trim())
  if (withoutAlt.length > 0) {
    add(
      'images',
      'fair',
      `${withoutAlt.length} image${withoutAlt.length === 1 ? ' has' : 's have'} no alternative text. Describe each, for people who can’t see them and for image search.`,
    )
  } else if (images.length > 0) add('images', 'good', 'Every image has alternative text.')

  // Links.
  const internal = links.filter((href) => href.startsWith('/') && !href.startsWith('//'))
  if (bodyWords.length >= MIN_WORDS / 2 && internal.length === 0) {
    add(
      'links',
      'fair',
      'Link to another page or post on the site, so readers and search engines find more.',
    )
  } else if (internal.length > 0)
    add(
      'links',
      'good',
      `It links to ${internal.length} other page${internal.length === 1 ? '' : 's'} on the site.`,
    )

  // The focus keyphrase.
  const phrase = words(focus)
  if (phrase.length === 0) {
    add('focus', 'fair', 'Add a focus keyphrase: the words you’d like people to find this by.')
  } else {
    const inTitle = contains(title, phrase)
    add(
      'focus-title',
      inTitle ? 'good' : 'poor',
      inTitle ? 'The keyphrase is in the title.' : 'Use the keyphrase in the title.',
    )
    if (description) {
      const inDescription = contains(description, phrase)
      add(
        'focus-description',
        inDescription ? 'good' : 'fair',
        inDescription
          ? 'The keyphrase is in the description.'
          : 'Use the keyphrase in the description.',
      )
    }
    const inFirst = firstParagraph ? contains(textOf(firstParagraph), phrase) : false
    add(
      'focus-intro',
      inFirst ? 'good' : 'fair',
      inFirst
        ? 'The keyphrase is in the first paragraph.'
        : 'Mention the keyphrase in the first paragraph.',
    )
    if (headings.length > 0) {
      const inHeading = headings.some((node) => contains(textOf(node), phrase))
      add(
        'focus-heading',
        inHeading ? 'good' : 'fair',
        inHeading
          ? 'A subheading uses the keyphrase.'
          : 'Use the keyphrase in one of the subheadings.',
      )
    }
    const count = occurrences(bodyWords, phrase)
    const density = bodyWords.length > 0 ? (count * phrase.length * 100) / bodyWords.length : 0
    if (count === 0) add('focus-density', 'poor', 'The keyphrase isn’t in the text yet.')
    else if (density > 3) {
      add(
        'focus-density',
        'fair',
        `The keyphrase is used ${count} times, ${density.toFixed(1)}% of the words. Use it less, so it reads naturally.`,
      )
    } else
      add(
        'focus-density',
        'good',
        `The keyphrase is used ${count} time${count === 1 ? '' : 's'}: natural, not overdone.`,
      )
  }

  const points = findings.reduce(
    (sum, finding) => sum + (finding.verdict === 'good' ? 1 : finding.verdict === 'fair' ? 0.5 : 0),
    0,
  )
  const score = findings.length > 0 ? Math.round((points / findings.length) * 100) : 0
  const firstText = firstParagraph ? textOf(firstParagraph).trim() : ''
  return {
    findings,
    score,
    verdict: score >= 75 ? 'good' : score >= 50 ? 'fair' : 'poor',
    preview: {
      title: seo.title || [draft.title.trim() || 'Untitled', siteName].filter(Boolean).join(' – '),
      description:
        description ||
        (firstText.length > DESCRIPTION.max
          ? `${firstText.slice(0, DESCRIPTION.max - 1).trimEnd()}…`
          : firstText),
    },
    words: bodyWords.length,
  }
}
