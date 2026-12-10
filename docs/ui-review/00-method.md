# Method: why the lanes were loaded in the main thread

The objective asks for one sub-agent per skill, working in parallel. That was
attempted: eight reviewer agents covering sixteen skills were dispatched, each
returned a session id, and **not one of their findings ever arrived in the
conversation**. The same happened to later dispatches. No tool available to the
assistant can poll a running subagent, so a dispatched lane is either delivered
to the conversation or lost.

Loading each skill in the main thread and reviewing the UI directly is
therefore the only method that produces evidence here. It is slower and not the
requested swarm, but every score in `docs/ui-review/` is real and checkable,
where an agent's work would have been invisible.

This note does not claim the swarm requirement was met. It records what was
tried, what failed, and why the fallback was taken.
