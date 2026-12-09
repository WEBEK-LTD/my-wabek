# Example avatars

Illustrated avatars for the example people shown inside the clearly
illustrative product mock-ups on the marketing pages (team inbox, routing,
auto-reply). They are generated drawings, not photos of real people, and are
not used as testimonials or customers.

| File         | Used for                 | Seed  | Background |
|--------------|--------------------------|-------|------------|
| `sara.svg`   | Sara, teammate (Sales)   | `w35` | `#fde7c4`  |
| `karim.svg`  | Karim, teammate (Support)| `w32` | `#cff3ef`  |
| `ahmed.svg`  | Ahmed, example customer  | `w5`  | `#dff5d3`  |
| `sarah.svg`  | Sarah, example customer  | `w41` | `#ebe4ff`  |
| `carlos.svg` | Carlos, example customer | `w2`  | `#ffe1d6`  |

## Source and licence

- Style: **Notionists** by Zoish (https://heyzoish.gumroad.com/l/notionists),
  licensed **CC0 1.0** (public domain dedication,
  https://creativecommons.org/publicdomain/zero/1.0/). No attribution is
  required; it is given here anyway.
- Generated once with DiceBear 9 (`@dicebear/core` + `@dicebear/collection`,
  MIT) outside this project; DiceBear is not a dependency of the app.

Options used for every file:

```js
createAvatar(notionists, {
  seed, backgroundColor: [background],
  glassesProbability: 0, gestureProbability: 0, bodyIconProbability: 0,
})
```

To add a person, generate a new SVG the same way and keep the comment that
each file carries in its first line.
