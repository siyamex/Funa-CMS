/**
 * The sample site's words: real articles and pages, so a theme can be judged on content that reads
 * like a site's, not on filler. Written in a small shorthand that `toDoc` turns into a document: a
 * string is a paragraph, and the rest name their block. `**bold**` and `*italic*` work inside text.
 */

export type SampleBlock = string | ['h2' | 'h3' | 'quote', string] | ['ul' | 'ol', string[]]

export interface SampleCategory {
  slug: string
  name: string
  description: string
}

export interface SampleArticle {
  slug: string
  title: string
  excerpt: string
  category: string
  tags: string[]
  /** How many days before today it was published. */
  daysAgo: number
  body: SampleBlock[]
}

export interface SamplePage {
  slug: string
  title: string
  /** The slug of the sample page it sits under. */
  parent?: string
  body: SampleBlock[]
}

export const sampleCategories: SampleCategory[] = [
  {
    slug: 'design',
    name: 'Design',
    description: 'Colour, type and space: how things look, and why it matters.',
  },
  {
    slug: 'travel',
    name: 'Travel',
    description: 'Slow trips, light bags and the places worth walking to.',
  },
  {
    slug: 'food-and-drink',
    name: 'Food & Drink',
    description: 'Simple cooking and better coffee, at home.',
  },
  {
    slug: 'technology',
    name: 'Technology',
    description: 'Practical tech that saves time, and keeps what matters safe.',
  },
  {
    slug: 'wellbeing',
    name: 'Wellbeing',
    description: 'Small habits for calmer days.',
  },
]

