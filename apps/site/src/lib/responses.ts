/**
 * Shown when the API can't be reached. Plain, because the theme needs the site's data to render,
 * and that's what's missing.
 */
export function unavailable(): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Temporarily unavailable</title>
<style>body{font:1.0625rem/1.6 system-ui,sans-serif;max-width:36rem;margin:15vh auto;padding:0 1rem;color:#1d1d1f;background:#fdfdfc}@media (prefers-color-scheme:dark){body{color:#ececef;background:#141416}}</style>
</head>
<body>
<h1>Temporarily unavailable</h1>
<p>This site can't be shown right now. Please try again in a moment.</p>
</body>
</html>`
  return new Response(html, {
    status: 503,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'retry-after': '30',
      'cache-control': 'no-store',
    },
  })
}
