# Decor artwork — sources & licences

Every file here was downloaded from Wikimedia Commons on 2026-11-29 and its licence was
read from the Commons API (`extmetadata.LicenseShortName`). Files were then optimised with
svgo and recoloured to the Bookroom palette (variants: `-gilt` = gold/oxblood colours,
`-mono` = single `currentColor` silhouette, `-engrave` = `currentColor` outlines over a
`var(--decor-ground)` body). Share-alike (CC BY-SA) and personal-use-only art was
deliberately excluded.

| Bookroom files | Original | Author | Licence | Source |
|---|---|---|---|---|
| `lion-rampant-gilt.svg`, `lion-rampant-mono.svg`, `lion-rampant-engrave.svg` | Lion rampant guardant.svg | Inductiveload | Public domain | https://commons.wikimedia.org/wiki/File:Lion_rampant_guardant.svg |
| `lion-passant-gilt.svg`, `lion-passant-mono.svg`, `lion-passant-engrave.svg` | Lion passant guardant.svg | Inductiveload | Public domain | https://commons.wikimedia.org/wiki/File:Lion_passant_guardant.svg |
| `lion-rampant-shaded-gilt.svg`, `lion-rampant-shaded-mono.svg` | Heraldic Lion Rampant - Or.svg | Rode raaf, Tom-L | CC0 1.0 | https://commons.wikimedia.org/wiki/File:Heraldic_Lion_Rampant_-_Or.svg |
| `corner-redmond-a-mono.svg` | Ornamental corner by S. H. Redmond 01.svg | S. H. Redmond (Victorian ornament; vectorised by Commons contributors) | Public domain | https://commons.wikimedia.org/wiki/File:Ornamental_corner_by_S._H._Redmond_01.svg |
| `corner-redmond-b-mono.svg` | Ornamental corner by S. H. Redmond 02.svg | S. H. Redmond | Public domain | https://commons.wikimedia.org/wiki/File:Ornamental_corner_by_S._H._Redmond_02.svg |
| `corner-antique-mono.svg` | Corner Ornament Black Up Left.svg | Unknown (antique ornament) | CC0 1.0 | https://commons.wikimedia.org/wiki/File:Corner_Ornament_Black_Up_Left.svg |
| `dash-atf-mono.svg` | Modern-dash-1, ATFC Catalogue 1923.svg | American Type Founders Company | Public domain | https://commons.wikimedia.org/wiki/File:Modern-dash-1,_ATFC_Catalogue_1923.svg |

Original to Bookroom (no third-party art): the procedural filigree (`decor/filigree.ts`),
the embossed medal (`decor/EmbossedLion.tsx`), the 3D medal geometry (`decor/crest3d.ts`)
and the bookplate / medallion frames (`decor/decor.css`).

Libraries used by the 3D crest: three.js (MIT licence, © three.js authors) — not yet a
Bookroom dependency; see `src/renderer/src/decor/README.md`.

Attribution is not legally required for public-domain/CC0 works, but crediting them in the
app's About box is a courtesy we recommend.

## Researched but not used

- Lion SVGs by Sodacan, Milenioscuro, Lobsterthermidor and others on Commons — CC BY-SA
  (share-alike), excluded.
- “Heraldic Lion 14/18” (David Liuzzo) — custom “Attribution” licence; usable, but the
  public-domain lions were equal or better.
- Paul Bürck floral corner (public domain) — too bold for the calm look.
- 3D lion models (Poly Pizza / Sketchfab): instead of a downloaded glTF, the 3D crest turns
  the public-domain lion into a relief in code. That avoids per-model licence checks and a
  multi-MB download, and matches the 2D art exactly.
