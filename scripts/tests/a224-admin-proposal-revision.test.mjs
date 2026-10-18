import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
for (const name of ['a142', 'a220']) {
  const root = path.join(repository, 'tools/a224-document-adapters', name);
  const task = name.toUpperCase();
  const { defineDocumentProposal, validateDocumentApproval, documentSha } = await import(pathToFileURL(path.join(root, 'scripts/document-proposal.mjs')));
  const prior = JSON.parse(await readFile(path.join(root, 'evidence', task + '-PROPOSAL.json'), 'utf8'));
  const make = revision => defineDocumentProposal(task, { ...prior.inputs, proposalPath: path.join(root, 'evidence', revision, task + '-PROPOSAL.json') });
  test(`${task} distinct revisions cannot reuse a prior run identity or claim`, () => {
    const first = make('admin-reuse-test-one'), second = make('admin-reuse-test-two');
    assert.notEqual(first.runId, prior.runId);
    assert.notEqual(first.runId, second.runId);
    assert.notEqual(first.claimDirectory, second.claimDirectory);
    assert.deepEqual(first.budget, prior.budget);
    assert.equal(first.admission.approved, false);
    assert.equal(first.approvedDriver, false);
  });
  test(`${task} an approval for another revision cannot admit the new proposal`, () => {
    const first = make('admin-reuse-test-one'), second = make('admin-reuse-test-two');
    // Pure in-memory negative fixture. Never persisted or sent to a run entry.
    const approval = { status: 'APPROVED', approved: true, approvalId: 'offline-negative-fixture',
      scope: first.approvalScope, proposalSha256: documentSha(first), runId: first.runId,
      budget: first.budget, claimDirectory: first.claimDirectory, oneRun: true,
      initialProvisioning: true, privateCredentialInitialization: true,
      stockAdjustmentCapabilityForFence: true, automaticPasswordLogin: false, formalWrites: false, fullRuns: false };
    const forbiddenReady = new Proxy({}, { get() { throw Error('READY_MUST_NOT_BE_READ'); } });
    assert.throws(() => validateDocumentApproval(second, approval, forbiddenReady), error => error.code === 'ERR_ASSERTION');
  });
  test(`${task} the builder refuses the frozen evidence directory before writing`, () => {
    assert.throws(() => execFileSync(process.execPath, [path.join(root, 'scripts/build-document-proposals.mjs'),
      '--evidence-root', '/offline-not-read', '--project-root', repository,
      '--output-dir', path.join(root, 'evidence')], { encoding: 'utf8', stdio: 'pipe', timeout: 10000 }),
      error => error.status === 1 && error.stderr.includes('DOCUMENT_NEW_REVISION_OUTPUT_REQUIRED'));
  });
}
