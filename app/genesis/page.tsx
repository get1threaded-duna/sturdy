import type { Metadata } from 'next'
import GenesisExperience from './GenesisExperience'

export const metadata: Metadata = {
  title: 'FORGE — Genesis',
  description:
    'The universe is the size of your thumbnail. An extreme-macro journey through a single wafer of silicon.',
}

export default function GenesisPage() {
  return <GenesisExperience />
}
