// The app's own build variables (no imports, or this stops augmenting `ImportMetaEnv`). Declared, so code reads them
// with a dot: Vite inlines `import.meta.env.NAME`, but `import.meta.env["NAME"]` ships the whole environment object.
interface ImportMetaEnv {
  readonly VITE_GOOGLE_MAPS_API_KEY?: string;
}
