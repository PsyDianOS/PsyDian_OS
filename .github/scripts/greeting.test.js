// Tests for greeting.js with a fake GitHub client. Run: node --test .github/scripts/greeting.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { run, MARKER } = require('./greeting.js');

/**
 * A fake Octokit that records calls. `permission` is what every user has
 * (`null` for "not a collaborator", a 404), `earlier` is what listForRepo
 * returns, `pulls` what pulls.list returns, `comments` what listComments returns.
 */
function fakeGithub({ permission = null, earlier = [], pulls = [], comments = [] } = {}) {
  const calls = [];
  const record = (name, result) => async (args) => {
    calls.push({ name, args });
    if (typeof result === 'function') return result(args);
    return { data: result };
  };
  const github = {
    rest: {
      repos: {
        getCollaboratorPermissionLevel: record('permission', () => {
          if (permission === null) throw Object.assign(new Error('Not Found'), { status: 404 });
          return { data: { permission } };
        }),
      },
      issues: {
        listForRepo: record('listForRepo', earlier),
        listComments: record('listComments', comments),
        createComment: record('createComment', {}),
      },
      pulls: { list: record('list', pulls) },
    },
  };
  return { github, calls };
}

const REPO = { owner: 'PsyDianOS', repo: 'PsyDian_OS' };
const user = (login, type = 'User') => ({ login, type });
const issueEvent = (number, author, extra = {}, repo = REPO) => ({
  eventName: 'issues',
  repo,
  payload: { issue: { number, user: author, ...extra } },
});
const ciEvent = (workflowRun = {}, repo = REPO) => ({
  eventName: 'workflow_run',
  repo,
  payload: {
    workflow_run: {
      head_branch: 'fix/thing',
      head_repository: { owner: { login: 'newbie' } },
      pull_requests: [], // always empty for forks
      ...workflowRun,
    },
  },
});
const core = { info() {} };
const names = (calls) => calls.map((c) => c.name);
const posted = (calls) => calls.filter((c) => c.name === 'createComment');

test('greets someone on their first issue', async () => {
  const { github, calls } = fakeGithub({ earlier: [{ number: 7 }] });
  await run({ github, context: issueEvent(7, user('newbie')), core });
  const [comment] = posted(calls);
  assert.equal(comment.args.issue_number, 7);
  assert.match(comment.args.body, /@newbie, and thanks for opening your first issue/);
  assert.ok(comment.args.body.startsWith(MARKER));
  assert.equal(calls.find((c) => c.name === 'listForRepo').args.creator, 'newbie');
});

test('an earlier pull request does not count as an earlier issue', async () => {
  const { github, calls } = fakeGithub({ earlier: [{ number: 3, pull_request: {} }, { number: 7 }] });
  await run({ github, context: issueEvent(7, user('newbie')), core });
  assert.equal(posted(calls).length, 1);
});

test('does not greet someone who opened issues before', async () => {
  const { github, calls } = fakeGithub({ earlier: [{ number: 2 }, { number: 7 }] });
  await run({ github, context: issueEvent(7, user('regular')), core });
  assert.equal(posted(calls).length, 0);
});

test('does not greet members or bots on issues', async () => {
  for (const permission of ['admin', 'maintain', 'write']) {
    const { github, calls } = fakeGithub({ permission });
    await run({ github, context: issueEvent(7, user('member')), core });
    assert.deepEqual(names(calls), ['permission']);
  }
  const { github, calls } = fakeGithub();
  await run({ github, context: issueEvent(7, user('dependabot[bot]', 'Bot')), core });
  assert.deepEqual(calls, []);
});

test('read and triage access still counts as a newcomer', async () => {
  for (const permission of ['read', 'triage', 'none']) {
    const { github, calls } = fakeGithub({ permission, earlier: [{ number: 7 }] });
    await run({ github, context: issueEvent(7, user('newbie')), core });
    assert.equal(posted(calls).length, 1, permission);
  }
});

test('greets someone on their first pull request from a fork', async () => {
  const pr = { number: 42, user: user('newbie') };
  const { github, calls } = fakeGithub({ pulls: [pr], earlier: [{ number: 5 }, { number: 42, pull_request: {} }] });
  await run({ github, context: ciEvent(), core });
  assert.deepEqual(names(calls), ['list', 'permission', 'listForRepo', 'listComments', 'createComment']);
  assert.equal(calls[0].args.head, 'newbie:fix/thing');
  assert.equal(calls[0].args.state, 'open');
  const [comment] = posted(calls);
  assert.equal(comment.args.issue_number, 42);
  assert.match(comment.args.body, /first pull request to PsyDian OS, @newbie/);
  assert.match(comment.args.body, /Approve and run/);
});

