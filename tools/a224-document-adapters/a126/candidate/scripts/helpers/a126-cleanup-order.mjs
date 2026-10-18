import assert from "node:assert/strict";

// Pure sequencing only. The supplied fixtures keep the original opaque sessions,
// response-completion checks, request fences and exact identity CAS boundaries.
export async function cleanupA126InOrder({ actors, businessExpected, restoreBusiness, closeClients, checkpoint = async () => {} }) {
  const present = actors.filter(({ fixture }) => fixture);
  const phases = [];
  const phaseErrors = [];
  const failure = (label, error) => phaseErrors.push({ label, message: error instanceof Error ? error.message : String(error) });
  const persist = async (label) => {
    try { await checkpoint(label, { phases, phaseErrors }); }
    catch (error) { failure(label, error); }
  };
  let sessionsClosed = !businessExpected || present.length === 2;
  if (!sessionsClosed) failure("observed session logout", Error("A126_COMPLETE_ACTOR_SET_REQUIRED"));
  for (const { label, fixture, sessionHandle } of present) {
    const phase = `${label} logout`;
    try {
      if (!sessionHandle) {
        // Before setup has captured a business baseline there may be a created
        // actor whose login never returned. Identity cleanup must still prove
        // server-session absence; a missing handle is not a logout receipt.
        assert(!businessExpected, "A126_OBSERVED_SESSION_REQUIRED");
        phases.push({ label: phase, skipped: true, reason: "No returned session; identity CAS must prove server-session absence" });
        continue;
      }
      const result = await fixture.logout(sessionHandle);
      assert(result?.status === 200 && result.bodyFinished === true && result.alreadyClientClosed !== true,
        "A126_OBSERVED_LOGOUT_NOT_COMPLETED");
      // fixture.logout returns only after the original manual session adapter
      // has consumed the response and observed authenticated=false.
      phases.push({ label: phase, ok: true, result: { status: result.status, bodyFinished: result.bodyFinished } });
    } catch (error) {
      sessionsClosed = false;
      failure(phase, error);
    }
  }
  await persist("observed session logout");

  let requestFencesClosed = true;
  for (const { label, fixture } of present) {
    const phase = `${label} fence`;
    try {
      const result = await fixture.closeAndDrainRequestFence();
      assert(result?.state === "CLOSED" && result.activeCount === 0, "A126_REQUEST_FENCE_NOT_CLOSED_AND_DRAINED");
      phases.push({ label: phase, ok: true, result });
    } catch (error) {
      requestFencesClosed = false;
      failure(phase, error);
    }
  }
  await persist("request fences");

  let mayDelete = sessionsClosed && requestFencesClosed && phaseErrors.length === 0;
  if (businessExpected) {
    const label = "business facts and stock baseline";
    if (mayDelete) {
      try { phases.push({ label, ok: true, result: await restoreBusiness() }); }
      catch (error) { mayDelete = false; failure(label, error); }
    } else {
      phases.push({ label, skipped: true, reason: "Retained because session logout or request-fence closure is unproven" });
    }
  }
  await persist("business facts and stock baseline");
  mayDelete = mayDelete && phaseErrors.length === 0;

  if (mayDelete) {
    for (const { label, fixture } of [...present].reverse()) {
      try { phases.push({ label: `${label} identity`, ok: true, result: await fixture.cleanup() }); }
      catch (error) { failure(`${label} identity`, error); break; }
    }
  }
  // Client closure is still required after a failure, but never stands in for
  // a server logout, business restoration or identity deletion receipt.
  try {
    const result = await closeClients();
    assert(result?.resourcesRemaining === 0, "A126_MANUAL_CLIENTS_REMAIN");
    phases.push({ label: "manual clients", ok: true, result });
  } catch (error) { failure("manual clients", error); }
  await persist("identity closure");
  return { phases, phaseErrors, success: phaseErrors.length === 0 };
}
