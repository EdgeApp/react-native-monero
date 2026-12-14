import standardConfig from 'eslint-config-standard-kit'

export default [
  ...standardConfig({
    prettier: true,
    sortImports: true,
    node: true,
    typescript: true
  }),

  // Global ignores need to be in their own block:
  {
    // The Masonfile has a tsconfig of its own (npm run types.masonfile),
    // outside the project this typed lint reads:
    ignores: ['lib/*', 'tmp/*', 'Masonfile.*']
  }
]
