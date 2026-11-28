# `ritaglio/huggingface`

`extractHuggingFace(url, options)` reads a public model or dataset card pinned to a revision, without downloading weights or dataset shards.

Fields: `kind` (`'model'` or `'dataset'`; check it before reading `model` or `dataset`), `id`, `canonicalUrl`, `commit`, `revisionUrl`, `tags`, `languages`, `licenses`, `markdown`, `card` (`markdown`, `sourceUrl`), `cardData`, `revisionBytes`, `usedStorageBytes`, and optional `likes`, `downloads`, `gated`.

Models add `model.architectures`, `modelType`, `contextLength`, `quantization`, `parameters` (`byDtype`, `knownByDtype`), `baseModels`, `variants`, and `config`. Datasets add `dataset.configurations` with their splits.

Options: `revision` (branch, tag, or commit), `env` (`HF_TOKEN`), `fetch`, `signal`, `timeoutMs`.

- `cardData` and `model.config` keep their authors' keys. Do not expect camelCase there.
- Cite `card.sourceUrl`, which is pinned to `commit`.
- A gated repository still returns metadata when its files are restricted.
- `isSafetensorsDtype` and `isGgufFileEncoding` narrow unknown values to typed labels.
