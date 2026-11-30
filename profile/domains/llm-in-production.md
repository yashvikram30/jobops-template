# Cluster: LLM and agent systems in production

Companies whose product is an LLM or agent doing real work for users (coding agents, support agents,
research and outbound agents). Written 2026-10-08 for Replit, reusable for ClickPost-style GTM agents and
any "an agent does X for you" company. Engineering facts about a class of system, no numbers about any
company or about the user beyond `profile/facts.yaml`.

## 1. The shape
- A model layer: one or more hosted models behind a router, with prompts and tool definitions treated as code.
- A tool layer: the actions the agent can take (run code, call an API, read a page), each with its own failure modes.
- An execution environment: a sandbox or worker where tool calls actually run, isolated per user or per run.
- A trace store: every run's prompts, tool calls and outputs, because that is the only way to see what happened.
- An eval harness: offline test cases plus online measurement, which decides whether a change ships.

## 2. The hard problems
1. **Errors compound across steps.** An agent that extends its own earlier output inherits that output's mistakes, so a small early error becomes a large late one. Symptom: success on step one, a broken result on step ten.
2. **The benchmark does not predict the product.** A public benchmark measures a narrow task; users care about a whole result. Symptom: a model scores higher and users complain more.
3. **Online metrics do not explain themselves.** A longer run could be more useful work or an agent stuck in a loop. Symptom: an A/B test moves a number nobody can interpret without reading traces.
4. **Traces are too long to read.** Thousands of multi-step runs cannot be reviewed by hand, so something has to cluster them into failure modes. Symptom: the same bug is reported ten different ways.
5. **An LLM grader can share the agent's blind spot.** If a model judges a model's output, they can agree on the same wrong answer. Symptom: the eval score rises while real quality does not.
6. **Isolation versus cost.** A fresh sandbox per run is safe and expensive; a shared one is cheap and leaks state between runs. Symptom: flaky evals that pass or fail depending on what ran before.
7. **Grounding.** Anything the agent states as fact has to come from a source it fetched, or it will invent one. Symptom: a confident answer with a citation that does not exist.
8. **The user does not check the work.** If the person is not reading the diff or the output, the system has to verify for them. Symptom: a bug ships because everyone assumed the agent was right.

## 3. The standard trade-offs
- Fix a failure in the prompt and tools, or in the environment the agent runs in (cheaper to change vs. more durable).
- Grade with a model (scales, can be fooled) or with executable checks (reliable, covers less).
- Fork a sandbox per eval (isolated, costly) or reset a shared one (cheap, contamination risk).
- Keep a human in the loop per action (safe, slow) or review after the fact (fast, errors compound first).

## 4. Where the user's real work touches this
- **Example Project** (`facts.yaml`: projects): the chat fetches verified statute text by regex-detected reference before the LLM answers, so it cannot invent a citation. That is problem 7, solved for one narrow case. Adjacent to problems 5 and 8, not the same.
- **ExampleApp LLM semantic checker** (your employer): an LLM evaluates whatever the user enters against extracted page data, next to a date checker and a range checker. It is a model used as a grader on a small scale, which is problem 5 in miniature. No measured accuracy exists, so none is ever quoted.
- **Nexus**: BM25 passage ranking before the model sees anything, with citations back to sources. Problem 7 again.
- **example-sdk**: multiple agents sharing state through a published SDK. Closest to the trace and shared-context side of the shape, but it is a library, not a production system.
- **No evals, no benchmarks, no fine-tuning.** `facts.yaml` `avoid_claiming` applies in full. Say "built", name the project.