test('greets a pull request only once, however often CI starts', async () => {
  const pr = { number: 42, user: user('newbie') };
  const comments = [{ body: 'nice' }, { body: `${MARKER}\n👋 Thanks for your first pull request` }];
  const { github, calls } = fakeGithub({ pulls: [pr], earlier: [{ number: 42, pull_request: {} }], comments });
  await run({ github, context: ciEvent(), core });
  assert.equal(posted(calls).length, 0);
});

test('does not greet someone who opened pull requests before', async () => {
  const pr = { number: 42, user: user('regular') };
  const earlier = [{ number: 12, pull_request: {} }, { number: 42, pull_request: {} }];
  const { github, calls } = fakeGithub({ pulls: [pr], earlier });
  await run({ github, context: ciEvent(), core });
  assert.equal(posted(calls).length, 0);
  assert.ok(!names(calls).includes('listComments'));
});

test('does not greet members on pull requests', async () => {
  const pr = { number: 42, user: user('member') };
  const { github, calls } = fakeGithub({ permission: 'write', pulls: [pr] });
  await run({ github, context: ciEvent(), core });
  assert.deepEqual(names(calls), ['list', 'permission']);
});

test('does nothing when the pull request is closed or the branch is gone', async () => {
  const closed = fakeGithub();
  await run({ github: closed.github, context: ciEvent(), core });
  assert.deepEqual(names(closed.calls), ['list']);

  for (const gone of [{ head_repository: null }, { head_branch: null }]) {
    const { github, calls } = fakeGithub({ pulls: [{ number: 42, user: user('newbie') }] });
    await run({ github, context: ciEvent(gone), core });
    assert.deepEqual(calls, []);
  }
});

test('other API errors fail the job', async () => {
  const { github } = fakeGithub();
  github.rest.repos.getCollaboratorPermissionLevel = async () => {
    throw Object.assign(new Error('Forbidden'), { status: 403 });
  };
  await assert.rejects(run({ github, context: issueEvent(7, user('newbie')), core }), /Forbidden/);
});

test('links each repository\'s own CONTRIBUTING.md', async () => {
  const docs = { owner: 'PsyDianOS', repo: 'docs' };
  const issue = fakeGithub({ earlier: [{ number: 3 }] });
  await run({ github: issue.github, context: issueEvent(3, user('newbie'), {}, docs), core });
  assert.match(posted(issue.calls)[0].args.body, /github\.com\/PsyDianOS\/docs\/blob\/HEAD\/CONTRIBUTING\.md/);

  const pr = { number: 9, user: user('newbie') };
  const pull = fakeGithub({ pulls: [pr], earlier: [{ number: 9, pull_request: {} }] });
  await run({ github: pull.github, context: ciEvent({}, docs), core });
  const body = posted(pull.calls)[0].args.body;
  assert.match(body, /github\.com\/PsyDianOS\/docs\/blob\/HEAD\/CONTRIBUTING\.md/);
  assert.doesNotMatch(body, /PsyDian_OS/);
});

test('adds the repository\'s pull request tips as bullet points', async () => {
  const pr = { number: 42, user: user('newbie') };
  const { github, calls } = fakeGithub({ pulls: [pr], earlier: [{ number: 42, pull_request: {} }] });
  const prTips = 'Run `cargo ktest`.\n\n  - Comment `/help` for commands.\n';
  await run({ github, context: ciEvent(), core, prTips });
  const body = posted(calls)[0].args.body;
  assert.match(body, /\n- Run `cargo ktest`\.\n- Comment `\/help` for commands\.\n- A reviewer/);
});

test('without tips the pull request greeting has only the shared bullet points', async () => {
  const pr = { number: 42, user: user('newbie') };
  const { github, calls } = fakeGithub({ pulls: [pr], earlier: [{ number: 42, pull_request: {} }] });
  await run({ github, context: ciEvent(), core });
  const bullets = posted(calls)[0].args.body.split('\n').filter((l) => l.startsWith('- '));
  assert.equal(bullets.length, 3);
});
