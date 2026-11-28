import { NavLink } from 'react-router-dom'
import { NAV_ITEMS } from '@/routes/navigation'
import { Icon } from '@/components/Icon'

// Bottom tab bar for narrow viewports (PWA on phones). Every screen is reachable.
const PRIMARY = NAV_ITEMS

export function MobileNav() {
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 flex border-t border-base-700/60 bg-base-900/95 backdrop-blur md:hidden">
      {PRIMARY.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.to === '/'}
          className={({ isActive }) =>
            `flex min-w-0 flex-1 flex-col items-center gap-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 text-[0.6875rem] leading-tight ${
              isActive ? 'text-signal' : 'text-slate-300'
            }`
          }
        >
          <Icon name={item.icon} className="h-5 w-5" />
          <span className="max-w-full truncate">{item.short}</span>
        </NavLink>
      ))}
    </nav>
  )
}
