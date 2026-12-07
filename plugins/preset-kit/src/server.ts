import { definePlugin, html, raw, SDK_API_VERSION, z } from '@funa-cms/core-sdk'
import { safeUrlSchema, termPath } from '@funa-cms/shared'
import {
  FILES_KEY,
  FILES_LABEL,
  isLanguage,
  LANGUAGE_NAMES,
  type Language,
  languages,
  MAX_FILES,
  MAX_PHOTOS,
  PHOTOS_KEY,
  type PresetField,
  type PresetFile,
  type PresetPhoto,
  type PresetShape,
  type PresetType,
  paragraphs,
} from './shape'

const optionsSchema = z.object({ language: z.enum(languages).default('en').catch('en') })

// An uploaded file or a web address, never `mailto:`, `data:` or the like.
const fileUrl = safeUrlSchema.refine(
  (url) => /^(?:https?:\/\/|\/(?!\/))/i.test(url),
  'Not a file address',
)

const fileSchema = z.strictObject({ url: fileUrl, name: z.string().trim().min(1).max(200) })
const photoSchema = z.strictObject({
  url: fileUrl,
  alt: z.string().trim().max(500),
  thumb: fileUrl.optional(),
})

const fieldSchema = {
  text: z.string().trim().max(200).optional(),
  date: z.iso.date().optional(),
  datetime: z.iso.datetime({ offset: true, local: true }).optional(),
  email: z.email().max(200).optional(),
  phone: z
    .string()
    .trim()
    .max(40)
    .regex(/^\+?[\d ()-]+$/, 'Not a phone number')
    .optional(),
} as const

/** A stored date or time as people read it. Western digits in both languages, as documents use. */
function shown(value: string, kind: PresetField['kind']): string {
  if (kind !== 'date' && kind !== 'datetime') return value
  const [day = '', time = ''] = value.split('T')
  const [year, month, date] = day.split('-')
  const written = `${date}/${month}/${year}`
  return kind === 'datetime' && time ? `${written} ${time.slice(0, 5)}` : written
}

/** A value as it's shown, linked when it's something to write or ring. */
function valueHtml(value: string, kind: PresetField['kind']) {
  const text = html`<bdi>${shown(value, kind)}</bdi>`
  if (kind === 'email') return html`<a href="mailto:${value}">${text}</a>`
  if (kind === 'phone')
    return html`<a href="tel:${value.replace(/[^+\d]/g, '')}" dir="ltr">${text}</a>`
  return text
}

/** The pictures as the gallery element draws them, so its lightbox works on these too. */
function galleryHtml(stored: unknown): string {
  const parsed = z.array(photoSchema).max(MAX_PHOTOS).safeParse(stored)
  const photos: PresetPhoto[] = parsed.success ? parsed.data : []
  if (photos.length === 0) return ''
  const items = photos.map((photo) =>
    String(
      html`<figure class="of-gallery__item"><a class="of-gallery__open" href="${photo.url}"><img src="${photo.thumb ?? photo.url}" alt="${photo.alt}" loading="lazy" decoding="async"></a></figure>`,
    ),
  )
  return String(
    html`<div class="of-gallery of-gap-medium" style="--of-gallery-columns:3" data-of-lightbox>${raw(items.join(''))}</div>`,
  )
}

/** The facts, pictures and documents under a notice, tender or the like, or '' when it has none. */
export function detailsHtml(
  type: PresetType,
  meta: Record<string, unknown>,
  language: Language,
): string {
  const facts = type.fields.flatMap((field) => {
    const value = meta[field.key]
    if (typeof value !== 'string' || value === '') return []
    // `bdi` keeps a number or an English code in its own order among right-to-left words.
    const row = html`<div class="of-facts__row"><dt>${field.label[language]}</dt><dd>${valueHtml(value, field.kind)}</dd></div>`
    return [String(row)]
  })
  const stored = z.array(fileSchema).max(MAX_FILES).safeParse(meta[FILES_KEY])
  const files: PresetFile[] = stored.success ? stored.data : []
  const list = files.map((file) =>
    String(html`<li><a href="${file.url}" download><bdi>${file.name}</bdi></a></li>`),
  )
  const factList = facts.length > 0 ? html`<dl class="of-facts">${raw(facts.join(''))}</dl>` : ''
  const fileList =
    list.length > 0
      ? html`<section class="of-files"><h2>${FILES_LABEL[language]}</h2><ul>${raw(list.join(''))}</ul></section>`
      : ''
  const gallery = type.photos ? galleryHtml(meta[PHOTOS_KEY]) : ''
  return `${factList}${gallery}${fileList}`
}

