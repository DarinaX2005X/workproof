import { id, generateKey, issueAcceptance, signStatus, present, validateRequest } from "../core.mjs";

// Deliberately ephemeral. Three roles run here only for the generated example.
// Only public data leaves this closure, even for the downloadable fixtures.
export async function createExample() {
  const [issuerKey, statusKey, holder] = await Promise.all([generateKey(), generateKey(), generateKey()]);
  const issuer = "sample-alpine", label = "Alpine Press", keyVersion = 1, list = id();
  const pins = [{ issuer, label, keyVersion, publicKey: issuerKey.publicKey,
    statusKey: statusKey.publicKey, source: "Local example only" }];
  const shared = { issuer, label, keyVersion, list, holder: holder.publicKey, name: "alpine.zcash" };
  const first = id();
  function commission(title, work, period, engagement = id()) {
    return issueAcceptance({ ...shared, title, work, period, engagement, milestone: id() }, issuerKey);
  }
  const records = await Promise.all([
    commission("Trail season", "Station poster", "November 2026", first),
    commission("Winter routes", "Campaign identity", "December 2026"),
    commission("Trail season", "Print adaptation", "November 2026", first)
  ]);
  const snapshot = (revision, revoked = false) => signStatus({
    issuer, keyVersion, list, revision,
    entries: records.map(({payload}, i) => ({ slot: payload.slot, status: revoked && i === 1 ? "revoked" : "active" }))
  }, statusKey);
  const active = await snapshot(1);
  let revoked;
  return {
    records, pins,
    async respond(request, selected, mode = "current") {
      if (request) validateRequest(request);
      const chosen = records.filter((_,i) => selected.includes(i));
      if (!chosen.length) throw new Error("Select at least one commission.");
      const packet = !request || mode === "missing" ? await present(chosen) : await present(chosen, request, [holder]);
      if (mode === "edited") {
        const copy = structuredClone(packet);
        copy.records[0].payload.title = "Changed after signing";
        return { packet: copy, pins, statuses: [active] };
      }
      if (mode === "revoked" && !revoked) revoked = await snapshot(2, true);
      return { packet, pins: mode === "unknown" ? [] : pins,
        statuses: mode === "offline" ? [] : [revoked || active] };
    }
  };
}

