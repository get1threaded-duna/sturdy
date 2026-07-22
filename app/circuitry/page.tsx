import type { Metadata } from 'next'
import CircuitryExperience from './CircuitryExperience'

export const metadata: Metadata = {
  title: 'AXON — The Arc Keyboard',
  description:
    'Every keypress is an event. An extreme-macro journey from keycap to contact arc to the whole board.',
}

export default function CircuitryPage() {
  return <CircuitryExperience />
}
