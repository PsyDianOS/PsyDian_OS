// Tests for reset-lgtm.js with a fake GitHub client. Run: node --test .github/scripts/reset-lgtm.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { run } = require('./reset-lgtm.js');

/** A fake Octokit that records calls and returns `pulls` for every lookup. */
function fakeGithub({ pulls = [], removeError } = {}) {
  const calls = [];
  const record = (name, result, error) => async (args) => {
    calls.push({ name, args });
    if (error) throw error;
    return { data: result };
  };
  const github = {
    rest: {
      pulls: { list: record('list', pulls) },
      issues: {
        removeLabel: record('removeLabel', {}, removeError),
        createComment: record('createComment', {}),
      },
    },
  };
  return { github, calls };
}

const event = (workflowRun = {}) => ({
  repo: { owner: 'PsyDianOS', repo: 'PsyDian_OS' },
  payload: {
    workflow_run: {
      head_branch: 'fix/thing',
      head_repository: { owner: { login: 'contributor' } },
      pull_requests: [], // always empty for forks
      ...workflowRun,
    },
  },
});
const pull = (number, ...labels) => ({ number, labels: labels.map((name) => ({ name })) });
const core = { info() {} };
const names = (calls) => calls.map((c) => c.name);

test('removes lgtm from a fork\'s pull request and says why', async () => {
  const { github, calls } = fakeGithub({ pulls: [pull(42, 'bug', 'lgtm', 'approved')] });
  await run({ github, context: event(), core });
  assert.deepEqual(names(calls), ['list', 'removeLabel', 'createComment']);
  assert.equal(calls[0].args.head, 'contributor:fix/thing');
  assert.equal(calls[0].args.state, 'open');
  assert.equal(calls[1].args.issue_number, 42);
  assert.equal(calls[1].args.name, 'lgtm');
  assert.equal(calls[2].args.issue_number, 42);
});

test('leaves pull requests without lgtm alone', async () => {
  const { github, calls } = fakeGithub({ pulls: [pull(42, 'bug', 'approved')] });
  await run({ github, context: event(), core });
  assert.deepEqual(names(calls), ['list']);
});

test('does nothing when the pull request is already closed', async () => {
  const { github, calls } = fakeGithub();
  await run({ github, context: event(), core });
  assert.deepEqual(names(calls), ['list']);
});

test('does not look anything up when the fork or branch is gone', async () => {
  for (const gone of [{ head_repository: null }, { head_branch: null }]) {
    const { github, calls } = fakeGithub({ pulls: [pull(42, 'lgtm')] });
    await run({ github, context: event(gone), core });
    assert.deepEqual(calls, []);
  }
});

test('stays quiet when lgtm was removed in the meantime', async () => {
  const removeError = Object.assign(new Error('Not Found'), { status: 404 });
  const { github, calls } = fakeGithub({ pulls: [pull(42, 'lgtm')], removeError });
  await run({ github, context: event(), core });
  assert.deepEqual(names(calls), ['list', 'removeLabel']);
});

test('other API errors fail the job', async () => {
  const removeError = Object.assign(new Error('Forbidden'), { status: 403 });
  const { github } = fakeGithub({ pulls: [pull(42, 'lgtm')], removeError });
  await assert.rejects(run({ github, context: event(), core }), /Forbidden/);
});
