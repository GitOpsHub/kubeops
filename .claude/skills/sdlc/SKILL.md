---
name: sdlc
description: Takes a KubeOps change from request to a reviewed, release-ready diff using the project's planner, engineer, QA, reviewer, and release agents.
argument-hint: <feature, bug, or change to make>
disable-model-invocation: true
---

Deliver this change: $ARGUMENTS

You coordinate from the main conversation. Agents see only what you send them,
so pass on the request, the plan, and earlier results each time.

1. **Plan.** Run `planner`. Ask the user only about open questions the code
   cannot answer. For a new endpoint, a migration, or anything destructive, show
   the plan and wait for approval.
2. **Build.** Run `backend-engineer` and `frontend-engineer`. Run them in
   parallel only when the plan fixes the contract between them; otherwise the
   backend goes first. Skip a side the plan does not touch.
3. **Verify.** Run `qa-verifier` with the acceptance criteria. On FAIL, return
   the evidence to the engineer who owns the code, then verify again.
4. **Review.** Run `code-reviewer` without telling it what you expect. Send
   blockers and should-fix findings back to step 2, then repeat step 3.
5. **Release.** Run `release-manager`.

Stop after three rounds of steps 2 to 4 and tell the user what is still failing.
For a one-file fix, skip the planner and the release step, but never skip
verification or review.

Finish with what changed, the evidence that it works, what was not verified, and
the drafted commit message. Commit, push, or open a pull request only if the user
asks: a push to `main` deploys to production.
