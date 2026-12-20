"use strict";

// Keep the existing spend prompt. Its Workproof answer can only be used by the
// same renderer, proposal and wallet session, never by the next ordinary send.
module.exports = function workproofAuthorization(lifetime, now = Date.now) {
  let session = 0;
  let permit;
  let owner;
  let writing = 0;
  const deny = () => { throw new Error("Workproof authorization expired or proposal changed."); };
  function bound(id, token) {
    const age = permit ? now() - permit.at : -1;
    return permit && permit.id === id && permit.token === token && age >= 0 && age < lifetime;
  }
  return {
    session: () => session,
    reset() { session++; permit = owner = undefined; },
    authorize(id, token, output, expectedSession) {
      if (expectedSession !== session || typeof token !== "string" || !/^[0-9a-f-]{36}$/.test(token) ||
          typeof output !== "string" || output.length > 2048) return false;
      const rows = JSON.parse(output);
      if (!Array.isArray(rows) || rows.length !== 1 || !/^utest1[a-z0-9]+$/.test(rows[0]?.address) ||
          !/^WP1:[a-f0-9]{32}$/.test(rows[0]?.memo) || !Number.isSafeInteger(rows[0]?.amount) || rows[0].amount <= 0) return false;
      permit = {id, token, output, at:now()};
      return true;
    },
    async propose(id, token, output, write) {
      if (token !== undefined) {
        if (writing || !bound(id, token) || permit.output !== output || owner) return deny();
        owner = {id, token};
      } else {
        if (writing && owner) return deny();
        permit = owner = undefined;
      }
      writing++;
      try { return await write(); } finally { writing--; }
    },
    clear(id, token) {
      if (token !== undefined) {
        if (permit?.id === id && permit.token === token) permit = undefined;
        if (owner?.id !== id || owner.token !== token) return false;
      }
      owner = permit = undefined;
      return true;
    },
    take(id, token) {
      if (!owner && token === undefined) return false;
      if (writing || !owner || owner.id !== id || owner.token !== token || !bound(id, token)) return deny();
      permit = owner = undefined;
      return true;
    },
  };
};
