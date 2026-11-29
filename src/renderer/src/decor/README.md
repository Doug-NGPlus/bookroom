# Bookroom decor (filigree & lions)

Ornament components for Bookroom's filigree-and-lions look.

In use: `EmbossedLion` (sidebar crest), `TitleFlourish` (under every `.section-title`),
`VictorianCorners` (every `.sheet` on Settings / Import & backup, and every `Dialog`),
`LionMedallion` (top-bar Scan button, empty states).

```tsx
import { OrnateHeading, CornerFrame, LionMedallion, EmbossedLion } from '@renderer/decor'
```

| Component | What it is | Cost |
|---|---|---|
| `EmbossedLion` | Same medal as a static SVG with lighting filters. | Very low |
| `FiligreeFlourish` / `makeFiligree` | Procedural scrollwork; draws itself in once (CSS). | Very low |
| `OrnateHeading`, `OrnateDivider` | Title + flourish; dividers: `scroll`, `printers-dash`, `lion`. | None |
| `VictorianCorners` | Four corner ornaments over the nearest positioned box; first child of a `.sheet` or `<dialog>`. | Low |
| `TitleFlourish` | Self-drawing scroll under a `.section-title` heading. | Very low |
| `CornerFrame` | Panel with Victorian (`victorian`, `victorian-star`) or `bracket` corners; `tone="leather"` for oxblood. | Low |
| `Bookplate` | Ex-libris frame around a book. | Very low |
| `LionMedallion` | Round lion seal; `tone="leather"` for buttons (`className="btn decor-medal-btn"`), `"gilt"` for empty states. | Very low |
| `LionWatermark` | Faint large lion behind a `position: relative` page. Keep opacity ≤ 0.07. | Very low |

All motion respects `prefers-reduced-motion`; pass `motion="off"` to force stillness.

## Integration notes

- **Assets** are imported with Vite `?raw` and injected once into a hidden `<symbol>` sprite,
  then drawn with `<use>`. This is deliberate: the packaged app runs from `file://`, where
  CSS `mask-image` and `fetch()` of local SVGs are blocked, and canvas would be tainted.
- The three.js 3D crest (`GildedCrest3D`) was prototyped on branch `ao/bookroom-3/decor-exploration`
  and left out here to avoid a new dependency.
- CSP: works with the app's `script-src 'self'` and `img-src 'self' data:` . Inline `style` attributes are used (already allowed).
- Colours use the app's CSS variables (`--gold`, `--oxblood`, …) with fallbacks.
- Licences / attribution: `../assets/decor/ATTRIBUTIONS.md`.
