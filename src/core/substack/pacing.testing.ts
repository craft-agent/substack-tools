import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PaceSettings } from "./pacing"
import { EMPTY_PACING_STATE, type PacingState } from "./pacing-state"

/** The moment the pacing tests stand at. */
export const NOW = Date.parse("2026-03-01T12:00:00.000Z")

/** One minute, in milliseconds. */
export const MINUTE_MS = 60_000

/** Small caps, so a test reaches one with a few entries: a 3 s gap, 3 reads an hour, 5 a day and 2 writes a day. */
export const SETTINGS: PaceSettings = { gapMs: 3000, readsPerHour: 3, readsPerDay: 5, writesPerDay: 2 }

/** The empty state with `parts` set. */
export function pacingState(parts: Partial<PacingState> = {}): PacingState {
  return { ...EMPTY_PACING_STATE, ...parts }
}

/** The time `ms` before `NOW`. */
export function ago(ms: number): number {
  return NOW - ms
}

/** `time` as the ISO 8601 text the state keeps. */
export function iso(time: number): string {
  return new Date(time).toISOString()
}

const directories: string[] = []

/** A new temp directory, removed by `removeTempDirs`. */
export async function tempStateDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "substack-state-"))
  directories.push(dir)
  return dir
}

/** Removes the directories `tempStateDir` made; call it after each test. */
export async function removeTempDirs(): Promise<void> {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
}
