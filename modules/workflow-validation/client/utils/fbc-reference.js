export function fbcFragmentLabel(fragment) {
  if (fragment.digest) return fragment.digest.slice(-6)
  return fragment.reference?.split('/').at(-1).includes(':') ? 'View tag' : 'FBC unavailable'
}
