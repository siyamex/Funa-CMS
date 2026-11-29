/**
 * What readers are told after posting a comment, by the code the server sends back. Shared by the
 * page, which shows them after a plain form post, and the form's script, which shows them in place.
 */
const ERRORS: Record<string, string> = {
  invalid_comment:
    'Please check the form: a comment, your name and a valid email address are needed.',
  author_required: 'Please give your name and email address.',
  rate_limited: 'You’re commenting very quickly. Please wait a minute and try again.',
  duplicate_comment: 'You’ve already posted that comment.',
  comments_closed: 'Comments are closed on this post.',
  unauthenticated: 'Please sign in to comment.',
  parent_not_found: 'The comment you replied to is no longer there.',
  thread_too_deep: 'That conversation can’t go any deeper. Please reply further up.',
}

export const GENERIC_ERROR = 'Your comment couldn’t be posted. Please try again.'

export const errorMessage = (code: string): string => ERRORS[code] ?? GENERIC_ERROR

export const NOTICES = {
  pending: 'Thank you. Your comment will appear once it has been approved.',
  approved: 'Thank you. Your comment has been posted.',
} as const

export type NoticeKind = keyof typeof NOTICES
