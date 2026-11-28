// @vitest-environment jsdom
//
// Data-integrity regression tests. Each test encodes one misleading behaviour
// removed from an earlier prototype (substitute data, a fixed healthy status,
// unsupported percentages, endless refreshing while offline) so it cannot return.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { App } from '@/app/App'
import { useAppStore } from '@/stores/useAppStore'
import * as alertsModule from '@/services/adapters/nwsAlerts'
import * as weatherModule from '@/services/adapters/nwsWeather'

type Fetchable = { fetch: (regionId: string) => Promise<unknown> }

function failingFetch() {
  const fetch = vi.fn(async () => {
    throw new TypeError('Failed to fetch')
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

/** Resolve every exported adapter's result on failure to its data, or null if it rejected. */
async function dataOnFailure(mod: Record<string, unknown>): Promise<unknown[]> {
  const adapters = Object.values(mod).filter((v): v is Fetchable => typeof (v as Fetchable | null)?.fetch === 'function')
  expect(adapters.length).toBeGreaterThan(0)
  return Promise.all(adapters.map((a) => a.fetch('tampa-bay').then((r) => (r as { data?: unknown }).data ?? null, () => null)))
}

async function renderApp(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
  // Let the scheduler run its first (failing) attempts.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 300))
  })
}

beforeEach(() => {
  localStorage.clear()
  useAppStore.setState({ mapMode: 'compatibility' })
})
afterEach(() => {
  cleanup()
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
})

describe('data integrity regressions', () => {
  it('an unavailable alerts feed never yields an invented advisory', async () => {
    failingFetch()
    expect(await dataOnFailure(alertsModule)).toEqual([null])
  })

  it('an unavailable weather feed never yields substitute conditions with a current timestamp', async () => {
    failingFetch()
    for (const data of await dataOnFailure(weatherModule)) expect(data).toBeNull()
  })

  it('never shows synthetic aircraft, even with the former Flights layer switched on', async () => {
    failingFetch()
    useAppStore.setState({ layerVisibility: { ...useAppStore.getState().layerVisibility, flights: true } })
    await renderApp('/world')
    expect(document.body.textContent).not.toMatch(/aircraft/i)
  })

  it('labels nothing as Live when every upstream request fails', async () => {
    failingFetch()
    await renderApp('/world')
    expect(screen.queryAllByText(/^Live$/)).toHaveLength(0)
  })

  it('does not claim the system is nominal when feeds are failing', async () => {
    failingFetch()
    await renderApp('/')
    expect(document.body.textContent).not.toMatch(/Systems nominal/i)
    expect(document.body.textContent).not.toMatch(/All feeds (healthy|responding)/i)
  })

  it('shows no percentage outcomes from the former scenario tool', async () => {
    failingFetch()
    await renderApp('/scenarios')
    const run = screen.queryByRole('button', { name: /run scenario/i })
    if (run) fireEvent.click(run)
    expect(document.querySelector('main')?.textContent ?? '').not.toMatch(/\d+\s?%/)
  })

  it('reports offline instead of refreshing indefinitely when the browser is offline', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    const fetch = failingFetch()
    await renderApp('/')
    expect(fetch).not.toHaveBeenCalled()
    expect(screen.queryAllByText(/^Refreshing$/)).toHaveLength(0)
    expect(document.body.textContent).not.toMatch(/Checking advisories/i)
    expect(screen.getAllByText(/offline/i).length).toBeGreaterThan(0)
  })
})
