import { describe, expect, test } from 'bun:test'
import { renderAst } from '@funa-cms/core-sdk'
import { type AstMark, type AstNode, astDocSchema } from '@funa-cms/shared'
import { convertContent, plainText } from '../src'

const blocks = (html: string, autop = false) => convertContent(html, { autop }).doc.content
const text = (value: string, marks?: AstMark[]): AstNode => ({
  type: 'text',
  text: value,
  ...(marks ? { marks } : {}),
})
const paragraph = (...content: AstNode[]): AstNode => ({ type: 'paragraph', content })

describe('block editor content', () => {
  test('paragraphs, headings and marks, with block comments ignored', () => {
    const html = `<!-- wp:paragraph -->
<p>Some <strong>bold</strong> and <em>italic</em>, <s>gone</s>, <u>under</u>, <mark>lit</mark>, H<sub>2</sub>O, x<sup>2</sup>.</p>
<!-- /wp:paragraph -->

<!-- wp:heading -->
<h2 class="wp-block-heading">A heading</h2>
<!-- /wp:heading -->`
    expect(blocks(html)).toEqual([
      paragraph(
        text('Some '),
        text('bold', [{ type: 'bold' }]),
        text(' and '),
        text('italic', [{ type: 'italic' }]),
        text(', '),
        text('gone', [{ type: 'strike' }]),
        text(', '),
        text('under', [{ type: 'underline' }]),
        text(', '),
        text('lit', [{ type: 'highlight' }]),
        text(', H'),
        text('2', [{ type: 'subscript' }]),
        text('O, x'),
        text('2', [{ type: 'superscript' }]),
        text('.'),
      ),
      { type: 'heading', attrs: { level: 2 }, content: [text('A heading')] },
    ])
  })

  test('an h1 becomes the top heading the editor has, as the title is the page’s h1', () => {
    expect(blocks('<h1>Top</h1><h6>Small</h6>')).toEqual([
      { type: 'heading', attrs: { level: 2 }, content: [text('Top')] },
      { type: 'heading', attrs: { level: 6 }, content: [text('Small')] },
    ])
  })

  test('links keep safe addresses and new-tab targets; unsafe ones keep only their text', () => {
    const result = convertContent(
      '<p><a href="https://example.org" target="_blank" rel="noopener">out</a> <a href="javascript:alert(1)">bad</a></p>',
      { autop: false },
    )
    expect(result.doc.content).toEqual([
      paragraph(
        text('out', [{ type: 'link', attrs: { href: 'https://example.org', target: '_blank' } }]),
        text(' bad'),
      ),
    ])
    expect(result.warnings).toEqual([
      'Links to unsafe addresses kept their text and lost the link.',
    ])
  })

  test('inline code excludes other marks, as it does in the editor', () => {
    expect(blocks('<p><strong>a <code>b</code></strong> <code><em>c</em></code></p>')).toEqual([
      paragraph(
        text('a ', [{ type: 'bold' }]),
        text('b', [{ type: 'code' }]),
        text(' '),
        text('c', [{ type: 'code' }]),
      ),
    ])
  })

  test('an image with its caption, from the library, split out of any paragraph', () => {
    const result = convertContent(
      '<figure class="wp-block-image size-large"><a href="https://old.example.com/big.jpg"><img src="https://old.example.com/wp-content/uploads/a-1024x683.jpg" alt="A boat" width="1024" height="683" class="wp-image-10"/></a><figcaption class="wp-element-caption">At <em>dawn</em></figcaption></figure><p>Before <img src="/b.png" alt=""> after</p>',
      { autop: false },
    )
    expect(result.doc.content).toEqual([
      {
        type: 'image',
        attrs: {
          src: 'https://old.example.com/wp-content/uploads/a-1024x683.jpg',
          alt: 'A boat',
          width: 1024,
          height: 683,
        },
      },
      // Already italic, as captions are, so the two runs are one.
      paragraph(text('At dawn', [{ type: 'italic' }])),
      paragraph(text('Before')),
      { type: 'image', attrs: { src: '/b.png', alt: '' } },
      paragraph(text('after')),
    ])
    expect(result.images).toEqual([
      { src: 'https://old.example.com/wp-content/uploads/a-1024x683.jpg', attachmentId: 10 },
      { src: '/b.png', attachmentId: null },
    ])
    expect(result.warnings).toEqual([
      'Images that were links lost the link: images can’t be links here.',
    ])
  })

  test('lists nest, start with a paragraph in every item, and keep their start number', () => {
    expect(
      blocks(
        '<ol start="3"><li>Three<ul><li><p>Inner</p></li></ul></li><li><ul><li>Only a list</li></ul></li></ol>',
      ),
    ).toEqual([
      {
        type: 'orderedList',
        attrs: { start: 3 },
        content: [
          {
            type: 'listItem',
            content: [
              paragraph(text('Three')),
              {
                type: 'bulletList',
                content: [{ type: 'listItem', content: [paragraph(text('Inner'))] }],
              },
            ],
          },
          {
            type: 'listItem',
            content: [
              { type: 'paragraph' },
              {
                type: 'bulletList',
                content: [{ type: 'listItem', content: [paragraph(text('Only a list'))] }],
              },
            ],
          },
        ],
      },
    ])
  })

  test('quotes, code with its language, rules and tables with headers and spans', () => {
    expect(
      blocks(
        '<blockquote class="wp-block-quote"><p>Wise</p><cite>Someone</cite></blockquote><pre class="wp-block-code"><code class="language-js">const a = 1\n  &lt;b&gt;\n</code></pre><hr class="wp-block-separator"/><figure class="wp-block-table"><table><thead><tr><th>Name</th><th>Age</th></tr></thead><tbody><tr><td colspan="2">Ada <br>36</td></tr></tbody></table><figcaption>People</figcaption></figure>',
      ),
    ).toEqual([
      { type: 'blockquote', content: [paragraph(text('Wise')), paragraph(text('Someone'))] },
      { type: 'codeBlock', attrs: { language: 'js' }, content: [text('const a = 1\n  <b>')] },
      { type: 'horizontalRule' },
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', content: [paragraph(text('Name'))] },
              { type: 'tableHeader', content: [paragraph(text('Age'))] },
            ],
          },
          {
            type: 'tableRow',
            content: [
              {
                type: 'tableCell',
                attrs: { colspan: 2, rowspan: 1 },
                content: [paragraph(text('Ada'), { type: 'hardBreak' }, text('36'))],
              },
            ],
          },
        ],
      },
      paragraph(text('People', [{ type: 'italic' }])),
    ])
  })

  test('layout blocks give up their content; scripts, forms and styles are removed', () => {
    const result = convertContent(
      '<div class="wp-block-columns"><div class="wp-block-column"><p>Left</p></div><div class="wp-block-column"><p>Right</p></div></div><script>alert(1)</script><style>p{}</style><form><input name="q"></form>',
      { autop: false },
    )
    expect(result.doc.content).toEqual([paragraph(text('Left')), paragraph(text('Right'))])
    expect(result.warnings).toEqual(['Scripts and styles were removed.', 'Forms were removed.'])
  })

  test('embeds become links to what they showed', () => {
    const result = convertContent(
      '<figure class="wp-block-embed is-type-video"><div class="wp-block-embed__wrapper">\nhttps://www.youtube.com/watch?v=abc\n</div></figure><iframe src="https://player.vimeo.com/video/1"></iframe><video controls><source src="https://old.example.com/a.mp4"></video>',
      { autop: false },
    )
    const link = (href: string) => paragraph(text(href, [{ type: 'link', attrs: { href } }]))
    expect(result.doc.content).toEqual([
      link('https://www.youtube.com/watch?v=abc'),
      link('https://player.vimeo.com/video/1'),
      link('https://old.example.com/a.mp4'),
    ])
    expect(result.warnings).toEqual(['Embedded videos, audio and frames became links to them.'])
  })

  test('direction is kept on the blocks that have it', () => {
    expect(
      blocks('<div dir="rtl"><p>مرحبا</p><ul><li>واحد</li></ul></div><h2 dir="ltr">Hi</h2>'),
    ).toEqual([
      { type: 'paragraph', attrs: { dir: 'rtl' }, content: [text('مرحبا')] },
      {
        type: 'bulletList',
        attrs: { dir: 'rtl' },
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph', attrs: { dir: 'rtl' }, content: [text('واحد')] }],
          },
        ],
      },
      { type: 'heading', attrs: { level: 2, dir: 'ltr' }, content: [text('Hi')] },
    ])
  })

  test('whitespace collapses as a browser would, and empty paragraphs go', () => {
    expect(blocks('<p>  one \n  <em> two </em>  three  </p><p>&nbsp;</p><p>   </p>')).toEqual([
      paragraph(text('one '), text('two ', [{ type: 'italic' }]), text('three')),
    ])
  })

  test('images that can’t be used are removed, saying why', () => {
    const result = convertContent('<p><img src="data:image/png;base64,AAAA"><img alt="none"></p>', {
      autop: false,
    })
    expect(result.doc.content).toEqual([])
    expect(result.warnings).toEqual([
      'Images embedded as data were removed.',
      'Images without a usable address were removed.',
    ])
  })
})

