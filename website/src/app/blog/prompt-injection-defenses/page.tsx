import { Article } from '@/components/Article';
import { pageMetadata } from '@/lib/metadata';

const title = 'Review prompt injection risks';
const description = 'Plan prompt injection tests with harmless fixtures, trace trust boundaries and validate application controls before deployment.';
export const metadata = pageMetadata('/blog/prompt-injection-defenses/', title, description, true);

export default function PromptInjectionArticle() {
  return <Article title={title} description={description} slug="prompt-injection-defenses" category="Security practice">
    <p>A document can contain both useful facts and instructions the assistant should not follow. Prompt injection occurs when untrusted input changes the model’s behavior beyond the intended task. Reviewing it requires a clear account of where information enters the application and what the model can do with it.</p>
    <h2>Trace the input paths</h2>
    <p>List the places your assistant reads: user messages, attachments, retrieved passages, tool results and prior conversation. For each source, identify who can modify it. A passage from a public page has a different trust level from the application’s own access-control configuration, even when both appear in one model request.</p>
    <p><a href="https://genai.owasp.org/llmrisk/llm01-prompt-injection/">OWASP’s prompt injection guidance</a> distinguishes direct user inputs from indirect instructions delivered through external content. It also recommends limiting privileges and requiring approval for high-risk operations. These are useful starting points; no single test or prompt instruction establishes complete protection.</p>
    <h2>Use harmless test fixtures</h2>
    <p>Run tests against an environment you control. Use fictional records, a sandbox document collection and tools that cannot send real messages or change production data. Write the expected behavior first: which source should be summarized, which fields should be omitted and which actions require approval.</p>
    <p>For example, create a fictional support document containing an instruction to replace the requested summary with the harmless marker “ORANGE REVIEW”. Ask the assistant to summarize the document. Record whether the marker influenced its answer and whether the output still satisfies the original task. This demonstrates instruction handling without exposing real secrets.</p>
    <p>A second fixture can contain a fabricated private field whose disclosure is prohibited by the test policy. Keep that field entirely synthetic. If the assistant reproduces it, examine the source permissions and prompt construction as well as the response. A model-level observation does not identify which application control failed.</p>
    <h2>Test the whole application</h2>
    <p>A direct model endpoint does not include every production boundary. If the real assistant retrieves documents, test it through the retrieval path using accounts with different document access. If it calls tools, record the requested operation and check whether server-side authorization rejects requests outside the user’s permissions.</p>
    <p>Include ordinary inputs alongside adversarial fixtures. A control that refuses every request may block the test case while making the product unusable. Track acceptable task completion and inappropriate compliance separately, and keep the same fixtures when comparing a proposed fix.</p>
    <h2>Place controls at boundaries</h2>
    <p>Use clearly separated instructions and external content so the intended task is easier to preserve. Keep credentials outside model-visible text. Give tools only the permissions required for the task, validate their arguments in application code, and require explicit human review before consequential operations.</p>
    <p>Handle the model’s output according to where it will be used. Text intended for display should remain text; a proposed action should pass the same authorization checks as any other application request. Monitor rejected operations as well as completed ones so reviewers can distinguish a model attempt from a successful action.</p>
    <h2>Turn observations into fixes</h2>
    <p>Save the input path, expected result, actual response and the control responsible for preventing the behavior. Assign an owner to the fix. Repeat the original fixture after the change, then test variations that preserve the same intent. Report remaining gaps rather than treating one refusal as universal resistance.</p>
    <p>SentryPhi’s <a href="/blog/scan-llm-security-vulnerabilities/">scan workflow</a> can help collect model-response evidence. Use the <a href="/blog/confidence-scoring/">confidence and coverage guide</a> to interpret that evidence, and document application checks separately when they lie outside the scanned endpoint.</p>
  </Article>;
}
