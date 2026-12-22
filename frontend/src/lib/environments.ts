/** Promotion order. Environments outside it follow, alphabetically. */
export const environmentOrder = ['dev', 'qa', 'prod']

export function compareEnvironments(left: string, right: string) {
  const leftIndex = environmentOrder.indexOf(left)
  const rightIndex = environmentOrder.indexOf(right)
  if (leftIndex === -1 && rightIndex === -1) return left.localeCompare(right)
  if (leftIndex === -1) return 1
  if (rightIndex === -1) return -1
  return leftIndex - rightIndex
}
