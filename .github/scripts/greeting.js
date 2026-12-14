// Welcomes people the first time they open an issue or a pull request.
//
// Shared by every repository of the organization: each one has a small
// workflow that calls .github/workflows/greeting-bot.yml, which runs this
// script through actions/github-script for that repository:
// - `issues` (opened): greets the author of their first issue.
// - `workflow_run` (the repository's CI requested): finds the pull request CI
//   started for and greets the author of their first pull request. Pull
//   requests from forks only get a read-only token, so their own event cannot
//   comment.
// It never checks out or runs pull request code: it only reads issues and
// pull requests and leaves a comment.

'use strict';

// Hidden in the rendered comment; marks a pull request as already greeted, since
// CI (and so this script) starts again for every push.
const MARKER = '<!-- psydian-greeting -->';

// People who can push are part of the team, not newcomers.
const MEMBER = ['admin', 'maintain', 'write'];

const DISCORD = 'https://discord.gg/HesMa5hnA3';

/** The repository's own CONTRIBUTING.md, on its default branch. */
const contributing = (owner, repo) => `https://github.com/${owner}/${repo}/blob/HEAD/CONTRIBUTING.md`;

function issueMessage(user, { owner, repo }) {
  return [
    MARKER,
    `👋 Welcome to PsyDian OS, @${user}, and thanks for opening your first issue!`,
    '',
    'A maintainer will take a look soon. In the meantime:',
    '',
    `- If you would like to work on this yourself, say so here. [CONTRIBUTING.md](${contributing(owner, repo)}) explains how to set up, build and test.`,
    `- Questions, ideas or stuck on a build? Ask in our [Discord server](${DISCORD}), in the \`#help\` forum.`,
  ].join('\n');
}

/**
 * `tips` are extra bullet points for this repository, one per line (for
 * example how to test a change), from the calling workflow's `pr-tips`.
 */
function pullMessage(user, { owner, repo }, tips = '') {
  const extra = tips
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^-\s*/, ''))
    .filter(Boolean)
    .map((line) => `- ${line}`);
  return [
    MARKER,
    `👋 Thanks for your first pull request to PsyDian OS, @${user}!`,
    '',
    'A few things that help it go smoothly:',
    '',
    '- CI for first-time contributors waits until a maintainer clicks **Approve and run**, so it may not start right away.',
    ...extra,
    `- A reviewer will look at it soon. See [CONTRIBUTING.md](${contributing(owner, repo)}) for how changes are reviewed.`,
    `- Questions? Ask in our [Discord server](${DISCORD}), in the \`#help\` forum.`,
  ].join('\n');
}

/** Whether `user` should be greeted: not a bot and not a member of the team. */
async function isNewcomer({ github, owner, repo }, user) {
  if (user.type === 'Bot') return false;
  try {
    const { data } = await github.rest.repos.getCollaboratorPermissionLevel({ owner, repo, username: user.login });
    return !MEMBER.includes(data.permission);
  } catch (error) {
    if (error.status !== 404) throw error;
    return true;
  }
}

/**
 * Whether `login` has opened an issue (or, with `pulls`, a pull request) in
 * this repository other than `number`. The issues API lists both kinds; one
 * page is enough, since anyone with 100 earlier ones is not new here.
 */
async function hasEarlier({ github, owner, repo }, login, number, pulls) {
  const { data: items } = await github.rest.issues.listForRepo({
    owner,
    repo,
    creator: login,
    state: 'all',
    per_page: 100,
  });
  return items.some((item) => item.number !== number && Boolean(item.pull_request) === pulls);
}

async function greetIssue(ctx) {
  const { github, owner, repo, core } = ctx;
  const issue = ctx.context.payload.issue;
  if (issue.pull_request) return;
  if (!(await isNewcomer(ctx, issue.user))) return;
  if (await hasEarlier(ctx, issue.user.login, issue.number, false)) {
    core.info(`@${issue.user.login} has opened issues before`);
    return;
  }
  await github.rest.issues.createComment({ owner, repo, issue_number: issue.number, body: issueMessage(issue.user.login, ctx) });
  core.info(`greeted @${issue.user.login} on #${issue.number}`);
}

async function greetPull(ctx) {
  const { github, owner, repo, core } = ctx;
  const { head_repository: headRepo, head_branch: branch } = ctx.context.payload.workflow_run;
  if (!headRepo || !branch) {
    core.info('the head repository or branch is gone, nothing to do');
    return;
  }
  // workflow_run.pull_requests is empty for pull requests from forks, so look
  // the pull request up by its branch.
  const { data: pulls } = await github.rest.pulls.list({
    owner,
    repo,
    state: 'open',
    head: `${headRepo.owner.login}:${branch}`,
    per_page: 100,
  });

  for (const pr of pulls) {
    if (!(await isNewcomer(ctx, pr.user))) continue;
    if (await hasEarlier(ctx, pr.user.login, pr.number, true)) {
      core.info(`@${pr.user.login} has opened pull requests before`);
      continue;
    }
    const { data: comments } = await github.rest.issues.listComments({ owner, repo, issue_number: pr.number, per_page: 100 });
    if (comments.some((c) => (c.body || '').includes(MARKER))) continue;
    await github.rest.issues.createComment({ owner, repo, issue_number: pr.number, body: pullMessage(pr.user.login, ctx, ctx.prTips) });
    core.info(`greeted @${pr.user.login} on #${pr.number}`);
  }
}

async function run({ github, context, core, prTips = '' }) {
  const ctx = { github, context, core, prTips, ...context.repo };
  if (context.eventName === 'issues') return greetIssue(ctx);
  if (context.eventName === 'workflow_run') return greetPull(ctx);
  core.info(`nothing to do for ${context.eventName}`);
}

module.exports = { run, MARKER, issueMessage, pullMessage };
