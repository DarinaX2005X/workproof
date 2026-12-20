import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequest, verifyPresentation, parseJSON } from "../core.mjs";
import { createExample } from "./exchange.mjs";

function review(bundle, request, state = {}) {
  const {packet,pins,statuses} = parseJSON(JSON.stringify(bundle));
  return verifyPresentation(packet, {pins,statuses,request,state});
}

test("the example responds to an independent challenge with public data only", async () => {
  const example = await createExample();
  const request = createRequest("Kite Studio");
  const answer = await example.respond(request,[0,1]);
  assert.doesNotMatch(JSON.stringify(answer),/privateKey|Print adaptation/);
  const result = await review(answer,request);
  assert.equal(result.control,true);
  assert.equal(result.valid,2);
  assert.equal(result.repeats[0].engagements,2);
  assert.equal((await review(answer,request,result.state)).control,false);
  assert.equal((await review(answer,createRequest("Kite Studio"))).control,false);
  assert.equal((await review(answer,null)).repeats.length,0);
});

test("two milestones, missing control, missing trust and edited claims cannot show repeat work",async()=>{
  const example = await createExample();
  const request = createRequest("Kite Studio");
  for (const mode of ["edited","missing","unknown","offline","current"]) {
    const answer = await example.respond(request,mode==="current"?[0,2]:[0,1],mode);
    const result = await review(answer,request);
    assert.equal(result.repeats.length,0,mode);
    if (mode==="missing" || mode==="edited") assert.equal(result.control,false);
    if (mode==="unknown" || mode==="offline") assert.equal(result.valid,0);
    if (mode==="current") assert.equal(result.valid,2);
  }
});

test("revocation survives a new response while offline",async()=>{
  const example = await createExample();
  const request = createRequest("Kite Studio");
  const revoked = await review(await example.respond(request,[0,1],"revoked"),request);
  assert.equal(revoked.findings[1].status,"revoked");
  const fresh = createRequest("Kite Studio");
  const result = await review(await example.respond(fresh,[0,1],"offline"),fresh,revoked.state);
  assert.equal(result.findings[1].status,"revoked");
  assert.equal(result.repeats.length,0);
});
