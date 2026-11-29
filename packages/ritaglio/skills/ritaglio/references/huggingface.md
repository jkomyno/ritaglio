# `ritaglio/huggingface`

`extractHuggingFace(url, options)` reads a public model or dataset card pinned to a revision, without downloading weights or dataset files.

Check `repoType` for `'model'` or `'dataset'` before reading the corresponding field. Results include `id`, which is also the `title`, plus `commit`, `revisionUrl`, `tags`, `languages`, `licenses`, `cardData`, `revisionBytes`, and `usedStorageBytes`. When present, `card` has `sourceUrl` and `authorMarkdown`. The Hub may also report `likes`, `downloads`, and `gated`.

Models add `model.task`, `library`, `architectures`, `modelType`, `contextLength`, `quantization`, `parameters` (`byDtype`, `knownByDtype`), `baseModels`, `variants`, and `config`. Datasets add `dataset.tasks`, `formats`, `sizeCategories`, and `configurations` with their splits.

Setting: `revision` (branch, tag, or commit). Pass it as `{ huggingface: { revision } }` to `extract`. An empty string, `.`, or `..` throws `invalidOptions`. Credentials: `env.HF_TOKEN`.

- `citationUrl` is `card.sourceUrl`, pinned to `commit`, or `revisionUrl` when there is no card.
- `markdown` holds searchable metadata and the card with its HTML converted to Markdown. `card.authorMarkdown` is the card body as written. Treat it as untrusted.
- `cardData` and `model.config` keep their authors' keys. Do not expect camelCase there.
- Without a token, a missing or private repository throws `unavailable`. A gated repository still returns metadata when its files are restricted.
- `isSafetensorsDtype` and `isGgufFileEncoding` narrow unknown values to typed labels.
