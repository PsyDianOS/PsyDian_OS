// Removes the "lgtm" label from a pull request when new commits arrive.
//
// Called by .github/workflows/pr-labels.yml through actions/github-script,
// each time CI starts for a pull request. It never checks out or runs pull
// request code: it only removes a label and leaves a comment.

'use strict';

const { LGTM } = require('./commands.js');

const MESSAGE =
  'This pull request was updated or reopened, so the `lgtm` label was removed. Review the latest changes and comment `/lgtm` again.';

async function run({ github, context, core }) {
  const { owner, repo } = context.repo;
  const { head_repository: headRepo, head_branch: branch } = context.payload.workflow_run;
  // Without both, the `head` filter below would not select one branch.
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
    if (!pr.labels.some((label) => label.name === LGTM)) continue;
    try {
      await github.rest.issues.removeLabel({ owner, repo, issue_number: pr.number, name: LGTM });
    } catch (error) {
      if (error.status !== 404) throw error;
      continue; // someone removed it in the meantime
    }
    await github.rest.issues.createComment({ owner, repo, issue_number: pr.number, body: MESSAGE });
    core.info(`removed ${LGTM} from #${pr.number}`);
  }
}

module.exports = { run };
