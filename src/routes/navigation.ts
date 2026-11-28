import type { IconName } from '@/components/Icon'

export interface NavItem {
  to: string
  label: string
  /** Label for the narrow bottom navigation. */
  short: string
  icon: IconName
}

// Single source of truth for sidebar, mobile navigation and routing order.
export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', short: 'Home', icon: 'dashboard' },
  { to: '/world', label: 'World View', short: 'Map', icon: 'world' },
  { to: '/layers', label: 'Layers', short: 'Layers', icon: 'layers' },
  { to: '/impact', label: 'Impact', short: 'Impact', icon: 'scenarios' },
  { to: '/data-sources', label: 'Data Sources', short: 'Sources', icon: 'sources' },
  { to: '/settings', label: 'Settings', short: 'Settings', icon: 'settings' },
  { to: '/about', label: 'About', short: 'About', icon: 'about' },
]
