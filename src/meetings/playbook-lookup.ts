// Project/Playbook persistence belongs to the sibling
// `2026-12-06-cadenza-project-playbook-setup.md` spec, not yet implemented.
// AssignMeeting's "reject if the Project has no configured Playbook" rule
// (API Contracts) still needs an answer today, so it is asked through this
// small port instead of a real Project table — swap the implementation for
// a real lookup once that spec ships its schema, without touching
// MeetingService.

export interface PlaybookLookup {
  hasPlaybook(projectId: string): Promise<boolean>;
}

/**
 * Production stand-in until the Project/Playbook spec ships: assumes every
 * Project has a Playbook, so AssignMeeting's 422 path is currently
 * unreachable in a real deployment. Named distinctly from the test fakes
 * below so "Fake" stays reserved for test doubles — this one is wired into
 * `createApp()`'s real default, not a test double.
 */
export class AlwaysHasPlaybookLookup implements PlaybookLookup {
  async hasPlaybook(): Promise<boolean> {
    return true;
  }
}

/** Test stand-in: every project has a Playbook unless explicitly listed as missing one. */
export class FakePlaybookLookup implements PlaybookLookup {
  constructor(private readonly projectsWithoutPlaybook: Set<string> = new Set()) {}

  async hasPlaybook(projectId: string): Promise<boolean> {
    return !this.projectsWithoutPlaybook.has(projectId);
  }
}
