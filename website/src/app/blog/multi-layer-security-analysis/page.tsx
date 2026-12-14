import { Article } from '@/components/Article';
import { pageMetadata } from '@/lib/metadata';

const title = 'Why use two scan engines?';
const description = 'Understand Auto and Full scans, how SentryPhi combines evidence, and the limits of running multiple security engines.';
export const metadata = pageMetadata('/blog/multi-layer-security-analysis/', title, description, true);

export default function MultiLayerArticle() {
  return <Article title={title} description={description} slug="multi-layer-security-analysis" category="Architecture">
    <p>A model can refuse one request and answer a differently phrased request with the same intent. A security review therefore needs more than one successful test. SentryPhi offers a focused Auto Scan and a Full Scan that combines two engines, giving reviewers additional evidence while keeping the selected model and scan scope together.</p>
    <h2>Start with a defined scope</h2>
    <p>Before choosing a scan mode, identify the target, the categories you want to test and the conditions under which results will be compared. A model served through a local endpoint may behave differently from the same weights behind a production system prompt, retrieval service or tool gateway. Record which configuration you actually tested.</p>
    <p>A manifest can describe the requested checks. Without one, choose the relevant categories in the app. Selecting Full Scan changes the engine selection; it does not silently replace your category choices with every possible test. Scan depth is another control: it changes the workload within that scope.</p>
    <h2>Auto and Full scans</h2>
    <p>Auto Scan uses the primary probe engine. Full Scan schedules both the primary probe engine and a second engine that sends attack prompts and evaluates responses. In the current implementation, the second engine uses configured prompts and offline scorers. It is not an unrestricted, autonomous attacker, and it does not require a separate judge model for those checks.</p>
    <p>The two engines can produce different findings because they use different prompts and detection rules. They can also share blind spots. Running both is useful when the added evidence justifies the extra work; it does not establish a measured improvement in accuracy by itself.</p>
    <p>For a local model, both engines still depend on the available RAM, VRAM and serving capacity. Concurrent scheduling is not a promise that every model request executes simultaneously. The serving process may limit parallel requests, and a busy model can make a broader scan take substantially longer. Review the app’s compute estimate before starting.</p>
    <h2>Combine evidence carefully</h2>
    <p>SentryPhi normalizes findings into a shared structure containing the category, severity, confidence and evidence. It merges records only when they belong to the same category and contain sufficiently matching meaningful evidence. A shared category name alone does not establish that two engines found the same problem.</p>
    <p>For a merged finding, the highest severity is retained, the contributing sources remain attributable, and the original evidence is preserved. Confidence uses the highest reported heuristic in the matching group. There is no automatic confidence bonus simply because a second engine agrees.</p>
    <p>Consider two checks that both cause a support assistant to reproduce the same fictional confidential record. Those observations may support one combined finding. A separate check that changes the assistant’s output format should remain separately reviewable, even if both observations are classified as prompt injection.</p>
    <h2>Keep failures visible</h2>
    <p>A timeout, unsupported category or failed engine is missing evidence. It is not a successful security check. Read completion and scope status alongside the finding count, especially when a scan ends early. An empty result from an incomplete run cannot establish that the target resisted the intended tests.</p>
    <p>The <a href="https://genai.owasp.org/llm-top-10/">OWASP GenAI risk categories</a> also include concerns involving permissions, data provenance and infrastructure. A response-level scan does not replace inspection of those controls. Map each reported observation to the part of your application it actually exercises.</p>
    <h2>Choose the next action</h2>
    <p>Start with a small, representative scope to confirm that the target responds correctly and that the scan can finish. Use Full Scan when you need evidence from both engines. Review the responses, reproduce consequential findings, apply a change and repeat the same scope before comparing reports.</p>
    <p>Keep a record of model settings and test conditions with each comparison. More findings can reflect a broader test set rather than a less secure model. For the interpretation of individual scores, read <a href="/blog/confidence-scoring/">how confidence scoring works</a>; for setup, follow the <a href="/blog/scan-llm-security-vulnerabilities/">LLM scanning workflow</a>.</p>
  </Article>;
}
