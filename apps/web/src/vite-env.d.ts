// The app's own build variables (Vite's documented `ImportMetaEnv` augmentation; no imports, or it stops augmenting).
// Declared, so code reads them with a dot: Vite inlines `import.meta.env.NAME`, but `import.meta.env["NAME"]`, the form
// `noPropertyAccessFromIndexSignature` forces on an undeclared name, ships the whole environment object (planning#294).
interface ImportMetaEnv {
  readonly VITE_GOOGLE_MAPS_API_KEY?: string;
}
