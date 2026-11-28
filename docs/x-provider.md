# X threads with FxEmbed

FxEmbed exposes `GET https://api.fxtwitter.com/2/thread/{id}` for public X posts. A single request with the root status ID can return the author's follow-ups. The request needs no X account or API key. [FxEmbed OpenAPI specification](https://api.fxtwitter.com/2/openapi.json)

For the Composio example, the request below returned nine posts on 2026-11-28. The first ID was `2125633766869913685` and the last was `2125633785827860611`. Every post had author ID `1710011976179728384` and each follow-up pointed to the immediately preceding post. [Root on X](https://x.com/composio/status/2125633766869913685) · [Final post on X](https://x.com/composio/status/2125633785827860611)

```sh
curl -fsS 'https://api.fxtwitter.com/2/thread/2125633766869913685' |
  jq -r '.thread[] | [.id, .author.id, .replying_to.status] | @tsv'
```

The response's `status` is the requested post. The `thread` array can repeat it, so count its ID once. To extract a thread from its root, match the stable `author.id` and follow `replying_to.status` to a parent already in the thread. Treat IDs as strings. Filtering solely by author can include the author's reply to another participant. The separate conversation endpoint includes participants' replies and returned only the root in its `thread` array for this example. [Route definitions](https://github.com/FxEmbed/FxEmbed/blob/07cc91f218495d13dea26381c91ac05581da51ae/src/realms/api/routes.ts#L220-L281)

A successful response can contain `thread: null` when the provider can retrieve only the requested post. Deleted posts, unavailable parents and upstream pagination failures can leave gaps. FxEmbed supplies no completeness marker, so a single result alone cannot establish that an author posted no follow-ups. [Provider implementation](https://github.com/FxEmbed/FxEmbed/blob/07cc91f218495d13dea26381c91ac05581da51ae/packages/atmosphere/src/providers/twitter/conversation.ts#L1033-L1059)

`ritaglio/x` reads this endpoint. It reports `thread: 'unavailable'` when the response has no thread list, keeps only the same-author chain described above, and lists in `skippedPostIds` any reply in that chain with nothing it can render.