export const sampleArticles: SampleArticle[] = [
  {
    slug: 'the-quiet-power-of-white-space',
    title: 'The quiet power of white space',
    excerpt:
      'Empty space isn’t wasted space. It’s what lets the important things on a page be seen.',
    category: 'design',
    tags: ['Layout', 'Typography'],
    daysAgo: 2,
    body: [
      'Open almost any page you admire and look at what isn’t there. Around the headline, between the paragraphs, at the edges of the images: room. Designers call it white space, though it needn’t be white. It’s the part of a layout people notice least and feel most.',
      ['h2', 'Space tells the eye where to go'],
      'A page with no room to breathe asks the reader to sort everything out for themselves. When every element sits at the same distance from its neighbours, nothing stands apart. Give a heading more space above it than below, and it belongs to the text it introduces. Group related things tightly and separate unrelated ones, and the structure explains itself before a word is read.',
      ['quote', 'The space between things is what gives them their shape.'],
      ['h2', 'Three habits that help'],
      [
        'ul',
        [
          '**Pick a step and stick to it.** Use multiples of one size, such as 8 pixels, for every gap. Consistency reads as calm.',
          '**Let lines breathe.** Body text reads best with a line height around one and a half times the size of the type.',
          '**Keep lines short.** Aim for 60 to 75 characters a line. Wider than that, and readers lose their place.',
        ],
      ],
      ['h2', 'When to add, when to take away'],
      'If a page feels busy, the first fix is rarely a new colour or a bolder font. It’s usually removing something, or giving what stays a little more room. Try deleting one element from your next layout and see whether anyone misses it. More often than not, the page gets better.',
    ],
  },
  {
    slug: 'choosing-a-colour-palette-that-lasts',
    title: 'Choosing a colour palette that lasts',
    excerpt:
      'Trends come and go. A palette built on a few clear roles will still look right in five years.',
    category: 'design',
    tags: ['Colour', 'Branding'],
    daysAgo: 9,
    body: [
      'It’s tempting to start with a favourite colour and build outwards. The palettes that last, though, start with jobs: what each colour is for. Decide the roles first and the colours become much easier to choose.',
      ['h2', 'Give every colour a role'],
      [
        'ol',
        [
          '**Background and text.** Nearly everything sits on these two, so they need strong contrast and should be easy on the eyes for long reads.',
          '**A muted tone.** For dates, captions and anything secondary. It should be clearly quieter than the text, but still readable.',
          '**One accent.** For links, buttons and the things you want clicked. Using it sparingly is what makes it work.',
          '**A surface.** A slightly different background for cards and panels, so they lift off the page without borders everywhere.',
        ],
      ],
      ['h2', 'Check the contrast'],
      'Text needs to stand out from what’s behind it, for everyone, in sunlight and on cheap screens. Aim for a contrast ratio of at least 4.5 to 1 for body text. Free contrast checkers make this a thirty-second job, and it’s the single most important test a palette can pass.',
      ['h2', 'Plan for dark mode'],
      'Many readers browse with their device set to dark. A dark version isn’t your light palette inverted: pure black backgrounds with pure white text are harsh. Use a very dark grey, soften the text slightly, and brighten the accent a touch so it still stands out.',
      'Keep the palette small. Five or six colours, each with a clear job, will carry a whole site, and you’ll never wonder which blue to use.',
    ],
  },
  {
    slug: 'typography-basics-for-non-designers',
    title: 'Typography basics for people who aren’t designers',
    excerpt: 'You don’t need a design degree to make text look good. You need four simple rules.',
    category: 'design',
    tags: ['Typography'],
    daysAgo: 21,
    body: [
      'Most of what we read on screens is plain text, and most of it could be easier to read with a few small changes. None of them need special software or an eye for fashion.',
      ['h2', '1. Use fewer fonts'],
      'One typeface can carry a whole site. Two, one for headings and one for reading, is plenty. Every extra font adds weight to the page and noise to the design.',
      ['h2', '2. Make the text big enough'],
      'Body text smaller than 16 pixels is hard work on a phone. Many good sites now use 17 or 18. If readers zoom in, the text was too small.',
      ['h2', '3. Build a clear scale'],
      'Headings should step down in size so the hierarchy is obvious at a glance. A simple ratio, each size about a quarter bigger than the one below, keeps things in proportion.',
      ['h2', '4. Mind the details'],
      [
        'ul',
        [
          'Use proper quotation marks and apostrophes, not straight ones.',
          'Avoid long passages in capitals; they’re slower to read.',
          'Left-align body text (or right-align, for right-to-left languages). Justified text leaves uneven gaps on screens.',
        ],
      ],
      'Good typography is mostly invisible. When it works, readers don’t notice the type at all. They just find the words easy to follow.',
    ],
  },
  {
    slug: 'three-days-in-lisbon-on-foot',
    title: 'Three days in Lisbon on foot',
    excerpt:
      'Hills, tiled façades and custard tarts: a walking plan for a long weekend in Portugal’s capital.',
    category: 'travel',
    tags: ['City guides', 'Walking'],
    daysAgo: 4,
    body: [
      'Lisbon rewards walkers, and punishes them a little too. Its seven hills mean steep streets and stairways, but every climb ends in a viewpoint. Bring comfortable shoes and give yourself time.',
      ['h2', 'Day one: Alfama and the castle'],
      'Start early in Alfama, the oldest quarter, before the day’s visitors arrive. Lose yourself in its lanes, then climb to the castle for views across the river. In the evening, find a small restaurant with live fado, the city’s melancholy song.',
      ['h2', 'Day two: Baixa, Chiado and Bairro Alto'],
      'The flat, grid-like Baixa was rebuilt after the great earthquake of 1755. Walk it end to end, then head uphill to Chiado for bookshops and cafés. As the sun sets, Bairro Alto’s narrow streets fill with people spilling out of tiny bars.',
      ['quote', 'Every climb in Lisbon ends in a viewpoint. That’s the deal the city offers.'],
      ['h2', 'Day three: Belém'],
      'Take the tram or a riverside walk west to Belém. See the monastery, the riverside tower and the monument to the explorers. Then queue, as everyone does, for the custard tarts at the bakery that has made them since 1837. It’s worth it.',
      ['h2', 'Good to know'],
      [
        'ul',
        [
          'A travel card covers trams, buses, the metro and the funiculars.',
          'Pavements are polished stone and slippery when wet. Wear shoes with grip.',
          'Lunch is the best-value meal: look for the dish of the day.',
        ],
      ],
    ],
  },
  {
    slug: 'pack-for-two-weeks-with-one-small-bag',
    title: 'How to pack for two weeks with one small bag',
    excerpt:
      'Travelling light is a skill anyone can learn. Here’s the list, and the thinking behind it.',
    category: 'travel',
    tags: ['Packing', 'Tips'],
    daysAgo: 13,
    body: [
      'A small bag changes a trip. No waiting at baggage belts, no dragging cases over cobbles, no deciding what to wear from a mountain of choices. Two weeks with a bag that fits under a plane seat is easier than it sounds.',
      ['h2', 'Pack for one week, then wash'],
      'The secret is that two weeks of clothes isn’t twice one week. Pack enough for five to seven days and plan one wash midway. A sink and a little travel wash do the job overnight.',
      ['h2', 'Choose colours that all go together'],
      'Pick two or three colours that match each other and every top will work with every bottom. Five tops and two pairs of trousers make ten outfits.',
      ['h2', 'The list'],
      [
        'ul',
        [
          'Five tops, two of them able to pass for smart',
          'Two pairs of trousers or skirts, one pair of shorts',
          'One warm layer and one light waterproof jacket',
          'Underwear and socks for five days',
          'Comfortable walking shoes, worn on the journey',
          'A small toiletry bag with refillable bottles',
          'A charger, a universal adapter and a short cable',
        ],
      ],
      ['h2', 'What to leave behind'],
      'Anything packed “just in case” rarely gets used. Towels, hair dryers and guidebooks are almost always available where you’re going. If you find you truly need something, you can buy it there, and you’ll have a souvenir with a story.',
    ],
  },
  {
    slug: 'finding-quiet-places-in-busy-cities',
    title: 'Finding quiet places in busy cities',
    excerpt: 'Every crowded city has corners of calm. Here’s how to find them, wherever you are.',
    category: 'travel',
    tags: ['Slow travel', 'Walking'],
    daysAgo: 30,
    body: [
      'Big cities can wear you out. The noise, the crowds, the endless choices. But every one of them hides places where the volume drops and you can simply sit.',
      ['h2', 'Look up, and look behind'],
      'Courtyards hide behind ordinary doors, rooftop gardens sit above department stores, and churches stay cool and silent on the hottest afternoons. The quiet is often just a step off the main street.',
      ['h2', 'Go early, or go late'],
      'Famous places are calmest in the first hour after opening and the last before closing. A gallery at nine in the morning is a different building from the same gallery at noon.',
      ['h2', 'Places that are usually calm'],
      [
        'ul',
        [
          'University campuses and their libraries',
          'Botanic gardens, especially on weekdays',
          'Cemeteries, which are often beautiful parks',
          'Small local museums that guidebooks skip',
          'Riverside paths away from the centre',
        ],
      ],
      'Slowing down isn’t time lost from a trip. The hour you spend on a bench in a quiet garden is often the one you remember best.',
    ],
  },
  {
    slug: 'a-weeknight-pasta-youll-make-every-week',
    title: 'A weeknight pasta you’ll make every week',
    excerpt: 'Garlic, lemon, greens and good olive oil: twenty minutes from cupboard to table.',
    category: 'food-and-drink',
    tags: ['Recipes', 'Quick meals'],
    daysAgo: 6,
    body: [
      'Some recipes earn a permanent place in the week. This one needs nothing you can’t find in a corner shop, takes about twenty minutes, and tastes far better than the effort suggests.',
      ['h2', 'For two people'],
      [
        'ul',
        [
          '200 g of spaghetti or linguine',
          '4 tablespoons of olive oil',
          '3 cloves of garlic, thinly sliced',
          'A pinch of chilli flakes',
          '2 big handfuls of spinach or kale',
          'The zest and juice of one lemon',
          'A handful of grated hard cheese, and black pepper',
        ],
      ],
      ['h2', 'Method'],
      [
        'ol',
        [
          'Cook the pasta in well-salted boiling water until just tender. Keep a mugful of the cooking water.',
          'Meanwhile, warm the oil gently with the garlic and chilli until the garlic turns pale gold. Don’t let it brown.',
          'Add the greens and stir until they wilt.',
          'Drain the pasta and toss it in the pan with the lemon zest, half the juice and a splash of the cooking water.',
          'Stir in the cheese, adding more water until the sauce is glossy. Taste, add more lemon if it needs it, and serve.',
        ],
      ],
      ['quote', 'The starchy cooking water is the secret: it turns oil and cheese into a sauce.'],
      'Once you know it, change it: add peas in spring, roasted squash in autumn, or a tin of good tuna any time.',
    ],
  },
  {
    slug: 'better-coffee-at-home-without-new-gear',
    title: 'Brewing better coffee at home, without new gear',
    excerpt: 'Before you buy another gadget, try these five changes. Most cost nothing at all.',
    category: 'food-and-drink',
    tags: ['Coffee', 'Tips'],
    daysAgo: 17,
    body: [
      'It’s easy to believe that better coffee needs a better machine. Usually it doesn’t. Whatever you brew with, these changes make the biggest difference.',
      ['h2', '1. Buy fresh beans'],
      'Coffee is at its best within a few weeks of roasting. Look for a roast date on the bag, not just a best-before date, and buy smaller bags more often.',
      ['h2', '2. Grind just before brewing'],
      'Ground coffee loses its aroma within minutes. If you can grind at home, do it right before you brew. If you can’t, keep pre-ground coffee sealed and cool.',
      ['h2', '3. Weigh it'],
      'A cheap kitchen scale beats any scoop. A good starting point is 60 grams of coffee for each litre of water, then adjust to taste.',
      ['h2', '4. Mind the water'],
      'Water just off the boil, around 93 °C, extracts the best flavours. If your tap water tastes of anything, filter it first: coffee is almost all water.',
      ['h2', '5. Keep things clean'],
      'Old coffee oils turn bitter. Rinse your brewer every time and clean it properly once a week.',
      'Change one thing at a time and taste the difference. You’ll learn what you like, and your mornings will be better for it.',
    ],
  },
  {
    slug: 'back-up-your-photos-properly',
    title: 'Back up your photos properly, once and for all',
    excerpt: 'Phones get lost and drives fail. A simple rule keeps your memories safe either way.',
    category: 'technology',
    tags: ['Tips', 'Privacy'],
    daysAgo: 8,
    body: [
      'Most of us carry years of photos on one phone, trusting it never to fail. It eventually will, or it will be lost, dropped or stolen. The fix is a habit, set up once.',
      ['h2', 'The 3-2-1 rule'],
      [
        'ul',
        [
          '**Three copies** of everything that matters.',
          '**Two different kinds of storage**, such as your computer and an external drive.',
          '**One copy somewhere else**, such as a cloud service or a drive kept at a relative’s house.',
        ],
      ],
      'If a fire, a flood or a thief takes one copy, the others survive.',
      ['h2', 'Make it automatic'],
      'A backup you have to remember is a backup that stops happening. Turn on your phone’s automatic photo upload, and set your computer to back up on a schedule.',
      ['h2', 'Test a restore'],
      'Once in a while, pick a few old photos and restore them from each backup. A backup you’ve never tested is only a hope.',
      ['quote', 'A backup you have to remember is a backup that stops happening.'],
      'An afternoon spent setting this up is the cheapest insurance you’ll ever buy.',
    ],
  },
  {
    slug: 'making-a-small-website-fast',
    title: 'Making a small website fast',
    excerpt:
      'Speed is a feature visitors notice in the first second. Most of it comes down to a few choices.',
    category: 'technology',
    tags: ['Web', 'Performance'],
    daysAgo: 25,
    body: [
      'Visitors decide in moments whether to stay. A page that appears instantly feels trustworthy; one that stutters feels broken. The good news is that small sites can be very fast with a few sensible choices.',
      ['h2', 'Mind your images'],
      'Images are usually the heaviest part of a page. Serve them at the size they’re shown, in modern formats like WebP and AVIF, and let images further down the page load only when they’re needed.',
      ['h2', 'Use less script'],
      'Every script has to be downloaded, read and run before it helps. Ask of each one whether the page could work without it. Often it can, and plain HTML is the fastest thing on the web.',
      ['h2', 'Keep fonts in check'],
      'Each font file is another download. One family in two or three weights covers most needs, and system fonts cost nothing at all.',
      ['h2', 'Cache what you can'],
      'Pages that rarely change can be served from a cache close to the visitor. The best request is the one that never has to reach your server.',
      'Test on a mid-range phone over a mobile connection, not your fast laptop. That’s how many of your visitors really see your site.',
    ],
  },
  {
    slug: 'the-case-for-a-slower-morning',
    title: 'The case for a slower morning',
    excerpt:
      'Reaching for your phone first thing hands your day to everyone else. Try twenty minutes for yourself instead.',
    category: 'wellbeing',
    tags: ['Habits', 'Slow living'],
    daysAgo: 3,
    body: [
      'For many of us, the day starts with a screen: messages, news, the endless scroll, before we’ve even sat up. By breakfast, our attention belongs to everyone but ourselves.',
      ['h2', 'Twenty minutes, phone-free'],
      'Try keeping the first twenty minutes of the day for yourself. Leave the phone in another room overnight and use a simple alarm clock instead. What you do with the time matters less than the fact that it’s yours.',
      ['h2', 'Ideas for the time'],
      [
        'ul',
        [
          'Make a proper cup of tea or coffee and drink it sitting down',
          'Stretch for five minutes',
          'Step outside and notice the weather',
          'Write three lines about the day ahead',
          'Read a few pages of a paper book',
        ],
      ],
      ['quote', 'What you do with the time matters less than the fact that it’s yours.'],
      ['h2', 'Start small'],
      'Twenty minutes may sound like a lot on a busy morning. Start with five. Most people find that the calm carries into the rest of the day, and that the messages were all still there when they looked.',
    ],
  },
  {
    slug: 'keeping-a-simple-journal',
    title: 'Notes on keeping a simple journal',
    excerpt: 'No fancy notebook, no rules about length. Just a few lines, most days.',
    category: 'wellbeing',
    tags: ['Habits', 'Writing'],
    daysAgo: 35,
    body: [
      'Journalling has a reputation for being earnest and time-consuming. It doesn’t have to be. A few lines a day, written without care for style, can help you think more clearly and remember more of your life.',
      ['h2', 'Lower the bar'],
      'Promise yourself only three lines. Some days you’ll write more; on others, three lines will be all you manage, and that still counts. The habit matters more than the length.',
      ['h2', 'Prompts for blank days'],
      [
        'ul',
        [
          'What went well today, however small?',
          'What’s on my mind that I haven’t said out loud?',
          'What do I want to remember about this week?',
          'What would make tomorrow a little better?',
        ],
      ],
      ['h2', 'Look back now and then'],
      'Every few months, read what you wrote. Patterns appear: worries that came to nothing, small joys you’d forgotten, progress you didn’t notice while it happened.',
      'Any notebook will do. So will a notes app. The best journal is the one you actually open.',
    ],
  },
]

