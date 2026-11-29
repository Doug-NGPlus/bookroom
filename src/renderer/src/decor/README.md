# Bookroom decor (filigree & lions)

Self-contained ornament components. New files only — nothing in the app imports them yet.
A showcase of every option lives outside the repo (see the PR/session notes).

```tsx
import { OrnateHeading, CornerFrame, LionMedallion, EmbossedLion } from '@renderer/decor'
```

| Component | What it is | Cost |
|---|---|---|
| `GildedCrest3D` | three.js gold medal with a raised lion; slow sway + glint. Lazy-loads three.js; shows `EmbossedLion` until ready / if WebGL fails; one still frame under reduced motion. | Medium |
| `EmbossedLion` | Same medal as a static SVG with lighting filters. | Very low |
| `FiligreeFlourish` / `makeFiligree` | Procedural scrollwork; draws itself in once (CSS). | Very low |
| `OrnateHeading`, `OrnateDivider` | Title + flourish; dividers: `scroll`, `printers-dash`, `lion`. | None |
| `CornerFrame` | Panel with Victorian (`victorian`, `victorian-star`) or `bracket` corners; `tone="leather"` for oxblood. | Low |
| `Bookplate` | Ex-libris frame around a book. | Very low |
| `LionMedallion` | Round lion seal; `tone="leather"` for buttons (`className="btn decor-medal-btn"`), `"gilt"` for empty states. | Very low |
| `LionWatermark` | Faint large lion behind a `position: relative` page. Keep opacity ≤ 0.07. | Very low |

All motion respects `prefers-reduced-motion`; pass `motion="off"` to force stillness.

## Integration notes

- **Assets** are imported with Vite `?raw` and injected once into a hidden `<symbol>` sprite,
  then drawn with `<use>`. This is deliberate: the packaged app runs from `file://`, where
  CSS `mask-image` and `fetch()` of local SVGs are blocked, and canvas would be tainted.
- **three.js** is only needed for `GildedCrest3D`: `npm i three@^0.187 && npm i -D @types/three`.
  If you don't adopt the 3D crest, delete `GildedCrest3D.tsx` + `crest3d.ts` and the export
  in `index.ts`; nothing else depends on three.
- CSP: works with the app's `script-src 'self'` and `img-src 'self' data:` (the 3D texture is
  built from a `data:` URL). Inline `style` attributes are used (already allowed).
- Colours use the app's CSS variables (`--gold`, `--oxblood`, …) with fallbacks.
- Licences / attribution: `../assets/decor/ATTRIBUTIONS.md`.
