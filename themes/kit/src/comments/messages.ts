import { wordsFor } from '../words'

/**
 * What readers are told after posting a comment, by the code the server sends back, in the language
 * the theme speaks. Shared by the page, which shows them after a plain form post, and the form's
 * script, which shows them in place and finds the language on the form.
 */
export const errorMessage = (code: string, lang?: string | null): string => {
  const words = wordsFor(lang).comments
  return words.errors[code] ?? words.genericError
}

export const genericError = (lang?: string | null): string => wordsFor(lang).comments.genericError

/** The English message for a failure with no code. */
export const GENERIC_ERROR = genericError()

export const NOTICES = wordsFor().comments.notices

export type NoticeKind = keyof typeof NOTICES

export const noticeText = (kind: NoticeKind, lang?: string | null): string =>
  wordsFor(lang).comments.notices[kind]
