import { useMemo } from 'react'
import { evaluate } from '@shared/intelligence/engine.ts'
import { createReadApi, type IntelligenceReadApi } from '@shared/intelligence/readApi.ts'
import type { AssessmentSet, EvaluationInput } from '@shared/intelligence/types.ts'
import { getRegion } from '@shared/regions.ts'
import { useFeedStore } from '@/stores/useFeedStore'
import { useConeStore } from '@/stores/useConeStore'
import { useAppStore } from '@/stores/useAppStore'
import { useNow } from '@/hooks/useNow'

// Bridge between the app's stores and the framework-independent engine. The
// engine never reads stores itself: it is given a plain input snapshot.

function held<T extends { regionId: string }>(r: T | null, regionId: string): Omit<T, 'regionId'> | null {
  if (!r || r.regionId !== regionId) return null
  const { regionId: _ignored, ...env } = r
  return env
}

/** Snapshot of the current feed and cone state as engine input. */
export function currentInput(now: number): EvaluationInput {
  const regionId = useAppStore.getState().regionId
  const { results } = useFeedStore.getState()
  return {
    region: getRegion(regionId),
    now,
    alerts: held(results.alerts, regionId),
    storms: held(results.storms, regionId),
    cones: useConeStore.getState().cones,
    airports: held(results.airports, regionId),
    waterLevels: held(results.waterLevels, regionId),
  }
}

/** Current assessments, re-evaluated when feeds change and every 30 s (so freshness ages honestly). */
export function useAssessments(): { input: EvaluationInput; set: AssessmentSet } {
  const now = useNow(30_000)
  const results = useFeedStore((s) => s.results)
  const cones = useConeStore((s) => s.cones)
  const regionId = useAppStore((s) => s.regionId)
  return useMemo(() => {
    const input = currentInput(now)
    return { input, set: evaluate(input) }
  }, [now, results, cones, regionId])
}

/**
 * Read-only access to the current assessments for a future local assistant
 * Returns frozen copies; hypothetical results are never included.
 */
export function intelligenceReadApi(): IntelligenceReadApi {
  return createReadApi(() => evaluate(currentInput(Date.now())))
}
