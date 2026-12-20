/** Native runs' ids in the results worker and in `resultsView.runId`: the companion's run id behind a prefix. */
export const NATIVE_PREFIX = 'native:'
export const nativeId = (runId: string) => NATIVE_PREFIX + runId
export const isNative = (runId: string | null | undefined): runId is string => !!runId && runId.startsWith(NATIVE_PREFIX)
export const companionRunId = (id: string) => id.slice(NATIVE_PREFIX.length)
