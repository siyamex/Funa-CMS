import type { IconName, SocialNetwork } from '@funa-cms/shared'

/**
 * The renderer's own drawings, on a 24 by 24 grid. These are constants of this file, never taken from a
 * document, so they're written into pages as they are. Icons are lines in the text's colour; social
 * marks are filled shapes in it, simplified so they read at small sizes.
 */
export const ICONS: Readonly<Record<IconName, string>> = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  'arrow-right': '<path d="M5 12h14M13 6l6 6-6 6"/>',
  'arrow-left': '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  'chevron-right': '<path d="M9 6l6 6-6 6"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  heart:
    '<path d="M12 20s-7.5-4.6-9.2-9.4A4.9 4.9 0 0 1 12 7a4.9 4.9 0 0 1 9.2 3.6C19.5 15.4 12 20 12 20z"/>',
  sparkle:
    '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 16v4M17 18h4"/>',
  award: '<circle cx="12" cy="9" r="6"/><path d="M8.6 14L7 22l5-3 5 3-1.6-8"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18h2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 7l8.5 6 8.5-6"/>',
  chat: '<path d="M4 5h16v11H10l-6 4.5z"/><path d="M8 9.5h8M8 12.5h5"/>',
  'map-pin':
    '<path d="M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3.2 3.6 3.2 14.4 0 18M12 3c-3.2 3.6-3.2 14.4 0 18"/>',
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-6h4v6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  users:
    '<circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 13.6a7 7 0 0 1 4 6.4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>',
  alert: '<path d="M12 3.5l9.5 17h-19z"/><path d="M12 10v4.5M12 17.5v.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-5-5"/>',
  lock: '<rect x="4.5" y="11" width="15" height="10" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>',
  shield: '<path d="M12 3l8 3v6c0 4.6-3.4 8-8 9-4.6-1-8-4.4-8-9V6z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.6 6.6 0 0 0 10.5 10.5z"/>',
  leaf: '<path d="M5 19C5 10 10 5 20 4c0 10-5 15-14 15.5"/><path d="M5 19.5l8.5-8.5"/>',
  coffee:
    '<path d="M4 9h12v5.5A5.5 5.5 0 0 1 10.5 20h-1A5.5 5.5 0 0 1 4 14.5z"/><path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M12 3v3"/>',
  gift: '<rect x="3" y="8" width="18" height="5" rx="1"/><path d="M5 13v8h14v-8M12 8v13"/><path d="M12 8C10.5 4 6.5 4 6.5 6.3S10 8 12 8zM12 8c1.5-4 5.5-4 5.5-1.7S14 8 12 8z"/>',
  camera: '<path d="M3 8h4.5l2-3h5l2 3H21v12H3z"/><circle cx="12" cy="13.5" r="3.5"/>',
  music:
    '<path d="M9 18V5.5l11-2V16"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  play: '<path d="M7.5 4.5l12 7.5-12 7.5z"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5M4 20h16"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  cart: '<path d="M3 4h2.2L7.6 15h11L21 7.5H6"/><circle cx="9" cy="20" r="1.5"/><circle cx="17.5" cy="20" r="1.5"/>',
  truck:
    '<path d="M2.5 6h11.5v10H2.5zM14 9.5h4l3.5 3.5V16H14"/><circle cx="6.5" cy="18" r="2"/><circle cx="17.5" cy="18" r="2"/>',
}

/** An icon as an inline drawing, sized by the text around it and drawn in its colour. */
export const iconSvg = (name: IconName): string =>
  `<svg class="of-icon__svg" viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false" aria-hidden="true">${ICONS[name]}</svg>`

