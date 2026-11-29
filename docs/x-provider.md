# X threads with FxEmbed

FxEmbed exposes `GET https://api.fxtwitter.com/2/thread/{id}` for public X posts. A single request with the root status ID can return the author's follow-ups. The request needs no X account or API key. [FxEmbed OpenAPI specification](https://api.fxtwitter.com/2/openapi.json)

For the Composio example, the request below returned nine posts on 2026-11-28. The first ID was `2125633766869913685` and the last was `2125633785827860611`. Every post had author ID `1710011976179728384` and each follow-up pointed to the immediately preceding post. [Root on X](https://x.com/composio/status/2125633766869913685) · [Final post on X](https://x.com/composio/status/2125633785827860611)

```sh
curl -fsS 'https://api.fxtwitter.com/2/thread/2125633766869913685' |
  jq -r '.thread[] | [.id, .author.id, .replying_to.status] | @tsv'
```

The `status` field holds the requested post. The `thread` array can repeat it, so count its ID once. Keep replies with the same `author.id` whose parent, `replying_to.status`, traces back to the root through that author's posts. Treat IDs as strings. A filter on author alone can include replies to other participants. The conversation endpoint includes participants' replies, and its `thread` array held only the root for this example. [Route definitions](https://github.com/FxEmbed/FxEmbed/blob/07cc91f218495d13dea26381c91ac05581da51ae/src/realms/api/routes.ts#L220-L281)

A successful response can contain `thread: null` when the provider can retrieve only the requested post. Deleted posts, unavailable parents and upstream pagination failures can leave gaps. FxEmbed supplies no completeness marker, so a single result alone cannot establish that an author posted no follow-ups. [Provider implementation](https://github.com/FxEmbed/FxEmbed/blob/07cc91f218495d13dea26381c91ac05581da51ae/packages/atmosphere/src/providers/twitter/conversation.ts#L1033-L1059)

`ritaglio/x` reads this endpoint. It reports `thread: 'unavailable'` when the response has no thread list. It puts the IDs of same-author replies it cannot render in `skippedPostIds`.
