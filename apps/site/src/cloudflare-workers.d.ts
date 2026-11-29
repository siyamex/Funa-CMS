// The part of Cloudflare's runtime module the Worker build uses. The full types come with wrangler,
// but this keeps the site's type check independent of which target it's built for.
declare module 'cloudflare:workers' {
  export const env: unknown
}