export const SOCIAL_MARKS: Readonly<Record<SocialNetwork, string>> = {
  facebook:
    '<path d="M4 2h16a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2h-5v-7.2h2.5l.4-3H15V9.9c0-.9.3-1.5 1.5-1.5H18V5.7a19 19 0 0 0-2.3-.1c-2.3 0-3.8 1.4-3.8 3.9v2.3H9.4v3H12V22H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/>',
  instagram:
    '<path fill-rule="evenodd" d="M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zm0 2a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3zm5 3a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/><circle cx="17.5" cy="6.5" r="1.3"/>',
  x: '<path d="M3 3h5.2l12.8 18h-5.2z"/><path d="M19.4 3h1.9l-7 8-1-1.4zM4.6 21H2.7l7.3-8.3 1 1.4z"/>',
  linkedin:
    '<path fill-rule="evenodd" d="M4 2h16a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm2 7.5V18h2.8V9.5zm1.4-4.3a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2zm3.1 4.3V18h2.8v-4.4c0-1.1.4-1.9 1.5-1.9s1.4.8 1.4 1.9V18H19v-4.9c0-2.4-.8-3.8-3-3.8-1.3 0-2.3.6-2.8 1.4V9.5z"/>',
  youtube:
    '<path fill-rule="evenodd" d="M3.5 6.2C4 5 5 4.6 6.5 4.5c2-.2 3.8-.2 5.5-.2s3.5 0 5.5.2c1.5.1 2.5.5 3 1.7.4 1.2.5 3.3.5 5.8s-.1 4.6-.5 5.8c-.5 1.2-1.5 1.6-3 1.7-2 .2-3.8.2-5.5.2s-3.5 0-5.5-.2c-1.5-.1-2.5-.5-3-1.7C3.1 16.6 3 14.5 3 12s.1-4.6.5-5.8zM10 8.8v6.4l5.5-3.2z"/>',
  tiktok:
    '<path d="M14 2h3c.3 2.3 1.8 3.8 4 4v3a7.6 7.6 0 0 1-4-1.2V15a6 6 0 1 1-6-6h.5v3.1H11a3 3 0 1 0 3 3z"/>',
  github:
    '<path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.8c-2.8.6-3.4-1.2-3.4-1.2-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.6 9.6 0 0 1 5 0c2-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2z"/>',
  mastodon:
    '<path fill-rule="evenodd" d="M12 2.2c4.4 0 7.8 1.4 8.4 5.3.3 2.4.3 5.3-.3 7.6-.8 2.8-4 3.6-7.2 3.7-1.4 0-2.6-.2-3.5-.4.1 1.5 1.3 2.1 3.2 2.1 1 0 2-.1 2.9-.3v2c-1 .4-2.2.6-3.6.6-3.6-.1-5-1.8-5.5-4.6-.5-2.6-.8-5.2-.8-7.7V7.5c.6-3.9 4-5.3 6.4-5.3zM8 8.6V14h2.2v-4c0-.9.5-1.3 1.2-1.3s1.1.4 1.1 1.3v2.4h2.2V10c0-.9.4-1.3 1.1-1.3s1.2.4 1.2 1.3v4h2.2V8.6c0-1.8-1.2-2.8-2.9-2.8-1.1 0-1.9.4-2.4 1.3-.5-.9-1.3-1.3-2.4-1.3C9.2 5.8 8 6.8 8 8.6z"/>',
  bluesky:
    '<path d="M12 11C10.3 7.7 6 3.7 3.7 3.5 2 3.4 2 5 2 6c0 1 .5 5 1.2 6 1.2 1.6 3.4 1.5 5.3 1.2-3.3.6-4.6 2.6-2.6 4.6 3.3 3.3 4.9-1 6.1-4 1.2 3 2.8 7.3 6.1 4 2-2 .7-4-2.6-4.6 1.9.3 4.1.4 5.3-1.2.7-1 1.2-5 1.2-6 0-1 0-2.6-1.7-2.5C18 3.7 13.7 7.7 12 11z"/>',
  threads:
    '<path d="M16.6 11.4c-.4-2.6-2.3-3.7-4.5-3.7-2.6 0-4.1 1.9-4.1 4.3s1.5 4.1 3.9 4.1c2.8 0 4.4-1.8 4.4-4.6V11c0-4.2-2.8-7-6.7-7S3 7.3 3 12s3 8 8.6 8c2.3 0 4-.6 5.3-1.6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  pinterest:
    '<path fill-rule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm.3 4C8.6 6 7 8.5 7 10.6c0 1.3.5 2.4 1.5 2.8.2.1.3 0 .4-.2l.2-.6c0-.2 0-.3-.1-.4-.3-.4-.5-.9-.5-1.6 0-2 1.5-3.8 4-3.8 2.2 0 3.4 1.3 3.4 3.1 0 2.4-1 4.4-2.6 4.4-.9 0-1.5-.7-1.3-1.6.3-1 .7-2.2.7-2.9 0-.7-.4-1.2-1.1-1.2-.9 0-1.6.9-1.6 2.2 0 .8.3 1.4.3 1.4l-1 4.4c-.2.9-.1 2.2 0 3h.2c.1-.1 1.2-1.5 1.5-2.8l.6-2.2c.3.6 1.2 1.1 2.1 1.1 2.8 0 4.6-2.5 4.6-5.9 0-2.6-2.2-5-5.3-5z"/>',
  whatsapp:
    '<path fill-rule="evenodd" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zM8.5 7c.3 0 .5 0 .7.5l.8 1.9c.1.2 0 .4-.1.6l-.6.7c-.1.1-.2.3 0 .5.6 1 1.4 1.9 2.4 2.5.9.5 1.1.4 1.3.2l.7-.8c.2-.2.4-.2.6-.1l1.8.9c.3.1.4.2.4.4 0 .5-.2 1.2-.6 1.5-.5.4-1.2.7-2 .6-1.1-.1-2.6-.6-4.3-2.1-1.4-1.3-2.2-2.8-2.5-3.6-.3-1-.1-2 .5-2.6.3-.4.6-.5.9-.5z"/>',
  telegram:
    '<path d="M21.4 3.6L2.9 10.7c-1 .4-1 1.6 0 1.9l4.6 1.5 1.8 5.6c.2.7 1.1.9 1.6.4l2.6-2.4 4.7 3.4c.6.4 1.4.1 1.6-.6l3.1-15.4c.2-1-.7-1.9-1.5-1.5zM9.8 14l8.4-7.4-6.9 8.6-.4 3z"/>',
  email:
    '<path fill-rule="evenodd" d="M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1 2.6V17h16V7.6l-8 5.3z"/>',
  rss: '<circle cx="5.5" cy="18.5" r="2"/><path d="M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>',
  website:
    '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 12h18M12 3c3.2 3.6 3.2 14.4 0 18M12 3c-3.2 3.6-3.2 14.4 0 18" fill="none" stroke="currentColor" stroke-width="2"/>',
}

export const socialSvg = (network: SocialNetwork): string =>
  `<svg class="of-social__svg" viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" focusable="false" aria-hidden="true">${SOCIAL_MARKS[network]}</svg>`