describe('classic editor content', () => {
  test('blank lines are paragraphs and line breaks are breaks, as blogs show them', () => {
    expect(
      blocks(
        'First line\nsecond line\n\nA new <strong>paragraph</strong>.\n<ul>\n<li>One</li>\n<li>Two</li>\n</ul>\nAfter',
        true,
      ),
    ).toEqual([
      paragraph(text('First line'), { type: 'hardBreak' }, text('second line')),
      paragraph(text('A new '), text('paragraph', [{ type: 'bold' }]), text('.')),
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [paragraph(text('One'))] },
          { type: 'listItem', content: [paragraph(text('Two'))] },
        ],
      },
      paragraph(text('After')),
    ])
  })

  test('is recognised by having no block comments', () => {
    expect(convertContent('a\n\nb').doc.content).toEqual([
      paragraph(text('a')),
      paragraph(text('b')),
    ])
    expect(
      convertContent('<!-- wp:paragraph --><p>a\nb</p><!-- /wp:paragraph -->').doc.content,
    ).toEqual([paragraph(text('a b'))])
  })

  test('code keeps its line breaks and spacing', () => {
    expect(blocks('<pre>a\n\n  b</pre>', true)).toEqual([
      { type: 'codeBlock', content: [text('a\n\n  b')] },
    ])
  })

  test('a bare address on its own line, as blogs embed things, becomes a link', () => {
    expect(blocks('Watch:\n\nhttps://www.youtube.com/watch?v=abc123', true)).toEqual([
      paragraph(text('Watch:')),
      paragraph(
        text('https://www.youtube.com/watch?v=abc123', [
          { type: 'link', attrs: { href: 'https://www.youtube.com/watch?v=abc123' } },
        ]),
      ),
    ])
  })
})

