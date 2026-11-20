// Vite bundles imported stylesheets; TypeScript only needs to know the import is allowed.
declare module '*.css'

// Images resolve to a URL the renderer can use in <img src>.
declare module '*.webp' {
  const url: string
  export default url
}

declare module '*.jpg' {
  const url: string
  export default url
}
