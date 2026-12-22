/** A dash the eye skips and a screen reader explains. */
export function NotReported({ label = 'Not reported' }: { label?: string }) {
  return (
    <span className="subtle">
      <span aria-hidden="true">–</span>
      <span className="sr-only">{label}</span>
    </span>
  )
}
