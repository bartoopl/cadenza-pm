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

/** Test/dev stand-in: every project has a Playbook unless explicitly listed as missing one. */
export class FakePlaybookLookup implements PlaybookLookup {
  constructor(private readonly projectsWithoutPlaybook: Set<string> = new Set()) {}

  async hasPlaybook(projectId: string): Promise<boolean> {
    return !this.projectsWithoutPlaybook.has(projectId);
  }
}