describe('shortcodes', () => {
  test('captions become an image and its caption, in either form exports have', () => {
    const result = convertContent(
      '[caption id="attachment_10" align="aligncenter" width="300"]<img class="size-medium wp-image-10" src="https://old.example.com/a-300x200.jpg" alt="Boat" width="300" height="200" /> A boat[/caption]\n\n[caption caption="Older form"]<img src="https://old.example.com/b.jpg" />[/caption]',
      { autop: true },
    )
    expect(result.doc.content).toEqual([
      {
        type: 'image',
        attrs: {
          src: 'https://old.example.com/a-300x200.jpg',
          alt: 'Boat',
          width: 300,
          height: 200,
        },
      },
      paragraph(text('A boat', [{ type: 'italic' }])),
      { type: 'image', attrs: { src: 'https://old.example.com/b.jpg', alt: '' } },
      paragraph(text('Older form', [{ type: 'italic' }])),
    ])
    expect(result.images.map((image) => image.attachmentId)).toEqual([10, null])
  })

  test('embeds, video and audio become links; others stay as text, and the report names them', () => {
    const result = convertContent(
      '[embed]https://www.youtube.com/watch?v=x[/embed]\n\n[video mp4="https://old.example.com/v.mp4"][/video]\n\n[audio src="https://old.example.com/a.mp3"]\n\n[gallery ids="1,2"]\n\n[contact-form-7 id="5"]\n\nSee [1] for more.',
      { autop: true },
    )
    const link = (href: string) => paragraph(text(href, [{ type: 'link', attrs: { href } }]))
    expect(result.doc.content).toEqual([
      link('https://www.youtube.com/watch?v=x'),
      link('https://old.example.com/v.mp4'),
      link('https://old.example.com/a.mp3'),
      paragraph(text('[gallery ids="1,2"]')),
      paragraph(text('[contact-form-7 id="5"]')),
      paragraph(text('See [1] for more.')),
    ])
    expect(result.warnings).toEqual([
      'Embedded videos, audio and frames became links to them.',
      'The [contact-form-7] shortcode can’t be converted, so it was kept as text.',
      'The [gallery] shortcode can’t be converted, so it was kept as text.',
    ])
  })

  test('galleries become their images when told what they hold', () => {
    const asked: (readonly number[] | null)[] = []
    const library = new Map([
      [1, { src: '/media/one.png', alt: 'One', caption: '', attachmentId: 1 }],
      [
        2,
        {
          src: '/media/two "quoted".png',
          alt: 'Two & more',
          caption: 'Second <b>',
          attachmentId: 2,
        },
      ],
    ])
    const result = convertContent(
      '[gallery ids="1, 2,x"]\n\n[gallery include="2" exclude="2"]\n\n[gallery columns="3"]',
      {
        autop: true,
        gallery: (ids) => {
          asked.push(ids)
          return (ids ?? [2]).flatMap((id) => {
            const image = library.get(id)
            return image ? [image] : []
          })
        },
      },
    )
    // `include` names images as `ids` does; with none named, the post's own are wanted.
    expect(asked).toEqual([[1, 2], [2], null])
    expect(result.doc.content).toEqual([
      { type: 'image', attrs: { src: '/media/one.png', alt: 'One' } },
      { type: 'image', attrs: { src: '/media/two "quoted".png', alt: 'Two & more' } },
      paragraph(text('Second <b>', [{ type: 'italic' }])),
      // Everything it held was excluded, so it stays as written.
      paragraph(text('[gallery include="2" exclude="2"]')),
      { type: 'image', attrs: { src: '/media/two "quoted".png', alt: 'Two & more' } },
      paragraph(text('Second <b>', [{ type: 'italic' }])),
    ])
    expect(result.images.map((image) => image.attachmentId)).toEqual([1, 2, 2])
    expect(result.warnings).toEqual([
      'Galleries became their images, one after another.',
      'The [gallery] shortcode can’t be converted, so it was kept as text.',
    ])
  })
})