export function presetPlugin(shape: PresetShape) {
  return definePlugin({
    slug: shape.slug,
    name: shape.name,
    version: shape.version,
    apiVersion: SDK_API_VERSION,
    options: optionsSchema,
    setup({ content, hooks, options }) {
      const { language } = options
      for (const type of shape.types) {
        content.registerPostType({
          slug: type.slug,
          labels: { singular: type.singular[language], plural: type.plural[language] },
          supports: ['title', 'excerpt', 'featuredImage', 'revisions'],
          taxonomies: [...type.taxonomies],
          meta: Object.fromEntries([
            ...type.fields.map((field) => [field.key, fieldSchema[field.kind]] as const),
            ...(type.documents === false
              ? []
              : [[FILES_KEY, z.array(fileSchema).max(MAX_FILES).optional()] as const]),
            ...(type.photos
              ? [[PHOTOS_KEY, z.array(photoSchema).max(MAX_PHOTOS).optional()] as const]
              : []),
          ]),
          ...(type.order ? { archiveOrder: type.order } : {}),
          ...(type.listDate ? { listDate: type.listDate } : {}),
        })
      }
      for (const taxonomy of shape.taxonomies) {
        content.registerTaxonomy({
          slug: taxonomy.slug,
          // The same in every language, so applying a starter can tell whether it was renamed.
          name: taxonomy.name.en,
          hierarchical: taxonomy.hierarchical,
          postTypes: [...taxonomy.postTypes],
        })
      }

      if (shape.byline) {
        content.extendPostMeta('post', { [shape.byline.key]: fieldSchema.text })
        content.registerByline('post', shape.byline.key)
      }
      if (shape.alerts) content.registerAlerts(shape.alerts)

      hooks.addFilter('post:afterRender', (rendered, { post }) => {
        const type = shape.types.find((each) => each.slug === post.type)
        if (!type) return rendered
        const own = post.locale?.split('-')[0]
        return (
          rendered +
          detailsHtml(type, post.meta as Record<string, unknown>, isLanguage(own) ? own : language)
        )
      })

      content.registerStarter({
        version: shape.starterVersion,
        languages: languages.map((id) => ({ id, label: LANGUAGE_NAMES[id] })),
        build(chosen) {
          const lang: Language = isLanguage(chosen) ? chosen : 'en'
          return {
            locale: lang,
            direction: lang === 'dv' ? 'rtl' : 'ltr',
            ...(lang === 'dv' ? { theme: 'dhivehi' } : {}),
            tagline: shape.tagline[lang],
            taxonomyNames: shape.taxonomies.map((each) => ({
              slug: each.slug,
              name: each.name[lang],
            })),
            terms: shape.taxonomies.flatMap((taxonomy) =>
              taxonomy.terms.map((term) => ({
                taxonomy: taxonomy.slug,
                slug: term.slug,
                name: term.name[lang],
              })),
            ),
            pages: shape.pages.map((page) => ({
              slug: page.slug,
              title: page.title[lang],
              content: paragraphs(page.body.map((each) => each[lang])),
            })),
            menu: shape.menu.map((entry) => {
              if ('page' in entry) {
                const page = shape.pages.find((each) => each.slug === entry.page)
                return { label: page?.title[lang] ?? entry.page, page: entry.page }
              }
              if ('term' in entry) {
                const term = shape.taxonomies
                  .find((each) => each.slug === entry.taxonomy)
                  ?.terms.find((each) => each.slug === entry.term)
                return {
                  label: term?.name[lang] ?? entry.term,
                  url: termPath(entry.taxonomy, entry.term),
                }
              }
              const type = shape.types.find((each) => each.slug === entry.type)
              return { label: type?.plural[lang] ?? entry.type, url: `/${entry.type}/` }
            }),
          }
        },
      })
    },
  })
}
