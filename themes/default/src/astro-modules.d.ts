// For plain `tsc`, which can't read `.astro` files. `astro check` reads them and sees their real props.
declare module '*.astro' {
  const Component: import('astro/runtime/server/index.js').AstroComponentFactory
  export default Component
}
