# Third-party notices

Alacrán itself is MIT-licensed (see [LICENSE](LICENSE)). The material below is
bundled in this repository under its own terms. npm dependencies are not listed
here; each ships its own licence in `node_modules` and is declared in
`package.json`.

## Fonts

Self-hosted on the marketing site in `landing/fonts/`. The copyright and licence
lines below are from [`landing/fonts/README.md`](landing/fonts/README.md).

| File | Font | Copyright | Licence |
| --- | --- | --- | --- |
| `archivo.woff2` | Archivo | 2020 The Archivo Project Authors (https://github.com/Omnibus-Type/Archivo) | SIL Open Font License 1.1 |
| `jetbrainsmono.woff2` | JetBrains Mono | 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono) | SIL Open Font License 1.1 |

The full licence text for each font sits beside the files, in `landing/fonts/` (see the
README there).

The desktop app also uses JetBrains Mono, loaded through `next/font`, which
downloads and self-hosts it at build time, under the same licence. That copy is
not committed to this repository; the website's copy above is.

## Brand icons

`lib/brand-icons.ts` and `landing/brands.js` contain path data extracted by
`scripts/generate-brand-icons.mjs` from [Simple Icons](https://simpleicons.org/),
released under CC0 1.0. Each mark remains the trademark of its owner; see
"Source, licence and trademarks" in the
[README](README.md#source-licence-and-trademarks).

## Vendored skill packs

These starter packs include skills copied from upstream MIT-licensed
repositories by `scripts/sync-vendored-skills.sh` (not hand-edited). Each pack carries the upstream
licence text and the pinned tag or commit in its own notice file.

| Pack | Upstream | Pin | Copyright holder named in the upstream licence | Notice file |
| --- | --- | --- | --- | --- |
| Customer support | https://github.com/wshobson/agents | commit `d6837ae274c2cd817acad3fb98f193a4390a4c3e` | Seth Hobson | `templates/packs/customer-support/.agents/vendored/UPSTREAM-customer-support.md` |
| HR & People | https://github.com/tuanductran/hr-skills | `v1.4.0` | Tuan Duc Tran | `templates/packs/hr-people/.agents/vendored/UPSTREAM-hr-people.md` |
| Marketing | https://github.com/coreyhaines31/marketingskills | `v2.10.0` | Corey Haines | `templates/packs/marketing/.agents/vendored/UPSTREAM-marketing.md` |
| Software engineering | https://github.com/Jeffallan/claude-skills | `v0.4.16` | not named in the upstream licence text | `templates/packs/software-engineering/.agents/vendored/UPSTREAM-software-engineering.md` |

## Company starter template

`templates/company-starter/` is the scaffolding copied into every new company. It
is licensed separately under MIT; see `templates/company-starter/LICENSE.md`.

## Trademarks

Third-party names and logos belong to their owners. Alacrán is not affiliated with
or endorsed by them. See "Source, licence and trademarks" in the
[README](README.md#source-licence-and-trademarks).
