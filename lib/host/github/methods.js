/**
 * The GitHub endpoint names, kept in a module of their own so the Host can
 * declare the Remote invocations at startup without loading the workbench.
 *
 * @module dsh-omihompage/host/github/methods
 */
export const GITHUB_METHODS = [
  'githubState', 'githubLoginStart', 'githubLoginCancel', 'githubConfigure', 'githubLogout',
  'githubRepos', 'githubContents', 'githubReleases', 'githubCreateRepository', 'githubCommitLocal', 'githubCreateRelease',
  'githubAssetUpload',
  'githubSearch', 'githubThreads', 'githubThread', 'githubComments',
  'githubCopy', 'githubDraftLoad', 'githubDraftSave',
]
