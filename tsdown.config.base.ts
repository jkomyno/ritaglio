import type { UserConfig } from 'tsdown'

/**
 * Shared tsdown configuration for all publishable packages.
 * Package-specific options can be overridden by extending this config.
 */
export const baseConfig = {
  entry: {
    index: 'src/index.ts',
    errors: 'src/errors/index.ts',
    schema: 'src/schema/index.ts',
    reddit: 'src/reddit/index.ts',
    hackernews: 'src/hackernews/index.ts',
    article: 'src/article/index.ts',
    x: 'src/x/index.ts',
    arxiv: 'src/arxiv/index.ts',
    github: 'src/github/index.ts',
    huggingface: 'src/huggingface/index.ts',
    job: 'src/job/index.ts',
    youtube: 'src/youtube/index.ts',
    discovery: 'src/discovery/index.ts',
  },
  outDir: 'build',

  outExtensions: () => ({ js: '.mjs', dts: '.d.mts' }),
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  minify: false,
  target: 'es2023',

  onSuccess() {
    console.info('Build succeeded!')
  },

  // Built-in validation tools
  attw: {
    entrypoints: [
      '.',
      './errors',
      './schema',
      './x',
      './arxiv',
      './github',
      './huggingface',
      './job',
      './article',
      './reddit',
      './hackernews',
      './youtube',
      './discovery',
    ],
    enabled: true,
    level: 'error',
    profile: 'esm-only',
  },

  publint: {
    enabled: true,
    level: 'error',
  },
} satisfies UserConfig
