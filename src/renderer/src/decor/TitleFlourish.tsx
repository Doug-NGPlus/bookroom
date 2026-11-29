import { FiligreeFlourish } from './FiligreeFlourish'

/**
 * The gold scroll under a `.section-title` page heading. It draws itself in once
 * when the page opens (instantly under reduced motion) and replaces the static
 * background filigree. Place it as the last child of `.section-title`.
 */
export function TitleFlourish() {
  return <FiligreeFlourish className="decor-title-flourish" width={300} height={40} curls={2} strokeWidth={1.7} />
}
