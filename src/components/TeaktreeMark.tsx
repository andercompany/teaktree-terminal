/** The teaktree logo: four hexagons. Same shapes as the teaktree app. */
export function TeaktreeMark({ size = 20 }: { size?: number }) {
  return (
    <svg viewBox="0 0 984 901" width={size} height={size} aria-hidden fill="currentColor">
      <polygon points="336,89 491,0 647,89 647,269 491,358 336,269" />
      <polygon points="24,268 179,179 335,268 335,448 179,538 24,448" />
      <polygon points="649,268 804,179 960,268 960,448 804,538 649,448" />
      <polygon points="336,466 491,377 647,466 647,811 491,901 336,811" />
    </svg>
  );
}
