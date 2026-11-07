import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkOfflineEvidence } from "../scripts/check-live-evidence.mjs";
import { load } from "./acceptance/compiled.mjs";

const original = JSON.parse(readFileSync(new URL("../docs/live-evidence.json", import.meta.url), "utf8"));
const clone = () => structuredClone(original);
const { evaluateActivityGate, DEMO_SCOPE, DEMO_EVIDENCE } = load("access/index");
const { createCandidateClient, xCandidateCapabilities } = load("platforms/x/client");

test("ST19 offline index is complete, referenced, blocked and never an authorization", () => {
  const result = checkOfflineEvidence(original);
  assert.equal(result.indexValid, true);
  assert.equal(result.grantsAuthorization, false);
  assert.equal(result.live, "blocked");
  assert.equal(result.publication, "blocked");
  assert.equal(result.blockedRecords.length, 7);
  assert.deepEqual(result.notApplicable, ["E3"]);
  assert.deepEqual(result.notPerformed, ["E6"]);
});

test("ST19 index rejects invented approvals, policy, activity, scope and omitted gaps", () => {
  const mutations = [
    (row) => { row.inputRevision = [row.inputRevision]; },
    (row) => { row.records[0].id = ["E1"]; },
    (row) => { row.records[1].id = ["E1"]; },
    (row) => { row.records[0].status = "passed"; },
    (row) => { row.records[0].approval = { approved: true }; },
    (row) => { row.records[2].status = "passed"; },
    (row) => { row.records[5].status = "passed"; },
    (row) => { row.retentionPolicy.bodies = "30 days"; },
    (row) => { row.scope.environmentId = "guessed-host"; },
    (row) => { row.runtimePermissions.push({ approved: true }); },
    (row) => { row.sessionObservations.realXHttpAttempts = 1; },
    (row) => { row.records.pop(); },
    (row) => { row.records[1] = row.records[0]; },
    (row) => { row.records[0].references = ["../outside"]; },
    (row) => { row.records[0].references = ["docs/absent-st19-file.md"]; },
    (row) => { row.httpAuthorized = true; },
  ];
  for (const mutate of mutations) {
    const row = clone(); mutate(row);
    assert.throws(() => checkOfflineEvidence(row), /invalid_offline_evidence_index:/);
  }
});

test("ST19 every Live activity remains denied by the actual shared gate", () => {
  const context = {
    ...DEMO_SCOPE, now: "2026-11-07T18:00:00.000Z",
    authenticated: true, subject: "synthetic-operator",
    tokenAvailable: true, sendEnabled: true,
  };
  for (const activity of ["live_read", "x_http", "live_sync", "live_acceptance", "publication"]) {
    assert.equal(evaluateActivityGate(activity, context, original.runtimePermissions).allowed, false);
    assert.equal(evaluateActivityGate(activity, context, DEMO_EVIDENCE).allowed, false);
  }
});

test("ST19 actual candidate client cannot access a transport in Live mode", () => {
  assert.equal(xCandidateCapabilities.status, "unverified");
  assert.equal(xCandidateCapabilities.execution, "fixture_only");
  assert.equal(xCandidateCapabilities.liveEnabled, false);
  assert.equal(xCandidateCapabilities.recentSearchWindowDays, null);
  assert.equal(xCandidateCapabilities.fullArchive, "never_called");
  assert.equal(xCandidateCapabilities.endpoints.length, 6);
  assert.throws(() => createCandidateClient({
    mode: "live", get transport() { assert.fail("Live touched fixture transport"); },
  }), (error) => error.code === "live_unavailable");
});
