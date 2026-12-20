/** A source Ritaglio can extract from. Each has its own package subpath, `ritaglio/<source>`. */
export type SourceId =
  | 'article'
  | 'arxiv'
  | 'github'
  | 'hackernews'
  | 'huggingface'
  | 'job'
  | 'reddit'
  | 'x'
  | 'youtube'

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** Credentials by environment-variable name. Pass `process.env` or a literal object. Only the names below are read. */
export interface CredentialEnv {
  /** GitHub token for `ritaglio/github`. */
  readonly GH_TOKEN?: string | undefined
  /** Read when `GH_TOKEN` is absent, as the gh CLI does. */
  readonly GITHUB_TOKEN?: string | undefined
  /** Hugging Face token for `ritaglio/huggingface`. */
  readonly HF_TOKEN?: string | undefined
  /** Reddit OAuth token for `ritaglio/reddit`. Selects Reddit's API instead of the Arctic Shift archive. */
  readonly REDDIT_ACCESS_TOKEN?: string | undefined
  readonly [name: string]: string | undefined
}

/** Options every extract function and the router accept. */
export interface CommonOptions {
  /** Replaces the platform fetch for every request, including each redirect hop. Keep `init.signal` and the headers. */
  readonly fetch?: Fetch | undefined
  /** Aborting rejects with the signal's reason, not a Ritaglio error. */
  readonly signal?: AbortSignal | undefined
  /**
   * One deadline for the whole extraction. Default 20000. `Infinity` disables the deadline. Any other value must
   * satisfy 0 < timeoutMs <= 2147483647, or the call throws `invalidOptions`.
   */
  readonly timeoutMs?: number | undefined
  /** Credentials. Sources that need none ignore it. Empty strings count as absent. */
  readonly env?: CredentialEnv | undefined
}

/** The first non-empty credential among `names`. */
export function credential(env: CredentialEnv | undefined, ...names: string[]): string | undefined {
  for (const name of names) {
    const value = env?.[name]

    if (value) {
      return value
    }
  }

  return undefined
}
