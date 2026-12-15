/**
 * endpoints: the catalogue is the single source of truth.
 *
 * The service object and the typert declaration used to be two hand-written
 * lists of the same methods, so adding an endpoint meant editing both and a
 * mismatch failed silently at runtime. These assertions hold the generated form
 * to that promise.
 *
 * Run: node test/endpoints.mjs
 */
import assert from 'node:assert/strict'
import { allEndpoints, serviceKeyOf, DOMAINS } from '../lib/host/endpoints.js'
import { GITHUB_METHODS } from '../lib/host/github/methods.js'

const endpoints = allEndpoints()
const methods = endpoints.map((entry) => entry.method)

assert.ok(endpoints.length > 0, 'the catalogue declares endpoints')
assert.equal(new Set(methods).size, methods.length, 'no method is declared twice')
assert.ok(DOMAINS.every((domain) => domain.name && Array.isArray(domain.methods)), 'every domain is named and lists methods')

// The GitHub domain must cover exactly the workbench's own list, so the two
// cannot drift apart.
const githubMethods = endpoints.filter((entry) => entry.domain === 'github').map((entry) => entry.method)
assert.deepEqual(githubMethods.slice().sort(), GITHUB_METHODS.slice().sort(), 'the GitHub domain matches the workbench method list')

// Every GitHub wire name maps onto a workbench method without the prefix.
assert.equal(serviceKeyOf('githubState'), 'state', 'githubState maps to state')
assert.equal(serviceKeyOf('githubRepos'), 'repos', 'githubRepos maps to repos')
assert.equal(serviceKeyOf('githubDraftLoad'), 'draftLoad', 'a multi-word name keeps its camel case')
assert.equal(serviceKeyOf('overview'), 'overview', 'a non-GitHub name maps to itself')

// The parameters are the envelopes the client actually sends.
assert.deepEqual(endpoints.find((entry) => entry.method === 'overview').params, ['options'], 'overview takes the options envelope')
assert.deepEqual(endpoints.find((entry) => entry.method === 'saveState').params, ['patch'], 'saveState takes a patch')
assert.deepEqual(endpoints.find((entry) => entry.method === 'device').params, [], 'device takes nothing')
assert.ok(endpoints.filter((entry) => entry.method.startsWith('github')).every((entry) => entry.params.join() === 'options'),
  'every GitHub endpoint takes the one options envelope')

console.log('endpoints: ' + endpoints.length + ' declared across ' + DOMAINS.length + ' domains, no duplicates')
