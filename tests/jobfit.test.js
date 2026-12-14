// tests/jobfit.test.js — node --test tests/jobfit.test.js
// Routing + prompt checks for the chat's Job Fit agent (lib/jobFit.js), which
// replaced the standalone Fit Check section in Dec 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isJobFitQuery, jobFitBrief } from '../lib/jobFit.js';

const JD = `Senior Data Engineer — AI Platform (Remote, US)
We're building the data backbone for an LLM-powered analytics product. You'll own streaming and batch pipelines on Databricks (PySpark, Delta Lake, medallion architecture) and stand up retrieval infrastructure for our RAG features.
Responsibilities: build and run production pipelines, partner with ML engineers on agent tooling, own data quality and observability.
Requirements: 5+ years of experience building production data pipelines; strong SQL and Python; hands-on with LLM APIs and evaluation; AWS and Terraform; Kubernetes.
Benefits: health, 401(k), unlimited PTO. We are an equal opportunity employer.`;

test('direct fit questions route to the job-fit agent', () => {
  for (const q of [
    'Is Yash a good fit for a senior data engineer role?',
    'would he be qualified for an AI engineer position at a startup',
    "Here's a JD, does it match the role?",
    'Is he a strong match for this job?',
    'Can you look at this job description for me',
  ]) assert.equal(isJobFitQuery(q), true, q);
});

test('a pasted job description routes to the job-fit agent with no question attached', () => {
  assert.equal(isJobFitQuery(JD), true);
});

test('ordinary questions do not route to the job-fit agent', () => {
  for (const q of [
    "What is Yash's 5K PR?",
    'How does the METAR Stream pipeline dedupe messages?',
    'What should I learn to become a data engineer?',
    'Is the Apple Watch Ultra a good fit for marathon training',
    'Where has Yash traveled?',
    '',
  ]) assert.equal(isJobFitQuery(q), false, q);
});

test('a long message without job-description structure is not treated as one', () => {
  const essay = 'I ran a long run this weekend and the weather was humid. '.repeat(12);
  assert.equal(isJobFitQuery(essay), false);
});

test('brief lists asked-for gaps from the site vocabulary only', () => {
  const brief = jobFitBrief(JD);
  assert.match(brief, /ACTIVE AGENT: Job Fit/);
  assert.match(brief, /no evidence \(must appear under gaps\): [^\n]*AWS/);
  assert.match(brief, /no evidence \(must appear under gaps\): [^\n]*Terraform/);
  assert.match(brief, /with evidence in the profile: [^\n]*Databricks/);
  assert.match(brief, /partial evidence: [^\n]*Docker \/ K8s/);
  // the visitor's own words never get copied into the system prompt
  assert.doesNotMatch(brief, /LLM-powered analytics product/);
  assert.doesNotMatch(brief, /equal opportunity employer/);
});

test('brief forbids naming employers and inventing experience', () => {
  const brief = jobFitBrief('Is Yash a good fit?');
  assert.match(brief, /Never name a past employer or client/);
  assert.match(brief, /Do not round up/);
  assert.doesNotMatch(brief, /keyword scan/); // nothing to scan in a bare question
});