export const samplePages: SamplePage[] = [
  {
    slug: 'about',
    title: 'About us',
    body: [
      'We’re a small, independent studio writing about the things that make everyday life a little better: thoughtful design, slow travel, simple cooking and technology that earns its place.',
      ['h2', 'What we believe'],
      [
        'ul',
        [
          '**Clarity over noise.** We write plainly, and only when we have something useful to say.',
          '**Quality over quantity.** One good article beats ten hurried ones.',
          '**Readers first.** No pop-ups, no tracking, just the words.',
        ],
      ],
      ['h2', 'How it started'],
      'It began as a shared notebook between friends, full of recipes, packing lists and design notes. Friends asked for copies, then friends of friends. This site is that notebook, tidied up and opened to everyone.',
      'If something here helped you, or you’d like us to write about something, we’d love to hear from you on our contact page.',
    ],
  },
  {
    slug: 'team',
    title: 'Our team',
    parent: 'about',
    body: [
      'We’re a team of three, working from wherever our laptops are.',
      ['h3', 'Maya, editor'],
      'Maya plans what we publish and makes every article clearer. She’s happiest with a red pen and a strong coffee.',
      ['h3', 'Tomás, design and travel'],
      'Tomás looks after how everything looks and writes most of our travel guides, usually from a train.',
      ['h3', 'Aiko, food and technology'],
      'Aiko tests every recipe at least three times and keeps our site fast, private and backed up.',
    ],
  },
  {
    slug: 'services',
    title: 'Services',
    body: [
      'Alongside our writing, we help small businesses and independent creators make websites that are clear, fast and easy to look after.',
      ['h2', 'What we do'],
      [
        'ul',
        [
          '**Website design.** A clean, modern site built around your content and your readers.',
          '**Brand and colour.** A small, lasting palette and type that suit who you are.',
          '**Writing and editing.** Words for your pages that are plain, warm and useful.',
          '**Speed and care.** Making existing sites faster, more accessible and simpler to update.',
        ],
      ],
      ['h2', 'How we work'],
      [
        'ol',
        [
          '**A conversation.** We learn about you, your readers and what you need.',
          '**A plan.** We agree what we’ll make, when, and for how much, before any work starts.',
          '**Making it.** You see progress every week and can change direction at any point.',
          '**Handing over.** We show you how to keep your site up to date, and stay on hand afterwards.',
        ],
      ],
      'Every project is different. Tell us about yours on the contact page, and we’ll reply within two working days.',
    ],
  },
  {
    slug: 'contact',
    title: 'Contact',
    body: [
      'We read every message, and reply to most within two working days.',
      ['h2', 'Write to us'],
      'Email **hello@example.com** with questions, ideas for articles, or to talk about a project. If it’s about a project, a few lines on what you have in mind and when you’d like it done helps us reply properly.',
      ['h2', 'Where we are'],
      'We work remotely, so there’s no office to visit, but we’re happy to meet on a video call at a time that suits you.',
      ['quote', 'No question is too small. If you’re wondering, someone else probably is too.'],
    ],
  },
]
