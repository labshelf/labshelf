// Works out what a preview's banner shows for a build root: a build that could not run, a running or failed build, or a succeeded one, with the staleness of its sources.
import type { BuildRootBuilds, StaleSources } from "@labshelf/core";
import type { ReaderEndpoint } from "../../reader/index.js";

type SetBuildStatus = ReaderEndpoint["controller"]["setBuildStatus"];

/** What a preview's banner shows for a root: the build state, its error count and the extras (staleness, or why no build could run). */
export interface RootStatus {
  state: Parameters<SetBuildStatus>[0];
  errors: number;
  extra: NonNullable<Parameters<SetBuildStatus>[2]>;
}

/** The banner status of every root; a build that could not run outlives the preview tabs, so one attached later shows it and starts no first build. */
export class RootStatuses {
  // Why the project's last build could not run (no toolchain, no main file, an error), until a later build starts or finishes.
  private readonly notBuilt = new Map<string, string>();

  constructor(private readonly builds: Pick<BuildRootBuilds, "stateOf">, private readonly stale: Pick<StaleSources, "statusOf">) {}

  /** Records that the project's last build ended without a result. */
  couldNotBuild(projectFolder: string, detail: string): void {
    this.notBuilt.set(projectFolder, detail);
  }

  /** Forgets why the project's last build could not run, once a later build starts or finishes. */
  clear(projectFolder: string): void {
    this.notBuilt.delete(projectFolder);
  }

  /** The status recorded for a root: a build that could not run, else a running or failed build; undefined when nothing failed or runs. */
  recorded(projectFolder: string, root: string): RootStatus | undefined {
    const detail = this.notBuilt.get(projectFolder);
    if (detail !== undefined) { return { state: "failed", errors: 0, extra: { detail } }; }
    const last = this.builds.stateOf(projectFolder, root);
    return last && { ...last, extra: this.stale.statusOf(projectFolder, root) };
  }

  /** The status a root's banner shows: the recorded one, else its last build succeeded. */
  of(projectFolder: string, root: string): RootStatus {
    return this.recorded(projectFolder, root) ?? { state: "succeeded", errors: 0, extra: this.stale.statusOf(projectFolder, root) };
  }
}