describe('what comes out', () => {
  const samples = [
    '<p>Some <strong>bold <em>and italic</em></strong></p><ul><li>a<ol><li>b</li></ol></li></ul><table><tr><td><p>x</p><img src="/c.png"></td></tr></table><blockquote><h3>q</h3><img src="/d.png"></blockquote>',
    'Classic\n\n<h2>Head <img src="/e.png"> ing</h2>\n<pre class="lang-php">&lt;?php</pre>',
    '<<<>>> <p unclosed <b><i>misnested</b></i> &bogus; <div><li>stray item</li></div>',
  ]

  test('always passes the server’s own check, and renders without losing text', () => {
    for (const html of samples) {
      const { doc } = convertContent(html)
      expect({ html, valid: astDocSchema.safeParse(doc).success }).toEqual({ html, valid: true })
      expect(renderAst(doc).length).toBeGreaterThan(0)
    }
  })

  test('headings never hold images: they follow the heading instead', () => {
    expect(blocks('<h2>Head <img src="/e.png"> ing</h2>')).toEqual([
      { type: 'heading', attrs: { level: 2 }, content: [text('Head')] },
      { type: 'image', attrs: { src: '/e.png', alt: '' } },
      { type: 'heading', attrs: { level: 2 }, content: [text('ing')] },
    ])
  })
})

describe('plain text', () => {
  test('for comments and excerpts: tags gone, paragraphs and breaks kept', () => {
    expect(plainText('Lovely <em>photos</em>.\n\nThanks!')).toBe('Lovely photos.\n\nThanks!')
    expect(plainText('<p>One</p><p>Two<br>three</p><script>x</script>')).toBe('One\n\nTwo\nthree')
    expect(plainText('[&#8230;] a lovely crossing [&#8230;]')).toBe('[…] a lovely crossing […]')
  })
})
